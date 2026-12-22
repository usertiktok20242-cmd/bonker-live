import { BellRing, Lock, RotateCcw } from 'lucide-react';
import { formatPrice, formatTimeShort, INSTRUMENT_CONFIG, STORYLINE_SEQUENCE } from '../lib/sopBonker';
import type {
  ChartProvider,
  Direction,
  H1DirectionSegment,
  InstrumentId,
  MarketFeedStatus,
  Timeframe,
} from '../types/trading';

interface ChartToolbarProps {
  instrument: InstrumentId;
  onInstrumentChange: (id: InstrumentId) => void;
  chartProvider: ChartProvider;
  onChartProviderChange: (provider: ChartProvider) => void;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  h1Anchor: H1DirectionSegment | null;
  bid: number;
  ask: number;
  changePct: number;
  feedStatus: MarketFeedStatus;
  candleCueDaily: Direction;
  candleCueHourly: Direction;
  showMA1: boolean;
  onToggleMA1: () => void;
  showPivots: boolean;
  onTogglePivots: () => void;
  showZones: boolean;
  onToggleZones: () => void;
  showBreakouts: boolean;
  onToggleBreakouts: () => void;
  onResetZoom: () => void;
  onTestAlert: () => void;
}

export function ChartToolbar({
  instrument,
  onInstrumentChange,
  chartProvider,
  onChartProviderChange,
  timeframe,
  onTimeframeChange,
  h1Anchor,
  bid,
  ask,
  changePct,
  feedStatus,
  candleCueDaily,
  candleCueHourly,
  showMA1,
  onToggleMA1,
  showPivots,
  onTogglePivots,
  showZones,
  onToggleZones,
  showBreakouts,
  onToggleBreakouts,
  onResetZoom,
  onTestAlert,
}: ChartToolbarProps) {
  const isUp = changePct >= 0;

  return (
    <div className="space-y-3">
      {/* Row 1: Instrument switcher + Chart Provider Switch + Live Quote + Feed Mode */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Instrument Segmented Switcher */}
          <div
            role="group"
            aria-label="Pilih instrumen"
            className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5"
          >
            {(['XAU_USD', 'WTICO_USD'] as InstrumentId[]).map((id) => {
              const cfg = INSTRUMENT_CONFIG[id];
              const active = instrument === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onInstrumentChange(id)}
                  aria-pressed={active}
                  className={`cursor-pointer rounded px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {cfg.shortLabel} · {cfg.symbol}
                </button>
              );
            })}
          </div>

          {/* Chart Source Switcher: Custom Bonker vs TradingView */}
          <div
            role="group"
            aria-label="Pilih paparan carta"
            className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5"
          >
            <button
              type="button"
              onClick={() => onChartProviderChange('bonker')}
              aria-pressed={chartProvider === 'bonker'}
              className={`cursor-pointer rounded px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                chartProvider === 'bonker'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Carta Bonker
            </button>
            <button
              type="button"
              onClick={() => onChartProviderChange('tradingview')}
              aria-pressed={chartProvider === 'tradingview'}
              className={`cursor-pointer rounded px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                chartProvider === 'tradingview'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              TradingView
            </button>
          </div>

          {/* Live Price Quote */}
          <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
            <span className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl">
              {formatPrice(bid, instrument)}
            </span>
            <span className="text-xs text-[#64748B]">
              Ask {formatPrice(ask, instrument)}
            </span>
            <span
              className={`text-xs font-semibold ${
                isUp ? 'text-[#15803D]' : 'text-[#BE185D]'
              }`}
            >
              {isUp ? '+' : ''}
              {changePct.toFixed(2)}%
            </span>
          </div>
        </div>

        {/* Quiet metadata: Variant B H1 flip anchor + Candle Cue summary */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
          <span className="inline-flex items-center gap-1 font-medium text-[#1E3A8A]">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Varian B · Non-repaint
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Cue D1:{' '}
            <strong className={candleCueDaily === 'SELL' ? 'text-[#BE185D]' : 'text-[#0F172A]'}>
              {candleCueDaily}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            H1 Flip:{' '}
            <strong className={candleCueHourly === 'SELL' ? 'text-[#BE185D]' : 'text-[#0F172A]'}>
              {h1Anchor
                ? `${h1Anchor.direction} (${formatTimeShort(h1Anchor.flipBo.time)} MYT)`
                : 'NEUTRAL'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-[#15803D]">
            {feedStatus.mode === 'oanda'
              ? `OANDA ${feedStatus.environment === 'live' ? 'Live' : 'Practice'}`
              : feedStatus.mode === 'tradingview_oanda'
              ? `TV · ${instrument === 'XAU_USD' ? 'OANDA:XAUUSD' : 'OANDA:WTICOUSD'}`
              : 'Simulasi OANDA'}
          </span>
        </div>
      </div>

      {/* Row 2: Timeframes + Layer Toggles + Reset + Test Alert */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-y border-[#E2E8F0] bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Pilih timeframe carta">
          {STORYLINE_SEQUENCE.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                aria-pressed={active}
                className={`cursor-pointer rounded px-2.5 py-1 font-mono text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden text-[11px] font-medium text-[#64748B] lg:inline">
            BO ≥ 5 pip lepas wick bucu · Masa MYT (UTC+8)
          </span>

          {chartProvider === 'bonker' && (
            <div className="flex items-center gap-1 border-l border-[#E2E8F0] pl-2">
              {[
                { label: 'MA1', active: showMA1, toggle: onToggleMA1, title: 'Tunjuk garis MA 1 (Biru tua)' },
                { label: 'R/S', active: showPivots, toggle: onTogglePivots, title: 'Tunjuk bucu R (^) dan S (V)' },
                { label: 'Zon', active: showZones, toggle: onToggleZones, title: 'Tunjuk zon entry TP dan SL' },
                { label: 'BO', active: showBreakouts, toggle: onToggleBreakouts, title: 'Tunjuk label BO Buy/Sell muktamad' },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.toggle}
                  aria-pressed={item.active}
                  title={item.title}
                  className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    item.active
                      ? 'bg-[#1E3A8A]/10 text-[#1E3A8A]'
                      : 'text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1 border-l border-[#E2E8F0] pl-2">
            {chartProvider === 'bonker' && (
              <button
                type="button"
                onClick={onResetZoom}
                title="Reset zoom carta"
                aria-label="Reset zoom carta"
                className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden lg:inline">Reset</span>
              </button>
            )}
            <button
              type="button"
              onClick={onTestAlert}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <BellRing className="h-3.5 w-3.5 text-[#1E3A8A]" aria-hidden="true" />
              Uji Notifikasi
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
