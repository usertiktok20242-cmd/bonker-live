import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectResolvedHistoryFromCandles,
  scanVariantBSetups,
  TF_TO_MS,
} from './sopBonker';
import type { Candle, InstrumentId, Timeframe } from '../types/trading';

function makeCandles(closes: number[], tf: Timeframe, startMs: number, wickPad: number): Candle[] {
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
function buildBuyBoCandles(tf: Timeframe, startMs: number, base: number, swingHigh: number, swingLow: number, breakClose: number, wickPad = 0.1): Candle[] {
  return makeCandles([base, swingHigh, base + (swingHigh - base) * 0.4, swingLow, swingLow + 0.3, breakClose], tf, startMs, wickPad);
}
function buildSellBoCandles(tf: Timeframe, startMs: number, base: number, swingLow: number, swingHigh: number, breakClose: number, wickPad = 0.1): Candle[] {
  return makeCandles([base, swingLow, base - (base - swingLow) * 0.4, swingHigh, swingHigh - 0.3, breakClose], tf, startMs, wickPad);
}
function emptyByTf(): Record<Timeframe, Candle[]> {
  return { M1: [], M5: [], M15: [], M30: [], H1: [], H4: [], D1: [] };
}
const endOf = (c: Candle[], tf: Timeframe) => c[c.length - 1].time + TF_TO_MS[tf];

/** Gold/WTI SELL High Risk: H1 SELL -> M5 SELL -> M1 VR BUY -> M1 CF SELL. */
function baseSellScenario(instrument: InstrumentId) {
  const gold = instrument === 'XAU_USD';
  const px = (g: number) => (gold ? g : Math.round((80 + (g - 3630) * 0.1) * 1000) / 1000);
  const w = gold ? 1 : 0.1;
  const base = Date.UTC(2026, 11, 22, 4, 0, 0);
  const byTf = emptyByTf();
  byTf.H1 = buildSellBoCandles('H1', base, px(3630), px(3626), px(3629), px(3624), 0.1 * w);
  const h1Close = endOf(byTf.H1, 'H1');
  byTf.M5 = buildSellBoCandles('M5', h1Close, px(3624), px(3622), px(3623.5), px(3621), 0.1 * w);
  const m5Close = endOf(byTf.M5, 'M5');
  const m1Vr = buildBuyBoCandles('M1', m5Close, px(3621), px(3622), px(3621.2), px(3623.0), 0.05 * w);
  const m1Cf1 = buildSellBoCandles('M1', endOf(m1Vr, 'M1'), px(3623.0), px(3622.3), px(3622.9), px(3620.8), 0.05 * w);
  byTf.M1 = [...m1Vr, ...m1Cf1];
  return { byTf, px, w, m1Cf1Close: endOf(m1Cf1, 'M1'), m5Time: byTf.M5[byTf.M5.length - 1].time };
}

for (const instrument of ['XAU_USD', 'WTICO_USD'] as const) {
  test(`${instrument}: one M5 BO with M1 VR then TWO M1 CFs produces only ONE High Risk setup (first CF)`, () => {
    const s = baseSellScenario(instrument);
    const first = scanVariantBSetups(s.byTf, instrument, s.m1Cf1Close + 10_000);
    assert.ok(first.setups.high, 'first M1 CF should create the High Risk setup');
    const firstId = first.setups.high!.id;

    // Straight to TP, then a second M1 CF SELL under the SAME M1 VR / SAME M5 BO.
    const tp: Candle = {
      time: s.m1Cf1Close,
      open: s.px(3620.8),
      high: s.px(3621.0),
      low: first.setups.high!.tpPrice - 0.5 * s.w,
      close: first.setups.high!.tpPrice - 0.2 * s.w,
      volume: 80,
      complete: true,
    };
    const cf2 = buildSellBoCandles('M1', s.m1Cf1Close + TF_TO_MS.M1, s.px(3618.5), s.px(3617.8), s.px(3618.4), s.px(3616.3), 0.05 * s.w);
    s.byTf.M1 = [...s.byTf.M1, tp, ...cf2];
    const after = scanVariantBSetups(s.byTf, instrument, endOf(cf2, 'M1') + 10_000);
    assert.equal(after.setups.high, null, 'second M1 CF under the same M5 BO must NOT create another setup');
    assert.match(after.tiers.high.stage, /M5 BO sudah diguna/);
    assert.match(after.tiers.high.stage, /tunggu M5 BO SELL baru/);

    const hist = collectResolvedHistoryFromCandles(s.byTf, instrument, endOf(cf2, 'M1') + 10_000);
    const highs = hist.filter((h) => h.riskTier === 'high');
    assert.equal(highs.length, 1, 'history/replay records only the first High Risk setup per M5 BO');
    assert.equal(highs[0].id, `res-${firstId}`);
  });

  test(`${instrument}: after first High Risk setup finishes, same M5 BO emits no second setup on later M1 VR/CF; only a NEW M5 BO does`, () => {
    const s = baseSellScenario(instrument);
    const first = scanVariantBSetups(s.byTf, instrument, s.m1Cf1Close + 10_000);
    assert.ok(first.setups.high);
    const tp: Candle = {
      time: s.m1Cf1Close,
      open: s.px(3620.8),
      high: s.px(3621.0),
      low: first.setups.high!.tpPrice - 0.5 * s.w,
      close: first.setups.high!.tpPrice - 0.2 * s.w,
      volume: 80,
      complete: true,
    };
    // Later: new M1 VR BUY then new M1 CF SELL, still under the same M5 BO.
    const vr2 = buildBuyBoCandles('M1', s.m1Cf1Close + TF_TO_MS.M1, s.px(3618.0), s.px(3619.0), s.px(3618.2), s.px(3620.0), 0.05 * s.w);
    const cf2 = buildSellBoCandles('M1', endOf(vr2, 'M1'), s.px(3620.0), s.px(3619.3), s.px(3619.9), s.px(3617.8), 0.05 * s.w);
    s.byTf.M1 = [...s.byTf.M1, tp, ...vr2, ...cf2];
    const t2 = endOf(cf2, 'M1') + 10_000;
    const scan2 = scanVariantBSetups(s.byTf, instrument, t2);
    assert.equal(scan2.setups.high, null, 'later M1 VR + M1 CF under the spent M5 BO must not emit a setup');
    assert.match(scan2.tiers.high.stage, /M5 BO sudah diguna/);

    // Restart safety: scanning fresh (no memory) gives the same answer.
    const scan2b = scanVariantBSetups(JSON.parse(JSON.stringify(s.byTf)), instrument, t2 + 5 * 60_000);
    assert.equal(scan2b.setups.high, null);

    const hist2 = collectResolvedHistoryFromCandles(s.byTf, instrument, t2);
    assert.equal(hist2.filter((h) => h.riskTier === 'high').length, 1);

    // A NEW M5 BO SELL with fresh M1 VR + M1 CF emits the next setup.
    const m5b = buildSellBoCandles('M5', endOf(s.byTf.M5, 'M5'), s.px(3619.0), s.px(3617.0), s.px(3618.5), s.px(3616.0), 0.1 * s.w);
    // ensure m5b starts after the later M1 chain in time
    const shift = endOf(cf2, 'M1') - m5b[0].time + TF_TO_MS.M5;
    const m5bShift = m5b.map((c) => ({ ...c, time: c.time + shift }));
    s.byTf.M5 = [...s.byTf.M5, ...m5bShift];
    const m5bClose = endOf(m5bShift, 'M5');
    // Fresh M1 VR BUY + M1 CF SELL after the NEW M5 BO closes: replay the original first-chain
    // M1 candles (known to form VR BUY then CF SELL), shifted later in time and lower in price.
    const cf1Idx = s.byTf.M1.findIndex((c) => c.time === s.m1Cf1Close - TF_TO_MS.M1);
    const origChain = s.byTf.M1.slice(0, cf1Idx + 1);
    const lastM1 = s.byTf.M1[s.byTf.M1.length - 1];
    const fillerCount = Math.max(3, Math.ceil((m5bClose + 2 * TF_TO_MS.M1 - lastM1.time) / TF_TO_MS.M1));
    const fillers: Candle[] = Array.from({ length: fillerCount }, (_, k) => k + 1).map((i) => ({
      time: lastM1.time + i * TF_TO_MS.M1,
      open: lastM1.close - (i - 1) * 0.3 * s.w,
      high: lastM1.close - (i - 1) * 0.3 * s.w + 0.05 * s.w,
      low: lastM1.close - i * 0.3 * s.w - 0.05 * s.w,
      close: lastM1.close - i * 0.3 * s.w,
      volume: 50,
      complete: true,
    }));
    const contStart = fillers[fillers.length - 1].time + TF_TO_MS.M1;
    const tShift = contStart - origChain[0].time;
    const pShift = fillers[fillers.length - 1].close - 0.3 * s.w - origChain[0].open;
    const cont = origChain.map((c) => ({
      ...c,
      time: c.time + tShift,
      open: c.open + pShift,
      high: c.high + pShift,
      low: c.low + pShift,
      close: c.close + pShift,
    }));
    const cf3 = cont;
    s.byTf.M1 = [...s.byTf.M1, ...fillers, ...cont];
    const scan3 = scanVariantBSetups(s.byTf, instrument, endOf(cf3, 'M1') + 10_000);
    assert.ok(scan3.setups.high, 'new M5 BO + fresh M1 VR + M1 CF should emit the next High Risk setup');
    assert.notEqual(scan3.setups.high!.id, first.setups.high!.id);
    assert.ok((scan3.tiers.high.steps[1].time ?? 0) > s.m5Time, 'next setup must be anchored to a NEW M5 BO');
    assert.ok(scan3.setups.high!.entryBoTime > endOf(cf2, 'M1'));
  });
}
