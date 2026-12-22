import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChartToolbar } from './components/ChartToolbar';
import { HistoryAndWinrate } from './components/HistoryAndWinrate';
import { LiveCandleChart } from './components/LiveCandleChart';
import { NotificationModal } from './components/NotificationModal';
import { RiskSetupColumns } from './components/RiskSetupColumns';
import { SopDrawer } from './components/SopDrawer';
import { ToastNotifications } from './components/ToastNotifications';
import { TopBar, type ActiveTab } from './components/TopBar';
import { TradingViewChart } from './components/TradingViewChart';
import {
  collectResolvedHistoryFromCandles,
  computeWinrate,
  formatPrice,
  INSTRUMENT_CONFIG,
  mergeHistoryEntries,
  reconcileTrackedSetups,
  scanVariantBSetups,
  TRADINGVIEW_SYMBOLS,
} from './lib/sopBonker';
import type {
  AppNotification,
  Candle,
  ChartProvider,
  HistoryEntry,
  InstrumentId,
  MarketFeedStatus,
  MultiTfResponse,
  PushPreferences,
  RiskTier,
  Timeframe,
  TradeSetup,
} from './types/trading';
import {
  getBrowserNotificationPermission,
  getExistingPushSubscription,
  playSetupChime,
  registerServiceWorker,
  sendBrowserNotification,
  sendTestWebPush,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  updatePushTierPreferences,
  type NotificationPermissionState,
} from './utils/notifications';

const STORAGE_KEY_HISTORY = 'bonker_live_history_v3';
const STORAGE_KEY_PREFS = 'bonker_live_prefs_v2';

interface SavedPrefs {
  lotSize?: number;
  chartProvider?: ChartProvider;
  pushPrefs?: PushPreferences;
}

const DEFAULT_PUSH_PREFS: PushPreferences = {
  enabled: false,
  tiers: {
    low: true,
    medium: true,
    high: true,
  },
};

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryEntry[];
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Ignore storage read issues
  }
  return [];
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) return {};
    return (JSON.parse(raw) as SavedPrefs) ?? {};
  } catch {
    return {};
  }
}

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('chart');
  const [sopOpen, setSopOpen] = useState(false);
  const [notifModalOpen, setNotifModalOpen] = useState(false);

  const [instrument, setInstrument] = useState<InstrumentId>('XAU_USD');
  const [chartProvider, setChartProvider] = useState<ChartProvider>(
    initialPrefs.chartProvider === 'tradingview' ? 'tradingview' : 'bonker'
  );
  const [tvSymbolByInstrument, setTvSymbolByInstrument] = useState<Record<InstrumentId, string>>({
    XAU_USD: TRADINGVIEW_SYMBOLS.XAU_USD[0].symbol,
    WTICO_USD: TRADINGVIEW_SYMBOLS.WTICO_USD[0].symbol,
  });
  const [timeframe, setTimeframe] = useState<Timeframe>('M5');
  const [selectedRiskTier, setSelectedRiskTier] = useState<RiskTier>('low');
  const [lotSize, setLotSize] = useState<number>(
    initialPrefs.lotSize === 0.1 ? 0.1 : 0.01
  );

  // Chart display layers
  const [showMA1, setShowMA1] = useState(true);
  const [showPivots, setShowPivots] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showBreakouts, setShowBreakouts] = useState(true);
  const [resetSignal, setResetSignal] = useState(0);

  // Live market state per instrument
  const [marketData, setMarketData] = useState<Partial<Record<InstrumentId, MultiTfResponse>>>({});
  const [feedStatus, setFeedStatus] = useState<MarketFeedStatus>({
    mode: 'tradingview_oanda',
    environment: 'tradingview',
    message: 'Menyambung ke TradingView OANDA...',
    updatedAt: Date.now(),
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Real-only persistent history (empty until real live setups resolve)
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);

  // Independent per-instrument tracked setups & resolved IDs
  const trackedRef = useRef<Partial<Record<InstrumentId, Partial<Record<RiskTier, TradeSetup>>>>>({});
  const resolvedIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef<Partial<Record<InstrumentId, boolean>>>({});

  // Web Push + In-tab notification preferences
  const [pushPrefs, setPushPrefs] = useState<PushPreferences>(
    initialPrefs.pushPrefs ?? DEFAULT_PUSH_PREFS
  );
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatusMessage, setPushStatusMessage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<AppNotification[]>([]);

  // Register Service Worker & sync existing subscription + notification click handler
  useEffect(() => {
    registerServiceWorker().then(async () => {
      const existing = await getExistingPushSubscription();
      if (existing) {
        setIsSubscribed(true);
      }
      setPermission(getBrowserNotificationPermission());
    });

    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        data?: { instrument?: InstrumentId; riskTier?: RiskTier };
      };
      if (msg?.type === 'NOTIFICATION_CLICK') {
        if (msg.data?.instrument === 'XAU_USD' || msg.data?.instrument === 'WTICO_USD') {
          setInstrument(msg.data.instrument);
        }
        if (
          msg.data?.riskTier === 'low' ||
          msg.data?.riskTier === 'medium' ||
          msg.data?.riskTier === 'high'
        ) {
          setSelectedRiskTier(msg.data.riskTier);
        }
        setActiveTab('chart');
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
      return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
    return undefined;
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(history.slice(0, 120)));
    } catch {
      // Ignore quota issues
    }
  }, [history]);

  useEffect(() => {
    try {
      const prefs: SavedPrefs = {
        lotSize,
        chartProvider,
        pushPrefs,
      };
      localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(prefs));
    } catch {
      // Ignore quota issues
    }
  }, [lotSize, chartProvider, pushPrefs]);

  const pushAlert = useCallback(
    (alert: Omit<AppNotification, 'id' | 'timestamp'>, forceShow = false) => {
      const entry: AppNotification = {
        ...alert,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
      };

      setToasts((prev) => [entry, ...prev].slice(0, 4));

      const tierAllowed = !entry.riskTier || pushPrefs.tiers[entry.riskTier];
      if (forceShow || (pushPrefs.enabled && tierAllowed)) {
        sendBrowserNotification(entry.title, entry.body, entry.id);
        playSetupChime(
          entry.kind === 'TP' ? 'tp' : entry.kind === 'SL' ? 'sl' : 'setup'
        );
      }

      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== entry.id));
      }, 7000);
    },
    [pushPrefs]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleToggleMasterPush = useCallback(async () => {
    setPushBusy(true);
    setPushStatusMessage(null);
    try {
      if (!pushPrefs.enabled) {
        const nextPrefs: PushPreferences = { ...pushPrefs, enabled: true };
        const res = await subscribeToWebPush(nextPrefs);
        setPermission(res.permission);
        setIsSubscribed(res.subscribed);
        setPushPrefs(nextPrefs);
        setPushStatusMessage(res.message);
        pushAlert(
          {
            kind: 'INFO',
            instrument,
            title: 'Notifikasi Setup Diaktifkan',
            body: res.message,
          },
          true
        );
      } else {
        await unsubscribeFromWebPush();
        setIsSubscribed(false);
        setPushPrefs((prev) => ({ ...prev, enabled: false }));
        setPushStatusMessage('Push Notification telah dinyahaktifkan.');
      }
    } finally {
      setPushBusy(false);
    }
  }, [pushPrefs, instrument, pushAlert]);

  const handleToggleTierPush = useCallback(
    async (tier: RiskTier) => {
      const nextPrefs: PushPreferences = {
        ...pushPrefs,
        tiers: {
          ...pushPrefs.tiers,
          [tier]: !pushPrefs.tiers[tier],
        },
      };
      setPushPrefs(nextPrefs);
      if (isSubscribed) {
        await updatePushTierPreferences(nextPrefs);
      }
    },
    [pushPrefs, isSubscribed]
  );

  const handleSendTestPush = useCallback(async () => {
    setPushBusy(true);
    setPushStatusMessage(null);
    try {
      const title = 'Ujian Notifikasi · Bonker Live';
      const body = `Sistem makluman ${INSTRUMENT_CONFIG[instrument].symbol} sedia memantau Low, Medium & High Risk.`;
      const res = await sendTestWebPush({ title, body });
      setPushStatusMessage(res.message);
      pushAlert(
        {
          kind: 'INFO',
          instrument,
          title,
          body: res.ok
            ? 'Notifikasi ujian Web Push dihantar ke peranti anda.'
            : 'Notifikasi ujian dalam aplikasi berjaya dipaparkan.',
        },
        true
      );
    } finally {
      setPushBusy(false);
    }
  }, [instrument, pushAlert]);

  // Poll backend market endpoint for both Gold & WTI
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/market/status', { signal: controller.signal });
        if (res.ok && active) {
          const data = (await res.json()) as MarketFeedStatus;
          setFeedStatus(data);
        }
      } catch {
        // Keep current status message
      }
    };

    const fetchServerSummary = async () => {
      try {
        const res = await fetch('/api/bonker/summary', { signal: controller.signal });
        if (res.ok && active) {
          const data = (await res.json()) as { history?: HistoryEntry[] };
          if (Array.isArray(data.history) && data.history.length > 0) {
            setHistory((prev) => mergeHistoryEntries(data.history!, prev).slice(0, 300));
            for (const item of data.history) {
              resolvedIdsRef.current.add(item.id.replace(/^res-/, ''));
            }
          }
        }
      } catch {
        // Non-fatal: client-side candle reconciliation still populates history
      }
    };

    const fetchInstrument = async (id: InstrumentId) => {
      const res = await fetch(`/api/market/multi?instrument=${encodeURIComponent(id)}`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as MultiTfResponse;
    };

    const tick = async () => {
      try {
        const primary = await fetchInstrument(instrument);
        const secondaryId: InstrumentId = instrument === 'XAU_USD' ? 'WTICO_USD' : 'XAU_USD';
        const secondary = await fetchInstrument(secondaryId);

        if (!active) return;

        setErrorMsg(null);
        setMarketData((prev) => ({
          ...prev,
          [instrument]: primary,
          [secondaryId]: secondary,
        }));
        setFeedStatus((prev) => ({
          ...prev,
          mode: primary.mode,
          environment: primary.environment,
          updatedAt: primary.updatedAt,
        }));

        const nowMs = Date.now();
        const newHistoryRecords: HistoryEntry[] = [];

        for (const payload of [primary, secondary]) {
          const scan = scanVariantBSetups(payload.candlesByTf, payload.instrument, nowMs);
          const latestByTf: Partial<Record<Timeframe, Candle | null>> = {
            M1: payload.candlesByTf.M1?.[payload.candlesByTf.M1.length - 1] ?? null,
            M5: payload.candlesByTf.M5?.[payload.candlesByTf.M5.length - 1] ?? null,
            M15: payload.candlesByTf.M15?.[payload.candlesByTf.M15.length - 1] ?? null,
          };
          const wasInitialized = Boolean(initializedRef.current[payload.instrument]);

          const historicalFromCandles = collectResolvedHistoryFromCandles(
            payload.candlesByTf,
            payload.instrument,
            nowMs
          );
          for (const h of historicalFromCandles) {
            newHistoryRecords.push(h);
          }

          const recResult = reconcileTrackedSetups(
            trackedRef.current[payload.instrument],
            scan.setups,
            latestByTf,
            nowMs,
            resolvedIdsRef.current,
            wasInitialized,
            payload.candlesByTf
          );

          trackedRef.current[payload.instrument] = recResult.nextTracked;

          for (const rec of recResult.resolved) {
            newHistoryRecords.push(rec);
            pushAlert({
              kind: rec.outcome,
              instrument: rec.instrument,
              riskTier: rec.riskTier,
              direction: rec.direction,
              title: `${rec.symbol} kena ${rec.outcome} (${rec.pips > 0 ? '+' : ''}${rec.pips} pip)`,
              body: `${rec.riskTier.toUpperCase()} · ${rec.direction} ${rec.directionTf}→${rec.tradeTf} selesai.`,
            });
          }

          for (const fresh of recResult.newlyActivated) {
            pushAlert({
              kind: 'SETUP_BARU',
              instrument: fresh.instrument,
              riskTier: fresh.riskTier,
              direction: fresh.direction,
              title: `Setup Baru · ${fresh.symbol} ${fresh.direction} (${fresh.tierLabel})`,
              body: `Zon ${formatPrice(fresh.zoneBottom, fresh.instrument)}–${formatPrice(fresh.zoneTop, fresh.instrument)} · TP ${formatPrice(fresh.tpPrice, fresh.instrument)} · SL ${formatPrice(fresh.slPrice, fresh.instrument)}`,
            });
          }

          initializedRef.current[payload.instrument] = true;
        }

        if (newHistoryRecords.length > 0) {
          setHistory((prev) => mergeHistoryEntries(newHistoryRecords, prev).slice(0, 300));
        }
      } catch {
        if (active) {
          setErrorMsg('Gagal mendapatkan data carta terkini. Mencuba sambungan semula...');
        }
      }
    };

    fetchStatus();
    fetchServerSummary();
    tick();
    const timer = window.setInterval(tick, 3000);

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [instrument, pushAlert]);

  const currentMarket = marketData[instrument];

  const scanResult = useMemo(() => {
    const emptyCandles: Record<Timeframe, Candle[]> = {
      M1: [],
      M5: [],
      M15: [],
      M30: [],
      H1: [],
      H4: [],
      D1: [],
    };
    const byTf = currentMarket?.candlesByTf ?? emptyCandles;
    return scanVariantBSetups(byTf, instrument, Date.now());
  }, [currentMarket, instrument]);

  const activeSetup = scanResult.setups[selectedRiskTier];
  const chartCandles = currentMarket?.candlesByTf[timeframe] ?? [];
  const chartTfState = scanResult.states[timeframe];

  const winrate = useMemo(() => computeWinrate(history, Date.now()), [history]);

  const handleTvSymbolChange = useCallback(
    (symbol: string) => {
      setTvSymbolByInstrument((prev) => ({ ...prev, [instrument]: symbol }));
    },
    [instrument]
  );

  const cfg = INSTRUMENT_CONFIG[instrument];
  const activeTvSymbol = tvSymbolByInstrument[instrument] ?? TRADINGVIEW_SYMBOLS[instrument][0].symbol;

  return (
    <div id="top" className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenSop={() => setSopOpen(true)}
        notificationsEnabled={pushPrefs.enabled}
        isSubscribed={isSubscribed}
        permission={permission}
        onOpenNotifications={() => setNotifModalOpen(true)}
      />

      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-5 sm:px-6">
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#991B1B]"
          >
            {errorMsg}
          </div>
        )}

        {activeTab === 'chart' ? (
          <>
            <ChartToolbar
              instrument={instrument}
              onInstrumentChange={setInstrument}
              chartProvider={chartProvider}
              onChartProviderChange={setChartProvider}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              h1Anchor={scanResult.h1Anchor}
              bid={currentMarket?.bid ?? cfg.defaultBasePrice}
              ask={currentMarket?.ask ?? cfg.defaultBasePrice + cfg.pipSize * cfg.spreadPips}
              changePct={currentMarket?.changePct ?? 0}
              feedStatus={feedStatus}
              candleCueDaily={scanResult.candleCueDaily}
              candleCueHourly={scanResult.candleCueHourly}
              showMA1={showMA1}
              onToggleMA1={() => setShowMA1((v) => !v)}
              showPivots={showPivots}
              onTogglePivots={() => setShowPivots((v) => !v)}
              showZones={showZones}
              onToggleZones={() => setShowZones((v) => !v)}
              showBreakouts={showBreakouts}
              onToggleBreakouts={() => setShowBreakouts((v) => !v)}
              onResetZoom={() => setResetSignal((n) => n + 1)}
              onTestAlert={handleSendTestPush}
            />

            {chartProvider === 'tradingview' ? (
              <TradingViewChart
                instrument={instrument}
                timeframe={timeframe}
                tvSymbol={activeTvSymbol}
                onTvSymbolChange={handleTvSymbolChange}
                activeSetup={activeSetup}
                tierResults={scanResult.tiers}
                selectedTier={selectedRiskTier}
                onSelectTier={setSelectedRiskTier}
              />
            ) : chartCandles.length === 0 ? (
              <div className="flex h-[410px] items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-sm text-[#64748B]">
                Memuatkan carta live {cfg.label}...
              </div>
            ) : (
              <LiveCandleChart
                instrument={instrument}
                timeframe={timeframe}
                candles={chartCandles}
                tfState={chartTfState}
                activeSetup={activeSetup}
                tierResults={scanResult.tiers}
                selectedTier={selectedRiskTier}
                onSelectTier={setSelectedRiskTier}
                showMA1={showMA1}
                showPivots={showPivots}
                showZones={showZones}
                showBreakouts={showBreakouts}
                resetSignal={resetSignal}
              />
            )}

            {/* 3 Distinct Non-Overlapping Risk Columns */}
            <RiskSetupColumns
              instrument={instrument}
              tierResults={scanResult.tiers}
              selectedTier={selectedRiskTier}
              onSelectTier={setSelectedRiskTier}
              lotSize={lotSize}
              onChangeLotSize={setLotSize}
            />

            {/* Real Daily & Monthly Winrate + 5 Recent Setups */}
            <HistoryAndWinrate history={history} winrate={winrate} compact />
          </>
        ) : (
          <HistoryAndWinrate history={history} winrate={winrate} compact={false} />
        )}
      </main>

      <footer className="mt-8 border-t border-[#E2E8F0] bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-[#64748B] sm:px-6">
          <span>Bonker Live · Teknik Bonker MTF Varian B (Gold & WTI · MYT UTC+8)</span>
          <button
            type="button"
            onClick={() => setSopOpen(true)}
            className="cursor-pointer font-medium text-[#1E3A8A] hover:underline"
          >
            Buka Rujukan Nota PDF & Senarai Semak
          </button>
        </div>
      </footer>

      <SopDrawer
        open={sopOpen}
        onClose={() => setSopOpen(false)}
        states={scanResult.states}
        activePairLabel="Varian B · H1 → M15 → M5 / M1"
      />

      <NotificationModal
        open={notifModalOpen}
        onClose={() => setNotifModalOpen(false)}
        pushPrefs={pushPrefs}
        permission={permission}
        isSubscribed={isSubscribed}
        busy={pushBusy}
        statusMessage={pushStatusMessage}
        onToggleMaster={handleToggleMasterPush}
        onToggleTier={handleToggleTierPush}
        onSendTest={handleSendTestPush}
      />

      <ToastNotifications notifications={toasts} onDismiss={dismissToast} />
    </div>
  );
}
