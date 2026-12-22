import { useMemo, useState } from 'react';
import { CheckCircle2, TrendingDown, TrendingUp, XCircle } from 'lucide-react';
import { formatDateTimeShort, formatPrice, formatSignedPips } from '../lib/sopBonker';
import type { HistoryEntry, InstrumentId, WinratePeriod, WinrateStats } from '../types/trading';

interface HistoryAndWinrateProps {
  history: HistoryEntry[];
  winrate: WinrateStats;
  compact?: boolean;
}

type HistoryFilter = 'ALL' | InstrumentId;

function WinrateBlock({
  title,
  subtitle,
  period,
}: {
  title: string;
  subtitle: string;
  period: WinratePeriod;
}) {
  const isPositivePips = period.netPips >= 0;

  return (
    <div className="flex flex-col rounded-lg border border-[#E2E8F0] bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
          <p className="text-xs text-[#64748B]">{subtitle}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums ${
            isPositivePips ? 'text-[#15803D]' : 'text-[#B91C1C]'
          }`}
        >
          {isPositivePips ? (
            <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {formatSignedPips(period.netPips)}
        </span>
      </div>

      {/* Primary Winrate Readout */}
      <div className="mt-4 flex items-baseline gap-3">
        <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-[#0F172A]">
          {period.total > 0 ? `${period.winrate.toFixed(1)}%` : '—'}
        </span>
        <span className="text-xs text-[#475569] font-mono tabular-nums">
          {period.wins} TP · {period.losses} SL ({period.total} setup)
        </span>
      </div>

      {/* Crisp flat progress meter */}
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#F1F5F9]" aria-hidden="true">
        <div
          className="h-full bg-[#1E3A8A] transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(0, period.winrate))}%` }}
        />
      </div>

      {/* Breakdown by Risk Tier & Instrument */}
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#F1F5F9] pt-3 text-xs">
        {(['low', 'medium', 'high'] as const).map((tier) => {
          const item = period.byTier[tier];
          const label = tier === 'low' ? 'Low' : tier === 'medium' ? 'Medium' : 'High';
          return (
            <div key={tier}>
              <div className="text-[11px] text-[#64748B]">{label} Risk</div>
              <div className="mt-0.5 font-mono font-semibold tabular-nums text-[#0F172A]">
                {item.total > 0 ? `${item.winrate.toFixed(0)}%` : '—'}
              </div>
              <div className="font-mono text-[10px] tabular-nums text-[#64748B]">
                {item.wins}W / {item.losses}L
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex items-center gap-3 border-t border-[#F1F5F9] pt-2.5 text-[11px] text-[#64748B] font-mono tabular-nums">
        <span>Gold: <strong className="text-[#0F172A]">{period.goldWinrate.toFixed(0)}%</strong></span>
        <span aria-hidden="true">·</span>
        <span>WTI: <strong className="text-[#0F172A]">{period.wtiWinrate.toFixed(0)}%</strong></span>
      </div>
    </div>
  );
}

export function HistoryAndWinrate({ history, winrate, compact = false }: HistoryAndWinrateProps) {
  const [filter, setFilter] = useState<HistoryFilter>('ALL');

  const visibleHistory = useMemo(() => {
    const filtered =
      filter === 'ALL' ? history : history.filter((item) => item.instrument === filter);
    return compact ? filtered.slice(0, 5) : filtered;
  }, [history, filter, compact]);

  const monthLabel = useMemo(() => {
    return new Date().toLocaleString('ms-MY', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kuala_Lumpur',
    });
  }, []);

  return (
    <section aria-labelledby="history-winrate-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="history-winrate-heading" className="text-base font-semibold tracking-tight text-[#0F172A]">
            Winrate & Sejarah Setup Sebenar
          </h2>
          <p className="text-xs text-[#64748B]">
            Rekod sebenar harian dan bulanan (waktu MYT, UTC+8) — tanpa data sejarah palsu.
          </p>
        </div>
      </div>

      {/* Daily & Monthly Winrate Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <WinrateBlock
          title="Winrate Harian"
          subtitle="Keputusan setup hari ini (MYT · TP vs SL)"
          period={winrate.daily}
        />
        <WinrateBlock
          title="Winrate Bulanan"
          subtitle={`Jumlah kumulatif ${monthLabel} (MYT)`}
          period={winrate.monthly}
        />
      </div>

      {/* Recent Setup History Table */}
      <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3">
          <h3 className="text-sm font-semibold text-[#0F172A]">
            {compact ? '5 Sejarah Setup Terkini' : `Semua Sejarah Setup (${visibleHistory.length})`}
          </h3>

          <div
            role="group"
            aria-label="Tapis sejarah mengikut instrumen"
            className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5"
          >
            {(
              [
                { id: 'ALL', label: 'Semua' },
                { id: 'XAU_USD', label: 'Gold' },
                { id: 'WTICO_USD', label: 'WTI' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                aria-pressed={filter === opt.id}
                className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  filter === opt.id
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#475569]">
                <th className="px-4 py-2.5">Masa Tutup (MYT)</th>
                <th className="px-4 py-2.5">Pasaran</th>
                <th className="px-4 py-2.5">Tahap Risiko</th>
                <th className="px-4 py-2.5">Arah / TF</th>
                <th className="px-4 py-2.5 text-right">Entry</th>
                <th className="px-4 py-2.5 text-right">TP / SL</th>
                <th className="px-4 py-2.5 text-right">Keputusan</th>
                <th className="px-4 py-2.5 text-right">Pips</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {visibleHistory.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    data-testid="history-empty-state"
                    className="px-4 py-8 text-center text-xs text-[#64748B]"
                  >
                    Belum ada sejarah setup direkodkan lagi. Setiap setup sebenar yang menyentuh zon dan kena TP atau SL akan direkodkan secara berasingan mengikut tahap risiko.
                  </td>
                </tr>
              ) : (
                visibleHistory.map((row) => {
                  const isTp = row.outcome === 'TP';
                  const tierText =
                    row.riskTier === 'low'
                      ? 'Low Risk'
                      : row.riskTier === 'medium'
                      ? 'Medium Risk'
                      : 'High Risk';

                  return (
                    <tr key={row.id} className="transition-colors hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        {formatDateTimeShort(row.closedAt)}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-[#0F172A] whitespace-nowrap">
                        {row.symbol}
                      </td>
                      <td className="px-4 py-2.5 text-[#334155] whitespace-nowrap">
                        {tierText}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`font-mono font-semibold ${
                            row.direction === 'BUY' ? 'text-[#0F172A]' : 'text-[#BE185D]'
                          }`}
                        >
                          {row.direction}
                        </span>
                        <span className="ml-1.5 text-[#64748B]">
                          {row.directionTf} → {row.tradeTf}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                        {formatPrice(row.entryPrice, row.instrument)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        <span className="text-[#15803D]">{formatPrice(row.tpPrice, row.instrument)}</span>
                        {' / '}
                        <span className="text-[#B91C1C]">{formatPrice(row.slPrice, row.instrument)}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-mono font-bold ${
                            isTp ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {isTp ? (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {row.outcome}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          row.pips >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {formatSignedPips(row.pips)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-[#F1F5F9] bg-[#F8FAFC] px-4 py-2.5 text-[11px] text-[#64748B]">
          Peraturan Varian B: BO sah apabila body candle tutup ≥ 5 pip melepasi wick bucu. Low/Medium: zon min 20 pip, SL +30 pip, TP 70 pip. High (M1): zon min 10 pip, SL +15 pip, TP 40 pip. Tamat tempoh 1 jam tanpa pullback.
        </div>
      </div>
    </section>
  );
}
