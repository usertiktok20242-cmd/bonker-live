import { ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import { formatPrice, formatTimeShort, TRADINGVIEW_SYMBOLS } from '../lib/sopBonker';
import type { InstrumentId, RiskTier, TierScanResult, Timeframe, TradeSetup } from '../types/trading';

interface TradingViewChartProps {
  instrument: InstrumentId;
  timeframe: Timeframe;
  tvSymbol: string;
  onTvSymbolChange: (symbol: string) => void;
  activeSetup: TradeSetup | null;
  tierResults: Record<RiskTier, TierScanResult>;
  selectedTier: RiskTier;
  onSelectTier: (tier: RiskTier) => void;
}

const TF_TO_TV_INTERVAL: Record<Timeframe, string> = {
  M1: '1',
  M5: '5',
  M15: '15',
  M30: '30',
  H1: '60',
  H4: '240',
  D1: 'D',
};

const TIER_PILLS: Array<{ id: RiskTier; label: string }> = [
  { id: 'low', label: 'Low Risk' },
  { id: 'medium', label: 'Medium Risk' },
  { id: 'high', label: 'High Risk' },
];

export function TradingViewChart({
  instrument,
  timeframe,
  tvSymbol,
  onTvSymbolChange,
  activeSetup,
  tierResults,
  selectedTier,
  onSelectTier,
}: TradingViewChartProps) {
  const symbolOptions = TRADINGVIEW_SYMBOLS[instrument];
  const interval = TF_TO_TV_INTERVAL[timeframe];

  const embedUrl = useMemo(() => {
    const url = new URL('https://s.tradingview.com/widgetembed/');
    url.searchParams.set('frameElementId', 'bonker_tv_widget');
    url.searchParams.set('symbol', tvSymbol);
    url.searchParams.set('interval', interval);
    url.searchParams.set('hidesidetoolbar', '0');
    url.searchParams.set('hidetoptoolbar', '0');
    url.searchParams.set('symboledit', '1');
    url.searchParams.set('saveimage', '1');
    url.searchParams.set('toolbarbg', 'FFFFFF');
    url.searchParams.set('studies', 'MASimple@tv-basicstudies');
    url.searchParams.set('theme', 'light');
    url.searchParams.set('style', '1');
    url.searchParams.set('timezone', 'Asia/Kuala_Lumpur');
    url.searchParams.set('withdateranges', '1');
    url.searchParams.set('locale', 'ms_MY');
    return url.toString();
  }, [tvSymbol, interval]);

  const externalTvUrl = `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}&interval=${encodeURIComponent(interval)}`;
  const selectedTierResult = tierResults[selectedTier];

  return (
    <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
      {/* Top TradingView Feed Selector + Tier Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Pilih feed TradingView">
          <span className="mr-1 text-[11px] font-medium text-[#64748B]">Feed TradingView:</span>
          {symbolOptions.map((opt) => {
            const active = tvSymbol === opt.symbol;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onTvSymbolChange(opt.symbol)}
                aria-pressed={active}
                title={opt.provider}
                className={`cursor-pointer rounded px-2.5 py-1 font-mono text-[11px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0F172A] text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Tapis zon risiko"
            className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-white p-0.5"
          >
            {TIER_PILLS.map((pill) => {
              const active = selectedTier === pill.id;
              const hasSetup = Boolean(tierResults[pill.id].setup);
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => onSelectTier(pill.id)}
                  aria-pressed={active}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      hasSetup ? (active ? 'bg-[#4ADE80]' : 'bg-[#16A34A]') : 'bg-[#CBD5E1]'
                    }`}
                    aria-hidden="true"
                  />
                  {pill.label}
                </button>
              );
            })}
          </div>

          <a
            href={externalTvUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E3A8A] whitespace-nowrap hover:underline"
          >
            Buka di TradingView
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Embedded TradingView Light Chart */}
      <div className="relative h-[440px] w-full bg-white">
        <iframe
          key={embedUrl}
          src={embedUrl}
          title={`Carta TradingView ${tvSymbol} (${timeframe})`}
          data-testid="tradingview-iframe"
          data-symbol={tvSymbol}
          className="h-full w-full border-0"
          allow="fullscreen"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>

      {/* Locked Setup Summary or Menunggu Struktur strip */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-[#E2E8F0] bg-white px-3 py-2 text-[11px] font-mono tabular-nums text-[#334155]">
        {activeSetup ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-sans font-semibold text-[#0F172A]">
              Zon Aktif ({activeSetup.tierLabel} · {activeSetup.direction})
            </span>
            <span>
              Zon {formatPrice(activeSetup.zoneBottom, instrument)} – {formatPrice(activeSetup.zoneTop, instrument)}
            </span>
            <span className="text-[#1E3A8A] font-semibold">
              Entry {formatPrice(activeSetup.entryPrice, instrument)}
            </span>
            <span className="text-[#15803D] font-semibold">
              TP {formatPrice(activeSetup.tpPrice, instrument)}
            </span>
            <span className="text-[#B91C1C] font-semibold">
              SL {formatPrice(activeSetup.slPrice, instrument)}
            </span>
            <span className="font-sans text-[#64748B]">
              Tamat {formatTimeShort(activeSetup.expiresAt)} MYT
            </span>
          </div>
        ) : (
          <div className="font-sans text-[#475569]">
            <strong className="text-[#0F172A]">Menunggu Struktur ({selectedTierResult.tierLabel}):</strong>{' '}
            {selectedTierResult.chainLabel}
          </div>
        )}
        <span className="font-sans text-[10px] text-[#64748B]">
          Tetapan disyorkan: Bullish hitam · Bearish pink · MA Length 1 (Biru tua)
        </span>
      </div>
    </div>
  );
}
