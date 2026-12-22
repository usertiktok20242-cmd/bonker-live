import type { HistoryEntry } from '../types/trading';

/**
 * Clean real-only history start — zero fabricated seed trades.
 * History is populated strictly as real live setups hit TP or SL.
 */
export function createSeedHistory(): HistoryEntry[] {
  return [];
}
