import { useEffect, useMemo, useRef, useState } from 'react';
import { formatPrice, formatTimeShort, INSTRUMENT_CONFIG } from '../lib/sopBonker';
import type {
  BoZone,
  Candle,
  InstrumentId,
  RiskTier,
  TierScanResult,
  Timeframe,
  TimeframeState,
  TradeSetup,
} from '../types/trading';

interface LiveCandleChartProps {
  instrument: InstrumentId;
  timeframe: Timeframe;
  candles: Candle[];
  tfState: TimeframeState;
  activeSetup: TradeSetup | null;
  tierResults: Record<RiskTier, TierScanResult>;
  selectedTier: RiskTier;
  onSelectTier: (tier: RiskTier) => void;
  showMA1: boolean;
  showPivots: boolean;
  showZones: boolean;
  showBreakouts: boolean;
  resetSignal: number;
}

interface HoverInfo {
  index: number;
  x: number;
  y: number;
  candle: Candle;
  ma1: number;
}

const TIER_PILLS: Array<{ id: RiskTier; label: string }> = [
  { id: 'low', label: 'Low Risk' },
  { id: 'medium', label: 'Medium Risk' },
  { id: 'high', label: 'High Risk' },
];

export function LiveCandleChart({
  instrument,
  timeframe,
  candles,
  tfState,
  activeSetup,
  tierResults,
  selectedTier,
  onSelectTier,
  showMA1,
  showPivots,
  showZones,
  showBreakouts,
  resetSignal,
}: LiveCandleChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [canvasSize, setCanvasSize] = useState({ width: 960, height: 420 });
  const [visibleCount, setVisibleCount] = useState(72);
  const [rightOffset, setRightOffset] = useState(0);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  const dragRef = useRef<{ active: boolean; startX: number; startOffset: number }>({
    active: false,
    startX: 0,
    startOffset: 0,
  });

  useEffect(() => {
    setVisibleCount(canvasSize.width < 640 ? 32 : 72);
    setRightOffset(0);
    setHoverInfo(null);
  }, [instrument, timeframe, resetSignal]);

  useEffect(() => {
    if (canvasSize.width < 640 && visibleCount > 40) {
      setVisibleCount(32);
    }
  }, [canvasSize.width]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = width < 640 ? 350 : 410;
      setCanvasSize({ width, height });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cfg = INSTRUMENT_CONFIG[instrument];

  const windowSlice = useMemo(() => {
    const total = candles.length;
    if (total === 0) {
      return { start: 0, end: 0, slice: [] as Candle[] };
    }
    const clampedCount = Math.max(20, Math.min(total, visibleCount));
    const maxOffset = Math.max(0, total - clampedCount);
    const offset = Math.max(0, Math.min(maxOffset, rightOffset));
    const end = total - offset;
    const start = Math.max(0, end - clampedCount);
    return { start, end, slice: candles.slice(start, end) };
  }, [candles, visibleCount, rightOffset]);

  const layout = useMemo(() => {
    const isNarrow = canvasSize.width < 640;
    const padLeft = 12;
    const padRight = isNarrow ? 76 : 98;
    const padTop = 18;
    const padBottom = 28;
    const plotW = Math.max(100, canvasSize.width - padLeft - padRight);
    const plotH = Math.max(120, canvasSize.height - padTop - padBottom);
    const extraRightSlots = isNarrow ? 12 : 18;
    const slotCount = Math.max(1, windowSlice.slice.length + extraRightSlots);
    const stepX = plotW / slotCount;
    return { padLeft, padRight, padTop, padBottom, plotW, plotH, slotCount, stepX, extraRightSlots };
  }, [canvasSize, windowSlice.slice.length]);

  const priceBounds = useMemo(() => {
    let minP = Infinity;
    let maxP = -Infinity;

    for (const c of windowSlice.slice) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }

    if (showZones && activeSetup) {
      minP = Math.min(minP, activeSetup.slPrice, activeSetup.zoneBottom, activeSetup.tpPrice);
      maxP = Math.max(maxP, activeSetup.slPrice, activeSetup.zoneTop, activeSetup.tpPrice);
    }

    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
      const base = cfg.defaultBasePrice;
      const span = cfg.pipSize * 40;
      return { minP: base - span, maxP: base + span };
    }

    const pad = (maxP - minP) * 0.1;
    return { minP: minP - pad, maxP: maxP + pad };
  }, [windowSlice.slice, showZones, activeSetup, cfg]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(canvasSize.width * dpr);
    canvas.height = Math.floor(canvasSize.height * dpr);
    canvas.style.width = `${canvasSize.width}px`;
    canvas.style.height = `${canvasSize.height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { width, height } = canvasSize;
    const { padLeft, padTop, plotW, plotH, stepX } = layout;
    const { minP, maxP } = priceBounds;
    const priceSpan = Math.max(maxP - minP, 1e-6);

    const priceToY = (p: number) => padTop + ((maxP - p) / priceSpan) * plotH;
    const localIdxToX = (li: number) => padLeft + (li + 0.5) * stepX;

    // 1. White chart background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // 2. Subtle hairline grid lines
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    const hSteps = 6;
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= hSteps; i++) {
      const ratio = i / hSteps;
      const p = maxP - ratio * priceSpan;
      const y = Math.round(padTop + ratio * plotH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';
      ctx.fillText(formatPrice(p, instrument), padLeft + plotW + 8, y);
    }

    // Vertical time ticks (MYT UTC+8)
    const maxLabels = Math.max(3, Math.floor(plotW / 76));
    const tickInterval = Math.max(6, Math.ceil(windowSlice.slice.length / maxLabels));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let li = 0; li < windowSlice.slice.length; li += tickInterval) {
      const x = Math.round(localIdxToX(li)) + 0.5;
      ctx.strokeStyle = '#F1F5F9';
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      const c = windowSlice.slice[li];
      ctx.fillStyle = '#64748B';
      ctx.fillText(formatTimeShort(c.time), x, padTop + plotH + 8);
    }

    // Axis hairlines
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft + plotW + 0.5, padTop);
    ctx.lineTo(padLeft + plotW + 0.5, padTop + plotH);
    ctx.moveTo(padLeft, padTop + plotH + 0.5);
    ctx.lineTo(padLeft + plotW, padTop + plotH + 0.5);
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop - 4, plotW, plotH + 8);
    ctx.clip();

    // 3. Quietly draw recent unbroken TF structure zone + SINGLE selected tier active setup zone (no overlap!)
    if (showZones) {
      const latestStructureZone: BoZone | null = tfState.activeZone;
      if (
        latestStructureZone &&
        !latestStructureZone.broken &&
        (!activeSetup || latestStructureZone.id !== activeSetup.sourceZoneId)
      ) {
        const localStart = latestStructureZone.startIndex - windowSlice.start;
        if (localStart <= windowSlice.slice.length + 2) {
          const x1 = Math.max(padLeft, localIdxToX(localStart));
          const yTop = priceToY(latestStructureZone.topPrice);
          const yBot = priceToY(latestStructureZone.bottomPrice);
          ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
          ctx.fillRect(x1, yTop, padLeft + plotW - x1, Math.max(2, yBot - yTop));
        }
      }

      if (activeSetup) {
        const zoneYTop = priceToY(activeSetup.zoneTop);
        const zoneYBot = priceToY(activeSetup.zoneBottom);
        const zoneH = Math.max(4, zoneYBot - zoneYTop);
        const zoneStartGlobal = Math.max(
          windowSlice.start,
          windowSlice.end - Math.min(34, windowSlice.slice.length)
        );
        const zoneX = Math.max(padLeft, localIdxToX(zoneStartGlobal - windowSlice.start));
        const zoneW = padLeft + plotW - zoneX;

        ctx.fillStyle = 'rgba(236, 72, 153, 0.14)';
        ctx.fillRect(zoneX, zoneYTop, zoneW, zoneH);
        ctx.strokeStyle = 'rgba(219, 39, 119, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(zoneX, zoneYTop, zoneW, zoneH);
        ctx.setLineDash([]);

        const lastCandleX = localIdxToX(Math.max(0, windowSlice.slice.length - 1));
        const guideX = Math.min(padLeft + plotW - 140, lastCandleX + stepX * 1.2);
        const entryY = priceToY(activeSetup.entryPrice);
        const tpY = priceToY(activeSetup.tpPrice);
        const slY = priceToY(activeSetup.slPrice);

        ctx.fillStyle = 'rgba(22, 163, 74, 0.06)';
        ctx.fillRect(guideX, Math.min(entryY, tpY), padLeft + plotW - guideX, Math.abs(tpY - entryY));
        ctx.fillStyle = 'rgba(220, 38, 38, 0.06)';
        ctx.fillRect(guideX, Math.min(entryY, slY), padLeft + plotW - guideX, Math.abs(slY - entryY));

        const drawLevelLine = (
          y: number,
          color: string,
          dash: number[],
          label: string,
          placeAbove: boolean
        ) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.setLineDash(dash);
          ctx.beginPath();
          ctx.moveTo(guideX, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillStyle = color;
          ctx.textAlign = 'right';
          ctx.textBaseline = placeAbove ? 'bottom' : 'top';
          ctx.fillText(
            label,
            padLeft + plotW - 6,
            placeAbove ? Math.max(padTop + 12, y - 3) : Math.min(padTop + plotH - 12, y + 3)
          );
        };

        const isBuySetup = activeSetup.direction === 'BUY';
        drawLevelLine(tpY, '#15803D', [5, 3], `TP +${activeSetup.tpPips}p`, isBuySetup);
        drawLevelLine(entryY, '#1E3A8A', [3, 3], `ENTRY ${activeSetup.direction}`, true);
        drawLevelLine(slY, '#B91C1C', [5, 3], `SL -${activeSetup.slPips}p`, !isBuySetup);
      }
    }

    // 4. Candlesticks — Bullish BLACK (#0A0A0A), Bearish PINK (#EC4899)
    const bodyWidth = Math.max(3, Math.min(13, stepX * 0.66));

    for (let li = 0; li < windowSlice.slice.length; li++) {
      const c = windowSlice.slice[li];
      const cx = localIdxToX(li);
      const isBull = c.close >= c.open;

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      const topBody = Math.min(yOpen, yClose);
      const botBody = Math.max(yOpen, yClose);
      const bodyH = Math.max(1.5, botBody - topBody);

      ctx.strokeStyle = isBull ? '#0A0A0A' : '#BE185D';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      ctx.fillStyle = isBull ? '#0A0A0A' : '#EC4899';
      ctx.fillRect(cx - bodyWidth / 2, topBody, bodyWidth, bodyH);

      if (!isBull) {
        ctx.strokeStyle = '#BE185D';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(cx - bodyWidth / 2, topBody, bodyWidth, bodyH);
      }
    }

    // 5. MA 1 (Period 1, Simple, Apply to Close) — DARK BLUE (#1E3A8A)
    if (showMA1 && windowSlice.slice.length > 1) {
      ctx.strokeStyle = '#1E3A8A';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let li = 0; li < windowSlice.slice.length; li++) {
        const x = localIdxToX(li);
        const y = priceToY(windowSlice.slice[li].close);
        if (li === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // 5b. Active zone badge drawn after candles/MA1 for razor readability
    if (showZones && activeSetup) {
      const zoneYTop = priceToY(activeSetup.zoneTop);
      const zoneStartGlobal = Math.max(
        windowSlice.start,
        windowSlice.end - Math.min(34, windowSlice.slice.length)
      );
      const zoneX = Math.max(padLeft, localIdxToX(zoneStartGlobal - windowSlice.start));
      const zoneTag = `${activeSetup.tierLabel.toUpperCase()} · ${activeSetup.direction} · ${activeSetup.zoneSizePips} pip`;
      ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
      const tagW = ctx.measureText(zoneTag).width + 10;
      const tagH = 16;
      const tagX = zoneX + 6;
      const tagY = Math.max(padTop + 4, zoneYTop - tagH - 5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.fillRect(tagX, tagY, tagW, tagH);
      ctx.strokeStyle = 'rgba(219, 39, 119, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(tagX, tagY, tagW, tagH);
      ctx.fillStyle = '#9D174D';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(zoneTag, tagX + 5, tagY + tagH / 2 + 0.5);
    }

    // 6. R (^) and S (V) pivot markers
    if (showPivots) {
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const p of tfState.pivots) {
        const li = p.index - windowSlice.start;
        if (li < 0 || li >= windowSlice.slice.length) continue;
        const x = localIdxToX(li);
        const y = priceToY(p.price);

        ctx.fillStyle = p.type === 'R' ? '#BE185D' : '#1E3A8A';
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fill();

        if (p.type === 'R') {
          ctx.textBaseline = 'bottom';
          ctx.fillText('R', x, y - 6);
        } else {
          ctx.textBaseline = 'top';
          ctx.fillText('S', x, y + 6);
        }
      }
    }

    // 7. Decisive BO Buy / BO Sell tags (latest 3)
    if (showBreakouts) {
      ctx.font = '700 9px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      for (const bo of tfState.breakouts.slice(-3)) {
        const li = bo.index - windowSlice.start;
        if (li < 0 || li >= windowSlice.slice.length) continue;
        const c = windowSlice.slice[li];
        const x = localIdxToX(li);
        const isBuy = bo.direction === 'BUY';
        const y = isBuy ? priceToY(c.high) - 18 : priceToY(c.low) + 18;
        const label = isBuy ? 'BO BUY' : 'BO SELL';

        const tw = ctx.measureText(label).width + 8;
        ctx.fillStyle = isBuy ? '#0F172A' : '#BE185D';
        ctx.fillRect(x - tw / 2, y - 6, tw, 13);
        ctx.fillStyle = '#FFFFFF';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y + 0.5);
      }
    }

    // 8. Live current price dotted line
    const lastCandle = candles[candles.length - 1];
    if (lastCandle) {
      const ly = priceToY(lastCandle.close);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, ly);
      ctx.lineTo(padLeft + plotW, ly);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 9. Crosshair overlay
    if (hoverInfo) {
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverInfo.x, padTop);
      ctx.lineTo(hoverInfo.x, padTop + plotH);
      ctx.moveTo(padLeft, hoverInfo.y);
      ctx.lineTo(padLeft + plotW, hoverInfo.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    // 10. Right-axis pinned price badges (collision-free stacking)
    interface AxisBadge {
      price: number;
      targetY: number;
      y: number;
      label: string;
      bg: string;
      fg: string;
      priority: number;
    }

    const badges: AxisBadge[] = [];
    const pushBadge = (
      price: number,
      label: string,
      bg: string,
      priority: number,
      fg = '#FFFFFF'
    ) => {
      const targetY = priceToY(price);
      if (targetY < padTop - 4 || targetY > padTop + plotH + 4) return;
      badges.push({ price, targetY, y: targetY, label, bg, fg, priority });
    };

    if (showZones && activeSetup) {
      pushBadge(activeSetup.tpPrice, `TP ${formatPrice(activeSetup.tpPrice, instrument)}`, '#15803D', 1);
      pushBadge(activeSetup.slPrice, `SL ${formatPrice(activeSetup.slPrice, instrument)}`, '#B91C1C', 2);
      pushBadge(activeSetup.entryPrice, `EN ${formatPrice(activeSetup.entryPrice, instrument)}`, '#1E3A8A', 3);
    }
    if (lastCandle) {
      pushBadge(lastCandle.close, formatPrice(lastCandle.close, instrument), '#0F172A', 4);
    }

    if (badges.length > 0) {
      const bh = 18;
      const minGap = bh + 2;
      const minY = padTop + bh / 2;
      const maxY = padTop + plotH - bh / 2;

      badges.sort((a, b) => a.targetY - b.targetY || b.priority - a.priority);
      for (const b of badges) {
        b.y = Math.max(minY, Math.min(maxY, b.targetY));
      }
      // Forward pass: push overlapping lower badges down
      for (let i = 1; i < badges.length; i++) {
        if (badges[i].y - badges[i - 1].y < minGap) {
          badges[i].y = badges[i - 1].y + minGap;
        }
      }
      // Backward pass: clamp bottom edge and push upper badges back up if needed
      if (badges[badges.length - 1].y > maxY) {
        badges[badges.length - 1].y = maxY;
        for (let i = badges.length - 2; i >= 0; i--) {
          if (badges[i + 1].y - badges[i].y < minGap) {
            badges[i].y = Math.max(minY, badges[i + 1].y - minGap);
          }
        }
      }

      const bw = layout.padRight - 6;
      const bx = padLeft + plotW + 3;
      // Draw lower-priority first so live price pill sits cleanly on top
      badges.sort((a, b) => a.priority - b.priority);
      for (const b of badges) {
        if (Math.abs(b.y - b.targetY) > 1.5) {
          ctx.strokeStyle = b.bg;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft + plotW, b.targetY);
          ctx.lineTo(bx, b.y);
          ctx.stroke();
        }
        ctx.fillStyle = b.bg;
        ctx.fillRect(bx, b.y - bh / 2, bw, bh);
        ctx.fillStyle = b.fg;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, bx + 5, b.y + 0.5);
      }
    }
  }, [
    canvasSize,
    layout,
    priceBounds,
    windowSlice,
    candles,
    tfState,
    activeSetup,
    instrument,
    showMA1,
    showPivots,
    showZones,
    showBreakouts,
    hoverInfo,
  ]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = x - dragRef.current.startX;
      const shiftCandles = Math.round(dx / Math.max(4, layout.stepX));
      const maxOffset = Math.max(0, candles.length - visibleCount);
      setRightOffset(Math.max(0, Math.min(maxOffset, dragRef.current.startOffset + shiftCandles)));
      return;
    }

    const li = Math.floor((x - layout.padLeft) / layout.stepX);
    if (
      li >= 0 &&
      li < windowSlice.slice.length &&
      y >= layout.padTop &&
      y <= layout.padTop + layout.plotH
    ) {
      const c = windowSlice.slice[li];
      const cx = layout.padLeft + (li + 0.5) * layout.stepX;
      setHoverInfo({
        index: windowSlice.start + li,
        x: cx,
        y,
        candle: c,
        ma1: c.close,
      });
    } else {
      setHoverInfo(null);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      active: true,
      startX: e.clientX - rect.left,
      startOffset: rightOffset,
    };
  };

  const handleMouseUp = () => {
    dragRef.current.active = false;
  };

  const handleMouseLeave = () => {
    dragRef.current.active = false;
    setHoverInfo(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 8 : -8;
    setVisibleCount((prev) => Math.max(24, Math.min(candles.length || 320, prev + delta)));
  };

  const handleDoubleClick = () => {
    setVisibleCount(72);
    setRightOffset(0);
  };

  const displayCandle = hoverInfo?.candle ?? candles[candles.length - 1];
  const selectedTierResult = tierResults[selectedTier];

  return (
    <div
      ref={containerRef}
      className="relative w-full select-none overflow-hidden rounded-lg border border-[#E2E8F0] bg-white"
    >
      {/* Header strip: OHLC + Single-Tier Filter Pills (prevents overlapping 3 zones!) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#334155]">
          <span className="font-sans font-semibold text-[#0F172A]">
            {cfg.symbol} · {timeframe}
          </span>
          {displayCandle && (
            <>
              <span>O {formatPrice(displayCandle.open, instrument)}</span>
              <span>H {formatPrice(displayCandle.high, instrument)}</span>
              <span>L {formatPrice(displayCandle.low, instrument)}</span>
              <span className="font-semibold text-[#0F172A]">
                C {formatPrice(displayCandle.close, instrument)}
              </span>
              <span className="font-semibold text-[#1E3A8A]">
                MA1 {formatPrice(displayCandle.close, instrument)}
              </span>
            </>
          )}
        </div>

        {/* Tier filter pills: Low Risk (default) / Medium Risk / High Risk */}
        <div
          role="group"
          aria-label="Tapis zon risiko pada carta"
          className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5"
        >
          {TIER_PILLS.map((pill) => {
            const active = selectedTier === pill.id;
            const hasSetup = Boolean(tierResults[pill.id].setup);
            return (
              <button
                key={pill.id}
                type="button"
                data-testid={`chart-tier-pill-${pill.id}`}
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
      </div>

      {/* Quiet status strip when selected tier has no active valid setup (NO fake fallback zones) */}
      {!activeSetup && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] bg-[#F8FAFC] px-3 py-1.5 text-[11px] text-[#475569]">
          <span>
            <strong className="text-[#0F172A]">Menunggu Struktur ({selectedTierResult.tierLabel}):</strong>{' '}
            {selectedTierResult.chainLabel}
          </span>
          {selectedTierResult.yieldedToLow && (
            <span className="font-medium text-[#1E3A8A]">Diserahkan ke Low Risk</span>
          )}
        </div>
      )}

      <canvas
        ref={canvasRef}
        data-testid="live-chart-canvas"
        data-instrument={instrument}
        data-timeframe={timeframe}
        data-direction={activeSetup?.direction ?? 'WAITING'}
        data-selected-risk={selectedTier}
        data-has-active-setup={String(Boolean(activeSetup))}
        aria-label={`Carta live ${cfg.label} timeframe ${timeframe} dengan candle bullish hitam, bearish pink, MA1 biru tua, dan zon risiko ${selectedTierResult.tierLabel}`}
        className="block w-full cursor-crosshair active:cursor-grabbing"
        onMouseMove={handleMouseMove}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
      />

      {/* Legend strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] bg-[#F8FAFC] px-3 py-1.5 text-[11px] text-[#475569]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 bg-[#0A0A0A]" aria-hidden="true" />
            Bullish (Hitam)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 border border-[#BE185D] bg-[#EC4899]" aria-hidden="true" />
            Bearish (Pink)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 bg-[#1E3A8A]" aria-hidden="true" />
            MA 1 Close (Biru Tua)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-3.5 border border-dashed border-[#DB2777] bg-[#EC4899]/20" aria-hidden="true" />
            Zon Aktif (1 tier · tanpa bertindih)
          </span>
        </div>
        <span className="hidden text-[10px] text-[#64748B] sm:inline">
          Skrol untuk zoom · Heret untuk geser · Masa MYT (UTC+8)
        </span>
      </div>
    </div>
  );
}
