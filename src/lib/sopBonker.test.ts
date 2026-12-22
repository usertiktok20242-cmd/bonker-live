import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeedHistory } from '../data/seedHistory';
import {
  analyzeTimeframe,
  calculateLotRisk,
  computeMA1,
  computeWinrate,
  detectPivots,
  evaluateSetupOutcome,
  getH1DirectionSegments,
  reconcileTrackedSetups,
  scanVariantBSetups,
  TF_TO_MS,
} from './sopBonker';
import type { Candle, HistoryEntry, Timeframe } from '../types/trading';

function makeCandles(
  closes: number[],
  tf: Timeframe = 'M15',
  startMs: number = Date.UTC(2026, 11, 21, 8, 0, 0),
  wickPad: number = 0.2
): Candle[] {
  const tfMs = TF_TO_MS[tf];
  return closes.map((close, idx) => {
    const open = idx === 0 ? close - 0.1 : closes[idx - 1];
    return {
      time: startMs + idx * tfMs,
      open,
      high: Math.max(open, close) + wickPad,
      low: Math.min(open, close) - wickPad,
      close,
      volume: 100 + idx,
      complete: true,
    };
  });
}

function emptyByTf(): Record<Timeframe, Candle[]> {
  return {
    M1: [],
    M5: [],
    M15: [],
    M30: [],
    H1: [],
    H4: [],
    D1: [],
  };
}

/**
 * Helper to create a clean decisive BO BUY sequence on a timeframe starting at `startMs`.
 * Returns candles whose decisive BO BUY closes at the candle right after `triggerIdx`.
 */
function buildBuyBoCandles(
  tf: Timeframe,
  startMs: number,
  base: number,
  swingHigh: number,
  swingLow: number,
  breakClose: number,
  wickPad: number = 0.1
): Candle[] {
  return makeCandles(
    [base, swingHigh, base + (swingHigh - base) * 0.4, swingLow, swingLow + 0.3, breakClose],
    tf,
    startMs,
    wickPad
  );
}

/**
 * Helper to create a clean decisive BO SELL sequence on a timeframe starting at `startMs`.
 */
function buildSellBoCandles(
  tf: Timeframe,
  startMs: number,
  base: number,
  swingLow: number,
  swingHigh: number,
  breakClose: number,
  wickPad: number = 0.1
): Candle[] {
  return makeCandles(
    [base, swingLow, base - (base - swingLow) * 0.4, swingHigh, swingHigh - 0.3, breakClose],
    tf,
    startMs,
    wickPad
  );
}

test('createSeedHistory returns empty array (zero fake seeded trades)', () => {
  assert.deepEqual(createSeedHistory(), []);
});

test('computeMA1 returns exact candle close values', () => {
  const candles = makeCandles([3620, 3622.5, 3621, 3624]);
  assert.deepEqual(computeMA1(candles), [3620, 3622.5, 3621, 3624]);
});

test('detectPivots finds true V/inverted-V pivots with tipWickPrice and ignores smooth lekuk', () => {
  const candles = makeCandles([100, 103, 106, 110, 107, 102, 105, 109], 'M15', Date.UTC(2026, 11, 21, 8, 0, 0), 0.3);
  const pivots = detectPivots(candles);
  assert.equal(pivots.length, 2);
  assert.equal(pivots[0].type, 'R');
  assert.equal(pivots[0].price, 110);
  assert.ok(pivots[0].tipWickPrice >= 110.3);
  assert.equal(pivots[1].type, 'S');
  assert.equal(pivots[1].price, 102);
  assert.ok(pivots[1].tipWickPrice <= 101.7);
});

test('analyzeTimeframe enforces decisive 5-pip body-close beyond swing-tip area wick', () => {
  // R close = 3620.0, wick pad = 0.8 -> tip-area wick high = 3620.8.
  // Decisive BO BUY on Gold requires close >= 3620.8 + 0.50 = 3621.30!
  const candles = makeCandles(
    [3618, 3620.0, 3619.0, 3617.0, 3618.5, 3620.5, 3621.1, 3621.4],
    'M15',
    Date.UTC(2026, 11, 21, 8, 0, 0),
    0.8
  );
  // Force index 5 (close=3620.5) past R close (3620.0) but BELOW wick (3620.8) -> MUST NOT trigger
  // Force index 6 (close=3621.1) past wick (3620.8) by only 3 pips (< 5 pips) -> MUST NOT trigger
  // Index 7 (close=3621.4) is >= 3620.8 + 0.50 (6 pips past wick) -> TRIGGERS!
  candles[1].high = 3620.8;
  candles[5].high = 3620.7;
  candles[6].high = 3621.2;

  const state = analyzeTimeframe(candles, 'XAU_USD', 'M15');
  assert.equal(state.breakouts.length, 1);
  assert.equal(state.breakouts[0].direction, 'BUY');
  assert.equal(state.breakouts[0].index, 7);
});

test('analyzeTimeframe ignores incomplete forming candle to prevent repaint', () => {
  const candles = makeCandles([3618, 3622, 3620, 3617, 3619, 3620], 'M15');
  candles.push({
    time: candles[candles.length - 1].time + TF_TO_MS.M15,
    open: 3620,
    high: 3630,
    low: 3619,
    close: 3629,
    volume: 10,
    complete: false,
  });

  const state = analyzeTimeframe(candles, 'XAU_USD', 'M15');
  assert.equal(state.breakouts.length, 0);
  assert.equal(state.direction, 'NEUTRAL');
});

test('getH1DirectionSegments collapses consecutive same-direction H1 BOs to flip anchor', () => {
  // Build: BUY BO #1 -> continuation BUY BO #2 -> opposite SELL BO #3
  const h1 = makeCandles(
    [
      3610, 3615, 3612, 3608, 3611, 3617, // BUY BO #1 at idx 5
      3620, 3616, 3614, 3617, 3623,       // BUY BO #2 at idx 10
      3621, 3618, 3619, 3610,             // SELL BO #3 at idx 14
    ],
    'H1',
    Date.UTC(2026, 11, 21, 0, 0, 0),
    0.1
  );
  const state = analyzeTimeframe(h1, 'XAU_USD', 'H1');
  const segs = getH1DirectionSegments(state);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].direction, 'BUY');
  assert.ok(segs[0].breakouts.length >= 2);
  assert.equal(segs[0].flipBo.time, h1[5].time);
  assert.equal(segs[1].direction, 'SELL');
});

test('scanVariantBSetups returns null (NO fake fallback zones) when no structure exists', () => {
  const result = scanVariantBSetups(emptyByTf(), 'XAU_USD', Date.UTC(2026, 11, 21, 10, 0, 0));
  assert.equal(result.setups.low, null);
  assert.equal(result.setups.medium, null);
  assert.equal(result.setups.high, null);
  assert.equal(result.h1Anchor, null);
  assert.equal(result.tiers.low.steps.length, 4);
  assert.equal(result.tiers.medium.steps.length, 3);
  assert.equal(result.tiers.high.steps.length, 4);
});

test('scanVariantBSetups enforces strict post-anchor timing and non-overlapping Medium -> Low handoff', () => {
  const base = Date.UTC(2026, 11, 21, 8, 0, 0);
  const byTf = emptyByTf();

  // H1 flip BUY closes at base + 6h (14:00 UTC)
  byTf.H1 = buildBuyBoCandles('H1', base, 3610, 3614, 3611, 3616, 0.1);
  const h1Close = byTf.H1[byTf.H1.length - 1].time + TF_TO_MS.H1;

  // M15 BO BUY strictly AFTER H1 flip close (closes at h1Close + 6 * 15m = h1Close + 90m)
  byTf.M15 = buildBuyBoCandles('M15', h1Close, 3616, 3618.5, 3616.5, 3620, 0.1);
  const m15Close = byTf.M15[byTf.M15.length - 1].time + TF_TO_MS.M15;

  // Case A: Direct M5 BO BUY after M15 close BEFORE any M5 VR -> Medium active, Low waiting!
  byTf.M5 = buildBuyBoCandles('M5', m15Close, 3620, 3621.2, 3620.1, 3622.5, 0.1);
  const m5DirectClose = byTf.M5[byTf.M5.length - 1].time + TF_TO_MS.M5;

  const scanA = scanVariantBSetups(byTf, 'XAU_USD', m5DirectClose + 5 * 60_000);
  assert.equal(scanA.setups.low, null, 'Low must wait for M5 VR');
  assert.ok(scanA.setups.medium, 'Medium should emit direct M5 BO before M5 VR');
  assert.equal(scanA.setups.medium.direction, 'BUY');
  assert.ok(scanA.setups.medium.zoneSizePips >= 20, 'Zone must extend to min 20 pips');
  assert.equal(scanA.setups.medium.tpPrice, scanA.setups.medium.entryEdgePrice + 7.0);

  // Case B: Add M5 VR (opposite SELL BO) then M5 CF (same-dir BUY BO) -> Medium YIELDS (null), Low activates!
  const afterDirect = m5DirectClose;
  const vrCandles = buildSellBoCandles('M5', afterDirect, 3622.6, 3621.0, 3622.8, 3619.5, 0.1);
  const afterVr = vrCandles[vrCandles.length - 1].time + TF_TO_MS.M5;
  const cfCandles = buildBuyBoCandles('M5', afterVr, 3619.5, 3621.4, 3620.2, 3623.8, 0.1);
  byTf.M5 = [...byTf.M5, ...vrCandles, ...cfCandles];
  const m5CfClose = cfCandles[cfCandles.length - 1].time + TF_TO_MS.M5;

  const scanB = scanVariantBSetups(byTf, 'XAU_USD', m5CfClose + 5 * 60_000);
  assert.equal(scanB.setups.medium, null, 'Medium MUST yield to Low Risk once M5 VR forms');
  assert.equal(scanB.tiers.medium.yieldedToLow, true);
  assert.ok(scanB.setups.low, 'Low Risk MUST emit after M5 VR -> M5 CF');
  assert.equal(scanB.setups.low.direction, 'BUY');
  assert.equal(scanB.setups.low.hasVr, true);
  assert.ok(scanB.setups.low.tpPrice > scanB.setups.low.zoneTop, 'TP must not land inside zone');

  // Case C: Past 1-hour expiry without pullback -> Low setup expires cleanly to null
  const scanExpired = scanVariantBSetups(byTf, 'XAU_USD', m5CfClose + 65 * 60_000);
  assert.equal(scanExpired.setups.low, null);
});

test('scanVariantBSetups computes High Risk M1 confirmation with 10p min zone, +15p SL, 40p TP', () => {
  const base = Date.UTC(2026, 11, 21, 8, 0, 0);
  const byTf = emptyByTf();

  byTf.H1 = buildSellBoCandles('H1', base, 3630, 3626, 3629, 3624, 0.1);
  const h1Close = byTf.H1[byTf.H1.length - 1].time + TF_TO_MS.H1;

  byTf.M5 = buildSellBoCandles('M5', h1Close, 3624, 3622, 3623.5, 3621, 0.1);
  const m5Close = byTf.M5[byTf.M5.length - 1].time + TF_TO_MS.M5;

  // M1 VR (BUY BO) then M1 CF (SELL BO) with tight raw zone (0.50 = 5 pips < 10 pips)
  const m1Vr = buildBuyBoCandles('M1', m5Close, 3621, 3622, 3621.2, 3623.0, 0.05);
  const afterM1Vr = m1Vr[m1Vr.length - 1].time + TF_TO_MS.M1;
  const m1Cf = buildSellBoCandles('M1', afterM1Vr, 3623.0, 3622.3, 3622.9, 3620.8, 0.05);
  byTf.M1 = [...m1Vr, ...m1Cf];
  const m1CfClose = m1Cf[m1Cf.length - 1].time + TF_TO_MS.M1;

  const scan = scanVariantBSetups(byTf, 'XAU_USD', m1CfClose + 60_000);
  assert.ok(scan.setups.high, 'High Risk M1 CF setup should be active');
  assert.equal(scan.setups.high.direction, 'SELL');
  assert.ok(scan.setups.high.zoneSizePips >= 10, 'High Risk min zone must extend to >= 10 pips');
  assert.equal(
    Math.round((scan.setups.high.entryEdgePrice - scan.setups.high.tpPrice) * 100) / 100,
    4.0,
    'High Risk TP must be 40 pips (4.00) from entry edge closest to SL'
  );
  assert.ok(scan.setups.high.slPrice >= scan.setups.high.zoneTop + 1.5 - 1e-6);
});

test('reconcileTrackedSetups resolves tiers independently without duplicate losses', () => {
  const base = Date.UTC(2026, 11, 21, 8, 0, 0);
  const byTf = emptyByTf();
  byTf.H1 = buildBuyBoCandles('H1', base, 3610, 3614, 3611, 3616, 0.1);
  const h1Close = byTf.H1[byTf.H1.length - 1].time + TF_TO_MS.H1;
  byTf.M15 = buildBuyBoCandles('M15', h1Close, 3616, 3618.5, 3616.5, 3620, 0.1);
  const m15Close = byTf.M15[byTf.M15.length - 1].time + TF_TO_MS.M15;
  byTf.M5 = buildBuyBoCandles('M5', m15Close, 3620, 3621.2, 3620.1, 3622.5, 0.1);
  const m5Close = byTf.M5[byTf.M5.length - 1].time + TF_TO_MS.M5;

  const scan = scanVariantBSetups(byTf, 'XAU_USD', m5Close + 60_000);
  assert.ok(scan.setups.medium);
  assert.equal(scan.setups.low, null);

  const tracked = {
    medium: { ...scan.setups.medium, enteredZone: true },
  };
  const resolvedIds = new Set<string>();
  const slCandle = {
    high: scan.setups.medium.entryPrice,
    low: scan.setups.medium.slPrice - 1.0,
    close: scan.setups.medium.slPrice - 0.5,
    complete: true,
  };

  const res = reconcileTrackedSetups(tracked, scan.setups, { M5: slCandle }, m5Close + 120_000, resolvedIds, true);
  assert.equal(res.resolved.length, 1);
  assert.equal(res.resolved[0].riskTier, 'medium');
  assert.equal(res.resolved[0].outcome, 'SL');

  // Re-running same dead setup ID must NEVER double-log
  const res2 = reconcileTrackedSetups(res.nextTracked, scan.setups, { M5: slCandle }, m5Close + 180_000, resolvedIds, true);
  assert.equal(res2.resolved.length, 0);
});

test('calculateLotRisk & evaluateSetupOutcome remain exact', () => {
  assert.equal(calculateLotRisk(18, 0.01, 'XAU_USD'), 1.8);
  assert.equal(calculateLotRisk(35, 0.1, 'XAU_USD'), 35);
  assert.equal(evaluateSetupOutcome({ direction: 'BUY', tpPrice: 3630, slPrice: 3610 }, { high: 3631, low: 3615 }), 'TP');
  assert.equal(evaluateSetupOutcome({ direction: 'BUY', tpPrice: 3630, slPrice: 3610 }, { high: 3631, low: 3609 }), 'SL');
});

test('computeWinrate buckets daily/monthly stats in Malaysia Time (UTC+8)', () => {
  // 2026-12-21 17:00 UTC == 2026-12-22 01:00 MYT (next day in MYT!)
  const mytNow = Date.UTC(2026, 11, 21, 17, 0, 0);
  const sample: HistoryEntry[] = [
    {
      id: 'myt-1',
      instrument: 'XAU_USD',
      symbol: 'XAU/USD',
      riskTier: 'low',
      direction: 'BUY',
      directionTf: 'H1',
      tradeTf: 'M5',
      entryPrice: 3620,
      zoneTop: 3622,
      zoneBottom: 3620,
      tpPrice: 3627,
      slPrice: 3617,
      outcome: 'TP',
      pips: 70,
      openedAt: Date.UTC(2026, 11, 21, 16, 10, 0),
      closedAt: Date.UTC(2026, 11, 21, 16, 30, 0), // 00:30 MYT on Dec 22 -> same day!
      note: 'MYT win',
    },
    {
      id: 'myt-2',
      instrument: 'WTICO_USD',
      symbol: 'WTICO/USD',
      riskTier: 'high',
      direction: 'SELL',
      directionTf: 'H1',
      tradeTf: 'M1',
      entryPrice: 81.5,
      zoneTop: 81.6,
      zoneBottom: 81.5,
      tpPrice: 81.1,
      slPrice: 81.75,
      outcome: 'SL',
      pips: -25,
      openedAt: Date.UTC(2026, 11, 21, 14, 0, 0),
      closedAt: Date.UTC(2026, 11, 21, 15, 30, 0), // 23:30 MYT on Dec 21 -> previous day!
      note: 'Previous MYT day',
    },
  ];

  const stats = computeWinrate(sample, mytNow);
  assert.equal(stats.daily.total, 1);
  assert.equal(stats.daily.wins, 1);
  assert.equal(stats.daily.winrate, 100);
  assert.equal(stats.monthly.total, 2);
  assert.equal(stats.monthly.winrate, 50);
  assert.equal(stats.monthly.netPips, 45);
});
