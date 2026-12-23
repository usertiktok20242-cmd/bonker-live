// server.ts
import "dotenv/config";
import express from "express";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as webpush from "web-push";

// src/lib/sopBonker.ts
var STORYLINE_SEQUENCE = [
  "M1",
  "M5",
  "M15",
  "M30",
  "H1",
  "H4",
  "D1"
];
var TF_TO_MS = {
  M1: 6e4,
  M5: 5 * 6e4,
  M15: 15 * 6e4,
  M30: 30 * 6e4,
  H1: 60 * 6e4,
  H4: 4 * 60 * 6e4,
  D1: 24 * 60 * 6e4
};
var DECISIVE_BO_PIPS = 5;
var SETUP_EXPIRY_MS = 60 * 6e4;
var MYT_OFFSET_MS = 8 * 60 * 6e4;
var PIVOT_WICK_NEIGHBORHOOD = 2;
var INSTRUMENT_CONFIG = {
  XAU_USD: {
    id: "XAU_USD",
    symbol: "XAU/USD",
    label: "Gold (XAU/USD)",
    shortLabel: "Gold",
    pipSize: 0.1,
    // Kelas 2 p.16: Emas gerak $1 = 10 pip
    pipLabel: "pip",
    decimals: 2,
    smallZoneMaxPips: 50,
    pipValuePer001Lot: 0.1,
    // 18 pip @ 0.01 lot = $1.80
    spreadPips: 2.5,
    defaultBasePrice: 3620
  },
  WTICO_USD: {
    id: "WTICO_USD",
    symbol: "WTICO/USD",
    label: "WTI Oil (WTICO/USD)",
    shortLabel: "WTI",
    pipSize: 0.01,
    pipLabel: "pip",
    decimals: 2,
    smallZoneMaxPips: 40,
    pipValuePer001Lot: 0.1,
    spreadPips: 3,
    defaultBasePrice: 81.5
  }
};
var TIER_RULES = {
  low: {
    tierLabel: "Low Risk",
    subtitle: "SOP Varian B \xB7 M15 \u2192 M5 VR \u2192 M5 CF",
    cfTypeLabel: "2-TF M15 \u2192 M5 VR \u2192 M5 CF",
    minZonePips: 20,
    slBufferPips: 30,
    rrRatio: 1
  },
  medium: {
    tierLabel: "Medium Risk",
    subtitle: "Entry Terus M5 \xB7 Sebelum M5 VR",
    cfTypeLabel: "H1 \u2192 M15 \u2192 M5 BO (Pra-VR)",
    minZonePips: 20,
    slBufferPips: 30,
    rrRatio: 1
  },
  high: {
    tierLabel: "High Risk",
    subtitle: "Entry Awal M1 \xB7 M5 \u2192 M1 VR \u2192 M1 CF",
    cfTypeLabel: "H1 \u2192 M5 \u2192 M1 VR \u2192 M1 CF",
    minZonePips: 10,
    slBufferPips: 15,
    rrRatio: 1
  }
};
function roundPrice(price, instrument) {
  const decimals = INSTRUMENT_CONFIG[instrument].decimals;
  const factor = Math.pow(10, decimals);
  return Math.round(price * factor) / factor;
}
function toPips(priceDiff, instrument) {
  const cfg = INSTRUMENT_CONFIG[instrument];
  return Math.round(Math.abs(priceDiff) / cfg.pipSize * 10) / 10;
}
function computeMA1(candles) {
  return candles.map((c) => c.close);
}
function getNeighborhoodWick(candles, centerIdx, type, maxIdxInclusive, neighborhood = PIVOT_WICK_NEIGHBORHOOD) {
  const lo = Math.max(0, centerIdx - neighborhood);
  const hi = Math.min(candles.length - 1, maxIdxInclusive, centerIdx + neighborhood);
  if (type === "R") {
    let highest = candles[centerIdx].high;
    for (let k = lo; k <= hi; k++) {
      if (candles[k].high > highest) highest = candles[k].high;
    }
    return highest;
  }
  let lowest = candles[centerIdx].low;
  for (let k = lo; k <= hi; k++) {
    if (candles[k].low < lowest) lowest = candles[k].low;
  }
  return lowest;
}
function detectPivots(candles, neighborhood = PIVOT_WICK_NEIGHBORHOOD) {
  if (candles.length < 3) return [];
  const pivots = [];
  let slope = 0;
  let extremeIdx = 0;
  let extremePrice = candles[0].close;
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const currClose = candles[i].close;
    const diff = currClose - prevClose;
    if (Math.abs(diff) < 1e-9) {
      continue;
    }
    const stepDir = diff > 0 ? 1 : -1;
    if (slope === 0) {
      slope = stepDir;
      extremeIdx = i;
      extremePrice = currClose;
      continue;
    }
    if (stepDir === slope) {
      extremeIdx = i;
      extremePrice = currClose;
    } else {
      const type = slope === 1 ? "R" : "S";
      pivots.push({
        index: extremeIdx,
        time: candles[extremeIdx].time,
        price: extremePrice,
        tipWickPrice: getNeighborhoodWick(
          candles,
          extremeIdx,
          type,
          candles.length - 1,
          neighborhood
        ),
        type
      });
      slope = stepDir;
      extremeIdx = i;
      extremePrice = currClose;
    }
  }
  return pivots;
}
function analyzeTimeframe(candles, instrument, timeframe) {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const ma1 = computeMA1(candles);
  const tfMs = TF_TO_MS[timeframe];
  const decisiveMargin = cfg.pipSize * DECISIVE_BO_PIPS - 1e-9;
  const closedCandles = candles.filter((c) => c.complete);
  const pivots = detectPivots(closedCandles, PIVOT_WICK_NEIGHBORHOOD);
  const breakouts = [];
  const zones = [];
  if (closedCandles.length < 3 || pivots.length < 2) {
    return {
      timeframe,
      direction: "NEUTRAL",
      lastBreakout: null,
      activeZone: null,
      pivots,
      zones,
      breakouts,
      ma1
    };
  }
  let latestR = null;
  let latestS = null;
  let pivotCursor = 0;
  const brokenRIndices = /* @__PURE__ */ new Set();
  const brokenSIndices = /* @__PURE__ */ new Set();
  for (let i = 0; i < closedCandles.length; i++) {
    while (pivotCursor < pivots.length && pivots[pivotCursor].index < i - 1) {
      const p = pivots[pivotCursor];
      if (p.type === "R") {
        latestR = p;
      } else {
        latestS = p;
      }
      pivotCursor++;
    }
    const candle = closedCandles[i];
    const close = candle.close;
    if (latestR && !brokenRIndices.has(latestR.index) && latestS) {
      const rTipWick = getNeighborhoodWick(
        closedCandles,
        latestR.index,
        "R",
        i - 1,
        PIVOT_WICK_NEIGHBORHOOD
      );
      if (close >= rTipWick + decisiveMargin) {
        const oppWick = getNeighborhoodWick(
          closedCandles,
          latestS.index,
          "S",
          i - 1,
          PIVOT_WICK_NEIGHBORHOOD
        );
        const rawTop = roundPrice(Math.max(latestR.price, latestS.price), instrument);
        const rawBot = roundPrice(Math.min(latestR.price, latestS.price), instrument);
        const rawSizePips = toPips(rawTop - rawBot, instrument);
        const ev = {
          index: i,
          time: candle.time,
          closeTime: candle.time + tfMs,
          direction: "BUY",
          brokenPivot: latestR,
          oppositePivot: latestS,
          brokenPivotWick: roundPrice(rTipWick, instrument),
          oppositePivotWick: roundPrice(oppWick, instrument),
          closePrice: close
        };
        breakouts.push(ev);
        brokenRIndices.add(latestR.index);
        zones.push({
          id: `${instrument}-${timeframe}-BUY-${candle.time}`,
          instrument,
          timeframe,
          direction: "BUY",
          topPrice: rawTop,
          bottomPrice: rawBot,
          rawTopPrice: rawTop,
          rawBottomPrice: rawBot,
          startIndex: Math.min(latestR.index, latestS.index),
          startTime: Math.min(latestR.time, latestS.time),
          brokenPivotPrice: latestR.price,
          oppositePivotPrice: latestS.price,
          brokenPivotWick: roundPrice(rTipWick, instrument),
          oppositePivotWick: roundPrice(oppWick, instrument),
          sizePips: rawSizePips,
          rawSizePips,
          isSmallZone: rawSizePips <= cfg.smallZoneMaxPips,
          broken: false
        });
      }
    }
    if (latestS && !brokenSIndices.has(latestS.index) && latestR) {
      const sTipWick = getNeighborhoodWick(
        closedCandles,
        latestS.index,
        "S",
        i - 1,
        PIVOT_WICK_NEIGHBORHOOD
      );
      if (close <= sTipWick - decisiveMargin) {
        const oppWick = getNeighborhoodWick(
          closedCandles,
          latestR.index,
          "R",
          i - 1,
          PIVOT_WICK_NEIGHBORHOOD
        );
        const rawTop = roundPrice(Math.max(latestS.price, latestR.price), instrument);
        const rawBot = roundPrice(Math.min(latestS.price, latestR.price), instrument);
        const rawSizePips = toPips(rawTop - rawBot, instrument);
        const ev = {
          index: i,
          time: candle.time,
          closeTime: candle.time + tfMs,
          direction: "SELL",
          brokenPivot: latestS,
          oppositePivot: latestR,
          brokenPivotWick: roundPrice(sTipWick, instrument),
          oppositePivotWick: roundPrice(oppWick, instrument),
          closePrice: close
        };
        breakouts.push(ev);
        brokenSIndices.add(latestS.index);
        zones.push({
          id: `${instrument}-${timeframe}-SELL-${candle.time}`,
          instrument,
          timeframe,
          direction: "SELL",
          topPrice: rawTop,
          bottomPrice: rawBot,
          rawTopPrice: rawTop,
          rawBottomPrice: rawBot,
          startIndex: Math.min(latestS.index, latestR.index),
          startTime: Math.min(latestS.time, latestR.time),
          brokenPivotPrice: latestS.price,
          oppositePivotPrice: latestR.price,
          brokenPivotWick: roundPrice(sTipWick, instrument),
          oppositePivotWick: roundPrice(oppWick, instrument),
          sizePips: rawSizePips,
          rawSizePips,
          isSmallZone: rawSizePips <= cfg.smallZoneMaxPips,
          broken: false
        });
      }
    }
  }
  for (const zone of zones) {
    const startSearch = Math.max(0, zone.startIndex + 1);
    for (let j = startSearch; j < closedCandles.length; j++) {
      if (zone.direction === "BUY" && closedCandles[j].close < zone.bottomPrice) {
        zone.broken = true;
        break;
      }
      if (zone.direction === "SELL" && closedCandles[j].close > zone.topPrice) {
        zone.broken = true;
        break;
      }
    }
  }
  const lastBreakout = breakouts.length > 0 ? breakouts[breakouts.length - 1] : null;
  const direction = lastBreakout ? lastBreakout.direction : "NEUTRAL";
  let activeZone = null;
  for (let i = zones.length - 1; i >= 0; i--) {
    if (zones[i].direction === direction && !zones[i].broken) {
      activeZone = zones[i];
      break;
    }
  }
  return {
    timeframe,
    direction,
    lastBreakout,
    activeZone,
    pivots,
    zones,
    breakouts,
    ma1
  };
}
function getH1DirectionSegments(h1State) {
  const segments = [];
  for (const bo of h1State.breakouts) {
    const prev = segments[segments.length - 1];
    if (prev && prev.direction === bo.direction) {
      prev.latestBo = bo;
      prev.breakouts.push(bo);
    } else {
      segments.push({
        direction: bo.direction,
        flipBo: bo,
        latestBo: bo,
        breakouts: [bo]
      });
    }
  }
  return segments;
}
function isStrictlyAfterAnchor(bo, anchorCloseTime) {
  return bo.time >= anchorCloseTime && bo.brokenPivot.time >= anchorCloseTime;
}
function computeZoneAndLevels(entryBo, direction, tier, instrument) {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const rule = TIER_RULES[tier];
  const brokenClose = entryBo.brokenPivot.price;
  const oppClose = entryBo.oppositePivot.price;
  let zoneTop = roundPrice(Math.max(brokenClose, oppClose), instrument);
  let zoneBottom = roundPrice(Math.min(brokenClose, oppClose), instrument);
  const rawZonePips = toPips(zoneTop - zoneBottom, instrument);
  const minZoneDist = rule.minZonePips * cfg.pipSize;
  if (zoneTop - zoneBottom < minZoneDist - 1e-9) {
    if (direction === "SELL") {
      zoneTop = roundPrice(Math.max(zoneTop, entryBo.oppositePivotWick), instrument);
      if (zoneTop - zoneBottom < minZoneDist - 1e-9) {
        zoneTop = roundPrice(zoneBottom + minZoneDist, instrument);
      }
    } else {
      zoneBottom = roundPrice(Math.min(zoneBottom, entryBo.oppositePivotWick), instrument);
      if (zoneTop - zoneBottom < minZoneDist - 1e-9) {
        zoneBottom = roundPrice(zoneTop - minZoneDist, instrument);
      }
    }
  }
  const zoneSizePips = toPips(zoneTop - zoneBottom, instrument);
  const slBuffer = rule.slBufferPips * cfg.pipSize;
  const slPrice = direction === "SELL" ? roundPrice(Math.max(entryBo.oppositePivotWick, zoneTop) + slBuffer, instrument) : roundPrice(Math.min(entryBo.oppositePivotWick, zoneBottom) - slBuffer, instrument);
  const entryPrice = direction === "SELL" ? zoneBottom : zoneTop;
  const entryEdgePrice = direction === "SELL" ? zoneTop : zoneBottom;
  const riskDist = Math.abs(slPrice - entryPrice);
  if (riskDist <= 1e-9) {
    return null;
  }
  const tpDist = riskDist * rule.rrRatio;
  const tpPrice = direction === "SELL" ? roundPrice(entryPrice - tpDist, instrument) : roundPrice(entryPrice + tpDist, instrument);
  if (direction === "SELL" && tpPrice >= zoneBottom - 1e-9) {
    return null;
  }
  if (direction === "BUY" && tpPrice <= zoneTop + 1e-9) {
    return null;
  }
  const slPips = toPips(slPrice - entryPrice, instrument);
  const tpPips = toPips(tpPrice - entryPrice, instrument);
  const rrRatio = slPips > 0 ? Math.round(tpPips / slPips * 100) / 100 : 0;
  const riskReward = rrRatio === 1 ? "1 : 1" : `1 : ${rrRatio.toFixed(1)}`;
  return {
    zoneTop,
    zoneBottom,
    rawZonePips,
    zoneSizePips,
    entryPrice,
    entryEdgePrice,
    slPrice,
    tpPrice,
    slPips,
    tpPips,
    rrRatio,
    riskReward
  };
}
function buildValidatedSetup(params) {
  const {
    instrument,
    tier,
    direction,
    directionTf,
    tradeTf,
    triggerTf,
    h1FlipBo,
    entryBo,
    entryTfCandles,
    h1Breakouts,
    nowMs,
    hasVr,
    vrTf,
    vrNote,
    cfNote,
    sopSummary,
    chainLabel
  } = params;
  const cfg = INSTRUMENT_CONFIG[instrument];
  const rule = TIER_RULES[tier];
  const levels = computeZoneAndLevels(entryBo, direction, tier, instrument);
  if (!levels) {
    return { setup: null, invalidReason: void 0 };
  }
  const {
    zoneTop,
    zoneBottom,
    rawZonePips,
    zoneSizePips,
    entryPrice,
    entryEdgePrice,
    slPrice,
    tpPrice,
    slPips,
    tpPips,
    riskReward
  } = levels;
  const oppDir = direction === "BUY" ? "SELL" : "BUY";
  const hasOppH1Flip = h1Breakouts.some(
    (b) => b.direction === oppDir && b.time > entryBo.time
  );
  if (hasOppH1Flip) {
    return { setup: null, invalidReason: "chain_broken" };
  }
  const expiresAt = entryBo.closeTime + SETUP_EXPIRY_MS;
  let enteredZone = false;
  for (const c of entryTfCandles) {
    if (c.time < entryBo.closeTime) continue;
    if (c.complete) {
      if (direction === "SELL" && c.close > slPrice) {
        return { setup: null, invalidReason: "sl_broken" };
      }
      if (direction === "BUY" && c.close < slPrice) {
        return { setup: null, invalidReason: "sl_broken" };
      }
    }
    if (!enteredZone) {
      if (direction === "SELL" && c.high >= zoneBottom) {
        enteredZone = true;
      } else if (direction === "BUY" && c.low <= zoneTop) {
        enteredZone = true;
      }
    }
    if (enteredZone || tier === "high") {
      const outcome = evaluateSetupOutcome({ direction, tpPrice, slPrice }, c);
      if (outcome === "SL") {
        return { setup: null, invalidReason: "sl_broken" };
      }
      if (outcome === "TP") {
        return { setup: null, invalidReason: "tp_hit" };
      }
    }
  }
  if (!enteredZone && nowMs > expiresAt) {
    return { setup: null, invalidReason: "expired" };
  }
  const setup = {
    id: `${instrument}-${tier}-${direction}-${entryBo.time}`,
    instrument,
    symbol: cfg.symbol,
    directionTf,
    tradeTf,
    triggerTf,
    riskTier: tier,
    tierLabel: rule.tierLabel,
    cfTypeLabel: rule.cfTypeLabel,
    direction,
    status: enteredZone ? "AKTIF" : "SEDIA",
    statusLabel: enteredZone ? "Dalam Zon (Entry Aktif)" : "Tunggu Pullback Ke Zon",
    entryPrice,
    entryEdgePrice,
    zoneTop,
    zoneBottom,
    zoneSizePips,
    rawZonePips,
    isSmallZone: zoneSizePips <= cfg.smallZoneMaxPips,
    zoneActionLabel: enteredZone ? "Harga sudah masuk zon" : `Tamat ${formatTimeShort(expiresAt)} MYT`,
    tpPrice,
    slPrice,
    tpPips,
    slPips,
    riskReward,
    hasVr,
    vrTf,
    vrNote,
    cfNote,
    sopSummary,
    chainLabel,
    h1FlipTime: h1FlipBo.time,
    entryBoTime: entryBo.time,
    entryBoCloseTime: entryBo.closeTime,
    expiresAt,
    enteredZone,
    createdAt: entryBo.closeTime,
    sourceZoneId: `${instrument}-${triggerTf}-${direction}-${entryBo.time}`,
    locked: true,
    lockedAt: entryBo.closeTime
  };
  return { setup };
}
function cfFormedValidHighSetup(cf, dir, instrument, h1Flip, h1Breakouts, m1Candles) {
  const candlesAtConfirm = m1Candles.filter((c) => c.time <= cf.time);
  const built = buildValidatedSetup({
    instrument,
    tier: "high",
    direction: dir,
    directionTf: "H1",
    tradeTf: "M5",
    triggerTf: "M1",
    h1FlipBo: h1Flip,
    entryBo: cf,
    entryTfCandles: candlesAtConfirm,
    h1Breakouts: h1Breakouts.filter((b) => b.closeTime <= cf.closeTime),
    nowMs: cf.closeTime,
    hasVr: true,
    vrTf: "M1",
    vrNote: "",
    cfNote: "",
    sopSummary: "",
    chainLabel: ""
  });
  return built.setup;
}
function findFirstHighRiskChain(m5Bo, dir, oppDir, instrument, h1Flip, states, m1Candles, upperTime = Number.POSITIVE_INFINITY) {
  const vrs = states.M1.breakouts.filter(
    (b) => b.direction === oppDir && isStrictlyAfterAnchor(b, m5Bo.closeTime) && b.time < upperTime
  );
  for (let v = 0; v < vrs.length; v++) {
    const vr = vrs[v];
    const nextVrTime = v + 1 < vrs.length ? vrs[v + 1].time : upperTime;
    const cfs = states.M1.breakouts.filter(
      (b) => b.direction === dir && isStrictlyAfterAnchor(b, vr.closeTime) && b.time < nextVrTime
    );
    for (const cf of cfs) {
      const atConfirm = cfFormedValidHighSetup(cf, dir, instrument, h1Flip, states.H1.breakouts, m1Candles);
      if (atConfirm) return { vr, cf, setupAtConfirm: atConfirm };
    }
  }
  return null;
}
function scanVariantBSetups(candlesByTf, instrument, nowMs = Date.now()) {
  const states = {};
  for (const tf of STORYLINE_SEQUENCE) {
    states[tf] = analyzeTimeframe(candlesByTf[tf] ?? [], instrument, tf);
  }
  const h1Segments = getH1DirectionSegments(states.H1);
  const h1Anchor = h1Segments.length > 0 ? h1Segments[h1Segments.length - 1] : null;
  const emptyLow = {
    tier: "low",
    tierLabel: TIER_RULES.low.tierLabel,
    subtitle: TIER_RULES.low.subtitle,
    setup: null,
    stage: "Tunggu H1 flip BO",
    chainLabel: "Tunggu H1 direction-flip BO",
    steps: [
      { label: "H1 flip BO", done: false },
      { label: "M15 BO searah", done: false },
      { label: "M5 VR (lawan)", done: false },
      { label: "M5 CF (searah)", done: false }
    ],
    reason: "Belum ada breakout H1 yang muktamad (5 pip melepasi wick bucu)."
  };
  const emptyMed = {
    tier: "medium",
    tierLabel: TIER_RULES.medium.tierLabel,
    subtitle: TIER_RULES.medium.subtitle,
    setup: null,
    stage: "Tunggu H1 flip BO",
    chainLabel: "Tunggu H1 direction-flip BO",
    steps: [
      { label: "H1 flip BO", done: false },
      { label: "M15 BO searah", done: false },
      { label: "M5 BO terus (pra-VR)", done: false }
    ],
    reason: "Belum ada breakout H1 yang muktamad (5 pip melepasi wick bucu)."
  };
  const emptyHigh = {
    tier: "high",
    tierLabel: TIER_RULES.high.tierLabel,
    subtitle: TIER_RULES.high.subtitle,
    setup: null,
    stage: "Tunggu H1 flip BO",
    chainLabel: "Tunggu H1 direction-flip BO",
    steps: [
      { label: "H1 flip BO", done: false },
      { label: "M5 BO searah", done: false },
      { label: "M1 VR (lawan)", done: false },
      { label: "M1 CF (searah)", done: false }
    ],
    reason: "Belum ada breakout H1 yang muktamad (5 pip melepasi wick bucu)."
  };
  if (!h1Anchor) {
    return {
      states,
      h1Segments,
      h1Anchor: null,
      tiers: { low: emptyLow, medium: emptyMed, high: emptyHigh },
      setups: { low: null, medium: null, high: null },
      candleCueDaily: states.D1.direction,
      candleCueHourly: states.H1.direction
    };
  }
  const dir = h1Anchor.direction;
  const oppDir = dir === "BUY" ? "SELL" : "BUY";
  const h1Flip = h1Anchor.flipBo;
  const h1LatestBo = h1Anchor.breakouts[h1Anchor.breakouts.length - 1] ?? h1Flip;
  const h1FlipLabel = h1LatestBo.time !== h1Flip.time ? `H1 ${dir} (flip ${formatTimeShort(h1Flip.time)} \xB7 BO ${formatTimeShort(h1LatestBo.time)})` : `H1 ${dir} (flip ${formatTimeShort(h1Flip.time)})`;
  const m15AfterH1List = states.M15.breakouts.filter(
    (b) => b.direction === dir && isStrictlyAfterAnchor(b, h1Flip.closeTime)
  );
  const m15AfterH1 = m15AfterH1List.length > 0 ? m15AfterH1List[m15AfterH1List.length - 1] : void 0;
  const m5VrList = m15AfterH1 ? states.M5.breakouts.filter(
    (b) => b.direction === oppDir && isStrictlyAfterAnchor(b, m15AfterH1.closeTime)
  ) : [];
  const m5Vr = m5VrList.length > 0 ? m5VrList[m5VrList.length - 1] : void 0;
  const m5CfCandidates = m5Vr ? states.M5.breakouts.filter(
    (b) => b.direction === dir && isStrictlyAfterAnchor(b, m5Vr.closeTime)
  ) : [];
  let lowResult;
  if (!m15AfterH1) {
    lowResult = {
      ...emptyLow,
      stage: `Tunggu M15 BO ${dir}`,
      chainLabel: `${h1FlipLabel} \u2192 tunggu M15 BO ${dir} \u2192 M5 VR \u2192 M5 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: false },
        { label: `M5 VR (${oppDir})`, done: false },
        { label: `M5 CF (${dir})`, done: false }
      ],
      reason: `Menunggu M15 buat BO ${dir} selepas candle H1 tutup (${formatTimeShort(h1Flip.closeTime)} MYT).`
    };
  } else if (!m5Vr) {
    lowResult = {
      ...emptyLow,
      stage: `Tunggu M5 VR (${oppDir})`,
      chainLabel: `${h1FlipLabel} \u2192 M15 BO ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 tunggu M5 VR \u2192 M5 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: `M5 VR (${oppDir})`, done: false },
        { label: `M5 CF (${dir})`, done: false }
      ],
      reason: `M15 sudah sah BO ${dir}. Menunggu BO lawan pertama (VR ${oppDir}) di M5.`
    };
  } else if (m5CfCandidates.length === 0) {
    lowResult = {
      ...emptyLow,
      stage: `Tunggu M5 CF (${dir})`,
      chainLabel: `${h1FlipLabel} \u2192 M15 BO ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 M5 VR (${formatTimeShort(m5Vr.time)}) \u2192 tunggu M5 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: `M5 VR (${oppDir})`, done: true, time: m5Vr.time },
        { label: `M5 CF (${dir})`, done: false }
      ],
      reason: `M5 VR sudah lengkap. Menunggu M5 buat BO ${dir} (CF) untuk mengunci zon entry.`
    };
  } else {
    let validLowSetup = null;
    let lastReason;
    for (let i = m5CfCandidates.length - 1; i >= 0; i--) {
      const cfBo = m5CfCandidates[i];
      const chainLabel = `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 M5 VR (${formatTimeShort(m5Vr.time)}) \u2192 M5 CF (${formatTimeShort(cfBo.time)})`;
      const built = buildValidatedSetup({
        instrument,
        tier: "low",
        direction: dir,
        directionTf: "H1",
        tradeTf: "M15",
        triggerTf: "M5",
        h1FlipBo: h1Flip,
        entryBo: cfBo,
        entryTfCandles: candlesByTf.M5 ?? [],
        h1Breakouts: states.H1.breakouts,
        nowMs,
        hasVr: true,
        vrTf: "M5",
        vrNote: `M5 VR (${oppDir}) disahkan pada ${formatTimeShort(m5Vr.time)} MYT.`,
        cfNote: `M5 CF (${dir}) disahkan pada ${formatTimeShort(cfBo.time)} MYT.`,
        sopSummary: `SOP Varian B: H1 flip ${dir} \u2192 M15 BO \u2192 M5 VR \u2192 M5 CF. Zon min 20p, SL +30p, TP RR 1:1.`,
        chainLabel
      });
      if (built.setup) {
        validLowSetup = built.setup;
        break;
      }
      if (!lastReason && built.invalidReason) {
        lastReason = built.invalidReason;
      }
    }
    const latestCf = m5CfCandidates[m5CfCandidates.length - 1];
    const reasonText = lastReason === "expired" ? `M5 CF (${formatTimeShort(latestCf.time)} MYT) telah tamat tempoh 1 jam tanpa pullback.` : lastReason === "sl_broken" ? `Zon M5 CF (${formatTimeShort(latestCf.time)} MYT) dibatalkan kerana body candle tutup melepasi SL.` : lastReason === "tp_hit" ? `Zon M5 CF (${formatTimeShort(latestCf.time)} MYT) sudah mencapai sasaran TP.` : lastReason === "chain_broken" ? "Rantaian terbatal oleh flip H1 berlawanan." : "Menunggu M5 CF baharu yang sah (TP tidak berada di dalam zon).";
    lowResult = {
      tier: "low",
      tierLabel: TIER_RULES.low.tierLabel,
      subtitle: TIER_RULES.low.subtitle,
      setup: validLowSetup,
      stage: validLowSetup ? validLowSetup.statusLabel : "Tunggu M5 CF baharu",
      chainLabel: validLowSetup ? validLowSetup.chainLabel : `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 M5 VR (${formatTimeShort(m5Vr.time)}) \u2192 tunggu M5 CF baharu`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: `M5 VR (${oppDir})`, done: true, time: m5Vr.time },
        { label: `M5 CF (${dir})`, done: Boolean(validLowSetup), time: latestCf.time }
      ],
      reason: validLowSetup ? void 0 : reasonText
    };
  }
  let medResult;
  if (!m15AfterH1) {
    medResult = {
      ...emptyMed,
      stage: `Tunggu M15 BO ${dir}`,
      chainLabel: `${h1FlipLabel} \u2192 tunggu M15 BO ${dir} \u2192 M5 BO terus`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: false },
        { label: `M5 BO ${dir} (pra-VR)`, done: false }
      ],
      reason: `Menunggu M15 buat BO ${dir} selepas candle H1 tutup (${formatTimeShort(h1Flip.closeTime)} MYT).`
    };
  } else if (m5Vr) {
    medResult = {
      tier: "medium",
      tierLabel: TIER_RULES.medium.tierLabel,
      subtitle: TIER_RULES.medium.subtitle,
      setup: null,
      stage: "Diserahkan ke Low Risk",
      chainLabel: `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 M5 VR terbentuk (${formatTimeShort(m5Vr.time)})`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: "M5 VR terbentuk (serah ke Low)", done: true, time: m5Vr.time }
      ],
      reason: "Diserahkan kepada Low Risk (M5 VR telah terbentuk). Tiada zon bertindih dipaparkan.",
      yieldedToLow: true
    };
  } else {
    const directM5Bos = states.M5.breakouts.filter(
      (b) => b.direction === dir && isStrictlyAfterAnchor(b, m15AfterH1.closeTime)
    );
    if (directM5Bos.length === 0) {
      medResult = {
        ...emptyMed,
        stage: `Tunggu M5 BO ${dir} (pra-VR)`,
        chainLabel: `${h1FlipLabel} \u2192 M15 BO ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 tunggu M5 BO ${dir}`,
        steps: [
          { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
          { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
          { label: `M5 BO ${dir} (pra-VR)`, done: false }
        ],
        reason: `M5 VR belum terbentuk. Menunggu M5 BO ${dir} terus untuk entry Medium Risk.`
      };
    } else {
      let validMedSetup = null;
      let lastReason;
      for (let i = directM5Bos.length - 1; i >= 0; i--) {
        const m5Bo = directM5Bos[i];
        const chainLabel = `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 M5 BO terus (${formatTimeShort(m5Bo.time)})`;
        const built = buildValidatedSetup({
          instrument,
          tier: "medium",
          direction: dir,
          directionTf: "H1",
          tradeTf: "M15",
          triggerTf: "M5",
          h1FlipBo: h1Flip,
          entryBo: m5Bo,
          entryTfCandles: candlesByTf.M5 ?? [],
          h1Breakouts: states.H1.breakouts,
          nowMs,
          hasVr: false,
          vrTf: null,
          vrNote: "Entry terus sebelum M5 VR terbentuk (akan diserahkan ke Low Risk jika VR muncul).",
          cfNote: `M5 BO ${dir} terus disahkan pada ${formatTimeShort(m5Bo.time)} MYT.`,
          sopSummary: `Medium Risk: H1 flip ${dir} \u2192 M15 BO \u2192 M5 BO terus (pra-VR). Zon min 20p, SL +30p, TP RR 1:1.`,
          chainLabel
        });
        if (built.setup) {
          validMedSetup = built.setup;
          break;
        }
        if (!lastReason && built.invalidReason) {
          lastReason = built.invalidReason;
        }
      }
      const latestDirect = directM5Bos[directM5Bos.length - 1];
      const reasonText = lastReason === "expired" ? `M5 BO terus (${formatTimeShort(latestDirect.time)} MYT) tamat tempoh 1 jam tanpa pullback.` : lastReason === "sl_broken" ? `Zon M5 BO terus (${formatTimeShort(latestDirect.time)} MYT) dibatalkan (body candle tutup lepas SL).` : lastReason === "tp_hit" ? `Zon M5 BO terus (${formatTimeShort(latestDirect.time)} MYT) sudah kena TP.` : "Menunggu M5 BO terus yang sah sebelum M5 VR terbentuk.";
      medResult = {
        tier: "medium",
        tierLabel: TIER_RULES.medium.tierLabel,
        subtitle: TIER_RULES.medium.subtitle,
        setup: validMedSetup,
        stage: validMedSetup ? validMedSetup.statusLabel : "Tunggu M5 BO terus baharu",
        chainLabel: validMedSetup ? validMedSetup.chainLabel : `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) \u2192 tunggu M5 BO baharu`,
        steps: [
          { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
          { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
          { label: `M5 BO ${dir} (pra-VR)`, done: Boolean(validMedSetup), time: latestDirect.time }
        ],
        reason: validMedSetup ? void 0 : reasonText
      };
    }
  }
  const m5AfterH1List = states.M5.breakouts.filter(
    (b) => b.direction === dir && isStrictlyAfterAnchor(b, h1Flip.closeTime)
  );
  const m5AfterH1 = m5AfterH1List.length > 0 ? m5AfterH1List[m5AfterH1List.length - 1] : void 0;
  const firstHighChain = m5AfterH1 ? findFirstHighRiskChain(
    m5AfterH1,
    dir,
    oppDir,
    instrument,
    h1Flip,
    states,
    candlesByTf.M1 ?? []
  ) : null;
  const m1VrList = m5AfterH1 ? states.M1.breakouts.filter(
    (b) => b.direction === oppDir && isStrictlyAfterAnchor(b, m5AfterH1.closeTime)
  ) : [];
  const m1Vr = firstHighChain ? firstHighChain.vr : m1VrList.length > 0 ? m1VrList[m1VrList.length - 1] : void 0;
  const m1CfCandidates = firstHighChain ? [firstHighChain.cf] : [];
  let highResult;
  if (!m5AfterH1) {
    highResult = {
      ...emptyHigh,
      stage: `Tunggu M5 BO ${dir}`,
      chainLabel: `${h1FlipLabel} \u2192 tunggu M5 BO ${dir} \u2192 M1 VR \u2192 M1 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: false },
        { label: `M1 VR (${oppDir})`, done: false },
        { label: `M1 CF (${dir})`, done: false }
      ],
      reason: `Menunggu M5 buat BO ${dir} selepas candle H1 tutup (${formatTimeShort(h1Flip.closeTime)} MYT).`
    };
  } else if (!m1Vr) {
    highResult = {
      ...emptyHigh,
      stage: `Tunggu M1 VR (${oppDir})`,
      chainLabel: `${h1FlipLabel} \u2192 M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)}) \u2192 tunggu M1 VR \u2192 M1 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: false },
        { label: `M1 CF (${dir})`, done: false }
      ],
      reason: `M5 sudah sah BO ${dir}. Menunggu BO lawan pertama (VR ${oppDir}) di M1.`
    };
  } else if (m1CfCandidates.length === 0) {
    highResult = {
      ...emptyHigh,
      stage: `Tunggu M1 CF (${dir})`,
      chainLabel: `${h1FlipLabel} \u2192 M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)}) \u2192 M1 VR (${formatTimeShort(m1Vr.time)}) \u2192 tunggu M1 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: true, time: m1Vr.time },
        { label: `M1 CF (${dir})`, done: false }
      ],
      reason: `M1 VR sudah lengkap. Menunggu M1 buat BO ${dir} (CF) untuk entry ketat.`
    };
  } else {
    let validHighSetup = null;
    let lastReason;
    for (let i = m1CfCandidates.length - 1; i >= 0; i--) {
      const m1Cf = m1CfCandidates[i];
      const chainLabel = `${h1FlipLabel} \u2192 M5 ${dir} (${formatTimeShort(m5AfterH1.time)}) \u2192 M1 VR (${formatTimeShort(m1Vr.time)}) \u2192 M1 CF (${formatTimeShort(m1Cf.time)})`;
      const built = buildValidatedSetup({
        instrument,
        tier: "high",
        direction: dir,
        directionTf: "H1",
        tradeTf: "M5",
        triggerTf: "M1",
        h1FlipBo: h1Flip,
        entryBo: m1Cf,
        entryTfCandles: candlesByTf.M1 ?? [],
        h1Breakouts: states.H1.breakouts,
        nowMs,
        hasVr: true,
        vrTf: "M1",
        vrNote: `M1 VR (${oppDir}) disahkan pada ${formatTimeShort(m1Vr.time)} MYT.`,
        cfNote: `M1 CF (${dir}) disahkan pada ${formatTimeShort(m1Cf.time)} MYT.`,
        sopSummary: `High Risk (Entry Awal M1): H1 flip ${dir} \u2192 M5 BO \u2192 M1 VR \u2192 M1 CF. Zon min 10p, SL +15p, TP RR 1:1.`,
        chainLabel
      });
      if (built.setup) {
        validHighSetup = built.setup;
        break;
      }
      if (!lastReason && built.invalidReason) {
        lastReason = built.invalidReason;
      }
    }
    const latestM1Cf = m1CfCandidates[m1CfCandidates.length - 1];
    const reasonText = lastReason === "expired" ? `M1 CF (${formatTimeShort(latestM1Cf.time)} MYT) tamat tempoh 1 jam tanpa pullback.` : lastReason === "sl_broken" ? `Zon M1 CF (${formatTimeShort(latestM1Cf.time)} MYT) dibatalkan (body candle tutup lepas SL).` : lastReason === "tp_hit" ? `Zon M1 CF (${formatTimeShort(latestM1Cf.time)} MYT) sudah mencapai sasaran TP.` : "Menunggu M1 CF baharu yang sah (TP tidak berada di dalam zon).";
    highResult = {
      tier: "high",
      tierLabel: TIER_RULES.high.tierLabel,
      subtitle: TIER_RULES.high.subtitle,
      setup: validHighSetup,
      stage: validHighSetup ? validHighSetup.statusLabel : "Tunggu M1 CF baharu",
      chainLabel: validHighSetup ? validHighSetup.chainLabel : `${h1FlipLabel} \u2192 M5 ${dir} (${formatTimeShort(m5AfterH1.time)}) \u2192 M1 VR (${formatTimeShort(m1Vr.time)}) \u2192 tunggu M1 CF baharu`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: true, time: m1Vr.time },
        { label: `M1 CF (${dir})`, done: Boolean(validHighSetup), time: latestM1Cf.time }
      ],
      reason: validHighSetup ? void 0 : reasonText
    };
  }
  if (m5AfterH1 && firstHighChain && !highResult.setup) {
    const usedCf = firstHighChain.cf;
    highResult = {
      tier: "high",
      tierLabel: TIER_RULES.high.tierLabel,
      subtitle: TIER_RULES.high.subtitle,
      setup: null,
      stage: `M5 BO sudah diguna \u2014 tunggu M5 BO ${dir} baru`,
      chainLabel: `${h1FlipLabel} \u2192 M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)}) sudah diguna (M1 VR ${formatTimeShort(firstHighChain.vr.time)} \u2192 M1 CF ${formatTimeShort(usedCf.time)}) \u2192 tunggu M5 BO ${dir} baru`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir} (sudah diguna)`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: true, time: firstHighChain.vr.time },
        { label: `M1 CF (${dir})`, done: true, time: usedCf.time }
      ],
      reason: `M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)} MYT) sudah digunakan sekali untuk setup High Risk. M1 CF/VR seterusnya di bawah M5 BO yang sama tidak dikira. Menunggu M5 BO ${dir} baharu.`
    };
  }
  return {
    states,
    h1Segments,
    h1Anchor,
    tiers: {
      low: lowResult,
      medium: medResult,
      high: highResult
    },
    setups: {
      low: lowResult.setup,
      medium: medResult.setup,
      high: highResult.setup
    },
    candleCueDaily: states.D1.direction,
    candleCueHourly: states.H1.direction
  };
}
function evaluateSetupCandlesOutcome(setup, candles, options) {
  let entered = setup.enteredZone;
  const tfMs = TF_TO_MS[setup.triggerTf];
  const maxTimeMs = options?.maxTimeMs ?? Number.POSITIVE_INFINITY;
  const expiresAtMs = options?.expiresAtMs ?? Number.POSITIVE_INFINITY;
  for (const c of candles) {
    if (c.time < setup.entryBoCloseTime) continue;
    if (c.time >= maxTimeMs) break;
    if (!entered && c.time > expiresAtMs) break;
    if (!entered) {
      if (setup.direction === "SELL" && c.high >= setup.zoneBottom) {
        entered = true;
      } else if (setup.direction === "BUY" && c.low <= setup.zoneTop) {
        entered = true;
      }
    }
    if (entered || setup.riskTier === "high") {
      const outcome = evaluateSetupOutcome(setup, c);
      if (outcome) {
        return {
          outcome,
          closedAt: c.complete ? c.time + tfMs : c.time,
          straightToTp: outcome === "TP" && !entered
        };
      }
    }
  }
  return null;
}
function reconcileTrackedSetups(previousTracked, candidates, latestCandleByTf, nowMs = Date.now(), resolvedIds = /* @__PURE__ */ new Set(), emitNewAlerts = true, candlesByTf) {
  const tiers = ["low", "medium", "high"];
  const nextTracked = {};
  const resolved = [];
  const newlyActivated = [];
  for (const tier of tiers) {
    const prev = previousTracked?.[tier];
    const cand = candidates[tier];
    if (prev && !resolvedIds.has(prev.id)) {
      const tfCandles = candlesByTf?.[prev.triggerTf];
      let outcome = null;
      let closedAt = nowMs;
      let straightToTp = false;
      if (tfCandles && tfCandles.length > 0) {
        const evalRes = evaluateSetupCandlesOutcome(prev, tfCandles, {
          expiresAtMs: prev.expiresAt
        });
        if (evalRes) {
          outcome = evalRes.outcome;
          closedAt = Math.min(nowMs, evalRes.closedAt);
          straightToTp = evalRes.straightToTp;
        }
      } else {
        const candle = latestCandleByTf[prev.triggerTf] ?? latestCandleByTf.M5 ?? null;
        if (candle && (prev.enteredZone || prev.riskTier === "high")) {
          outcome = evaluateSetupOutcome(prev, candle);
          straightToTp = outcome === "TP" && !prev.enteredZone;
        }
      }
      if (outcome) {
        resolvedIds.add(prev.id);
        const pips = outcome === "TP" ? prev.tpPips : -prev.slPips;
        resolved.push({
          id: `res-${prev.id}`,
          instrument: prev.instrument,
          symbol: prev.symbol,
          riskTier: prev.riskTier,
          direction: prev.direction,
          directionTf: prev.directionTf,
          tradeTf: prev.triggerTf,
          entryPrice: prev.entryPrice,
          zoneTop: prev.zoneTop,
          zoneBottom: prev.zoneBottom,
          tpPrice: prev.tpPrice,
          slPrice: prev.slPrice,
          outcome,
          pips,
          openedAt: prev.createdAt,
          closedAt,
          note: straightToTp ? `${prev.tierLabel} \xB7 Terus ke TP \xB7 ${prev.chainLabel}` : `${prev.tierLabel} \xB7 ${prev.chainLabel}`
        });
      }
    }
    if (cand && !resolvedIds.has(cand.id)) {
      if (!prev || prev.id !== cand.id) {
        nextTracked[tier] = cand;
        if (emitNewAlerts) {
          newlyActivated.push(cand);
        }
      } else {
        nextTracked[tier] = {
          ...prev,
          enteredZone: prev.enteredZone || cand.enteredZone,
          status: prev.enteredZone || cand.enteredZone ? "AKTIF" : "SEDIA",
          statusLabel: prev.enteredZone || cand.enteredZone ? "Dalam Zon (Entry Aktif)" : "Tunggu Pullback Ke Zon",
          zoneActionLabel: prev.enteredZone || cand.enteredZone ? "Harga sudah masuk zon" : `Tamat ${formatTimeShort(prev.expiresAt)} MYT`
        };
      }
    }
  }
  return { nextTracked, resolved, newlyActivated };
}
function evaluateSetupOutcome(setup, candle) {
  if (setup.direction === "BUY") {
    if (candle.low <= setup.slPrice) return "SL";
    if (candle.high >= setup.tpPrice) return "TP";
  } else {
    if (candle.high >= setup.slPrice) return "SL";
    if (candle.low <= setup.tpPrice) return "TP";
  }
  return null;
}
function summarizePeriod(entries) {
  const tiers = ["low", "medium", "high"];
  const byTier = {};
  for (const t of tiers) {
    const sub = entries.filter((e) => e.riskTier === t);
    const wins2 = sub.filter((e) => e.outcome === "TP").length;
    const losses2 = sub.filter((e) => e.outcome === "SL").length;
    const total2 = wins2 + losses2;
    byTier[t] = {
      tier: t,
      wins: wins2,
      losses: losses2,
      total: total2,
      winrate: total2 > 0 ? Math.round(wins2 / total2 * 1e3) / 10 : 0,
      netPips: Math.round(sub.reduce((acc, e) => acc + e.pips, 0) * 10) / 10
    };
  }
  const wins = entries.filter((e) => e.outcome === "TP").length;
  const losses = entries.filter((e) => e.outcome === "SL").length;
  const total = wins + losses;
  const goldEntries = entries.filter((e) => e.instrument === "XAU_USD");
  const goldWins = goldEntries.filter((e) => e.outcome === "TP").length;
  const goldWinrate = goldEntries.length > 0 ? Math.round(goldWins / goldEntries.length * 1e3) / 10 : 0;
  const wtiEntries = entries.filter((e) => e.instrument === "WTICO_USD");
  const wtiWins = wtiEntries.filter((e) => e.outcome === "TP").length;
  const wtiWinrate = wtiEntries.length > 0 ? Math.round(wtiWins / wtiEntries.length * 1e3) / 10 : 0;
  return {
    wins,
    losses,
    total,
    winrate: total > 0 ? Math.round(wins / total * 1e3) / 10 : 0,
    netPips: Math.round(entries.reduce((acc, e) => acc + e.pips, 0) * 10) / 10,
    goldWinrate,
    wtiWinrate,
    byTier
  };
}
function collectResolvedHistoryFromCandles(candlesByTf, instrument, nowMs = Date.now()) {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const states = {
    M1: analyzeTimeframe(candlesByTf.M1 ?? [], instrument, "M1"),
    M5: analyzeTimeframe(candlesByTf.M5 ?? [], instrument, "M5"),
    M15: analyzeTimeframe(candlesByTf.M15 ?? [], instrument, "M15"),
    M30: analyzeTimeframe(candlesByTf.M30 ?? [], instrument, "M30"),
    H1: analyzeTimeframe(candlesByTf.H1 ?? [], instrument, "H1"),
    H4: analyzeTimeframe(candlesByTf.H4 ?? [], instrument, "H4"),
    D1: analyzeTimeframe(candlesByTf.D1 ?? [], instrument, "D1")
  };
  const h1Segments = getH1DirectionSegments(states.H1);
  if (h1Segments.length === 0) return [];
  const resolved = [];
  const seenIds = /* @__PURE__ */ new Set();
  const lastClosedByTier = { low: 0, medium: 0, high: 0 };
  const recordCandidate = (params) => {
    const { tier, direction, triggerTf, entryBo, triggerCandles, nextH1FlipTime, chainLabel } = params;
    if (entryBo.time < lastClosedByTier[tier]) return;
    if (entryBo.closeTime > nowMs) return;
    const id = `res-${instrument}-${tier}-${direction}-${entryBo.time}`;
    if (seenIds.has(id)) return;
    const levels = computeZoneAndLevels(entryBo, direction, tier, instrument);
    if (!levels) return;
    const evalRes = evaluateSetupCandlesOutcome(
      {
        direction,
        riskTier: tier,
        zoneTop: levels.zoneTop,
        zoneBottom: levels.zoneBottom,
        tpPrice: levels.tpPrice,
        slPrice: levels.slPrice,
        entryBoCloseTime: entryBo.closeTime,
        enteredZone: false,
        triggerTf
      },
      triggerCandles,
      {
        maxTimeMs: Math.min(nextH1FlipTime, nowMs + 1),
        expiresAtMs: entryBo.closeTime + SETUP_EXPIRY_MS
      }
    );
    if (!evalRes) return;
    seenIds.add(id);
    const closedAt = Math.min(nowMs, evalRes.closedAt);
    lastClosedByTier[tier] = closedAt;
    const rule = TIER_RULES[tier];
    resolved.push({
      id,
      instrument,
      symbol: cfg.symbol,
      riskTier: tier,
      direction,
      directionTf: "H1",
      tradeTf: triggerTf,
      entryPrice: levels.entryPrice,
      zoneTop: levels.zoneTop,
      zoneBottom: levels.zoneBottom,
      tpPrice: levels.tpPrice,
      slPrice: levels.slPrice,
      outcome: evalRes.outcome,
      pips: evalRes.outcome === "TP" ? levels.tpPips : -levels.slPips,
      openedAt: entryBo.closeTime,
      closedAt,
      note: evalRes.straightToTp ? `${rule.tierLabel} \xB7 Terus ke TP \xB7 ${chainLabel}` : `${rule.tierLabel} \xB7 ${chainLabel}`
    });
  };
  for (let segIdx = 0; segIdx < h1Segments.length; segIdx++) {
    const seg = h1Segments[segIdx];
    const h1Flip = seg.flipBo;
    const dir = seg.direction;
    const oppDir = dir === "BUY" ? "SELL" : "BUY";
    const nextH1FlipTime = segIdx + 1 < h1Segments.length ? h1Segments[segIdx + 1].flipBo.time : Number.POSITIVE_INFINITY;
    const h1FlipLabel = `H1 flip ${dir} (${formatTimeShort(h1Flip.time)})`;
    const m15Bos = states.M15.breakouts.filter(
      (b) => b.direction === dir && isStrictlyAfterAnchor(b, h1Flip.closeTime) && b.time < nextH1FlipTime
    );
    for (let i = 0; i < m15Bos.length; i++) {
      const m15Bo = m15Bos[i];
      const nextM15Time = i + 1 < m15Bos.length ? m15Bos[i + 1].time : nextH1FlipTime;
      const m5Vrs = states.M5.breakouts.filter(
        (b) => b.direction === oppDir && isStrictlyAfterAnchor(b, m15Bo.closeTime) && b.time < nextM15Time
      );
      const firstM5Vr = m5Vrs[0];
      const medUpper = firstM5Vr ? firstM5Vr.time : nextM15Time;
      const directM5Bos = states.M5.breakouts.filter(
        (b) => b.direction === dir && isStrictlyAfterAnchor(b, m15Bo.closeTime) && b.time < medUpper
      );
      for (const m5Bo of directM5Bos) {
        recordCandidate({
          tier: "medium",
          direction: dir,
          tradeTf: "M15",
          triggerTf: "M5",
          entryBo: m5Bo,
          triggerCandles: candlesByTf.M5 ?? [],
          nextH1FlipTime,
          chainLabel: `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15Bo.time)}) \u2192 M5 BO terus (${formatTimeShort(m5Bo.time)})`
        });
      }
      for (let v = 0; v < m5Vrs.length; v++) {
        const vr = m5Vrs[v];
        const nextVrTime = v + 1 < m5Vrs.length ? m5Vrs[v + 1].time : nextM15Time;
        const m5Cfs = states.M5.breakouts.filter(
          (b) => b.direction === dir && isStrictlyAfterAnchor(b, vr.closeTime) && b.time < nextVrTime
        );
        for (const cf of m5Cfs) {
          recordCandidate({
            tier: "low",
            direction: dir,
            tradeTf: "M15",
            triggerTf: "M5",
            entryBo: cf,
            triggerCandles: candlesByTf.M5 ?? [],
            nextH1FlipTime,
            chainLabel: `${h1FlipLabel} \u2192 M15 ${dir} (${formatTimeShort(m15Bo.time)}) \u2192 M5 VR (${formatTimeShort(vr.time)}) \u2192 M5 CF (${formatTimeShort(cf.time)})`
          });
        }
      }
    }
    const m5Bos = states.M5.breakouts.filter(
      (b) => b.direction === dir && isStrictlyAfterAnchor(b, h1Flip.closeTime) && b.time < nextH1FlipTime
    );
    for (let i = 0; i < m5Bos.length; i++) {
      const m5Bo = m5Bos[i];
      const nextM5Time = i + 1 < m5Bos.length ? m5Bos[i + 1].time : nextH1FlipTime;
      const chain = findFirstHighRiskChain(
        m5Bo,
        dir,
        oppDir,
        instrument,
        h1Flip,
        states,
        candlesByTf.M1 ?? [],
        nextM5Time
      );
      if (!chain) continue;
      recordCandidate({
        tier: "high",
        direction: dir,
        tradeTf: "M5",
        triggerTf: "M1",
        entryBo: chain.cf,
        triggerCandles: candlesByTf.M1 ?? [],
        nextH1FlipTime,
        chainLabel: `${h1FlipLabel} \u2192 M5 ${dir} (${formatTimeShort(m5Bo.time)}) \u2192 M1 VR (${formatTimeShort(chain.vr.time)}) \u2192 M1 CF (${formatTimeShort(chain.cf.time)})`
      });
    }
  }
  return resolved.sort((a, b) => b.closedAt - a.closedAt);
}
function mergeHistoryEntries(...lists) {
  const byId = /* @__PURE__ */ new Map();
  for (const list of lists) {
    for (const entry of list) {
      if (!byId.has(entry.id)) {
        byId.set(entry.id, entry);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.closedAt - a.closedAt);
}
function computeWinrate(history, nowMs) {
  const nowMyt = new Date(nowMs + MYT_OFFSET_MS);
  const year = nowMyt.getUTCFullYear();
  const month = nowMyt.getUTCMonth();
  const day = nowMyt.getUTCDate();
  const dailyEntries = history.filter((e) => {
    const d = new Date(e.closedAt + MYT_OFFSET_MS);
    return d.getUTCFullYear() === year && d.getUTCMonth() === month && d.getUTCDate() === day;
  });
  const monthlyEntries = history.filter((e) => {
    const d = new Date(e.closedAt + MYT_OFFSET_MS);
    return d.getUTCFullYear() === year && d.getUTCMonth() === month;
  });
  return {
    daily: summarizePeriod(dailyEntries),
    monthly: summarizePeriod(monthlyEntries)
  };
}
function formatPrice(price, instrument) {
  const decimals = INSTRUMENT_CONFIG[instrument].decimals;
  return price.toFixed(decimals);
}
function formatTimeShort(ms) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date(ms));
}

// src/lib/telegramOutcomes.ts
function telegramOutcomeId(entry) {
  return `outcome:${entry.id}:${entry.outcome}`;
}
var OUTCOME_MAX_NOTIFY_AGE_MS = 60 * 6e4;
function decideOutcomeNotification(entry, opts) {
  if (entry.outcome !== "TP" && entry.outcome !== "SL") return "skip";
  if (opts.alreadySent) return "skip";
  if (entry.closedAt <= opts.bootMs) return "seed";
  if (opts.nowMs - entry.closedAt > (opts.maxAgeMs ?? OUTCOME_MAX_NOTIFY_AGE_MS)) return "seed";
  if (!opts.tierEnabled) return "seed";
  return "notify";
}
function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
var TIER_LABELS = {
  low: "Low Risk",
  medium: "Medium Risk",
  high: "High Risk"
};
function buildTelegramOutcomeMessage(entry) {
  const e = escapeHtml;
  const instrumentLabel = entry.instrument === "XAU_USD" ? "XAU/USD" : "WTI";
  const isTp = entry.outcome === "TP";
  const straight = /Terus ke TP/.test(entry.note ?? "");
  const pips = Math.abs(entry.pips);
  const signed = `${entry.pips >= 0 ? "+" : "-"}${pips}p`;
  const dirEmoji = entry.direction === "BUY" ? "\u{1F7E2}" : "\u{1F534}";
  const lines = [
    isTp ? `\u2705 <b>Setup KENA TP \xB7 Bonker Live</b>` : `\u274C <b>Setup KENA SL \xB7 Bonker Live</b>`,
    ``,
    `<b>Keputusan:</b> ${isTp ? `Sudah kena TP \u2705 (${signed})${straight ? " \xB7 Terus ke TP tanpa pullback" : ""}` : `Kena SL \u274C (${signed}) \xB7 tidak kena TP`}`,
    `<b>Instrumen:</b> ${e(instrumentLabel)}`,
    `<b>Arah:</b> ${dirEmoji} ${e(entry.direction)}`,
    `<b>Tahap Risiko:</b> ${e(TIER_LABELS[entry.riskTier] ?? entry.riskTier)}`,
    ``,
    `<b>Zon Entry:</b> ${e(formatPrice(entry.zoneBottom, entry.instrument))} \u2013 ${e(formatPrice(entry.zoneTop, entry.instrument))}`,
    `<b>Entry:</b> ${e(formatPrice(entry.entryPrice, entry.instrument))}`,
    `<b>TP:</b> ${e(formatPrice(entry.tpPrice, entry.instrument))}`,
    `<b>SL:</b> ${e(formatPrice(entry.slPrice, entry.instrument))}`,
    `<b>R:R:</b> 1 : 1`,
    `<b>Hasil:</b> ${signed}`,
    ``,
    `<b>Masa setup:</b> ${formatTimeShort(entry.openedAt)} MYT`,
    `<b>Masa ${isTp ? "TP" : "SL"}:</b> ${formatTimeShort(entry.closedAt)} MYT`
  ];
  if (entry.note) lines.push(`<b>Rantaian:</b> ${e(entry.note)}`);
  return lines.join("\n");
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var ALLOWED_INSTRUMENTS = /* @__PURE__ */ new Set(["XAU_USD", "WTICO_USD"]);
var ALLOWED_TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"];
var TF_TO_MS2 = {
  M1: 6e4,
  M5: 5 * 6e4,
  M15: 15 * 6e4,
  M30: 30 * 6e4,
  H1: 60 * 6e4,
  H4: 4 * 60 * 6e4,
  D1: 24 * 60 * 6e4
};
var TF_TO_TV_RES = {
  M1: "1",
  M5: "5",
  M15: "15",
  M30: "30",
  H1: "60",
  H4: "240",
  D1: "D"
};
var TV_RES_TO_TF = {
  "1": "M1",
  "5": "M5",
  "15": "M15",
  "30": "M30",
  "60": "H1",
  "240": "H4",
  D: "D1"
};
var INSTRUMENT_TO_TV_SYMBOL = {
  XAU_USD: "OANDA:XAUUSD",
  WTICO_USD: "OANDA:WTICOUSD"
};
var OANDA_API_KEY = (process.env.OANDA_API_KEY ?? "").trim();
var OANDA_ENV = (process.env.OANDA_ENVIRONMENT ?? "practice").trim().toLowerCase() === "live" ? "live" : "practice";
var OANDA_BASE_URL = OANDA_ENV === "live" ? "https://api-fxtrade.oanda.com" : "https://api-fxpractice.oanda.com";
var HAS_OANDA_KEY = OANDA_API_KEY.length > 10;
var tvFeeds = {
  XAU_USD: createTvFeedState("XAU_USD"),
  WTICO_USD: createTvFeedState("WTICO_USD")
};
function createTvFeedState(instrument) {
  return {
    instrument,
    tvSymbol: INSTRUMENT_TO_TV_SYMBOL[instrument],
    candlesByTf: {},
    bid: null,
    ask: null,
    lastPrice: null,
    changePct: null,
    updatedAt: 0,
    connected: false,
    lastError: null,
    ws: null,
    reconnectTimer: null,
    reconnectAttempts: 0,
    sidToTf: /* @__PURE__ */ new Map()
  };
}
function parseTvFrames(raw) {
  const frames = [];
  let i = 0;
  while (i < raw.length) {
    if (raw.slice(i, i + 3) !== "~m~") break;
    const lenEnd = raw.indexOf("~m~", i + 3);
    if (lenEnd === -1) break;
    const length = Number.parseInt(raw.slice(i + 3, lenEnd), 10);
    if (!Number.isFinite(length) || length < 0) break;
    const start = lenEnd + 3;
    frames.push(raw.slice(start, start + length));
    i = start + length;
  }
  return frames;
}
function sendTvPacket(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  const serialized = JSON.stringify(payload);
  ws.send(`~m~${serialized.length}~m~${serialized}`);
}
function mergeTvBars(existing, incoming) {
  const byTime = /* @__PURE__ */ new Map();
  for (const c of existing) {
    byTime.set(c.time, c);
  }
  for (const item of incoming) {
    const v = item.v;
    if (!Array.isArray(v) || v.length < 5) continue;
    const tsMs = Number(v[0]) * 1e3;
    const open = roundTo(Number(v[1]), 2);
    const high = roundTo(Number(v[2]), 2);
    const low = roundTo(Number(v[3]), 2);
    const close = roundTo(Number(v[4]), 2);
    const volume = Number(v[5] ?? 0);
    if (!Number.isFinite(tsMs) || !Number.isFinite(close)) continue;
    byTime.set(tsMs, {
      time: tsMs,
      open,
      high,
      low,
      close,
      volume,
      complete: true
    });
  }
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const trimmed = sorted.length > 350 ? sorted.slice(-350) : sorted;
  for (let i = 0; i < trimmed.length; i++) {
    trimmed[i].complete = i < trimmed.length - 1;
  }
  return trimmed;
}
function applyLiveQuoteToCandles(state, price) {
  const rounded = roundTo(price, 2);
  for (const tf of ALLOWED_TIMEFRAMES) {
    const arr = state.candlesByTf[tf];
    if (!arr || arr.length === 0) continue;
    const latest = arr[arr.length - 1];
    latest.close = rounded;
    if (rounded > latest.high) latest.high = rounded;
    if (rounded < latest.low) latest.low = rounded;
  }
}
function connectTvFeed(instrument) {
  if (HAS_OANDA_KEY) return;
  const state = tvFeeds[instrument];
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  try {
    const wsOptions = { headers: { Origin: "https://www.tradingview.com" } };
    const ws = new WebSocket(
      "wss://data.tradingview.com/socket.io/websocket?from=chart%2F",
      wsOptions
    );
    state.ws = ws;
    state.sidToTf.clear();
    ws.onopen = () => {
      state.connected = true;
      state.lastError = null;
      state.reconnectAttempts = 0;
      sendTvPacket(ws, { m: "set_auth_token", p: ["unauthorized_user_token"] });
      const qSession = `qs_${instrument}_${Math.random().toString(36).slice(2, 8)}`;
      sendTvPacket(ws, { m: "quote_create_session", p: [qSession] });
      sendTvPacket(ws, {
        m: "quote_set_fields",
        p: [qSession, "lp", "bid", "ask", "chp", "open_price", "high_price", "low_price"]
      });
      sendTvPacket(ws, { m: "quote_add_symbols", p: [qSession, state.tvSymbol] });
      ALLOWED_TIMEFRAMES.forEach((tf, idx) => {
        const res = TF_TO_TV_RES[tf];
        const sid = `cs_${idx}_${Math.random().toString(36).slice(2, 7)}`;
        state.sidToTf.set(sid, tf);
        sendTvPacket(ws, { m: "chart_create_session", p: [sid, ""] });
        sendTvPacket(ws, {
          m: "resolve_symbol",
          p: [
            sid,
            "sds_sym_1",
            `=${JSON.stringify({ symbol: state.tvSymbol, adjustment: "splits", session: "regular" })}`
          ]
        });
        sendTvPacket(ws, { m: "create_series", p: [sid, `sds_${res}`, `s_${res}`, "sds_sym_1", res, 320, ""] });
      });
      console.log(`[TradingView Live] Bersambung ke ${state.tvSymbol}`);
    };
    ws.onmessage = (ev) => {
      const raw = String(ev.data ?? "");
      const frames = parseTvFrames(raw);
      for (const frame of frames) {
        if (frame.startsWith("~h~")) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(`~m~${frame.length}~m~${frame}`);
          }
          continue;
        }
        try {
          const msg = JSON.parse(frame);
          if ((msg.m === "timescale_update" || msg.m === "du") && Array.isArray(msg.p) && msg.p[1]) {
            const payload = msg.p[1];
            for (const [key, seriesObj] of Object.entries(payload)) {
              if (!key.startsWith("sds_") || !Array.isArray(seriesObj?.s) || seriesObj.s.length === 0) {
                continue;
              }
              const res = key.replace("sds_", "");
              const tf = TV_RES_TO_TF[res];
              if (!tf) continue;
              const prev = state.candlesByTf[tf] ?? [];
              const merged = mergeTvBars(prev, seriesObj.s);
              state.candlesByTf[tf] = merged;
              state.updatedAt = Date.now();
              if (tf === "M1" || tf === "M15") {
                const latestClose = merged[merged.length - 1]?.close;
                if (typeof latestClose === "number" && Number.isFinite(latestClose)) {
                  state.lastPrice = latestClose;
                }
              }
            }
          } else if (msg.m === "qsd" && Array.isArray(msg.p) && msg.p[1]) {
            const q = msg.p[1];
            if (q.s === "ok" && q.v) {
              if (typeof q.v.lp === "number" && Number.isFinite(q.v.lp)) {
                state.lastPrice = roundTo(q.v.lp, 2);
                applyLiveQuoteToCandles(state, q.v.lp);
              }
              if (typeof q.v.bid === "number" && Number.isFinite(q.v.bid)) {
                state.bid = roundTo(q.v.bid, 2);
              }
              if (typeof q.v.ask === "number" && Number.isFinite(q.v.ask)) {
                state.ask = roundTo(q.v.ask, 2);
              }
              if (typeof q.v.chp === "number" && Number.isFinite(q.v.chp)) {
                state.changePct = roundTo(q.v.chp, 2);
              }
              state.updatedAt = Date.now();
            }
          }
        } catch {
        }
      }
    };
    const scheduleReconnect = (reason) => {
      state.connected = false;
      state.lastError = reason;
      state.ws = null;
      if (state.reconnectTimer) return;
      const delay = Math.min(15e3, 1500 * Math.pow(1.6, state.reconnectAttempts));
      state.reconnectAttempts++;
      state.reconnectTimer = setTimeout(() => {
        state.reconnectTimer = null;
        connectTvFeed(instrument);
      }, delay);
    };
    ws.onclose = () => {
      scheduleReconnect("Sambungan TradingView terputus");
    };
    ws.onerror = () => {
      scheduleReconnect("Ralat sambungan TradingView");
      try {
        ws.close();
      } catch {
      }
    };
  } catch (err) {
    state.connected = false;
    state.lastError = err.message;
  }
}
function getTvFeedPayload(instrument) {
  const state = tvFeeds[instrument];
  const readyCount = ALLOWED_TIMEFRAMES.filter(
    (tf) => (state.candlesByTf[tf]?.length ?? 0) >= 20
  ).length;
  if (readyCount < ALLOWED_TIMEFRAMES.length) {
    return null;
  }
  const candlesByTf = {};
  for (const tf of ALLOWED_TIMEFRAMES) {
    candlesByTf[tf] = state.candlesByTf[tf] ?? [];
  }
  const spread = instrument === "XAU_USD" ? 0.2 : 0.03;
  const m1 = candlesByTf.M1;
  const m15 = candlesByTf.M15;
  const d1 = candlesByTf.D1;
  const last = state.lastPrice ?? m1[m1.length - 1]?.close ?? m15[m15.length - 1]?.close ?? 0;
  const dayOpen = d1[d1.length - 1]?.open ?? last;
  const changePct = state.changePct ?? (dayOpen > 0 ? Math.round((last - dayOpen) / dayOpen * 1e4) / 100 : 0);
  return {
    instrument,
    mode: "tradingview_oanda",
    environment: "tradingview",
    bid: state.bid ?? roundTo(last - spread / 2, 2),
    ask: state.ask ?? roundTo(last + spread / 2, 2),
    changePct,
    updatedAt: state.updatedAt || Date.now(),
    candlesByTf
  };
}
async function waitForTvFeedReady(instrument, timeoutMs = 2500) {
  const immediate = getTvFeedPayload(instrument);
  if (immediate) return immediate;
  connectTvFeed(instrument);
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 80));
    const ready = getTvFeedPayload(instrument);
    if (ready) return ready;
  }
  return null;
}
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function roundTo(val, decimals) {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}
var simStores = {
  XAU_USD: buildInitialSimStore("XAU_USD", 3620, 2.2, 20261221),
  WTICO_USD: buildInitialSimStore("WTICO_USD", 81.5, 0.14, 90261221)
};
function generateWaveCandles(instrument, tf, count, targetLastClose, volatility, seedOffset) {
  const rng = createRng(seedOffset);
  const tfMs = TF_TO_MS2[tf];
  const now = Date.now();
  const latestOpenTime = Math.floor(now / tfMs) * tfMs;
  const rawCloses = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const wave1 = Math.sin(t * Math.PI * 6) * volatility * 4.2;
    const wave2 = Math.cos(t * Math.PI * 13.5) * volatility * 1.65;
    const noise = (rng() - 0.5) * volatility * 0.9;
    let tailShape = 0;
    if (t > 0.72) {
      const u = (t - 0.72) / 0.28;
      if (instrument === "XAU_USD") {
        if (u < 0.28) tailShape = Math.sin(u / 0.28 * Math.PI * 0.5) * volatility * 3.8;
        else if (u < 0.55) tailShape = volatility * 3.8 - (u - 0.28) / 0.27 * volatility * 5.8;
        else if (u < 0.8) tailShape = -volatility * 2 + (u - 0.55) / 0.25 * volatility * 2.3;
        else tailShape = volatility * 0.3 - (u - 0.8) / 0.2 * volatility * 1.3;
      } else {
        if (u < 0.28) tailShape = -Math.sin(u / 0.28 * Math.PI * 0.5) * volatility * 3.6;
        else if (u < 0.55) tailShape = -volatility * 3.6 + (u - 0.28) / 0.27 * volatility * 5.6;
        else if (u < 0.8) tailShape = volatility * 2 - (u - 0.55) / 0.25 * volatility * 2.2;
        else tailShape = -volatility * 0.2 + (u - 0.8) / 0.2 * volatility * 1.1;
      }
      rawCloses.push(tailShape + noise * 0.45);
    } else {
      rawCloses.push(wave1 + wave2 + noise * 0.55);
    }
  }
  const finalRaw = rawCloses[rawCloses.length - 1];
  const shift = targetLastClose - finalRaw;
  const candles = [];
  for (let i = 0; i < count; i++) {
    const time = latestOpenTime - (count - 1 - i) * tfMs;
    const close = roundTo(rawCloses[i] + shift, 2);
    const open = i === 0 ? roundTo(close + (rng() - 0.5) * volatility * 0.6, 2) : candles[i - 1].close;
    const bodyTop = Math.max(open, close);
    const bodyBot = Math.min(open, close);
    const wickUp = Math.abs(rng() * volatility * 0.65);
    const wickDn = Math.abs(rng() * volatility * 0.65);
    candles.push({
      time,
      open,
      high: roundTo(bodyTop + wickUp, 2),
      low: roundTo(bodyBot - wickDn, 2),
      close,
      volume: Math.floor(80 + rng() * 240),
      complete: i < count - 1
    });
  }
  return candles;
}
function buildInitialSimStore(instrument, basePrice, baseVol, seedBase) {
  const candlesByTf = {};
  const volMult = {
    M1: 0.25,
    M5: 0.45,
    M15: 0.75,
    M30: 1,
    H1: 1.45,
    H4: 2.3,
    D1: 3.8
  };
  ALLOWED_TIMEFRAMES.forEach((tf, idx) => {
    candlesByTf[tf] = generateWaveCandles(
      instrument,
      tf,
      320,
      basePrice,
      baseVol * volMult[tf],
      seedBase + idx * 97
    );
  });
  return {
    candlesByTf,
    baseOpen: candlesByTf.D1[candlesByTf.D1.length - 1].open,
    lastTickAt: Date.now()
  };
}
function advanceSimTick(instrument) {
  const store = simStores[instrument];
  const now = Date.now();
  if (now - store.lastTickAt < 1200) return;
  store.lastTickAt = now;
  const stepVol = instrument === "XAU_USD" ? 0.55 : 0.03;
  const lastPrice = store.candlesByTf.M15[store.candlesByTf.M15.length - 1].close;
  const anchor = instrument === "XAU_USD" ? 3620 : 81.5;
  const delta = (Math.random() - 0.5) * stepVol * 2 + (anchor - lastPrice) * 0.015;
  const nextClose = roundTo(lastPrice + delta, 2);
  for (const tf of ALLOWED_TIMEFRAMES) {
    const arr = store.candlesByTf[tf];
    const tfMs = TF_TO_MS2[tf];
    const bucket = Math.floor(now / tfMs) * tfMs;
    const latest = arr[arr.length - 1];
    if (bucket > latest.time) {
      latest.complete = true;
      arr.push({
        time: bucket,
        open: latest.close,
        high: roundTo(Math.max(latest.close, nextClose), 2),
        low: roundTo(Math.min(latest.close, nextClose), 2),
        close: nextClose,
        volume: Math.floor(30 + Math.random() * 50),
        complete: false
      });
      if (arr.length > 350) arr.shift();
    } else {
      latest.close = nextClose;
      latest.high = roundTo(Math.max(latest.high, nextClose), 2);
      latest.low = roundTo(Math.min(latest.low, nextClose), 2);
      latest.volume += Math.floor(1 + Math.random() * 4);
    }
  }
}
async function fetchOandaCandles(instrument, timeframe, count) {
  const url = new URL(`/v3/instruments/${encodeURIComponent(instrument)}/candles`, OANDA_BASE_URL);
  url.searchParams.set("granularity", timeframe === "D1" ? "D" : timeframe);
  url.searchParams.set("count", String(count));
  url.searchParams.set("price", "M");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7e3);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${OANDA_API_KEY}`,
        "Content-Type": "application/json"
      },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`OANDA HTTP ${response.status}`);
    }
    const data = await response.json();
    const items = data.candles ?? [];
    return items.filter((item) => item.mid).map((item) => ({
      time: new Date(item.time).getTime(),
      open: Number(item.mid.o),
      high: Number(item.mid.h),
      low: Number(item.mid.l),
      close: Number(item.mid.c),
      volume: Number(item.volume ?? 0),
      complete: Boolean(item.complete)
    }));
  } finally {
    clearTimeout(timer);
  }
}
function parseInstrument(raw) {
  if (typeof raw !== "string") return null;
  const upper = raw.toUpperCase();
  return ALLOWED_INSTRUMENTS.has(upper) ? upper : null;
}
function parseTimeframe(raw) {
  if (typeof raw !== "string") return null;
  const upper = raw.toUpperCase();
  return ALLOWED_TIMEFRAMES.includes(upper) ? upper : null;
}
var DATA_DIR = path.resolve(__dirname, ".data");
var VAPID_FILE = path.resolve(DATA_DIR, "vapid-keys.json");
var SUBS_FILE = path.resolve(DATA_DIR, "push-subscriptions.json");
var MAX_SUBSCRIPTIONS = 250;
var SENT_IDS_MAX = 500;
function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {
  }
}
function loadOrCreateVapidKeys() {
  const envPublic = (process.env.VAPID_PUBLIC_KEY ?? "").trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  const subject = (process.env.VAPID_SUBJECT ?? "mailto:alerts@bonker-live.local").trim();
  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }
  try {
    if (fs.existsSync(VAPID_FILE)) {
      const saved = JSON.parse(fs.readFileSync(VAPID_FILE, "utf8"));
      if (saved.publicKey && saved.privateKey) {
        return { publicKey: saved.publicKey, privateKey: saved.privateKey, subject };
      }
    }
  } catch {
  }
  const generated = webpush.generateVAPIDKeys();
  try {
    ensureDataDir();
    fs.writeFileSync(
      VAPID_FILE,
      JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
      { mode: 384 }
    );
  } catch {
  }
  return { publicKey: generated.publicKey, privateKey: generated.privateKey, subject };
}
var vapidConfig = loadOrCreateVapidKeys();
webpush.setVapidDetails(vapidConfig.subject, vapidConfig.publicKey, vapidConfig.privateKey);
function loadSubscriptions() {
  const map = /* @__PURE__ */ new Map();
  try {
    if (!fs.existsSync(SUBS_FILE)) return map;
    const raw = JSON.parse(fs.readFileSync(SUBS_FILE, "utf8"));
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (isValidStoredSubscription(item)) {
          map.set(item.subscription.endpoint, item);
        }
      }
    }
  } catch {
  }
  return map;
}
function saveSubscriptions() {
  try {
    ensureDataDir();
    fs.writeFileSync(
      SUBS_FILE,
      JSON.stringify(Array.from(pushSubscriptions.values()), null, 2),
      { mode: 384 }
    );
  } catch {
  }
}
function isValidPushEndpoint(endpoint) {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
function isValidPushSubscription(raw) {
  if (!raw || typeof raw !== "object") return false;
  const sub = raw;
  if (typeof sub.endpoint !== "string" || sub.endpoint.length > 2048) return false;
  if (!isValidPushEndpoint(sub.endpoint)) return false;
  if (!sub.keys || typeof sub.keys !== "object") return false;
  if (typeof sub.keys.p256dh !== "string" || sub.keys.p256dh.length < 16 || sub.keys.p256dh.length > 256) {
    return false;
  }
  if (typeof sub.keys.auth !== "string" || sub.keys.auth.length < 8 || sub.keys.auth.length > 128) {
    return false;
  }
  return true;
}
function isValidStoredSubscription(raw) {
  if (!raw || typeof raw !== "object") return false;
  const item = raw;
  if (!isValidPushSubscription(item.subscription)) return false;
  if (!item.tiers || typeof item.tiers !== "object") return false;
  return true;
}
function normalizeTiers(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    low: typeof src.low === "boolean" ? src.low : true,
    medium: typeof src.medium === "boolean" ? src.medium : true,
    high: typeof src.high === "boolean" ? src.high : true
  };
}
var pushSubscriptions = loadSubscriptions();
var sentSetupIds = /* @__PURE__ */ new Set();
var scannerInitialized = false;
function rememberSentId(id) {
  sentSetupIds.add(id);
  if (sentSetupIds.size > SENT_IDS_MAX) {
    const first = sentSetupIds.values().next().value;
    if (first) sentSetupIds.delete(first);
  }
}
async function broadcastWebPush(payload, options) {
  const targets = Array.from(pushSubscriptions.values()).filter((item) => {
    if (options?.targetEndpoint && item.subscription.endpoint !== options.targetEndpoint) {
      return false;
    }
    if (options?.filterTier && !item.tiers[options.filterTier]) {
      return false;
    }
    return true;
  });
  if (targets.length === 0) {
    return { sent: 0, total: pushSubscriptions.size };
  }
  let sent = 0;
  let removedAny = false;
  const bodyJson = JSON.stringify({
    title: payload.title,
    body: payload.body,
    tag: payload.tag,
    url: payload.url ?? "/",
    instrument: payload.instrument,
    riskTier: payload.riskTier
  });
  await Promise.all(
    targets.map(async (item) => {
      try {
        await webpush.sendNotification(item.subscription, bodyJson, { TTL: 3600 });
        sent++;
      } catch (err) {
        const statusCode = err.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          pushSubscriptions.delete(item.subscription.endpoint);
          removedAny = true;
        }
      }
    })
  );
  if (removedAny) {
    saveSubscriptions();
  }
  return { sent, total: pushSubscriptions.size };
}
var TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
var TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID ?? "").trim();
var TELEGRAM_CONFIGURED = Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID);
var TELEGRAM_PREFS_FILE = path.resolve(DATA_DIR, "telegram-preferences.json");
var TELEGRAM_SENT_FILE = path.resolve(DATA_DIR, "telegram-sent-ids.json");
var TELEGRAM_SENT_IDS_MAX = 500;
var TELEGRAM_TEST_TEXT = "\u2705 Ujian Notifikasi Bonker Live berjaya! Pelayan Render sedang mengimbas setup Gold & WTI setiap 60 saat.";
function parseTelegramTiersEnv() {
  const raw = (process.env.TELEGRAM_TIERS ?? "").trim();
  if (!raw) return { low: true, medium: true, high: true };
  const parts = new Set(
    raw.split(",").map((p) => p.trim().toLowerCase().replace(/\s*risk$/, "")).filter(Boolean)
  );
  return { low: parts.has("low"), medium: parts.has("medium"), high: parts.has("high") };
}
function loadTelegramTiers() {
  const defaults = parseTelegramTiersEnv();
  try {
    if (fs.existsSync(TELEGRAM_PREFS_FILE)) {
      const saved = JSON.parse(fs.readFileSync(TELEGRAM_PREFS_FILE, "utf8"));
      return {
        low: typeof saved.low === "boolean" ? saved.low : defaults.low,
        medium: typeof saved.medium === "boolean" ? saved.medium : defaults.medium,
        high: typeof saved.high === "boolean" ? saved.high : defaults.high
      };
    }
  } catch {
  }
  return defaults;
}
var telegramTiers = loadTelegramTiers();
function saveTelegramTiers() {
  try {
    ensureDataDir();
    fs.writeFileSync(TELEGRAM_PREFS_FILE, JSON.stringify(telegramTiers, null, 2), { mode: 384 });
  } catch {
  }
}
var telegramSentIds = /* @__PURE__ */ new Set();
try {
  if (fs.existsSync(TELEGRAM_SENT_FILE)) {
    const saved = JSON.parse(fs.readFileSync(TELEGRAM_SENT_FILE, "utf8"));
    if (Array.isArray(saved)) {
      for (const id of saved) if (typeof id === "string") telegramSentIds.add(id);
    }
  }
} catch {
}
function rememberTelegramSentId(id) {
  telegramSentIds.add(id);
  while (telegramSentIds.size > TELEGRAM_SENT_IDS_MAX) {
    const first = telegramSentIds.values().next().value;
    if (!first) break;
    telegramSentIds.delete(first);
  }
  try {
    ensureDataDir();
    fs.writeFileSync(TELEGRAM_SENT_FILE, JSON.stringify(Array.from(telegramSentIds)), { mode: 384 });
  } catch {
  }
}
function escapeTelegramHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
var TELEGRAM_FRESH_ON_BOOT_MS = 10 * 6e4;
var telegramInFlightIds = /* @__PURE__ */ new Set();
function sanitizeTelegramError(err) {
  const e = err;
  const parts = [
    e?.code,
    e?.cause?.code,
    e?.name,
    e?.message,
    e?.cause?.message
  ].filter((p) => typeof p === "string" && p.length > 0);
  const raw = parts.join(" | ") || "unknown error";
  const scrubbed = TELEGRAM_BOT_TOKEN ? raw.split(TELEGRAM_BOT_TOKEN).join("[REDACTED]") : raw;
  return scrubbed.replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[REDACTED]").slice(0, 220);
}
function postTelegramHttpsIpv4(payloadJson, timeoutMs = 15e3) {
  return new Promise((resolve, reject) => {
    const bodyBuf = Buffer.from(payloadJson, "utf8");
    const req = https.request(
      {
        hostname: "api.telegram.org",
        port: 443,
        path: `/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
        method: "POST",
        family: 4,
        // Force IPv4 to avoid Node 22 undici IPv6/Happy Eyeballs errors on Render
        headers: {
          "Content-Type": "application/json",
          "Content-Length": bodyBuf.length
        },
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8")
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(Object.assign(new Error("Telegram request timed out"), { code: "ETIMEDOUT" }));
    });
    req.on("error", reject);
    req.write(bodyBuf);
    req.end();
  });
}
async function sendTelegramMessage(text) {
  if (!TELEGRAM_CONFIGURED) {
    return {
      ok: false,
      message: "Telegram belum disambung. Tetapkan TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di pelayan."
    };
  }
  const payloadJson = JSON.stringify({
    chat_id: TELEGRAM_CHAT_ID,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true
  });
  const maxAttempts = 3;
  const retryDelaysMs = [800, 2e3];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await postTelegramHttpsIpv4(payloadJson, 15e3);
      let data = {};
      try {
        data = JSON.parse(res.body);
      } catch {
        data = {};
      }
      if (res.status >= 200 && res.status < 300 && data.ok) {
        return { ok: true, message: "Mesej Telegram berjaya dihantar." };
      }
      const reason = typeof data.description === "string" ? data.description.slice(0, 200) : `HTTP ${res.status}`;
      const retryable = res.status === 429 || res.status >= 500 || res.status === 0;
      console.warn(`[Telegram] Gagal menghantar mesej (percubaan ${attempt}/${maxAttempts}): ${reason}`);
      if (retryable && attempt < maxAttempts) {
        const retryAfterMs = typeof data.parameters?.retry_after === "number" && data.parameters.retry_after > 0 ? Math.min(data.parameters.retry_after * 1e3, 1e4) : retryDelaysMs[attempt - 1] ?? 1500;
        await new Promise((r) => setTimeout(r, retryAfterMs));
        continue;
      }
      return { ok: false, message: `Telegram menolak mesej: ${reason}` };
    } catch (err) {
      const detail = sanitizeTelegramError(err);
      console.warn(`[Telegram] Ralat rangkaian semasa menghantar mesej (percubaan ${attempt}/${maxAttempts}): ${detail}`);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt - 1] ?? 1500));
        continue;
      }
      return { ok: false, message: "Ralat rangkaian semasa menghubungi Telegram." };
    }
  }
  return { ok: false, message: "Ralat rangkaian semasa menghubungi Telegram." };
}
function buildTelegramSetupMessage(setup) {
  const instrumentLabel = setup.instrument === "XAU_USD" ? "XAU/USD" : "WTI";
  const dirEmoji = setup.direction === "BUY" ? "\u{1F7E2}" : "\u{1F534}";
  const e = escapeTelegramHtml;
  return [
    `\u{1F514} <b>Setup Baru \xB7 Bonker Live</b>`,
    ``,
    `<b>Instrumen:</b> ${e(instrumentLabel)}`,
    `<b>Arah:</b> ${dirEmoji} ${e(setup.direction)}`,
    `<b>Tahap Risiko:</b> ${e(setup.tierLabel)}`,
    `<b>Status:</b> ${e(setup.statusLabel)}`,
    ``,
    `<b>Zon Entry:</b> ${e(formatPrice(setup.zoneBottom, setup.instrument))} \u2013 ${e(formatPrice(setup.zoneTop, setup.instrument))}`,
    `<b>Entry:</b> ${e(formatPrice(setup.entryPrice, setup.instrument))}`,
    `<b>SL:</b> ${e(formatPrice(setup.slPrice, setup.instrument))} (-${setup.slPips}p)`,
    `<b>TP:</b> ${e(formatPrice(setup.tpPrice, setup.instrument))} (+${setup.tpPips}p)`,
    `<b>R:R:</b> ${e(setup.riskReward)}`,
    ``,
    `<b>Rantaian:</b> ${e(setup.chainLabel)}`
  ].join("\n");
}
async function notifyTelegramSetup(setup) {
  if (!TELEGRAM_CONFIGURED) return false;
  if (!telegramTiers[setup.riskTier]) return false;
  if (telegramSentIds.has(setup.id) || telegramInFlightIds.has(setup.id)) return false;
  telegramInFlightIds.add(setup.id);
  try {
    const result = await sendTelegramMessage(buildTelegramSetupMessage(setup));
    if (result.ok) {
      rememberTelegramSentId(setup.id);
      console.log(`[Telegram] Setup dihantar: ${setup.instrument} ${setup.riskTier} ${setup.direction} (${setup.id})`);
      return true;
    }
    return false;
  } finally {
    telegramInFlightIds.delete(setup.id);
  }
}
var SERVER_BOOT_MS = Date.now();
var telegramOutcomeInFlightIds = /* @__PURE__ */ new Set();
async function notifyTelegramOutcome(entry) {
  if (!TELEGRAM_CONFIGURED) return;
  const key = telegramOutcomeId(entry);
  const decision = decideOutcomeNotification(entry, {
    bootMs: SERVER_BOOT_MS,
    nowMs: Date.now(),
    alreadySent: telegramSentIds.has(key),
    tierEnabled: Boolean(telegramTiers[entry.riskTier])
  });
  if (decision === "skip") return;
  if (decision === "seed") {
    rememberTelegramSentId(key);
    return;
  }
  if (telegramOutcomeInFlightIds.has(key)) return;
  telegramOutcomeInFlightIds.add(key);
  try {
    const result = await sendTelegramMessage(buildTelegramOutcomeMessage(entry));
    if (result.ok) {
      rememberTelegramSentId(key);
      console.log(
        `[Telegram] Keputusan dihantar: ${entry.instrument} ${entry.riskTier} ${entry.direction} ${entry.outcome} (${entry.id})`
      );
    }
  } finally {
    telegramOutcomeInFlightIds.delete(key);
  }
}
async function dispatchTelegramOutcomeAlerts() {
  if (!TELEGRAM_CONFIGURED) return;
  const entries = [...serverHistory].sort((a, b) => a.closedAt - b.closedAt);
  for (const entry of entries) {
    await notifyTelegramOutcome(entry);
  }
}
var HISTORY_FILE = path.join(DATA_DIR, "history-v3.json");
var HISTORY_MAX = 500;
function loadServerHistory() {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
  }
  return [];
}
var serverHistory = loadServerHistory();
var serverTrackedSetups = {};
var serverResolvedIds = new Set(serverHistory.map((h) => h.id.replace(/^res-/, "")));
function saveServerHistory() {
  try {
    ensureDataDir();
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(serverHistory.slice(0, HISTORY_MAX)), { mode: 384 });
  } catch {
  }
}
async function getLatestInstrumentPayload(instrument, nowMs) {
  if (HAS_OANDA_KEY) {
    try {
      const entries = await Promise.all(
        ALLOWED_TIMEFRAMES.map(async (tf) => [tf, await fetchOandaCandles(instrument, tf, 320)])
      );
      const candlesByTf = Object.fromEntries(entries);
      return {
        instrument,
        mode: "oanda",
        environment: OANDA_ENV,
        bid: 0,
        ask: 0,
        changePct: 0,
        updatedAt: nowMs,
        candlesByTf
      };
    } catch {
      return null;
    }
  }
  return getTvFeedPayload(instrument);
}
function syncInstrumentHistory(instrument, candlesByTf, scan, nowMs) {
  const fromCandles = collectResolvedHistoryFromCandles(candlesByTf, instrument, nowMs);
  const latestByTf = {
    M1: candlesByTf.M1?.[candlesByTf.M1.length - 1] ?? null,
    M5: candlesByTf.M5?.[candlesByTf.M5.length - 1] ?? null,
    M15: candlesByTf.M15?.[candlesByTf.M15.length - 1] ?? null
  };
  const rec = reconcileTrackedSetups(
    serverTrackedSetups[instrument],
    scan.setups,
    latestByTf,
    nowMs,
    serverResolvedIds,
    scannerInitialized,
    candlesByTf
  );
  serverTrackedSetups[instrument] = rec.nextTracked;
  const prevLen = serverHistory.length;
  const merged = mergeHistoryEntries(rec.resolved, fromCandles, serverHistory).slice(0, HISTORY_MAX);
  const changed = merged.length !== prevLen || rec.resolved.length > 0 || fromCandles.some((e) => !serverHistory.some((s) => s.id === e.id));
  if (changed) {
    serverHistory = merged;
    for (const item of serverHistory) {
      serverResolvedIds.add(item.id.replace(/^res-/, ""));
    }
    saveServerHistory();
  }
}
async function dispatchSetupAlerts(instrument, scan, nowMs, isBootSeed) {
  for (const tier of ["low", "medium", "high"]) {
    const setup = scan.setups[tier];
    if (!setup) continue;
    if (isBootSeed) {
      const ageMs = nowMs - setup.entryBoCloseTime;
      if (ageMs > TELEGRAM_FRESH_ON_BOOT_MS) {
        rememberSentId(setup.id);
        if (TELEGRAM_CONFIGURED && !telegramSentIds.has(setup.id)) rememberTelegramSentId(setup.id);
        continue;
      }
    }
    await notifyTelegramSetup(setup);
    if (sentSetupIds.has(setup.id)) continue;
    rememberSentId(setup.id);
    await broadcastWebPush(
      {
        title: `Setup Baru \xB7 ${setup.symbol} ${setup.direction} (${setup.tierLabel})`,
        body: `Zon ${formatPrice(setup.zoneBottom, instrument)}\u2013${formatPrice(setup.zoneTop, instrument)} \xB7 TP ${formatPrice(setup.tpPrice, instrument)} \xB7 SL ${formatPrice(setup.slPrice, instrument)}`,
        tag: setup.id,
        url: "/",
        instrument: setup.instrument,
        riskTier: setup.riskTier
      },
      { filterTier: setup.riskTier }
    );
  }
}
async function runBackgroundSetupScan() {
  const nowMs = Date.now();
  const isBootSeed = !scannerInitialized;
  let scannedAny = false;
  for (const instrument of ALLOWED_INSTRUMENTS) {
    const payload = await getLatestInstrumentPayload(instrument, nowMs);
    if (!payload) continue;
    scannedAny = true;
    const scan = scanVariantBSetups(payload.candlesByTf, instrument, nowMs);
    syncInstrumentHistory(instrument, payload.candlesByTf, scan, nowMs);
    await dispatchSetupAlerts(instrument, scan, nowMs, isBootSeed);
  }
  await dispatchTelegramOutcomeAlerts();
  if (scannedAny) {
    scannerInitialized = true;
  }
}
if (!HAS_OANDA_KEY) {
  connectTvFeed("XAU_USD");
  connectTvFeed("WTICO_USD");
}
var app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.get("/api/push/vapid-public-key", (_req, res) => {
  res.json({ publicKey: vapidConfig.publicKey });
});
app.post("/api/push/subscribe", (req, res) => {
  const { subscription, tiers } = req.body ?? {};
  if (!isValidPushSubscription(subscription)) {
    res.status(400).json({ error: "Objek langganan push tidak sah." });
    return;
  }
  if (pushSubscriptions.size >= MAX_SUBSCRIPTIONS && !pushSubscriptions.has(subscription.endpoint)) {
    const oldestKey = pushSubscriptions.keys().next().value;
    if (oldestKey) pushSubscriptions.delete(oldestKey);
  }
  pushSubscriptions.set(subscription.endpoint, {
    subscription,
    tiers: normalizeTiers(tiers),
    updatedAt: Date.now()
  });
  saveSubscriptions();
  res.json({ ok: true, count: pushSubscriptions.size });
});
app.post("/api/push/unsubscribe", (req, res) => {
  const { endpoint } = req.body ?? {};
  if (typeof endpoint !== "string" || !endpoint) {
    res.status(400).json({ error: "Endpoint diperlukan." });
    return;
  }
  pushSubscriptions.delete(endpoint);
  saveSubscriptions();
  res.json({ ok: true, count: pushSubscriptions.size });
});
app.post("/api/push/test", async (req, res) => {
  const { endpoint, title, body } = req.body ?? {};
  const safeTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 100) : "Ujian Notifikasi \xB7 Bonker Live";
  const safeBody = typeof body === "string" && body.trim() ? body.trim().slice(0, 240) : "Push Notification aktif! Anda akan menerima makluman setup Low, Medium & High Risk.";
  const targetEndpoint = typeof endpoint === "string" && isValidPushEndpoint(endpoint) ? endpoint : void 0;
  const result = await broadcastWebPush(
    {
      title: safeTitle,
      body: safeBody,
      tag: `bonker-test-${Date.now()}`,
      url: "/"
    },
    targetEndpoint ? { targetEndpoint } : void 0
  );
  res.json({
    ok: result.sent > 0,
    sent: result.sent,
    total: result.total,
    mode: result.sent > 0 ? "web-push" : "no-subscriber"
  });
});
app.get("/api/telegram/status", (_req, res) => {
  res.json({
    configured: TELEGRAM_CONFIGURED,
    hasToken: Boolean(TELEGRAM_BOT_TOKEN),
    hasChatId: Boolean(TELEGRAM_CHAT_ID),
    tiers: { ...telegramTiers },
    outcomeAlerts: true,
    bootAt: SERVER_BOOT_MS
  });
});
app.post("/api/telegram/test", async (_req, res) => {
  if (!TELEGRAM_CONFIGURED) {
    res.json({
      ok: false,
      message: "Telegram belum disambung. Tetapkan TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di pelayan."
    });
    return;
  }
  const result = await sendTelegramMessage(escapeTelegramHtml(TELEGRAM_TEST_TEXT));
  res.json({
    ok: result.ok,
    message: result.ok ? TELEGRAM_TEST_TEXT : result.message
  });
});
app.post("/api/telegram/preferences", (req, res) => {
  const body = req.body ?? {};
  const src = body.tiers && typeof body.tiers === "object" ? body.tiers : body;
  const next = { ...telegramTiers };
  for (const tier of ["low", "medium", "high"]) {
    if (typeof src[tier] === "boolean") next[tier] = src[tier];
  }
  telegramTiers = next;
  saveTelegramTiers();
  res.json({ ok: true, tiers: { ...telegramTiers } });
});
app.get("/api/bonker/summary", async (_req, res) => {
  const nowMs = Date.now();
  const instruments = {};
  for (const instrument of ALLOWED_INSTRUMENTS) {
    const payload = await getLatestInstrumentPayload(instrument, nowMs);
    if (!payload) {
      instruments[instrument] = { ready: false, setups: { low: null, medium: null, high: null } };
      continue;
    }
    const scan = scanVariantBSetups(payload.candlesByTf, instrument, nowMs);
    syncInstrumentHistory(instrument, payload.candlesByTf, scan, nowMs);
    dispatchSetupAlerts(instrument, scan, nowMs, !scannerInitialized).catch(() => {
    });
    instruments[instrument] = {
      ready: true,
      mode: payload.mode,
      bid: payload.bid,
      ask: payload.ask,
      updatedAt: payload.updatedAt,
      candleCueDaily: scan.candleCueDaily,
      candleCueHourly: scan.candleCueHourly,
      setups: scan.setups,
      tiers: scan.tiers
    };
  }
  dispatchTelegramOutcomeAlerts().catch(() => {
  });
  res.json({
    updatedAt: nowMs,
    instruments,
    history: serverHistory,
    winrate: computeWinrate(serverHistory, nowMs)
  });
});
app.get("/api/market/status", (_req, res) => {
  if (HAS_OANDA_KEY) {
    const status2 = {
      mode: "oanda",
      environment: OANDA_ENV,
      message: `Bersambung ke OANDA ${OANDA_ENV === "live" ? "Live" : "Practice"} API`,
      updatedAt: Date.now()
    };
    res.json(status2);
    return;
  }
  const goldTvReady = getTvFeedPayload("XAU_USD") !== null;
  const status = goldTvReady ? {
    mode: "tradingview_oanda",
    environment: "tradingview",
    message: "Suapan live disegerakkan terus dari TradingView (OANDA:XAUUSD & OANDA:WTICOUSD)",
    updatedAt: Math.max(tvFeeds.XAU_USD.updatedAt, tvFeeds.WTICO_USD.updatedAt) || Date.now()
  } : {
    mode: "simulation",
    environment: "simulation",
    message: "Menyambung semula ke TradingView OANDA (fallback simulasi sementara)",
    updatedAt: Date.now()
  };
  res.json(status);
});
app.get("/api/market/candles", async (req, res) => {
  const instrument = parseInstrument(req.query.instrument ?? "XAU_USD");
  const timeframe = parseTimeframe(req.query.timeframe ?? "M15");
  const rawCount = Number(req.query.count ?? 320);
  const count = Number.isFinite(rawCount) ? Math.max(20, Math.min(400, Math.floor(rawCount))) : 320;
  if (!instrument || !timeframe) {
    res.status(400).json({ error: "Parameter instrument atau timeframe tidak sah." });
    return;
  }
  if (HAS_OANDA_KEY) {
    try {
      const candles2 = await fetchOandaCandles(instrument, timeframe, count);
      if (candles2.length > 0) {
        res.json({
          instrument,
          timeframe,
          mode: "oanda",
          environment: OANDA_ENV,
          candles: candles2,
          updatedAt: Date.now()
        });
        return;
      }
    } catch (err) {
      console.error("[OANDA candles fallback]", err.message);
    }
  }
  const tvPayload = await waitForTvFeedReady(instrument, 2500);
  if (tvPayload) {
    res.json({
      instrument,
      timeframe,
      mode: "tradingview_oanda",
      environment: "tradingview",
      candles: tvPayload.candlesByTf[timeframe].slice(-count),
      updatedAt: tvPayload.updatedAt
    });
    return;
  }
  advanceSimTick(instrument);
  const candles = simStores[instrument].candlesByTf[timeframe].slice(-count);
  res.json({
    instrument,
    timeframe,
    mode: "simulation",
    environment: "simulation",
    candles,
    updatedAt: Date.now()
  });
});
app.get("/api/market/multi", async (req, res) => {
  const instrument = parseInstrument(req.query.instrument ?? "XAU_USD");
  if (!instrument) {
    res.status(400).json({ error: "Parameter instrument tidak sah." });
    return;
  }
  const spread = instrument === "XAU_USD" ? 0.25 : 0.03;
  if (HAS_OANDA_KEY) {
    try {
      const entries = await Promise.all(
        ALLOWED_TIMEFRAMES.map(async (tf) => {
          const candles = await fetchOandaCandles(instrument, tf, 320);
          return [tf, candles];
        })
      );
      const candlesByTf = Object.fromEntries(entries);
      const m152 = candlesByTf.M15;
      const d1 = candlesByTf.D1;
      const last2 = m152.length > 0 ? m152[m152.length - 1].close : 0;
      const dayOpen = d1.length > 0 ? d1[d1.length - 1].open : last2;
      const changePct2 = dayOpen > 0 ? Math.round((last2 - dayOpen) / dayOpen * 1e4) / 100 : 0;
      const payload2 = {
        instrument,
        mode: "oanda",
        environment: OANDA_ENV,
        bid: roundTo(last2 - spread / 2, 2),
        ask: roundTo(last2 + spread / 2, 2),
        changePct: changePct2,
        updatedAt: Date.now(),
        candlesByTf
      };
      res.json(payload2);
      return;
    } catch (err) {
      console.error("[OANDA multi fallback]", err.message);
    }
  }
  const tvPayload = await waitForTvFeedReady(instrument, 3e3);
  if (tvPayload) {
    res.json(tvPayload);
    return;
  }
  advanceSimTick(instrument);
  const store = simStores[instrument];
  const m15 = store.candlesByTf.M15;
  const last = m15[m15.length - 1].close;
  const changePct = store.baseOpen > 0 ? Math.round((last - store.baseOpen) / store.baseOpen * 1e4) / 100 : 0;
  const payload = {
    instrument,
    mode: "simulation",
    environment: "simulation",
    bid: roundTo(last - spread / 2, 2),
    ask: roundTo(last + spread / 2, 2),
    changePct,
    updatedAt: Date.now(),
    candlesByTf: store.candlesByTf
  };
  res.json(payload);
});
async function startServer() {
  const isProd = process.env.NODE_ENV === "production";
  const port = Number(process.env.PORT ?? 3e3);
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        const indexPath = path.resolve(distDir, "index.html");
        if (!indexPath.startsWith(distDir + path.sep)) {
          res.status(403).end();
          return;
        }
        res.sendFile(indexPath);
      });
    }
  }
  app.listen(port, "0.0.0.0", () => {
    console.log(
      `[Bonker Live] Server berjalan di http://0.0.0.0:${port} (mod: ${HAS_OANDA_KEY ? `OANDA ${OANDA_ENV}` : "TradingView OANDA Live"})`
    );
    setTimeout(() => {
      runBackgroundSetupScan().catch(() => {
      });
    }, 5e3);
    setInterval(() => {
      runBackgroundSetupScan().catch(() => {
      });
    }, 3e4);
  });
}
startServer().catch((err) => {
  console.error("[Bonker Live] Gagal memulakan pelayan:", err);
  process.exit(1);
});
