import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelegramOutcomeMessage,
  decideOutcomeNotification,
  telegramOutcomeId,
} from './telegramOutcomes';
import type { HistoryEntry } from '../types/trading';

const boot = Date.UTC(2026, 11, 23, 10, 0, 0);

function entry(over: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: 'res-XAU_USD-high-BUY-1797993120000',
    instrument: 'XAU_USD',
    symbol: 'XAU/USD',
    riskTier: 'high',
    direction: 'BUY',
    directionTf: 'H1',
    tradeTf: 'M1',
    entryPrice: 3607.11,
    zoneTop: 3607.11,
    zoneBottom: 3605.9,
    tpPrice: 3609.5,
    slPrice: 3604.72,
    outcome: 'TP',
    pips: 23.9,
    openedAt: boot + 5 * 60_000,
    closedAt: boot + 20 * 60_000,
    note: 'High Risk · Terus ke TP · H1 flip BUY → M5 BUY → M1 VR → M1 CF',
    ...over,
  };
}

test('outcome id is stable and distinct per setup outcome', () => {
  const a = entry();
  assert.equal(telegramOutcomeId(a), telegramOutcomeId(entry()));
  assert.notEqual(telegramOutcomeId(a), a.id, 'must not collide with setup alert ids');
  assert.notEqual(telegramOutcomeId(a), telegramOutcomeId(entry({ outcome: 'SL' })));
});

test('fresh TP/SL outcome after boot is notified once, then skipped as already sent', () => {
  const now = boot + 21 * 60_000;
  assert.equal(
    decideOutcomeNotification(entry(), { bootMs: boot, nowMs: now, alreadySent: false, tierEnabled: true }),
    'notify'
  );
  assert.equal(
    decideOutcomeNotification(entry({ outcome: 'SL', pips: -23.9 }), {
      bootMs: boot,
      nowMs: now,
      alreadySent: false,
      tierEnabled: true,
    }),
    'notify'
  );
  assert.equal(
    decideOutcomeNotification(entry(), { bootMs: boot, nowMs: now, alreadySent: true, tierEnabled: true }),
    'skip'
  );
});

test('outcomes closed before boot (restart / boot seeding) are seeded silently, never announced', () => {
  const old = entry({ closedAt: boot - 60_000 });
  assert.equal(
    decideOutcomeNotification(old, { bootMs: boot, nowMs: boot + 60_000, alreadySent: false, tierEnabled: true }),
    'seed'
  );
});

test('outcomes detected more than 1 hour after closing are seeded, not announced', () => {
  const late = entry({ closedAt: boot + 60_000 });
  assert.equal(
    decideOutcomeNotification(late, {
      bootMs: boot,
      nowMs: boot + 62 * 60_000,
      alreadySent: false,
      tierEnabled: true,
    }),
    'seed'
  );
});

test('muted tier is seeded instead of notified', () => {
  assert.equal(
    decideOutcomeNotification(entry(), {
      bootMs: boot,
      nowMs: boot + 21 * 60_000,
      alreadySent: false,
      tierEnabled: false,
    }),
    'seed'
  );
});

test('TP message states TP clearly with symbol, tier, side, prices, RR and result', () => {
  const msg = buildTelegramOutcomeMessage(entry());
  assert.match(msg, /KENA TP/);
  assert.match(msg, /Sudah kena TP/);
  assert.match(msg, /Terus ke TP tanpa pullback/);
  assert.match(msg, /XAU\/USD/);
  assert.match(msg, /High Risk/);
  assert.match(msg, /BUY/);
  assert.match(msg, /<b>Entry:<\/b> 3607\.11/);
  assert.match(msg, /<b>TP:<\/b> 3609\.50/);
  assert.match(msg, /<b>SL:<\/b> 3604\.72/);
  assert.match(msg, /R:R:<\/b> 1 : 1/);
  assert.match(msg, /\+23\.9p/);
  assert.match(msg, /MYT/);
});

test('SL message states SL clearly for WTI and escapes HTML in notes', () => {
  const msg = buildTelegramOutcomeMessage(
    entry({
      id: 'res-WTICO_USD-medium-SELL-1',
      instrument: 'WTICO_USD',
      symbol: 'WTICO/USD',
      riskTier: 'medium',
      direction: 'SELL',
      outcome: 'SL',
      pips: -78,
      note: 'Medium Risk · <x> & y',
    })
  );
  assert.match(msg, /KENA SL/);
  assert.match(msg, /tidak kena TP/);
  assert.match(msg, /WTI/);
  assert.match(msg, /Medium Risk/);
  assert.match(msg, /SELL/);
  assert.match(msg, /-78p/);
  assert.match(msg, /&lt;x&gt; &amp; y/);
  assert.doesNotMatch(msg, /<x>/);
});
