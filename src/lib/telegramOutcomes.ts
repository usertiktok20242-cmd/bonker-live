import type { HistoryEntry, RiskTier } from '../types/trading';
import { formatPrice, formatTimeShort } from './sopBonker';

/**
 * Telegram outcome (TP/SL) notifications.
 * Pure helpers so the dedupe / boot-seed rules can be unit tested.
 */

/** Stable dedupe key: one notification per setup outcome. */
export function telegramOutcomeId(entry: Pick<HistoryEntry, 'id' | 'outcome'>): string {
  return `outcome:${entry.id}:${entry.outcome}`;
}

/** An outcome detected very late (e.g. reconstructed long after it closed) is not announced. */
export const OUTCOME_MAX_NOTIFY_AGE_MS = 60 * 60_000;

export type OutcomeDecision = 'skip' | 'seed' | 'notify';

export function decideOutcomeNotification(
  entry: HistoryEntry,
  opts: {
    bootMs: number;
    nowMs: number;
    alreadySent: boolean;
    tierEnabled: boolean;
    maxAgeMs?: number;
  }
): OutcomeDecision {
  if (entry.outcome !== 'TP' && entry.outcome !== 'SL') return 'skip';
  if (opts.alreadySent) return 'skip';
  // Closed before this server process started: old result, never announce after a restart.
  if (entry.closedAt <= opts.bootMs) return 'seed';
  if (opts.nowMs - entry.closedAt > (opts.maxAgeMs ?? OUTCOME_MAX_NOTIFY_AGE_MS)) return 'seed';
  // Tier muted in Telegram preferences: mark handled so re-enabling later doesn't dump old results.
  if (!opts.tierEnabled) return 'seed';
  return 'notify';
}

function escapeHtml(text: string): string {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const TIER_LABELS: Record<RiskTier, string> = {
  low: 'Low Risk',
  medium: 'Medium Risk',
  high: 'High Risk',
};

export function buildTelegramOutcomeMessage(entry: HistoryEntry): string {
  const e = escapeHtml;
  const instrumentLabel = entry.instrument === 'XAU_USD' ? 'XAU/USD' : 'WTI';
  const isTp = entry.outcome === 'TP';
  const straight = /Terus ke TP/.test(entry.note ?? '');
  const pips = Math.abs(entry.pips);
  const signed = `${entry.pips >= 0 ? '+' : '-'}${pips}p`;
  const dirEmoji = entry.direction === 'BUY' ? '🟢' : '🔴';
  const lines = [
    isTp ? `✅ <b>Setup KENA TP · Bonker Live</b>` : `❌ <b>Setup KENA SL · Bonker Live</b>`,
    ``,
    `<b>Keputusan:</b> ${
      isTp
        ? `Sudah kena TP ✅ (${signed})${straight ? ' · Terus ke TP tanpa pullback' : ''}`
        : `Kena SL ❌ (${signed}) · tidak kena TP`
    }`,
    `<b>Instrumen:</b> ${e(instrumentLabel)}`,
    `<b>Arah:</b> ${dirEmoji} ${e(entry.direction)}`,
    `<b>Tahap Risiko:</b> ${e(TIER_LABELS[entry.riskTier] ?? entry.riskTier)}`,
    ``,
    `<b>Zon Entry:</b> ${e(formatPrice(entry.zoneBottom, entry.instrument))} – ${e(formatPrice(entry.zoneTop, entry.instrument))}`,
    `<b>Entry:</b> ${e(formatPrice(entry.entryPrice, entry.instrument))}`,
    `<b>TP:</b> ${e(formatPrice(entry.tpPrice, entry.instrument))}`,
    `<b>SL:</b> ${e(formatPrice(entry.slPrice, entry.instrument))}`,
    `<b>R:R:</b> 1 : 1`,
    `<b>Hasil:</b> ${signed}`,
    ``,
    `<b>Masa setup:</b> ${formatTimeShort(entry.openedAt)} MYT`,
    `<b>Masa ${isTp ? 'TP' : 'SL'}:</b> ${formatTimeShort(entry.closedAt)} MYT`,
  ];
  if (entry.note) lines.push(`<b>Rantaian:</b> ${e(entry.note)}`);
  return lines.join('\n');
}
