import type {
  BoZone,
  BreakoutEvent,
  Candle,
  ChainStep,
  Direction,
  DirectionPair,
  H1DirectionSegment,
  HistoryEntry,
  InstrumentConfig,
  InstrumentId,
  InvalidationReason,
  PivotPoint,
  RiskTier,
  TierScanResult,
  TierWinrate,
  Timeframe,
  TimeframeState,
  TradeOutcome,
  TradeSetup,
  TradingViewSymbolOption,
  VariantBScanResult,
  WinratePeriod,
  WinrateStats,
} from '../types/trading';

export const TRADINGVIEW_SYMBOLS: Record<InstrumentId, readonly TradingViewSymbolOption[]> = {
  XAU_USD: [
    { id: 'OANDA:XAUUSD', symbol: 'OANDA:XAUUSD', label: 'OANDA:XAUUSD', provider: 'OANDA (Paling Tepat)' },
    { id: 'FX:XAUUSD', symbol: 'FX:XAUUSD', label: 'FX:XAUUSD', provider: 'FXCM (Alternatif)' },
    { id: 'FX_IDC:XAUUSD', symbol: 'FX_IDC:XAUUSD', label: 'FX_IDC:XAUUSD', provider: 'IDC (Alternatif)' },
  ],
  WTICO_USD: [
    { id: 'OANDA:WTICOUSD', symbol: 'OANDA:WTICOUSD', label: 'OANDA:WTICOUSD', provider: 'OANDA (Paling Tepat)' },
    { id: 'TVC:USOIL', symbol: 'TVC:USOIL', label: 'TVC:USOIL', provider: 'TVC (Alternatif)' },
    { id: 'FX_IDC:USOIL', symbol: 'FX_IDC:USOIL', label: 'FX_IDC:USOIL', provider: 'IDC (Alternatif)' },
  ],
};

export const STORYLINE_SEQUENCE: readonly Timeframe[] = [
  'M1',
  'M5',
  'M15',
  'M30',
  'H1',
  'H4',
  'D1',
] as const;

export const TF_TO_MS: Record<Timeframe, number> = {
  M1: 60_000,
  M5: 5 * 60_000,
  M15: 15 * 60_000,
  M30: 30 * 60_000,
  H1: 60 * 60_000,
  H4: 4 * 60 * 60_000,
  D1: 24 * 60 * 60_000,
};

export const DECISIVE_BO_PIPS = 5; // 0.50 on Gold XAUUSD; 0.05 on WTI
export const SETUP_EXPIRY_MS = 60 * 60_000; // 1 hour from entry-TF BO candle close
const MYT_OFFSET_MS = 8 * 60 * 60_000; // Asia/Kuala_Lumpur (UTC+8)
const PIVOT_WICK_NEIGHBORHOOD = 2;

export const INSTRUMENT_CONFIG: Record<InstrumentId, InstrumentConfig> = {
  XAU_USD: {
    id: 'XAU_USD',
    symbol: 'XAU/USD',
    label: 'Gold (XAU/USD)',
    shortLabel: 'Gold',
    pipSize: 0.1, // Kelas 2 p.16: Emas gerak $1 = 10 pip
    pipLabel: 'pip',
    decimals: 2,
    smallZoneMaxPips: 50,
    pipValuePer001Lot: 0.1, // 18 pip @ 0.01 lot = $1.80
    spreadPips: 2.5,
    defaultBasePrice: 3620.0,
  },
  WTICO_USD: {
    id: 'WTICO_USD',
    symbol: 'WTICO/USD',
    label: 'WTI Oil (WTICO/USD)',
    shortLabel: 'WTI',
    pipSize: 0.01,
    pipLabel: 'pip',
    decimals: 2,
    smallZoneMaxPips: 40,
    pipValuePer001Lot: 0.1,
    spreadPips: 3.0,
    defaultBasePrice: 81.5,
  },
};

export const DIRECTION_PAIRS: readonly DirectionPair[] = [
  {
    id: 'H1_M15',
    label: 'H1 → M15 → M5',
    directionTf: 'H1',
    tradeTf: 'M15',
    earlyTf: 'M5',
    caption: 'SOP Live Varian B (Standard)',
  },
  {
    id: 'H1_M5',
    label: 'H1 → M5 → M1',
    directionTf: 'H1',
    tradeTf: 'M5',
    earlyTf: 'M1',
    caption: 'Entry awal (High Risk M1 CF)',
  },
] as const;

export const TIER_RULES: Record<
  RiskTier,
  {
    tierLabel: string;
    subtitle: string;
    cfTypeLabel: string;
    minZonePips: number;
    slBufferPips: number;
    rrRatio: number;
  }
> = {
  low: {
    tierLabel: 'Low Risk',
    subtitle: 'SOP Varian B · M15 → M5 VR → M5 CF',
    cfTypeLabel: '2-TF M15 → M5 VR → M5 CF',
    minZonePips: 20,
    slBufferPips: 30,
    rrRatio: 1,
  },
  medium: {
    tierLabel: 'Medium Risk',
    subtitle: 'Entry Terus M5 · Sebelum M5 VR',
    cfTypeLabel: 'H1 → M15 → M5 BO (Pra-VR)',
    minZonePips: 20,
    slBufferPips: 30,
    rrRatio: 1,
  },
  high: {
    tierLabel: 'High Risk',
    subtitle: 'Entry Awal M1 · M5 → M1 VR → M1 CF',
    cfTypeLabel: 'H1 → M5 → M1 VR → M1 CF',
    minZonePips: 10,
    slBufferPips: 15,
    rrRatio: 1,
  },
};

export function getNextLowerTf(tf: Timeframe): Timeframe | null {
  const idx = STORYLINE_SEQUENCE.indexOf(tf);
  if (idx <= 0) return null;
  return STORYLINE_SEQUENCE[idx - 1];
}

export function roundPrice(price: number, instrument: InstrumentId): number {
  const decimals = INSTRUMENT_CONFIG[instrument].decimals;
  const factor = Math.pow(10, decimals);
  return Math.round(price * factor) / factor;
}

export function toPips(priceDiff: number, instrument: InstrumentId): number {
  const cfg = INSTRUMENT_CONFIG[instrument];
  return Math.round((Math.abs(priceDiff) / cfg.pipSize) * 10) / 10;
}

/**
 * Moving Average Period 1, Shift 0, Simple, Apply to Close.
 * Exactly matches MT5 setting in Kelas 2 PDF p.2.
 */
export function computeMA1(candles: readonly Candle[]): number[] {
  return candles.map((c) => c.close);
}

function getNeighborhoodWick(
  candles: readonly Candle[],
  centerIdx: number,
  type: 'R' | 'S',
  maxIdxInclusive: number,
  neighborhood: number = PIVOT_WICK_NEIGHBORHOOD
): number {
  const lo = Math.max(0, centerIdx - neighborhood);
  const hi = Math.min(candles.length - 1, maxIdxInclusive, centerIdx + neighborhood);
  if (type === 'R') {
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

/**
 * Detects genuine V (Support) and inverted-V (^) (Resistance) turning points
 * strictly along CLOSED candle close prices (MA1). Smooth consecutive
 * same-direction candles ("lekuk") do not create pivots.
 */
export function detectPivots(
  candles: readonly Candle[],
  neighborhood: number = PIVOT_WICK_NEIGHBORHOOD
): PivotPoint[] {
  if (candles.length < 3) return [];

  const pivots: PivotPoint[] = [];
  let slope: -1 | 0 | 1 = 0;
  let extremeIdx = 0;
  let extremePrice = candles[0].close;

  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    const currClose = candles[i].close;
    const diff = currClose - prevClose;

    if (Math.abs(diff) < 1e-9) {
      continue;
    }

    const stepDir: -1 | 1 = diff > 0 ? 1 : -1;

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
      const type: 'R' | 'S' = slope === 1 ? 'R' : 'S';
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
        type,
      });
      slope = stepDir;
      extremeIdx = i;
      extremePrice = currClose;
    }
  }

  return pivots;
}

/**
 * Detects decisive SOP Bonker Variant B Breakouts (BO Buy / BO Sell) strictly
 * on CLOSED candles.
 *
 * CRITICAL Decisive BO Rule:
 * - BO BUY only counts when closed candle `close` >= swing-high tip-area wick + 5 pips
 * - BO SELL only counts when closed candle `close` <= swing-low tip-area wick - 5 pips
 * - Never trigger on incomplete/forming candles.
 * - Never trigger merely on closing past pivot close price.
 */
export function analyzeTimeframe(
  candles: readonly Candle[],
  instrument: InstrumentId,
  timeframe: Timeframe
): TimeframeState {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const ma1 = computeMA1(candles);
  const tfMs = TF_TO_MS[timeframe];
  const decisiveMargin = cfg.pipSize * DECISIVE_BO_PIPS - 1e-9;

  // Strictly ignore incomplete/live forming candles
  const closedCandles = candles.filter((c) => c.complete);
  const pivots = detectPivots(closedCandles, PIVOT_WICK_NEIGHBORHOOD);
  const breakouts: BreakoutEvent[] = [];
  const zones: BoZone[] = [];

  if (closedCandles.length < 3 || pivots.length < 2) {
    return {
      timeframe,
      direction: 'NEUTRAL',
      lastBreakout: null,
      activeZone: null,
      pivots,
      zones,
      breakouts,
      ma1,
    };
  }

  let latestR: PivotPoint | null = null;
  let latestS: PivotPoint | null = null;
  let pivotCursor = 0;

  const brokenRIndices = new Set<number>();
  const brokenSIndices = new Set<number>();

  for (let i = 0; i < closedCandles.length; i++) {
    // Only register pivots strictly confirmed before candle i
    while (pivotCursor < pivots.length && pivots[pivotCursor].index < i - 1) {
      const p = pivots[pivotCursor];
      if (p.type === 'R') {
        latestR = p;
      } else {
        latestS = p;
      }
      pivotCursor++;
    }

    const candle = closedCandles[i];
    const close = candle.close;

    // Causal tip-area wick (never peeks at candle i or future candles)
    if (
      latestR &&
      !brokenRIndices.has(latestR.index) &&
      latestS
    ) {
      const rTipWick = getNeighborhoodWick(
        closedCandles,
        latestR.index,
        'R',
        i - 1,
        PIVOT_WICK_NEIGHBORHOOD
      );
      if (close >= rTipWick + decisiveMargin) {
        const oppWick = getNeighborhoodWick(
          closedCandles,
          latestS.index,
          'S',
          i - 1,
          PIVOT_WICK_NEIGHBORHOOD
        );
        const rawTop = roundPrice(Math.max(latestR.price, latestS.price), instrument);
        const rawBot = roundPrice(Math.min(latestR.price, latestS.price), instrument);
        const rawSizePips = toPips(rawTop - rawBot, instrument);

        const ev: BreakoutEvent = {
          index: i,
          time: candle.time,
          closeTime: candle.time + tfMs,
          direction: 'BUY',
          brokenPivot: latestR,
          oppositePivot: latestS,
          brokenPivotWick: roundPrice(rTipWick, instrument),
          oppositePivotWick: roundPrice(oppWick, instrument),
          closePrice: close,
        };
        breakouts.push(ev);
        brokenRIndices.add(latestR.index);

        zones.push({
          id: `${instrument}-${timeframe}-BUY-${candle.time}`,
          instrument,
          timeframe,
          direction: 'BUY',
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
          broken: false,
        });
      }
    }

    if (
      latestS &&
      !brokenSIndices.has(latestS.index) &&
      latestR
    ) {
      const sTipWick = getNeighborhoodWick(
        closedCandles,
        latestS.index,
        'S',
        i - 1,
        PIVOT_WICK_NEIGHBORHOOD
      );
      if (close <= sTipWick - decisiveMargin) {
        const oppWick = getNeighborhoodWick(
          closedCandles,
          latestR.index,
          'R',
          i - 1,
          PIVOT_WICK_NEIGHBORHOOD
        );
        const rawTop = roundPrice(Math.max(latestS.price, latestR.price), instrument);
        const rawBot = roundPrice(Math.min(latestS.price, latestR.price), instrument);
        const rawSizePips = toPips(rawTop - rawBot, instrument);

        const ev: BreakoutEvent = {
          index: i,
          time: candle.time,
          closeTime: candle.time + tfMs,
          direction: 'SELL',
          brokenPivot: latestS,
          oppositePivot: latestR,
          brokenPivotWick: roundPrice(sTipWick, instrument),
          oppositePivotWick: roundPrice(oppWick, instrument),
          closePrice: close,
        };
        breakouts.push(ev);
        brokenSIndices.add(latestS.index);

        zones.push({
          id: `${instrument}-${timeframe}-SELL-${candle.time}`,
          instrument,
          timeframe,
          direction: 'SELL',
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
          broken: false,
        });
      }
    }
  }

  // Mark zones broken when a subsequent CLOSED candle body closes strictly beyond the opposite edge
  for (const zone of zones) {
    const startSearch = Math.max(0, zone.startIndex + 1);
    for (let j = startSearch; j < closedCandles.length; j++) {
      if (zone.direction === 'BUY' && closedCandles[j].close < zone.bottomPrice) {
        zone.broken = true;
        break;
      }
      if (zone.direction === 'SELL' && closedCandles[j].close > zone.topPrice) {
        zone.broken = true;
        break;
      }
    }
  }

  const lastBreakout = breakouts.length > 0 ? breakouts[breakouts.length - 1] : null;
  const direction: Direction = lastBreakout ? lastBreakout.direction : 'NEUTRAL';

  let activeZone: BoZone | null = null;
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
    ma1,
  };
}

/**
 * H1 Direction-Flip Reset (Variant B):
 * Collapses consecutive same-direction H1 BOs into ONE direction segment
 * anchored at the FIRST H1 BO of that direction run (the direction-flip BO).
 * Same-direction continuation BOs do NOT reset lower-TF chains.
 */
export function getH1DirectionSegments(h1State: TimeframeState): H1DirectionSegment[] {
  const segments: H1DirectionSegment[] = [];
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
        breakouts: [bo],
      });
    }
  }
  return segments;
}

/**
 * Strict Higher-TF Timing Rule:
 * Lower-TF swing tips AND BOs only count AFTER the higher-TF anchor BO candle has CLOSED.
 */
function isStrictlyAfterAnchor(bo: BreakoutEvent, anchorCloseTime: number): boolean {
  return bo.time >= anchorCloseTime && bo.brokenPivot.time >= anchorCloseTime;
}

interface ComputedSetupLevels {
  zoneTop: number;
  zoneBottom: number;
  rawZonePips: number;
  zoneSizePips: number;
  entryPrice: number;
  entryEdgePrice: number;
  slPrice: number;
  tpPrice: number;
  slPips: number;
  tpPips: number;
  rrRatio: number;
  riskReward: string;
}

/**
 * Computes exact zone boundaries, SL, and RR 1:1 TP for any tier and instrument (Gold / WTI).
 * Reference entry price = near edge of the zone (first touch entering the zone), so:
 *   |tpPrice - entryPrice| === |entryPrice - slPrice|  (exact Risk:Reward 1 : 1)
 */
export function computeZoneAndLevels(
  entryBo: BreakoutEvent,
  direction: 'BUY' | 'SELL',
  tier: RiskTier,
  instrument: InstrumentId
): ComputedSetupLevels | null {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const rule = TIER_RULES[tier];

  // 1. Raw zone from broken swing-tip close to latest opposite swing-tip close
  const brokenClose = entryBo.brokenPivot.price;
  const oppClose = entryBo.oppositePivot.price;
  let zoneTop = roundPrice(Math.max(brokenClose, oppClose), instrument);
  let zoneBottom = roundPrice(Math.min(brokenClose, oppClose), instrument);
  const rawZonePips = toPips(zoneTop - zoneBottom, instrument);

  // 2. Extend far edge if raw zone < minZonePips (20p Low/Med, 10p High)
  const minZoneDist = rule.minZonePips * cfg.pipSize;
  if (zoneTop - zoneBottom < minZoneDist - 1e-9) {
    if (direction === 'SELL') {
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

  // 3. SL: buffer beyond max(oppWick, zoneTop) for SELL or min(oppWick, zoneBottom) for BUY
  const slBuffer = rule.slBufferPips * cfg.pipSize;
  const slPrice =
    direction === 'SELL'
      ? roundPrice(Math.max(entryBo.oppositePivotWick, zoneTop) + slBuffer, instrument)
      : roundPrice(Math.min(entryBo.oppositePivotWick, zoneBottom) - slBuffer, instrument);

  // 4. Reference entry price = near edge; TP = exact RR 1:1 from entryPrice
  const entryPrice = direction === 'SELL' ? zoneBottom : zoneTop;
  const entryEdgePrice = direction === 'SELL' ? zoneTop : zoneBottom;
  const riskDist = Math.abs(slPrice - entryPrice);
  if (riskDist <= 1e-9) {
    return null;
  }

  const tpDist = riskDist * rule.rrRatio;
  const tpPrice =
    direction === 'SELL'
      ? roundPrice(entryPrice - tpDist, instrument)
      : roundPrice(entryPrice + tpDist, instrument);

  if (direction === 'SELL' && tpPrice >= zoneBottom - 1e-9) {
    return null;
  }
  if (direction === 'BUY' && tpPrice <= zoneTop + 1e-9) {
    return null;
  }

  const slPips = toPips(slPrice - entryPrice, instrument);
  const tpPips = toPips(tpPrice - entryPrice, instrument);
  const rrRatio = slPips > 0 ? Math.round((tpPips / slPips) * 100) / 100 : 0;
  const riskReward = rrRatio === 1 ? '1 : 1' : `1 : ${rrRatio.toFixed(1)}`;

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
    riskReward,
  };
}

function buildValidatedSetup(params: {
  instrument: InstrumentId;
  tier: RiskTier;
  direction: 'BUY' | 'SELL';
  directionTf: Timeframe;
  tradeTf: Timeframe;
  triggerTf: Timeframe;
  h1FlipBo: BreakoutEvent;
  entryBo: BreakoutEvent;
  entryTfCandles: readonly Candle[];
  h1Breakouts: readonly BreakoutEvent[];
  nowMs: number;
  hasVr: boolean;
  vrTf: Timeframe | null;
  vrNote: string;
  cfNote: string;
  sopSummary: string;
  chainLabel: string;
}): { setup: TradeSetup | null; invalidReason?: InvalidationReason } {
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
    chainLabel,
  } = params;

  const cfg = INSTRUMENT_CONFIG[instrument];
  const rule = TIER_RULES[tier];
  const levels = computeZoneAndLevels(entryBo, direction, tier, instrument);
  if (!levels) {
    return { setup: null, invalidReason: undefined };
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
    riskReward,
  } = levels;

  // 5. Check opposite H1 BO after entry BO (chain_broken)
  const oppDir: 'BUY' | 'SELL' = direction === 'BUY' ? 'SELL' : 'BUY';
  const hasOppH1Flip = h1Breakouts.some(
    (b) => b.direction === oppDir && b.time > entryBo.time
  );
  if (hasOppH1Flip) {
    return { setup: null, invalidReason: 'chain_broken' };
  }

  // 6. Check candle-by-candle invalidation, zone entry, TP hit, and 1-hour expiry
  const expiresAt = entryBo.closeTime + SETUP_EXPIRY_MS;
  let enteredZone = false;

  for (const c of entryTfCandles) {
    if (c.time < entryBo.closeTime) continue;

    // SL invalidation: closed candle body closes strictly past SL
    if (c.complete) {
      if (direction === 'SELL' && c.close > slPrice) {
        return { setup: null, invalidReason: 'sl_broken' };
      }
      if (direction === 'BUY' && c.close < slPrice) {
        return { setup: null, invalidReason: 'sl_broken' };
      }
    }

    // Track whether price pulled back into the zone
    if (!enteredZone) {
      if (direction === 'SELL' && c.high >= zoneBottom) {
        enteredZone = true;
      } else if (direction === 'BUY' && c.low <= zoneTop) {
        enteredZone = true;
      }
    }

    // If already entered zone OR High Risk (straight-to-TP allowed), check SL then TP chronologically
    if (enteredZone || tier === 'high') {
      const outcome = evaluateSetupOutcome({ direction, tpPrice, slPrice }, c);
      if (outcome === 'SL') {
        return { setup: null, invalidReason: 'sl_broken' };
      }
      if (outcome === 'TP') {
        return { setup: null, invalidReason: 'tp_hit' };
      }
    }
  }

  // 1-hour expiry if price never pulled back into the zone
  if (!enteredZone && nowMs > expiresAt) {
    return { setup: null, invalidReason: 'expired' };
  }

  const setup: TradeSetup = {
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
    status: enteredZone ? 'AKTIF' : 'SEDIA',
    statusLabel: enteredZone ? 'Dalam Zon (Entry Aktif)' : 'Tunggu Pullback Ke Zon',
    entryPrice,
    entryEdgePrice,
    zoneTop,
    zoneBottom,
    zoneSizePips,
    rawZonePips,
    isSmallZone: zoneSizePips <= cfg.smallZoneMaxPips,
    zoneActionLabel: enteredZone
      ? 'Harga sudah masuk zon'
      : `Tamat ${formatTimeShort(expiresAt)} MYT`,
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
    lockedAt: entryBo.closeTime,
  };

  return { setup };
}

/**
 * High Risk "one setup per M5 BO" rule (user, 23 Dec 2026 18:50 MYT):
 * each same-direction M5 BO may produce only ONE High Risk setup — the first M1 CF that was
 * valid when it confirmed, after the first M1 VR following that M5 BO. Later M1 CFs (same VR or a
 * later VR) under the same M5 BO never produce another setup, even after the first one closes.
 * Deterministic from candles, so it also holds after restarts and in history replay.
 */
interface HighRiskChainPick {
  vr: BreakoutEvent;
  cf: BreakoutEvent;
  /** Setup as it stood right after the CF candle closed (confirms the CF was a valid setup). */
  setupAtConfirm: TradeSetup;
}

function cfFormedValidHighSetup(
  cf: BreakoutEvent,
  dir: 'BUY' | 'SELL',
  instrument: InstrumentId,
  h1Flip: BreakoutEvent,
  h1Breakouts: readonly BreakoutEvent[],
  m1Candles: readonly Candle[]
): TradeSetup | null {
  // Only candles up to and including the CF candle: later price action (TP/SL/expiry) must not
  // change whether this CF was the setup that consumed the M5 BO.
  const candlesAtConfirm = m1Candles.filter((c) => c.time <= cf.time);
  const built = buildValidatedSetup({
    instrument,
    tier: 'high',
    direction: dir,
    directionTf: 'H1',
    tradeTf: 'M5',
    triggerTf: 'M1',
    h1FlipBo: h1Flip,
    entryBo: cf,
    entryTfCandles: candlesAtConfirm,
    h1Breakouts: h1Breakouts.filter((b) => b.closeTime <= cf.closeTime),
    nowMs: cf.closeTime,
    hasVr: true,
    vrTf: 'M1',
    vrNote: '',
    cfNote: '',
    sopSummary: '',
    chainLabel: '',
  });
  return built.setup;
}

function findFirstHighRiskChain(
  m5Bo: BreakoutEvent,
  dir: 'BUY' | 'SELL',
  oppDir: 'BUY' | 'SELL',
  instrument: InstrumentId,
  h1Flip: BreakoutEvent,
  states: Record<Timeframe, TimeframeState>,
  m1Candles: readonly Candle[],
  upperTime: number = Number.POSITIVE_INFINITY
): HighRiskChainPick | null {
  const vrs = states.M1.breakouts.filter(
    (b) =>
      b.direction === oppDir &&
      isStrictlyAfterAnchor(b, m5Bo.closeTime) &&
      b.time < upperTime
  );
  for (let v = 0; v < vrs.length; v++) {
    const vr = vrs[v];
    const nextVrTime = v + 1 < vrs.length ? vrs[v + 1].time : upperTime;
    const cfs = states.M1.breakouts.filter(
      (b) =>
        b.direction === dir &&
        isStrictlyAfterAnchor(b, vr.closeTime) &&
        b.time < nextVrTime
    );
    for (const cf of cfs) {
      const atConfirm = cfFormedValidHighSetup(cf, dir, instrument, h1Flip, states.H1.breakouts, m1Candles);
      if (atConfirm) return { vr, cf, setupAtConfirm: atConfirm };
    }
  }
  return null;
}

/**
 * Exact Teknik Bonker MTF Variant B Scanner.
 * Returns 3 genuinely distinct, non-overlapping risk tiers:
 * - LOW RISK:    H1 flip -> M15 BO searah -> MANDATORY M5 VR -> M5 CF (20p min / +30p SL / TP RR 1:1)
 * - MEDIUM RISK: H1 flip -> M15 BO searah -> M5 BO searah BEFORE M5 VR (yields once M5 VR forms! / TP RR 1:1)
 * - HIGH RISK:   H1 flip -> M5 BO searah -> M1 VR -> M1 CF (10p min / +15p SL / TP RR 1:1)
 *
 * NO fake fallback zones: returns `null` when no valid active setup exists.
 */
export function scanVariantBSetups(
  candlesByTf: Record<Timeframe, Candle[]>,
  instrument: InstrumentId,
  nowMs: number = Date.now()
): VariantBScanResult {
  const states = {} as Record<Timeframe, TimeframeState>;
  for (const tf of STORYLINE_SEQUENCE) {
    states[tf] = analyzeTimeframe(candlesByTf[tf] ?? [], instrument, tf);
  }

  const h1Segments = getH1DirectionSegments(states.H1);
  const h1Anchor = h1Segments.length > 0 ? h1Segments[h1Segments.length - 1] : null;

  const emptyLow: TierScanResult = {
    tier: 'low',
    tierLabel: TIER_RULES.low.tierLabel,
    subtitle: TIER_RULES.low.subtitle,
    setup: null,
    stage: 'Tunggu H1 flip BO',
    chainLabel: 'Tunggu H1 direction-flip BO',
    steps: [
      { label: 'H1 flip BO', done: false },
      { label: 'M15 BO searah', done: false },
      { label: 'M5 VR (lawan)', done: false },
      { label: 'M5 CF (searah)', done: false },
    ],
    reason: 'Belum ada breakout H1 yang muktamad (5 pip melepasi wick bucu).',
  };

  const emptyMed: TierScanResult = {
    tier: 'medium',
    tierLabel: TIER_RULES.medium.tierLabel,
    subtitle: TIER_RULES.medium.subtitle,
    setup: null,
    stage: 'Tunggu H1 flip BO',
    chainLabel: 'Tunggu H1 direction-flip BO',
    steps: [
      { label: 'H1 flip BO', done: false },
      { label: 'M15 BO searah', done: false },
      { label: 'M5 BO terus (pra-VR)', done: false },
    ],
    reason: 'Belum ada breakout H1 yang muktamad (5 pip melepasi wick bucu).',
  };

  const emptyHigh: TierScanResult = {
    tier: 'high',
    tierLabel: TIER_RULES.high.tierLabel,
    subtitle: TIER_RULES.high.subtitle,
    setup: null,
    stage: 'Tunggu H1 flip BO',
    chainLabel: 'Tunggu H1 direction-flip BO',
    steps: [
      { label: 'H1 flip BO', done: false },
      { label: 'M5 BO searah', done: false },
      { label: 'M1 VR (lawan)', done: false },
      { label: 'M1 CF (searah)', done: false },
    ],
    reason: 'Belum ada breakout H1 yang muktamad (5 pip melepasi wick bucu).',
  };

  if (!h1Anchor) {
    return {
      states,
      h1Segments,
      h1Anchor: null,
      tiers: { low: emptyLow, medium: emptyMed, high: emptyHigh },
      setups: { low: null, medium: null, high: null },
      candleCueDaily: states.D1.direction,
      candleCueHourly: states.H1.direction,
    };
  }

  const dir = h1Anchor.direction;
  const oppDir: 'BUY' | 'SELL' = dir === 'BUY' ? 'SELL' : 'BUY';
  const h1Flip = h1Anchor.flipBo;
  const h1LatestBo = h1Anchor.breakouts[h1Anchor.breakouts.length - 1] ?? h1Flip;
  const h1FlipLabel =
    h1LatestBo.time !== h1Flip.time
      ? `H1 ${dir} (flip ${formatTimeShort(h1Flip.time)} · BO ${formatTimeShort(h1LatestBo.time)})`
      : `H1 ${dir} (flip ${formatTimeShort(h1Flip.time)})`;

  // Latest post-H1-flip same-direction M15 BO (Variant B: H1 flip sets direction, track latest M15 structure)
  const m15AfterH1List = states.M15.breakouts.filter(
    (b) => b.direction === dir && isStrictlyAfterAnchor(b, h1Flip.closeTime)
  );
  const m15AfterH1 =
    m15AfterH1List.length > 0 ? m15AfterH1List[m15AfterH1List.length - 1] : undefined;

  // Latest M5 VR (opposite BO on M5 strictly after the latest M15 BO closes)
  const m5VrList = m15AfterH1
    ? states.M5.breakouts.filter(
        (b) => b.direction === oppDir && isStrictlyAfterAnchor(b, m15AfterH1.closeTime)
      )
    : [];
  const m5Vr = m5VrList.length > 0 ? m5VrList[m5VrList.length - 1] : undefined;

  // M5 CF candidates (all same-dir M5 BOs strictly after the latest M5 VR closes; continuations allowed)
  const m5CfCandidates = m5Vr
    ? states.M5.breakouts.filter(
        (b) => b.direction === dir && isStrictlyAfterAnchor(b, m5Vr.closeTime)
      )
    : [];

  // -------------------- LOW RISK --------------------
  let lowResult: TierScanResult;
  if (!m15AfterH1) {
    lowResult = {
      ...emptyLow,
      stage: `Tunggu M15 BO ${dir}`,
      chainLabel: `${h1FlipLabel} → tunggu M15 BO ${dir} → M5 VR → M5 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: false },
        { label: `M5 VR (${oppDir})`, done: false },
        { label: `M5 CF (${dir})`, done: false },
      ],
      reason: `Menunggu M15 buat BO ${dir} selepas candle H1 tutup (${formatTimeShort(h1Flip.closeTime)} MYT).`,
    };
  } else if (!m5Vr) {
    lowResult = {
      ...emptyLow,
      stage: `Tunggu M5 VR (${oppDir})`,
      chainLabel: `${h1FlipLabel} → M15 BO ${dir} (${formatTimeShort(m15AfterH1.time)}) → tunggu M5 VR → M5 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: `M5 VR (${oppDir})`, done: false },
        { label: `M5 CF (${dir})`, done: false },
      ],
      reason: `M15 sudah sah BO ${dir}. Menunggu BO lawan pertama (VR ${oppDir}) di M5.`,
    };
  } else if (m5CfCandidates.length === 0) {
    lowResult = {
      ...emptyLow,
      stage: `Tunggu M5 CF (${dir})`,
      chainLabel: `${h1FlipLabel} → M15 BO ${dir} (${formatTimeShort(m15AfterH1.time)}) → M5 VR (${formatTimeShort(m5Vr.time)}) → tunggu M5 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: `M5 VR (${oppDir})`, done: true, time: m5Vr.time },
        { label: `M5 CF (${dir})`, done: false },
      ],
      reason: `M5 VR sudah lengkap. Menunggu M5 buat BO ${dir} (CF) untuk mengunci zon entry.`,
    };
  } else {
    let validLowSetup: TradeSetup | null = null;
    let lastReason: InvalidationReason | undefined;

    for (let i = m5CfCandidates.length - 1; i >= 0; i--) {
      const cfBo = m5CfCandidates[i];
      const chainLabel = `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) → M5 VR (${formatTimeShort(m5Vr.time)}) → M5 CF (${formatTimeShort(cfBo.time)})`;
      const built = buildValidatedSetup({
        instrument,
        tier: 'low',
        direction: dir,
        directionTf: 'H1',
        tradeTf: 'M15',
        triggerTf: 'M5',
        h1FlipBo: h1Flip,
        entryBo: cfBo,
        entryTfCandles: candlesByTf.M5 ?? [],
        h1Breakouts: states.H1.breakouts,
        nowMs,
        hasVr: true,
        vrTf: 'M5',
        vrNote: `M5 VR (${oppDir}) disahkan pada ${formatTimeShort(m5Vr.time)} MYT.`,
        cfNote: `M5 CF (${dir}) disahkan pada ${formatTimeShort(cfBo.time)} MYT.`,
        sopSummary: `SOP Varian B: H1 flip ${dir} → M15 BO → M5 VR → M5 CF. Zon min 20p, SL +30p, TP RR 1:1.`,
        chainLabel,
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
    const reasonText =
      lastReason === 'expired'
        ? `M5 CF (${formatTimeShort(latestCf.time)} MYT) telah tamat tempoh 1 jam tanpa pullback.`
        : lastReason === 'sl_broken'
        ? `Zon M5 CF (${formatTimeShort(latestCf.time)} MYT) dibatalkan kerana body candle tutup melepasi SL.`
        : lastReason === 'tp_hit'
        ? `Zon M5 CF (${formatTimeShort(latestCf.time)} MYT) sudah mencapai sasaran TP.`
        : lastReason === 'chain_broken'
        ? 'Rantaian terbatal oleh flip H1 berlawanan.'
        : 'Menunggu M5 CF baharu yang sah (TP tidak berada di dalam zon).';

    lowResult = {
      tier: 'low',
      tierLabel: TIER_RULES.low.tierLabel,
      subtitle: TIER_RULES.low.subtitle,
      setup: validLowSetup,
      stage: validLowSetup ? validLowSetup.statusLabel : 'Tunggu M5 CF baharu',
      chainLabel: validLowSetup
        ? validLowSetup.chainLabel
        : `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) → M5 VR (${formatTimeShort(m5Vr.time)}) → tunggu M5 CF baharu`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: `M5 VR (${oppDir})`, done: true, time: m5Vr.time },
        { label: `M5 CF (${dir})`, done: Boolean(validLowSetup), time: latestCf.time },
      ],
      reason: validLowSetup ? undefined : reasonText,
    };
  }

  // -------------------- MEDIUM RISK (Direct M5 Entry, yields after M5 VR!) --------------------
  let medResult: TierScanResult;
  if (!m15AfterH1) {
    medResult = {
      ...emptyMed,
      stage: `Tunggu M15 BO ${dir}`,
      chainLabel: `${h1FlipLabel} → tunggu M15 BO ${dir} → M5 BO terus`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: false },
        { label: `M5 BO ${dir} (pra-VR)`, done: false },
      ],
      reason: `Menunggu M15 buat BO ${dir} selepas candle H1 tutup (${formatTimeShort(h1Flip.closeTime)} MYT).`,
    };
  } else if (m5Vr) {
    // CRITICAL NON-OVERLAP RULE: Automatically yield to Low Risk once M5 VR forms!
    medResult = {
      tier: 'medium',
      tierLabel: TIER_RULES.medium.tierLabel,
      subtitle: TIER_RULES.medium.subtitle,
      setup: null,
      stage: 'Diserahkan ke Low Risk',
      chainLabel: `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) → M5 VR terbentuk (${formatTimeShort(m5Vr.time)})`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
        { label: 'M5 VR terbentuk (serah ke Low)', done: true, time: m5Vr.time },
      ],
      reason: 'Diserahkan kepada Low Risk (M5 VR telah terbentuk). Tiada zon bertindih dipaparkan.',
      yieldedToLow: true,
    };
  } else {
    const directM5Bos = states.M5.breakouts.filter(
      (b) => b.direction === dir && isStrictlyAfterAnchor(b, m15AfterH1.closeTime)
    );
    if (directM5Bos.length === 0) {
      medResult = {
        ...emptyMed,
        stage: `Tunggu M5 BO ${dir} (pra-VR)`,
        chainLabel: `${h1FlipLabel} → M15 BO ${dir} (${formatTimeShort(m15AfterH1.time)}) → tunggu M5 BO ${dir}`,
        steps: [
          { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
          { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
          { label: `M5 BO ${dir} (pra-VR)`, done: false },
        ],
        reason: `M5 VR belum terbentuk. Menunggu M5 BO ${dir} terus untuk entry Medium Risk.`,
      };
    } else {
      let validMedSetup: TradeSetup | null = null;
      let lastReason: InvalidationReason | undefined;

      for (let i = directM5Bos.length - 1; i >= 0; i--) {
        const m5Bo = directM5Bos[i];
        const chainLabel = `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) → M5 BO terus (${formatTimeShort(m5Bo.time)})`;
        const built = buildValidatedSetup({
          instrument,
          tier: 'medium',
          direction: dir,
          directionTf: 'H1',
          tradeTf: 'M15',
          triggerTf: 'M5',
          h1FlipBo: h1Flip,
          entryBo: m5Bo,
          entryTfCandles: candlesByTf.M5 ?? [],
          h1Breakouts: states.H1.breakouts,
          nowMs,
          hasVr: false,
          vrTf: null,
          vrNote: 'Entry terus sebelum M5 VR terbentuk (akan diserahkan ke Low Risk jika VR muncul).',
          cfNote: `M5 BO ${dir} terus disahkan pada ${formatTimeShort(m5Bo.time)} MYT.`,
          sopSummary: `Medium Risk: H1 flip ${dir} → M15 BO → M5 BO terus (pra-VR). Zon min 20p, SL +30p, TP RR 1:1.`,
          chainLabel,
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
      const reasonText =
        lastReason === 'expired'
          ? `M5 BO terus (${formatTimeShort(latestDirect.time)} MYT) tamat tempoh 1 jam tanpa pullback.`
          : lastReason === 'sl_broken'
          ? `Zon M5 BO terus (${formatTimeShort(latestDirect.time)} MYT) dibatalkan (body candle tutup lepas SL).`
          : lastReason === 'tp_hit'
          ? `Zon M5 BO terus (${formatTimeShort(latestDirect.time)} MYT) sudah kena TP.`
          : 'Menunggu M5 BO terus yang sah sebelum M5 VR terbentuk.';

      medResult = {
        tier: 'medium',
        tierLabel: TIER_RULES.medium.tierLabel,
        subtitle: TIER_RULES.medium.subtitle,
        setup: validMedSetup,
        stage: validMedSetup ? validMedSetup.statusLabel : 'Tunggu M5 BO terus baharu',
        chainLabel: validMedSetup
          ? validMedSetup.chainLabel
          : `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15AfterH1.time)}) → tunggu M5 BO baharu`,
        steps: [
          { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
          { label: `M15 BO ${dir}`, done: true, time: m15AfterH1.time },
          { label: `M5 BO ${dir} (pra-VR)`, done: Boolean(validMedSetup), time: latestDirect.time },
        ],
        reason: validMedSetup ? undefined : reasonText,
      };
    }
  }

  // -------------------- HIGH RISK (Early M1 Confirmation: H1 -> M5 -> M1 VR -> M1 CF) --------------------
  const m5AfterH1List = states.M5.breakouts.filter(
    (b) => b.direction === dir && isStrictlyAfterAnchor(b, h1Flip.closeTime)
  );
  const m5AfterH1 =
    m5AfterH1List.length > 0 ? m5AfterH1List[m5AfterH1List.length - 1] : undefined;

  // One setup per M5 BO: lock onto the FIRST valid M1 VR -> M1 CF chain after the latest M5 BO.
  const firstHighChain = m5AfterH1
    ? findFirstHighRiskChain(
        m5AfterH1,
        dir,
        oppDir,
        instrument,
        h1Flip,
        states,
        candlesByTf.M1 ?? []
      )
    : null;
  const m1VrList = m5AfterH1
    ? states.M1.breakouts.filter(
        (b) => b.direction === oppDir && isStrictlyAfterAnchor(b, m5AfterH1.closeTime)
      )
    : [];
  const m1Vr = firstHighChain
    ? firstHighChain.vr
    : m1VrList.length > 0
    ? m1VrList[m1VrList.length - 1]
    : undefined;

  const m1CfCandidates = firstHighChain ? [firstHighChain.cf] : [];

  let highResult: TierScanResult;
  if (!m5AfterH1) {
    highResult = {
      ...emptyHigh,
      stage: `Tunggu M5 BO ${dir}`,
      chainLabel: `${h1FlipLabel} → tunggu M5 BO ${dir} → M1 VR → M1 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: false },
        { label: `M1 VR (${oppDir})`, done: false },
        { label: `M1 CF (${dir})`, done: false },
      ],
      reason: `Menunggu M5 buat BO ${dir} selepas candle H1 tutup (${formatTimeShort(h1Flip.closeTime)} MYT).`,
    };
  } else if (!m1Vr) {
    highResult = {
      ...emptyHigh,
      stage: `Tunggu M1 VR (${oppDir})`,
      chainLabel: `${h1FlipLabel} → M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)}) → tunggu M1 VR → M1 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: false },
        { label: `M1 CF (${dir})`, done: false },
      ],
      reason: `M5 sudah sah BO ${dir}. Menunggu BO lawan pertama (VR ${oppDir}) di M1.`,
    };
  } else if (m1CfCandidates.length === 0) {
    highResult = {
      ...emptyHigh,
      stage: `Tunggu M1 CF (${dir})`,
      chainLabel: `${h1FlipLabel} → M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)}) → M1 VR (${formatTimeShort(m1Vr.time)}) → tunggu M1 CF`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: true, time: m1Vr.time },
        { label: `M1 CF (${dir})`, done: false },
      ],
      reason: `M1 VR sudah lengkap. Menunggu M1 buat BO ${dir} (CF) untuk entry ketat.`,
    };
  } else {
    let validHighSetup: TradeSetup | null = null;
    let lastReason: InvalidationReason | undefined;

    for (let i = m1CfCandidates.length - 1; i >= 0; i--) {
      const m1Cf = m1CfCandidates[i];
      const chainLabel = `${h1FlipLabel} → M5 ${dir} (${formatTimeShort(m5AfterH1.time)}) → M1 VR (${formatTimeShort(m1Vr.time)}) → M1 CF (${formatTimeShort(m1Cf.time)})`;
      const built = buildValidatedSetup({
        instrument,
        tier: 'high',
        direction: dir,
        directionTf: 'H1',
        tradeTf: 'M5',
        triggerTf: 'M1',
        h1FlipBo: h1Flip,
        entryBo: m1Cf,
        entryTfCandles: candlesByTf.M1 ?? [],
        h1Breakouts: states.H1.breakouts,
        nowMs,
        hasVr: true,
        vrTf: 'M1',
        vrNote: `M1 VR (${oppDir}) disahkan pada ${formatTimeShort(m1Vr.time)} MYT.`,
        cfNote: `M1 CF (${dir}) disahkan pada ${formatTimeShort(m1Cf.time)} MYT.`,
        sopSummary: `High Risk (Entry Awal M1): H1 flip ${dir} → M5 BO → M1 VR → M1 CF. Zon min 10p, SL +15p, TP RR 1:1.`,
        chainLabel,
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
    const reasonText =
      lastReason === 'expired'
        ? `M1 CF (${formatTimeShort(latestM1Cf.time)} MYT) tamat tempoh 1 jam tanpa pullback.`
        : lastReason === 'sl_broken'
        ? `Zon M1 CF (${formatTimeShort(latestM1Cf.time)} MYT) dibatalkan (body candle tutup lepas SL).`
        : lastReason === 'tp_hit'
        ? `Zon M1 CF (${formatTimeShort(latestM1Cf.time)} MYT) sudah mencapai sasaran TP.`
        : 'Menunggu M1 CF baharu yang sah (TP tidak berada di dalam zon).';

    highResult = {
      tier: 'high',
      tierLabel: TIER_RULES.high.tierLabel,
      subtitle: TIER_RULES.high.subtitle,
      setup: validHighSetup,
      stage: validHighSetup ? validHighSetup.statusLabel : 'Tunggu M1 CF baharu',
      chainLabel: validHighSetup
        ? validHighSetup.chainLabel
        : `${h1FlipLabel} → M5 ${dir} (${formatTimeShort(m5AfterH1.time)}) → M1 VR (${formatTimeShort(m1Vr.time)}) → tunggu M1 CF baharu`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir}`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: true, time: m1Vr.time },
        { label: `M1 CF (${dir})`, done: Boolean(validHighSetup), time: latestM1Cf.time },
      ],
      reason: validHighSetup ? undefined : reasonText,
    };
  }

  if (m5AfterH1 && firstHighChain && !highResult.setup) {
    // The single setup from this M5 BO already finished (TP / SL / expired / broken).
    const usedCf = firstHighChain.cf;
    highResult = {
      tier: 'high',
      tierLabel: TIER_RULES.high.tierLabel,
      subtitle: TIER_RULES.high.subtitle,
      setup: null,
      stage: `M5 BO sudah diguna — tunggu M5 BO ${dir} baru`,
      chainLabel: `${h1FlipLabel} → M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)}) sudah diguna (M1 VR ${formatTimeShort(firstHighChain.vr.time)} → M1 CF ${formatTimeShort(usedCf.time)}) → tunggu M5 BO ${dir} baru`,
      steps: [
        { label: `H1 ${dir} flip`, done: true, time: h1Flip.time },
        { label: `M5 BO ${dir} (sudah diguna)`, done: true, time: m5AfterH1.time },
        { label: `M1 VR (${oppDir})`, done: true, time: firstHighChain.vr.time },
        { label: `M1 CF (${dir})`, done: true, time: usedCf.time },
      ],
      reason: `M5 BO ${dir} (${formatTimeShort(m5AfterH1.time)} MYT) sudah digunakan sekali untuk setup High Risk. M1 CF/VR seterusnya di bawah M5 BO yang sama tidak dikira. Menunggu M5 BO ${dir} baharu.`,
    };
  }

  return {
    states,
    h1Segments,
    h1Anchor,
    tiers: {
      low: lowResult,
      medium: medResult,
      high: highResult,
    },
    setups: {
      low: lowResult.setup,
      medium: medResult.setup,
      high: highResult.setup,
    },
    candleCueDaily: states.D1.direction,
    candleCueHourly: states.H1.direction,
  };
}

/**
 * Computes exact USD risk for a given SL distance and lot size.
 * Matches Kelas 2 PDF p.16 table (e.g., Gold 18 pip @ 0.01 lot = $1.80, @ 0.10 lot = $18).
 */
export function calculateLotRisk(
  slPips: number,
  lotSize: number,
  instrument: InstrumentId
): number {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const lotMultiplier = lotSize / 0.01;
  return Math.round(slPips * cfg.pipValuePer001Lot * lotMultiplier * 100) / 100;
}

export interface TrackedReconcileResult {
  nextTracked: Partial<Record<RiskTier, TradeSetup>>;
  resolved: HistoryEntry[];
  newlyActivated: TradeSetup[];
}

/**
 * Evaluates a setup chronologically across trigger-TF candles from entryBoCloseTime.
 * - Low & Medium Risk require a pullback touch into the zone before counting TP/SL.
 * - High Risk counts straight-to-TP runs (without needing a pullback) as TP, while still
 *   checking SL before TP on every candle in strict chronological order.
 */
export function evaluateSetupCandlesOutcome(
  setup: Pick<
    TradeSetup,
    | 'direction'
    | 'riskTier'
    | 'zoneTop'
    | 'zoneBottom'
    | 'tpPrice'
    | 'slPrice'
    | 'entryBoCloseTime'
    | 'enteredZone'
    | 'triggerTf'
  >,
  candles: readonly Candle[],
  options?: { maxTimeMs?: number; expiresAtMs?: number }
): { outcome: TradeOutcome; closedAt: number; straightToTp: boolean } | null {
  let entered = setup.enteredZone;
  const tfMs = TF_TO_MS[setup.triggerTf];
  const maxTimeMs = options?.maxTimeMs ?? Number.POSITIVE_INFINITY;
  const expiresAtMs = options?.expiresAtMs ?? Number.POSITIVE_INFINITY;

  for (const c of candles) {
    if (c.time < setup.entryBoCloseTime) continue;
    if (c.time >= maxTimeMs) break;
    if (!entered && c.time > expiresAtMs) break;

    if (!entered) {
      if (setup.direction === 'SELL' && c.high >= setup.zoneBottom) {
        entered = true;
      } else if (setup.direction === 'BUY' && c.low <= setup.zoneTop) {
        entered = true;
      }
    }

    if (entered || setup.riskTier === 'high') {
      const outcome = evaluateSetupOutcome(setup, c);
      if (outcome) {
        return {
          outcome,
          closedAt: c.complete ? c.time + tfMs : c.time,
          straightToTp: outcome === 'TP' && !entered,
        };
      }
    }
  }
  return null;
}

/**
 * Independent per-tier lifecycle tracker.
 * - Each tier tracks its own unique setup ID independently (1 SL never logs 3 fake losses).
 * - Low & Medium Risk record TP/SL when a setup that entered the zone hits TP or SL.
 * - High Risk ALSO records straight-to-TP wins (without pullback) in daily & monthly winrate,
 *   while still prioritizing SL if SL is hit before TP.
 * - Completed/expired/broken setups are immediately cleared so stale zones never stay active.
 */
export function reconcileTrackedSetups(
  previousTracked: Partial<Record<RiskTier, TradeSetup>> | undefined,
  candidates: Record<RiskTier, TradeSetup | null>,
  latestCandleByTf: Partial<Record<Timeframe, Pick<Candle, 'high' | 'low' | 'close' | 'complete'> | null>>,
  nowMs: number = Date.now(),
  resolvedIds: Set<string> = new Set(),
  emitNewAlerts: boolean = true,
  candlesByTf?: Partial<Record<Timeframe, readonly Candle[]>>
): TrackedReconcileResult {
  const tiers: RiskTier[] = ['low', 'medium', 'high'];
  const nextTracked: Partial<Record<RiskTier, TradeSetup>> = {};
  const resolved: HistoryEntry[] = [];
  const newlyActivated: TradeSetup[] = [];

  for (const tier of tiers) {
    const prev = previousTracked?.[tier];
    const cand = candidates[tier];

    if (prev && !resolvedIds.has(prev.id)) {
      const tfCandles = candlesByTf?.[prev.triggerTf];
      let outcome: TradeOutcome | null = null;
      let closedAt = nowMs;
      let straightToTp = false;

      if (tfCandles && tfCandles.length > 0) {
        const evalRes = evaluateSetupCandlesOutcome(prev, tfCandles, {
          expiresAtMs: prev.expiresAt,
        });
        if (evalRes) {
          outcome = evalRes.outcome;
          closedAt = Math.min(nowMs, evalRes.closedAt);
          straightToTp = evalRes.straightToTp;
        }
      } else {
        const candle = latestCandleByTf[prev.triggerTf] ?? latestCandleByTf.M5 ?? null;
        if (candle && (prev.enteredZone || prev.riskTier === 'high')) {
          outcome = evaluateSetupOutcome(prev, candle);
          straightToTp = outcome === 'TP' && !prev.enteredZone;
        }
      }

      if (outcome) {
        resolvedIds.add(prev.id);
        const pips = outcome === 'TP' ? prev.tpPips : -prev.slPips;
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
          note: straightToTp
            ? `${prev.tierLabel} · Terus ke TP · ${prev.chainLabel}`
            : `${prev.tierLabel} · ${prev.chainLabel}`,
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
        // Keep exact locked zone/entry/TP/SL prices; only refresh enteredZone status
        nextTracked[tier] = {
          ...prev,
          enteredZone: prev.enteredZone || cand.enteredZone,
          status: prev.enteredZone || cand.enteredZone ? 'AKTIF' : 'SEDIA',
          statusLabel:
            prev.enteredZone || cand.enteredZone
              ? 'Dalam Zon (Entry Aktif)'
              : 'Tunggu Pullback Ke Zon',
          zoneActionLabel:
            prev.enteredZone || cand.enteredZone
              ? 'Harga sudah masuk zon'
              : `Tamat ${formatTimeShort(prev.expiresAt)} MYT`,
        };
      }
    }
  }

  return { nextTracked, resolved, newlyActivated };
}

/**
 * Checks whether a candle touched a setup's TP or SL (conservative SL priority).
 */
export function evaluateSetupOutcome(
  setup: Pick<TradeSetup, 'direction' | 'tpPrice' | 'slPrice'>,
  candle: Pick<Candle, 'high' | 'low'>
): TradeOutcome | null {
  if (setup.direction === 'BUY') {
    if (candle.low <= setup.slPrice) return 'SL';
    if (candle.high >= setup.tpPrice) return 'TP';
  } else {
    if (candle.high >= setup.slPrice) return 'SL';
    if (candle.low <= setup.tpPrice) return 'TP';
  }
  return null;
}

function summarizePeriod(entries: readonly HistoryEntry[]): WinratePeriod {
  const tiers: RiskTier[] = ['low', 'medium', 'high'];
  const byTier = {} as Record<RiskTier, TierWinrate>;

  for (const t of tiers) {
    const sub = entries.filter((e) => e.riskTier === t);
    const wins = sub.filter((e) => e.outcome === 'TP').length;
    const losses = sub.filter((e) => e.outcome === 'SL').length;
    const total = wins + losses;
    byTier[t] = {
      tier: t,
      wins,
      losses,
      total,
      winrate: total > 0 ? Math.round((wins / total) * 1000) / 10 : 0,
      netPips: Math.round(sub.reduce((acc, e) => acc + e.pips, 0) * 10) / 10,
    };
  }

  const wins = entries.filter((e) => e.outcome === 'TP').length;
  const losses = entries.filter((e) => e.outcome === 'SL').length;
  const total = wins + losses;

  const goldEntries = entries.filter((e) => e.instrument === 'XAU_USD');
  const goldWins = goldEntries.filter((e) => e.outcome === 'TP').length;
  const goldWinrate =
    goldEntries.length > 0 ? Math.round((goldWins / goldEntries.length) * 1000) / 10 : 0;

  const wtiEntries = entries.filter((e) => e.instrument === 'WTICO_USD');
  const wtiWins = wtiEntries.filter((e) => e.outcome === 'TP').length;
  const wtiWinrate =
    wtiEntries.length > 0 ? Math.round((wtiWins / wtiEntries.length) * 1000) / 10 : 0;

  return {
    wins,
    losses,
    total,
    winrate: total > 0 ? Math.round((wins / total) * 1000) / 10 : 0,
    netPips: Math.round(entries.reduce((acc, e) => acc + e.pips, 0) * 10) / 10,
    goldWinrate,
    wtiWinrate,
    byTier,
  };
}

/**
 * Computes daily and monthly winrate statistics using Malaysia Time (MYT, UTC+8).
 */
/**
 * Evaluates real completed Variant B setups across the available broker candle window
 * for both Gold (XAU_USD) and WTI (WTICO_USD), using exact RR 1:1 levels.
 * - Low & Medium Risk: counted when price enters the zone within 1h and hits TP or SL.
 * - High Risk: straight-to-TP runs (without needing pullback) are counted as TP wins,
 *   while SL-first hits are counted as SL losses in true chronological candle order.
 */
export function collectResolvedHistoryFromCandles(
  candlesByTf: Record<Timeframe, Candle[]>,
  instrument: InstrumentId,
  nowMs: number = Date.now()
): HistoryEntry[] {
  const cfg = INSTRUMENT_CONFIG[instrument];
  const states: Record<Timeframe, TimeframeState> = {
    M1: analyzeTimeframe(candlesByTf.M1 ?? [], instrument, 'M1'),
    M5: analyzeTimeframe(candlesByTf.M5 ?? [], instrument, 'M5'),
    M15: analyzeTimeframe(candlesByTf.M15 ?? [], instrument, 'M15'),
    M30: analyzeTimeframe(candlesByTf.M30 ?? [], instrument, 'M30'),
    H1: analyzeTimeframe(candlesByTf.H1 ?? [], instrument, 'H1'),
    H4: analyzeTimeframe(candlesByTf.H4 ?? [], instrument, 'H4'),
    D1: analyzeTimeframe(candlesByTf.D1 ?? [], instrument, 'D1'),
  };

  const h1Segments = getH1DirectionSegments(states.H1);
  if (h1Segments.length === 0) return [];

  const resolved: HistoryEntry[] = [];
  const seenIds = new Set<string>();
  const lastClosedByTier: Record<RiskTier, number> = { low: 0, medium: 0, high: 0 };

  const recordCandidate = (params: {
    tier: RiskTier;
    direction: 'BUY' | 'SELL';
    tradeTf: Timeframe;
    triggerTf: Timeframe;
    entryBo: BreakoutEvent;
    triggerCandles: readonly Candle[];
    nextH1FlipTime: number;
    chainLabel: string;
  }) => {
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
        triggerTf,
      },
      triggerCandles,
      {
        maxTimeMs: Math.min(nextH1FlipTime, nowMs + 1),
        expiresAtMs: entryBo.closeTime + SETUP_EXPIRY_MS,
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
      directionTf: 'H1',
      tradeTf: triggerTf,
      entryPrice: levels.entryPrice,
      zoneTop: levels.zoneTop,
      zoneBottom: levels.zoneBottom,
      tpPrice: levels.tpPrice,
      slPrice: levels.slPrice,
      outcome: evalRes.outcome,
      pips: evalRes.outcome === 'TP' ? levels.tpPips : -levels.slPips,
      openedAt: entryBo.closeTime,
      closedAt,
      note: evalRes.straightToTp
        ? `${rule.tierLabel} · Terus ke TP · ${chainLabel}`
        : `${rule.tierLabel} · ${chainLabel}`,
    });
  };

  for (let segIdx = 0; segIdx < h1Segments.length; segIdx++) {
    const seg = h1Segments[segIdx];
    const h1Flip = seg.flipBo;
    const dir = seg.direction;
    const oppDir: 'BUY' | 'SELL' = dir === 'BUY' ? 'SELL' : 'BUY';
    const nextH1FlipTime =
      segIdx + 1 < h1Segments.length
        ? h1Segments[segIdx + 1].flipBo.time
        : Number.POSITIVE_INFINITY;
    const h1FlipLabel = `H1 flip ${dir} (${formatTimeShort(h1Flip.time)})`;

    // M15 BOs in this H1 segment
    const m15Bos = states.M15.breakouts.filter(
      (b) =>
        b.direction === dir &&
        isStrictlyAfterAnchor(b, h1Flip.closeTime) &&
        b.time < nextH1FlipTime
    );

    for (let i = 0; i < m15Bos.length; i++) {
      const m15Bo = m15Bos[i];
      const nextM15Time = i + 1 < m15Bos.length ? m15Bos[i + 1].time : nextH1FlipTime;

      const m5Vrs = states.M5.breakouts.filter(
        (b) =>
          b.direction === oppDir &&
          isStrictlyAfterAnchor(b, m15Bo.closeTime) &&
          b.time < nextM15Time
      );
      const firstM5Vr = m5Vrs[0];

      // Medium Risk: direct M5 BO before first M5 VR
      const medUpper = firstM5Vr ? firstM5Vr.time : nextM15Time;
      const directM5Bos = states.M5.breakouts.filter(
        (b) =>
          b.direction === dir &&
          isStrictlyAfterAnchor(b, m15Bo.closeTime) &&
          b.time < medUpper
      );
      for (const m5Bo of directM5Bos) {
        recordCandidate({
          tier: 'medium',
          direction: dir,
          tradeTf: 'M15',
          triggerTf: 'M5',
          entryBo: m5Bo,
          triggerCandles: candlesByTf.M5 ?? [],
          nextH1FlipTime,
          chainLabel: `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15Bo.time)}) → M5 BO terus (${formatTimeShort(m5Bo.time)})`,
        });
      }

      // Low Risk: M5 CF after M5 VR
      for (let v = 0; v < m5Vrs.length; v++) {
        const vr = m5Vrs[v];
        const nextVrTime = v + 1 < m5Vrs.length ? m5Vrs[v + 1].time : nextM15Time;
        const m5Cfs = states.M5.breakouts.filter(
          (b) =>
            b.direction === dir &&
            isStrictlyAfterAnchor(b, vr.closeTime) &&
            b.time < nextVrTime
        );
        for (const cf of m5Cfs) {
          recordCandidate({
            tier: 'low',
            direction: dir,
            tradeTf: 'M15',
            triggerTf: 'M5',
            entryBo: cf,
            triggerCandles: candlesByTf.M5 ?? [],
            nextH1FlipTime,
            chainLabel: `${h1FlipLabel} → M15 ${dir} (${formatTimeShort(m15Bo.time)}) → M5 VR (${formatTimeShort(vr.time)}) → M5 CF (${formatTimeShort(cf.time)})`,
          });
        }
      }
    }

    // High Risk: M5 BO -> M1 VR -> M1 CF (counts straight-to-TP without pullback!)
    // One setup per M5 BO: only the first valid M1 VR -> M1 CF chain is recorded.
    const m5Bos = states.M5.breakouts.filter(
      (b) =>
        b.direction === dir &&
        isStrictlyAfterAnchor(b, h1Flip.closeTime) &&
        b.time < nextH1FlipTime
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
        tier: 'high',
        direction: dir,
        tradeTf: 'M5',
        triggerTf: 'M1',
        entryBo: chain.cf,
        triggerCandles: candlesByTf.M1 ?? [],
        nextH1FlipTime,
        chainLabel: `${h1FlipLabel} → M5 ${dir} (${formatTimeShort(m5Bo.time)}) → M1 VR (${formatTimeShort(chain.vr.time)}) → M1 CF (${formatTimeShort(chain.cf.time)})`,
      });
    }
  }

  return resolved.sort((a, b) => b.closedAt - a.closedAt);
}

/**
 * Merges multiple HistoryEntry lists, deduplicating by entry ID and sorting newest first.
 */
export function mergeHistoryEntries(
  ...lists: readonly (readonly HistoryEntry[])[]
): HistoryEntry[] {
  const byId = new Map<string, HistoryEntry>();
  for (const list of lists) {
    for (const entry of list) {
      if (!byId.has(entry.id)) {
        byId.set(entry.id, entry);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.closedAt - a.closedAt);
}

export function computeWinrate(
  history: readonly HistoryEntry[],
  nowMs: number
): WinrateStats {
  const nowMyt = new Date(nowMs + MYT_OFFSET_MS);
  const year = nowMyt.getUTCFullYear();
  const month = nowMyt.getUTCMonth();
  const day = nowMyt.getUTCDate();

  const dailyEntries = history.filter((e) => {
    const d = new Date(e.closedAt + MYT_OFFSET_MS);
    return (
      d.getUTCFullYear() === year &&
      d.getUTCMonth() === month &&
      d.getUTCDate() === day
    );
  });

  const monthlyEntries = history.filter((e) => {
    const d = new Date(e.closedAt + MYT_OFFSET_MS);
    return d.getUTCFullYear() === year && d.getUTCMonth() === month;
  });

  return {
    daily: summarizePeriod(dailyEntries),
    monthly: summarizePeriod(monthlyEntries),
  };
}

export function formatPrice(price: number, instrument: InstrumentId): string {
  const decimals = INSTRUMENT_CONFIG[instrument].decimals;
  return price.toFixed(decimals);
}

export function formatSignedPips(pips: number): string {
  const rounded = Math.round(pips * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(rounded % 1 === 0 ? 0 : 1)} pip`;
}

/**
 * Always formats time in Malaysia Time (MYT, UTC+8 / Asia/Kuala_Lumpur).
 */
export function formatTimeShort(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

/**
 * Always formats date & time in Malaysia Time (MYT, UTC+8 / Asia/Kuala_Lumpur).
 */
export function formatDateTimeShort(ms: number): string {
  const parts = new Intl.DateTimeFormat('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')} ${get('month')}, ${get('hour')}:${get('minute')} MYT`;
}
