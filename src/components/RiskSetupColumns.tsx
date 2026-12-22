import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Lock,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { calculateLotRisk, formatPrice, formatTimeShort } from '../lib/sopBonker';
import type { InstrumentId, RiskTier, TierScanResult } from '../types/trading';

interface RiskSetupColumnsProps {
  instrument: InstrumentId;
  tierResults: Record<RiskTier, TierScanResult>;
  selectedTier: RiskTier;
  onSelectTier: (tier: RiskTier) => void;
  lotSize: number;
  onChangeLotSize: (lot: number) => void;
}

const TIER_ORDER: readonly RiskTier[] = ['low', 'medium', 'high'];

const TIER_META: Record<
  RiskTier,
  {
    accentText: string;
    selectedRing: string;
    icon: typeof ShieldCheck;
  }
> = {
  low: {
    accentText: 'text-[#15803D]',
    selectedRing: 'border-[#1E3A8A] ring-1 ring-[#1E3A8A] bg-white',
    icon: ShieldCheck,
  },
  medium: {
    accentText: 'text-[#B45309]',
    selectedRing: 'border-[#1E3A8A] ring-1 ring-[#1E3A8A] bg-white',
    icon: Shield,
  },
  high: {
    accentText: 'text-[#BE185D]',
    selectedRing: 'border-[#1E3A8A] ring-1 ring-[#1E3A8A] bg-white',
    icon: ShieldAlert,
  },
};

export function RiskSetupColumns({
  instrument,
  tierResults,
  selectedTier,
  onSelectTier,
  lotSize,
  onChangeLotSize,
}: RiskSetupColumnsProps) {
  return (
    <section aria-labelledby="risk-columns-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="risk-columns-heading" className="text-base font-semibold tracking-tight text-[#0F172A]">
            Imbasan 3 Tahap Risiko (Teknik Bonker Varian B)
          </h2>
          <p className="text-xs text-[#64748B]">
            Setiap tahap menggunakan rantaian pengesahan berbeza dan tidak bertindih. Tiada zon rekaan jika struktur belum lengkap.
          </p>
        </div>

        {/* Lot size selector for exact USD risk calculation */}
        <div className="flex items-center gap-2 text-xs">
          <span className="text-[#64748B]">Saiz lot:</span>
          <div className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
            {[0.01, 0.1].map((lot) => (
              <button
                key={lot}
                type="button"
                onClick={() => onChangeLotSize(lot)}
                className={`cursor-pointer rounded px-2.5 py-1 font-mono text-xs font-medium tabular-nums whitespace-nowrap transition-colors ${
                  lotSize === lot
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {lot.toFixed(2)} lot
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {TIER_ORDER.map((tier) => {
          const result = tierResults[tier];
          const setup = result.setup;
          const meta = TIER_META[tier];
          const Icon = meta.icon;
          const isSelected = selectedTier === tier;

          if (!setup) {
            return (
              <button
                key={tier}
                type="button"
                data-testid={`risk-card-${tier}`}
                data-status="waiting"
                onClick={() => onSelectTier(tier)}
                aria-pressed={isSelected}
                className={`flex h-full cursor-pointer flex-col rounded-lg border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                  isSelected
                    ? meta.selectedRing
                    : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                }`}
              >
                {/* Header */}
                <div className="flex w-full items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Icon className={`h-4 w-4 shrink-0 ${meta.accentText}`} aria-hidden="true" />
                      <span className="text-sm font-semibold text-[#0F172A]">
                        {result.tierLabel}
                      </span>
                      {isSelected && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#1E3A8A]">
                          <Check className="h-3 w-3" aria-hidden="true" />
                          Dipilih
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[#64748B]">{result.subtitle}</p>
                  </div>

                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#64748B] whitespace-nowrap">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Menunggu
                  </span>
                </div>

                {/* Live status headline */}
                <div className="mt-3 border-t border-[#F1F5F9] pt-3">
                  <div className="text-xs font-semibold text-[#0F172A]">
                    Menunggu Struktur · {result.stage}
                  </div>
                  <p className="mt-1 font-mono text-[11px] leading-relaxed text-[#475569]">
                    {result.chainLabel}
                  </p>
                </div>

                {/* Step-by-step live chain progress */}
                <ul className="mt-3 w-full space-y-1.5 border-t border-[#F1F5F9] pt-3 text-xs">
                  {result.steps.map((step) => (
                    <li key={step.label} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[#334155]">
                        {step.done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D]" aria-hidden="true" />
                        ) : (
                          <Circle className="h-3.5 w-3.5 shrink-0 text-[#CBD5E1]" aria-hidden="true" />
                        )}
                        <span className={step.done ? 'font-medium text-[#0F172A]' : 'text-[#64748B]'}>
                          {step.label}
                        </span>
                      </span>
                      {step.time && (
                        <span className="font-mono text-[10px] tabular-nums text-[#64748B]">
                          {formatTimeShort(step.time)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>

                {result.reason && (
                  <p className="mt-auto pt-3 text-[11px] leading-relaxed text-[#64748B]">
                    {result.reason}
                  </p>
                )}
              </button>
            );
          }

          const isBuy = setup.direction === 'BUY';
          const riskUsd = calculateLotRisk(setup.slPips, lotSize, instrument);
          const rewardUsd = calculateLotRisk(setup.tpPips, lotSize, instrument);

          return (
            <button
              key={tier}
              type="button"
              data-testid={`risk-card-${tier}`}
              data-status="active"
              onClick={() => onSelectTier(tier)}
              aria-pressed={isSelected}
              className={`group flex h-full cursor-pointer flex-col rounded-lg border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                isSelected
                  ? meta.selectedRing
                  : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
              }`}
            >
              {/* Header row */}
              <div className="flex w-full items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Icon className={`h-4 w-4 shrink-0 ${meta.accentText}`} aria-hidden="true" />
                    <span className="text-sm font-semibold text-[#0F172A]">
                      {setup.tierLabel}
                    </span>
                    {isSelected && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#1E3A8A]">
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Dipilih
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[#64748B]">{setup.cfTypeLabel}</p>
                </div>

                <span
                  className={`inline-flex shrink-0 items-center gap-0.5 font-mono text-xs font-bold whitespace-nowrap ${
                    isBuy ? 'text-[#0F172A]' : 'text-[#BE185D]'
                  }`}
                >
                  {isBuy ? (
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {setup.direction}
                </span>
              </div>

              {/* Metadata line */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#475569]">
                <span className="inline-flex items-center gap-1 font-medium text-[#1E3A8A]">
                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {setup.statusLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span>{setup.zoneActionLabel}</span>
              </div>

              {/* Structured price readout grid */}
              <dl className="mt-3 grid w-full grid-cols-2 gap-x-4 gap-y-2 border-t border-[#F1F5F9] pt-3 font-mono text-xs tabular-nums">
                <div>
                  <dt className="font-sans text-[11px] text-[#64748B]">Zon Entry</dt>
                  <dd className="mt-0.5 font-medium text-[#0F172A]">
                    {formatPrice(setup.zoneBottom, instrument)} – {formatPrice(setup.zoneTop, instrument)}
                  </dd>
                </div>
                <div>
                  <dt className="font-sans text-[11px] text-[#64748B]">Saiz Zon / R:R</dt>
                  <dd className="mt-0.5 font-medium text-[#0F172A]">
                    {setup.zoneSizePips} pip · {setup.riskReward}
                  </dd>
                </div>
                <div>
                  <dt className="font-sans text-[11px] text-[#64748B]">Entry ({setup.direction})</dt>
                  <dd className="mt-0.5 font-semibold text-[#1E3A8A]">
                    {formatPrice(setup.entryPrice, instrument)}
                  </dd>
                </div>
                <div>
                  <dt className="font-sans text-[11px] text-[#64748B]">Risiko / Untung ({lotSize.toFixed(2)})</dt>
                  <dd className="mt-0.5 text-[#0F172A]">
                    <span className="text-[#B91C1C]">-${riskUsd.toFixed(2)}</span>
                    {' / '}
                    <span className="text-[#15803D]">+${rewardUsd.toFixed(2)}</span>
                  </dd>
                </div>
                <div>
                  <dt className="font-sans text-[11px] text-[#15803D]">Take Profit (TP)</dt>
                  <dd className="mt-0.5 font-semibold text-[#15803D]">
                    {formatPrice(setup.tpPrice, instrument)} (+{setup.tpPips}p)
                  </dd>
                </div>
                <div>
                  <dt className="font-sans text-[11px] text-[#B91C1C]">Stop Loss (SL)</dt>
                  <dd className="mt-0.5 font-semibold text-[#B91C1C]">
                    {formatPrice(setup.slPrice, instrument)} (-{setup.slPips}p)
                  </dd>
                </div>
              </dl>

              {/* Live Chain Summary */}
              <p className="mt-auto border-t border-[#F1F5F9] pt-2.5 font-mono text-[10px] leading-relaxed text-[#475569]">
                {setup.chainLabel}
              </p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
