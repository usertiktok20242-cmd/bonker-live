import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as webpush from 'web-push';
import type { PushSubscription as WebPushSubscription } from 'web-push';
import {
  collectResolvedHistoryFromCandles,
  computeWinrate,
  formatPrice,
  mergeHistoryEntries,
  reconcileTrackedSetups,
  scanVariantBSetups,
} from './src/lib/sopBonker.js';
import {
  buildTelegramOutcomeMessage,
  decideOutcomeNotification,
  telegramOutcomeId,
} from './src/lib/telegramOutcomes.js';
import type {
  Candle,
  HistoryEntry,
  InstrumentId,
  MarketFeedStatus,
  MultiTfResponse,
  RiskTier,
  Timeframe,
  TradeSetup,
} from './src/types/trading.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_INSTRUMENTS = new Set<InstrumentId>(['XAU_USD', 'WTICO_USD']);
const ALLOWED_TIMEFRAMES: readonly Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const TF_TO_MS: Record<Timeframe, number> = {
  M1: 60_000,
  M5: 5 * 60_000,
  M15: 15 * 60_000,
  M30: 30 * 60_000,
  H1: 60 * 60_000,
  H4: 4 * 60 * 60_000,
  D1: 24 * 60 * 60_000,
};

const TF_TO_TV_RES: Record<Timeframe, string> = {
  M1: '1',
  M5: '5',
  M15: '15',
  M30: '30',
  H1: '60',
  H4: '240',
  D1: 'D',
};

const TV_RES_TO_TF: Record<string, Timeframe> = {
  '1': 'M1',
  '5': 'M5',
  '15': 'M15',
  '30': 'M30',
  '60': 'H1',
  '240': 'H4',
  D: 'D1',
};

const INSTRUMENT_TO_TV_SYMBOL: Record<InstrumentId, string> = {
  XAU_USD: 'OANDA:XAUUSD',
  WTICO_USD: 'OANDA:WTICOUSD',
};

const OANDA_API_KEY = (process.env.OANDA_API_KEY ?? '').trim();
const OANDA_ENV = (process.env.OANDA_ENVIRONMENT ?? 'practice').trim().toLowerCase() === 'live' ? 'live' : 'practice';
const OANDA_BASE_URL =
  OANDA_ENV === 'live'
    ? 'https://api-fxtrade.oanda.com'
    : 'https://api-fxpractice.oanda.com';

const HAS_OANDA_KEY = OANDA_API_KEY.length > 10;

// ---------------------------------------------------------------------------
// Live TradingView OANDA WebSocket Feed (exact OANDA:XAUUSD & OANDA:WTICOUSD)
// ---------------------------------------------------------------------------

interface TvFeedState {
  instrument: InstrumentId;
  tvSymbol: string;
  candlesByTf: Partial<Record<Timeframe, Candle[]>>;
  bid: number | null;
  ask: number | null;
  lastPrice: number | null;
  changePct: number | null;
  updatedAt: number;
  connected: boolean;
  lastError: string | null;
  ws: WebSocket | null;
  reconnectTimer: NodeJS.Timeout | null;
  reconnectAttempts: number;
  sidToTf: Map<string, Timeframe>;
}

const tvFeeds: Record<InstrumentId, TvFeedState> = {
  XAU_USD: createTvFeedState('XAU_USD'),
  WTICO_USD: createTvFeedState('WTICO_USD'),
};

function createTvFeedState(instrument: InstrumentId): TvFeedState {
  return {
    instrument,
    tvSymbol: INSTRUMENT_TO_TV_SYMBOL[instrument],
    candlesByTf: {},
    bid: null,
    ask: null,
    lastPrice: null,
    changePct: null,
    updatedAt: 0,
    connected: false,
    lastError: null,
    ws: null,
    reconnectTimer: null,
    reconnectAttempts: 0,
    sidToTf: new Map(),
  };
}

function parseTvFrames(raw: string): string[] {
  const frames: string[] = [];
  let i = 0;
  while (i < raw.length) {
    if (raw.slice(i, i + 3) !== '~m~') break;
    const lenEnd = raw.indexOf('~m~', i + 3);
    if (lenEnd === -1) break;
    const length = Number.parseInt(raw.slice(i + 3, lenEnd), 10);
    if (!Number.isFinite(length) || length < 0) break;
    const start = lenEnd + 3;
    frames.push(raw.slice(start, start + length));
    i = start + length;
  }
  return frames;
}

function sendTvPacket(ws: WebSocket, payload: object): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  const serialized = JSON.stringify(payload);
  ws.send(`~m~${serialized.length}~m~${serialized}`);
}

function mergeTvBars(existing: Candle[], incoming: Array<{ i: number; v: number[] }>): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const c of existing) {
    byTime.set(c.time, c);
  }
  for (const item of incoming) {
    const v = item.v;
    if (!Array.isArray(v) || v.length < 5) continue;
    const tsMs = Number(v[0]) * 1000;
    const open = roundTo(Number(v[1]), 2);
    const high = roundTo(Number(v[2]), 2);
    const low = roundTo(Number(v[3]), 2);
    const close = roundTo(Number(v[4]), 2);
    const volume = Number(v[5] ?? 0);
    if (!Number.isFinite(tsMs) || !Number.isFinite(close)) continue;
    byTime.set(tsMs, {
      time: tsMs,
      open,
      high,
      low,
      close,
      volume,
      complete: true,
    });
  }
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const trimmed = sorted.length > 350 ? sorted.slice(-350) : sorted;
  // Strictly mark the latest active candle as incomplete (non-repaint rule)
  for (let i = 0; i < trimmed.length; i++) {
    trimmed[i].complete = i < trimmed.length - 1;
  }
  return trimmed;
}

function applyLiveQuoteToCandles(state: TvFeedState, price: number): void {
  const rounded = roundTo(price, 2);
  for (const tf of ALLOWED_TIMEFRAMES) {
    const arr = state.candlesByTf[tf];
    if (!arr || arr.length === 0) continue;
    const latest = arr[arr.length - 1];
    latest.close = rounded;
    if (rounded > latest.high) latest.high = rounded;
    if (rounded < latest.low) latest.low = rounded;
  }
}

function connectTvFeed(instrument: InstrumentId): void {
  if (HAS_OANDA_KEY) return;
  const state = tvFeeds[instrument];
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    const wsOptions = { headers: { Origin: 'https://www.tradingview.com' } } as unknown as string[];
    const ws = new WebSocket(
      'wss://data.tradingview.com/socket.io/websocket?from=chart%2F',
      wsOptions
    );
    state.ws = ws;
    state.sidToTf.clear();

    ws.onopen = () => {
      state.connected = true;
      state.lastError = null;
      state.reconnectAttempts = 0;

      sendTvPacket(ws, { m: 'set_auth_token', p: ['unauthorized_user_token'] });

      // Subscribe to real-time quote session (exact bid / ask / lp / chp)
      const qSession = `qs_${instrument}_${Math.random().toString(36).slice(2, 8)}`;
      sendTvPacket(ws, { m: 'quote_create_session', p: [qSession] });
      sendTvPacket(ws, {
        m: 'quote_set_fields',
        p: [qSession, 'lp', 'bid', 'ask', 'chp', 'open_price', 'high_price', 'low_price'],
      });
      sendTvPacket(ws, { m: 'quote_add_symbols', p: [qSession, state.tvSymbol] });

      // Subscribe to all 7 timeframes (320 real historical bars + live updates)
      ALLOWED_TIMEFRAMES.forEach((tf, idx) => {
        const res = TF_TO_TV_RES[tf];
        const sid = `cs_${idx}_${Math.random().toString(36).slice(2, 7)}`;
        state.sidToTf.set(sid, tf);
        sendTvPacket(ws, { m: 'chart_create_session', p: [sid, ''] });
        sendTvPacket(ws, {
          m: 'resolve_symbol',
          p: [
            sid,
            'sds_sym_1',
            `=${JSON.stringify({ symbol: state.tvSymbol, adjustment: 'splits', session: 'regular' })}`,
          ],
        });
        sendTvPacket(ws, { m: 'create_series', p: [sid, `sds_${res}`, `s_${res}`, 'sds_sym_1', res, 320, ''] });
      });

      console.log(`[TradingView Live] Bersambung ke ${state.tvSymbol}`);
    };

    ws.onmessage = (ev) => {
      const raw = String(ev.data ?? '');
      const frames = parseTvFrames(raw);
      for (const frame of frames) {
        if (frame.startsWith('~h~')) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(`~m~${frame.length}~m~${frame}`);
          }
          continue;
        }
        try {
          const msg = JSON.parse(frame) as { m?: string; p?: unknown[] };
          if ((msg.m === 'timescale_update' || msg.m === 'du') && Array.isArray(msg.p) && msg.p[1]) {
            const payload = msg.p[1] as Record<string, { s?: Array<{ i: number; v: number[] }> }>;
            for (const [key, seriesObj] of Object.entries(payload)) {
              if (!key.startsWith('sds_') || !Array.isArray(seriesObj?.s) || seriesObj.s.length === 0) {
                continue;
              }
              const res = key.replace('sds_', '');
              const tf = TV_RES_TO_TF[res];
              if (!tf) continue;
              const prev = state.candlesByTf[tf] ?? [];
              const merged = mergeTvBars(prev, seriesObj.s);
              state.candlesByTf[tf] = merged;
              state.updatedAt = Date.now();
              if (tf === 'M1' || tf === 'M15') {
                const latestClose = merged[merged.length - 1]?.close;
                if (typeof latestClose === 'number' && Number.isFinite(latestClose)) {
                  state.lastPrice = latestClose;
                }
              }
            }
          } else if (msg.m === 'qsd' && Array.isArray(msg.p) && msg.p[1]) {
            const q = msg.p[1] as { s?: string; v?: Record<string, number> };
            if (q.s === 'ok' && q.v) {
              if (typeof q.v.lp === 'number' && Number.isFinite(q.v.lp)) {
                state.lastPrice = roundTo(q.v.lp, 2);
                applyLiveQuoteToCandles(state, q.v.lp);
              }
              if (typeof q.v.bid === 'number' && Number.isFinite(q.v.bid)) {
                state.bid = roundTo(q.v.bid, 2);
              }
              if (typeof q.v.ask === 'number' && Number.isFinite(q.v.ask)) {
                state.ask = roundTo(q.v.ask, 2);
              }
              if (typeof q.v.chp === 'number' && Number.isFinite(q.v.chp)) {
                state.changePct = roundTo(q.v.chp, 2);
              }
              state.updatedAt = Date.now();
            }
          }
        } catch {
          // Ignore malformed individual frame
        }
      }
    };

    const scheduleReconnect = (reason: string) => {
      state.connected = false;
      state.lastError = reason;
      state.ws = null;
      if (state.reconnectTimer) return;
      const delay = Math.min(15_000, 1500 * Math.pow(1.6, state.reconnectAttempts));
      state.reconnectAttempts++;
      state.reconnectTimer = setTimeout(() => {
        state.reconnectTimer = null;
        connectTvFeed(instrument);
      }, delay);
    };

    ws.onclose = () => {
      scheduleReconnect('Sambungan TradingView terputus');
    };

    ws.onerror = () => {
      scheduleReconnect('Ralat sambungan TradingView');
      try {
        ws.close();
      } catch {
        // Ignore close error
      }
    };
  } catch (err) {
    state.connected = false;
    state.lastError = (err as Error).message;
  }
}

function getTvFeedPayload(instrument: InstrumentId): MultiTfResponse | null {
  const state = tvFeeds[instrument];
  const readyCount = ALLOWED_TIMEFRAMES.filter(
    (tf) => (state.candlesByTf[tf]?.length ?? 0) >= 20
  ).length;

  if (readyCount < ALLOWED_TIMEFRAMES.length) {
    return null;
  }

  const candlesByTf = {} as Record<Timeframe, Candle[]>;
  for (const tf of ALLOWED_TIMEFRAMES) {
    candlesByTf[tf] = state.candlesByTf[tf] ?? [];
  }

  const spread = instrument === 'XAU_USD' ? 0.2 : 0.03;
  const m1 = candlesByTf.M1;
  const m15 = candlesByTf.M15;
  const d1 = candlesByTf.D1;
  const last =
    state.lastPrice ??
    m1[m1.length - 1]?.close ??
    m15[m15.length - 1]?.close ??
    0;
  const dayOpen = d1[d1.length - 1]?.open ?? last;
  const changePct =
    state.changePct ??
    (dayOpen > 0 ? Math.round(((last - dayOpen) / dayOpen) * 10000) / 100 : 0);

  return {
    instrument,
    mode: 'tradingview_oanda',
    environment: 'tradingview',
    bid: state.bid ?? roundTo(last - spread / 2, 2),
    ask: state.ask ?? roundTo(last + spread / 2, 2),
    changePct,
    updatedAt: state.updatedAt || Date.now(),
    candlesByTf,
  };
}

async function waitForTvFeedReady(instrument: InstrumentId, timeoutMs = 2500): Promise<MultiTfResponse | null> {
  const immediate = getTvFeedPayload(instrument);
  if (immediate) return immediate;
  connectTvFeed(instrument);

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 80));
    const ready = getTvFeedPayload(instrument);
    if (ready) return ready;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Deterministic simulation fallback (only used if TV & OANDA REST unreachable)
// ---------------------------------------------------------------------------

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundTo(val: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

interface SimStore {
  candlesByTf: Record<Timeframe, Candle[]>;
  baseOpen: number;
  lastTickAt: number;
}

const simStores: Record<InstrumentId, SimStore> = {
  XAU_USD: buildInitialSimStore('XAU_USD', 3620.0, 2.2, 20261221),
  WTICO_USD: buildInitialSimStore('WTICO_USD', 81.5, 0.14, 90261221),
};

function generateWaveCandles(
  instrument: InstrumentId,
  tf: Timeframe,
  count: number,
  targetLastClose: number,
  volatility: number,
  seedOffset: number
): Candle[] {
  const rng = createRng(seedOffset);
  const tfMs = TF_TO_MS[tf];
  const now = Date.now();
  const latestOpenTime = Math.floor(now / tfMs) * tfMs;

  const rawCloses: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const wave1 = Math.sin(t * Math.PI * 6.0) * volatility * 4.2;
    const wave2 = Math.cos(t * Math.PI * 13.5) * volatility * 1.65;
    const noise = (rng() - 0.5) * volatility * 0.9;

    let tailShape = 0;
    if (t > 0.72) {
      const u = (t - 0.72) / 0.28;
      if (instrument === 'XAU_USD') {
        if (u < 0.28) tailShape = Math.sin((u / 0.28) * Math.PI * 0.5) * volatility * 3.8;
        else if (u < 0.55) tailShape = volatility * 3.8 - ((u - 0.28) / 0.27) * volatility * 5.8;
        else if (u < 0.8) tailShape = -volatility * 2.0 + ((u - 0.55) / 0.25) * volatility * 2.3;
        else tailShape = volatility * 0.3 - ((u - 0.8) / 0.2) * volatility * 1.3;
      } else {
        if (u < 0.28) tailShape = -Math.sin((u / 0.28) * Math.PI * 0.5) * volatility * 3.6;
        else if (u < 0.55) tailShape = -volatility * 3.6 + ((u - 0.28) / 0.27) * volatility * 5.6;
        else if (u < 0.8) tailShape = volatility * 2.0 - ((u - 0.55) / 0.25) * volatility * 2.2;
        else tailShape = -volatility * 0.2 + ((u - 0.8) / 0.2) * volatility * 1.1;
      }
      rawCloses.push(tailShape + noise * 0.45);
    } else {
      rawCloses.push(wave1 + wave2 + noise * 0.55);
    }
  }

  const finalRaw = rawCloses[rawCloses.length - 1];
  const shift = targetLastClose - finalRaw;

  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const time = latestOpenTime - (count - 1 - i) * tfMs;
    const close = roundTo(rawCloses[i] + shift, 2);
    const open =
      i === 0
        ? roundTo(close + (rng() - 0.5) * volatility * 0.6, 2)
        : candles[i - 1].close;
    const bodyTop = Math.max(open, close);
    const bodyBot = Math.min(open, close);
    const wickUp = Math.abs(rng() * volatility * 0.65);
    const wickDn = Math.abs(rng() * volatility * 0.65);

    candles.push({
      time,
      open,
      high: roundTo(bodyTop + wickUp, 2),
      low: roundTo(bodyBot - wickDn, 2),
      close,
      volume: Math.floor(80 + rng() * 240),
      complete: i < count - 1,
    });
  }

  return candles;
}

function buildInitialSimStore(
  instrument: InstrumentId,
  basePrice: number,
  baseVol: number,
  seedBase: number
): SimStore {
  const candlesByTf = {} as Record<Timeframe, Candle[]>;
  const volMult: Record<Timeframe, number> = {
    M1: 0.25,
    M5: 0.45,
    M15: 0.75,
    M30: 1.0,
    H1: 1.45,
    H4: 2.3,
    D1: 3.8,
  };

  ALLOWED_TIMEFRAMES.forEach((tf, idx) => {
    candlesByTf[tf] = generateWaveCandles(
      instrument,
      tf,
      320,
      basePrice,
      baseVol * volMult[tf],
      seedBase + idx * 97
    );
  });

  return {
    candlesByTf,
    baseOpen: candlesByTf.D1[candlesByTf.D1.length - 1].open,
    lastTickAt: Date.now(),
  };
}

function advanceSimTick(instrument: InstrumentId): void {
  const store = simStores[instrument];
  const now = Date.now();
  if (now - store.lastTickAt < 1200) return;

  store.lastTickAt = now;
  const stepVol = instrument === 'XAU_USD' ? 0.55 : 0.03;
  const lastPrice = store.candlesByTf.M15[store.candlesByTf.M15.length - 1].close;
  const anchor = instrument === 'XAU_USD' ? 3620.0 : 81.5;
  const delta = (Math.random() - 0.5) * stepVol * 2 + (anchor - lastPrice) * 0.015;
  const nextClose = roundTo(lastPrice + delta, 2);

  for (const tf of ALLOWED_TIMEFRAMES) {
    const arr = store.candlesByTf[tf];
    const tfMs = TF_TO_MS[tf];
    const bucket = Math.floor(now / tfMs) * tfMs;
    const latest = arr[arr.length - 1];

    if (bucket > latest.time) {
      latest.complete = true;
      arr.push({
        time: bucket,
        open: latest.close,
        high: roundTo(Math.max(latest.close, nextClose), 2),
        low: roundTo(Math.min(latest.close, nextClose), 2),
        close: nextClose,
        volume: Math.floor(30 + Math.random() * 50),
        complete: false,
      });
      if (arr.length > 350) arr.shift();
    } else {
      latest.close = nextClose;
      latest.high = roundTo(Math.max(latest.high, nextClose), 2);
      latest.low = roundTo(Math.min(latest.low, nextClose), 2);
      latest.volume += Math.floor(1 + Math.random() * 4);
    }
  }
}

// ---------------------------------------------------------------------------
// Optional Direct OANDA REST API (when OANDA_API_KEY is configured)
// ---------------------------------------------------------------------------

interface OandaCandleItem {
  time: string;
  complete: boolean;
  volume: number;
  mid?: {
    o: string;
    h: string;
    l: string;
    c: string;
  };
}

interface OandaCandlesResponse {
  candles?: OandaCandleItem[];
}

async function fetchOandaCandles(
  instrument: InstrumentId,
  timeframe: Timeframe,
  count: number
): Promise<Candle[]> {
  const url = new URL(`/v3/instruments/${encodeURIComponent(instrument)}/candles`, OANDA_BASE_URL);
  url.searchParams.set('granularity', timeframe === 'D1' ? 'D' : timeframe);
  url.searchParams.set('count', String(count));
  url.searchParams.set('price', 'M');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${OANDA_API_KEY}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`OANDA HTTP ${response.status}`);
    }

    const data = (await response.json()) as OandaCandlesResponse;
    const items = data.candles ?? [];
    return items
      .filter((item) => item.mid)
      .map((item) => ({
        time: new Date(item.time).getTime(),
        open: Number(item.mid!.o),
        high: Number(item.mid!.h),
        low: Number(item.mid!.l),
        close: Number(item.mid!.c),
        volume: Number(item.volume ?? 0),
        complete: Boolean(item.complete),
      }));
  } finally {
    clearTimeout(timer);
  }
}

function parseInstrument(raw: unknown): InstrumentId | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.toUpperCase() as InstrumentId;
  return ALLOWED_INSTRUMENTS.has(upper) ? upper : null;
}

function parseTimeframe(raw: unknown): Timeframe | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.toUpperCase() as Timeframe;
  return ALLOWED_TIMEFRAMES.includes(upper) ? upper : null;
}

// ---------------------------------------------------------------------------
// Web Push Notifications (VAPID keys + validated subscription store + 60s scan)
// ---------------------------------------------------------------------------

interface StoredSubscription {
  subscription: WebPushSubscription;
  tiers: Record<RiskTier, boolean>;
  updatedAt: number;
}

const DATA_DIR = path.resolve(__dirname, '.data');
const VAPID_FILE = path.resolve(DATA_DIR, 'vapid-keys.json');
const SUBS_FILE = path.resolve(DATA_DIR, 'push-subscriptions.json');
const MAX_SUBSCRIPTIONS = 250;
const SENT_IDS_MAX = 500;

function ensureDataDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {
    // Ignore read-only filesystem edge cases
  }
}

function loadOrCreateVapidKeys(): { publicKey: string; privateKey: string; subject: string } {
  const envPublic = (process.env.VAPID_PUBLIC_KEY ?? '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
  const subject = (process.env.VAPID_SUBJECT ?? 'mailto:alerts@bonker-live.local').trim();

  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  try {
    if (fs.existsSync(VAPID_FILE)) {
      const saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as {
        publicKey?: string;
        privateKey?: string;
      };
      if (saved.publicKey && saved.privateKey) {
        return { publicKey: saved.publicKey, privateKey: saved.privateKey, subject };
      }
    }
  } catch {
    // Regenerate below if unreadable
  }

  const generated = webpush.generateVAPIDKeys();
  try {
    ensureDataDir();
    fs.writeFileSync(
      VAPID_FILE,
      JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
      { mode: 0o600 }
    );
  } catch {
    // Keep keys in memory if disk write unavailable
  }
  return { publicKey: generated.publicKey, privateKey: generated.privateKey, subject };
}

const vapidConfig = loadOrCreateVapidKeys();
webpush.setVapidDetails(vapidConfig.subject, vapidConfig.publicKey, vapidConfig.privateKey);

function loadSubscriptions(): Map<string, StoredSubscription> {
  const map = new Map<string, StoredSubscription>();
  try {
    if (!fs.existsSync(SUBS_FILE)) return map;
    const raw = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8')) as StoredSubscription[];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (isValidStoredSubscription(item)) {
          map.set(item.subscription.endpoint, item);
        }
      }
    }
  } catch {
    // Start clean if file corrupt
  }
  return map;
}

function saveSubscriptions(): void {
  try {
    ensureDataDir();
    fs.writeFileSync(
      SUBS_FILE,
      JSON.stringify(Array.from(pushSubscriptions.values()), null, 2),
      { mode: 0o600 }
    );
  } catch {
    // Keep in memory if write fails
  }
}

function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isValidPushSubscription(raw: unknown): raw is WebPushSubscription {
  if (!raw || typeof raw !== 'object') return false;
  const sub = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  if (typeof sub.endpoint !== 'string' || sub.endpoint.length > 2048) return false;
  if (!isValidPushEndpoint(sub.endpoint)) return false;
  if (!sub.keys || typeof sub.keys !== 'object') return false;
  if (typeof sub.keys.p256dh !== 'string' || sub.keys.p256dh.length < 16 || sub.keys.p256dh.length > 256) {
    return false;
  }
  if (typeof sub.keys.auth !== 'string' || sub.keys.auth.length < 8 || sub.keys.auth.length > 128) {
    return false;
  }
  return true;
}

function isValidStoredSubscription(raw: unknown): raw is StoredSubscription {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as { subscription?: unknown; tiers?: Partial<Record<RiskTier, unknown>> };
  if (!isValidPushSubscription(item.subscription)) return false;
  if (!item.tiers || typeof item.tiers !== 'object') return false;
  return true;
}

function normalizeTiers(raw: unknown): Record<RiskTier, boolean> {
  const src = raw && typeof raw === 'object' ? (raw as Partial<Record<RiskTier, unknown>>) : {};
  return {
    low: typeof src.low === 'boolean' ? src.low : true,
    medium: typeof src.medium === 'boolean' ? src.medium : true,
    high: typeof src.high === 'boolean' ? src.high : true,
  };
}

const pushSubscriptions = loadSubscriptions();
const sentSetupIds = new Set<string>();
let scannerInitialized = false;

function rememberSentId(id: string): void {
  sentSetupIds.add(id);
  if (sentSetupIds.size > SENT_IDS_MAX) {
    const first = sentSetupIds.values().next().value;
    if (first) sentSetupIds.delete(first);
  }
}

async function broadcastWebPush(
  payload: {
    title: string;
    body: string;
    tag: string;
    url?: string;
    instrument?: InstrumentId;
    riskTier?: RiskTier;
  },
  options?: { targetEndpoint?: string; filterTier?: RiskTier }
): Promise<{ sent: number; total: number }> {
  const targets = Array.from(pushSubscriptions.values()).filter((item) => {
    if (options?.targetEndpoint && item.subscription.endpoint !== options.targetEndpoint) {
      return false;
    }
    if (options?.filterTier && !item.tiers[options.filterTier]) {
      return false;
    }
    return true;
  });

  if (targets.length === 0) {
    return { sent: 0, total: pushSubscriptions.size };
  }

  let sent = 0;
  let removedAny = false;
  const bodyJson = JSON.stringify({
    title: payload.title,
    body: payload.body,
    tag: payload.tag,
    url: payload.url ?? '/',
    instrument: payload.instrument,
    riskTier: payload.riskTier,
  });

  await Promise.all(
    targets.map(async (item) => {
      try {
        await webpush.sendNotification(item.subscription, bodyJson, { TTL: 3600 });
        sent++;
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          pushSubscriptions.delete(item.subscription.endpoint);
          removedAny = true;
        }
      }
    })
  );

  if (removedAny) {
    saveSubscriptions();
  }

  return { sent, total: pushSubscriptions.size };
}

// ---------------------------------------------------------------------------
// Telegram Bot notifications (optional; enabled via TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID)
// ---------------------------------------------------------------------------

const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID ?? '').trim();
const TELEGRAM_CONFIGURED = Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID);
const TELEGRAM_PREFS_FILE = path.resolve(DATA_DIR, 'telegram-preferences.json');
const TELEGRAM_SENT_FILE = path.resolve(DATA_DIR, 'telegram-sent-ids.json');
const TELEGRAM_SENT_IDS_MAX = 500;
const TELEGRAM_TEST_TEXT =
  '✅ Ujian Notifikasi Bonker Live berjaya! Pelayan Render sedang mengimbas setup Gold & WTI setiap 60 saat.';

function parseTelegramTiersEnv(): Record<RiskTier, boolean> {
  const raw = (process.env.TELEGRAM_TIERS ?? '').trim();
  if (!raw) return { low: true, medium: true, high: true };
  const parts = new Set(
    raw
      .split(',')
      .map((p) => p.trim().toLowerCase().replace(/\s*risk$/, ''))
      .filter(Boolean)
  );
  return { low: parts.has('low'), medium: parts.has('medium'), high: parts.has('high') };
}

function loadTelegramTiers(): Record<RiskTier, boolean> {
  const defaults = parseTelegramTiersEnv();
  try {
    if (fs.existsSync(TELEGRAM_PREFS_FILE)) {
      const saved = JSON.parse(fs.readFileSync(TELEGRAM_PREFS_FILE, 'utf8')) as Partial<
        Record<RiskTier, unknown>
      >;
      return {
        low: typeof saved.low === 'boolean' ? saved.low : defaults.low,
        medium: typeof saved.medium === 'boolean' ? saved.medium : defaults.medium,
        high: typeof saved.high === 'boolean' ? saved.high : defaults.high,
      };
    }
  } catch {
    // Fall back to env defaults
  }
  return defaults;
}

let telegramTiers: Record<RiskTier, boolean> = loadTelegramTiers();

function saveTelegramTiers(): void {
  try {
    ensureDataDir();
    fs.writeFileSync(TELEGRAM_PREFS_FILE, JSON.stringify(telegramTiers, null, 2), { mode: 0o600 });
  } catch {
    // Keep in memory if write fails
  }
}

const telegramSentIds = new Set<string>();
try {
  if (fs.existsSync(TELEGRAM_SENT_FILE)) {
    const saved = JSON.parse(fs.readFileSync(TELEGRAM_SENT_FILE, 'utf8')) as unknown;
    if (Array.isArray(saved)) {
      for (const id of saved) if (typeof id === 'string') telegramSentIds.add(id);
    }
  }
} catch {
  // Start clean if unreadable
}

function rememberTelegramSentId(id: string): void {
  telegramSentIds.add(id);
  while (telegramSentIds.size > TELEGRAM_SENT_IDS_MAX) {
    const first = telegramSentIds.values().next().value;
    if (!first) break;
    telegramSentIds.delete(first);
  }
  try {
    ensureDataDir();
    fs.writeFileSync(TELEGRAM_SENT_FILE, JSON.stringify(Array.from(telegramSentIds)), { mode: 0o600 });
  } catch {
    // Keep in memory if write fails
  }
}

function escapeTelegramHtml(text: string): string {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const TELEGRAM_FRESH_ON_BOOT_MS = 10 * 60_000;
const telegramInFlightIds = new Set<string>();

function sanitizeTelegramError(err: unknown): string {
  const e = err as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string } };
  const parts = [
    e?.code,
    e?.cause?.code,
    e?.name,
    e?.message,
    e?.cause?.message,
  ].filter((p): p is string => typeof p === 'string' && p.length > 0);
  const raw = parts.join(' | ') || 'unknown error';
  const scrubbed = TELEGRAM_BOT_TOKEN ? raw.split(TELEGRAM_BOT_TOKEN).join('[REDACTED]') : raw;
  return scrubbed.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]').slice(0, 220);
}

function postTelegramHttpsIpv4(payloadJson: string, timeoutMs = 15_000): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const bodyBuf = Buffer.from(payloadJson, 'utf8');
    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
        method: 'POST',
        family: 4, // Force IPv4 to avoid Node 22 undici IPv6/Happy Eyeballs errors on Render
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': bodyBuf.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('Telegram request timed out'), { code: 'ETIMEDOUT' }));
    });
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

async function sendTelegramMessage(text: string): Promise<{ ok: boolean; message: string }> {
  if (!TELEGRAM_CONFIGURED) {
    return {
      ok: false,
      message: 'Telegram belum disambung. Tetapkan TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di pelayan.',
    };
  }
  const payloadJson = JSON.stringify({
    chat_id: TELEGRAM_CHAT_ID,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });

  const maxAttempts = 3;
  const retryDelaysMs = [800, 2000];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await postTelegramHttpsIpv4(payloadJson, 15_000);
      let data: { ok?: boolean; description?: string; parameters?: { retry_after?: number } } = {};
      try {
        data = JSON.parse(res.body) as typeof data;
      } catch {
        data = {};
      }

      if (res.status >= 200 && res.status < 300 && data.ok) {
        return { ok: true, message: 'Mesej Telegram berjaya dihantar.' };
      }

      const reason =
        typeof data.description === 'string' ? data.description.slice(0, 200) : `HTTP ${res.status}`;
      const retryable = res.status === 429 || res.status >= 500 || res.status === 0;
      console.warn(`[Telegram] Gagal menghantar mesej (percubaan ${attempt}/${maxAttempts}): ${reason}`);

      if (retryable && attempt < maxAttempts) {
        const retryAfterMs =
          typeof data.parameters?.retry_after === 'number' && data.parameters.retry_after > 0
            ? Math.min(data.parameters.retry_after * 1000, 10_000)
            : retryDelaysMs[attempt - 1] ?? 1500;
        await new Promise((r) => setTimeout(r, retryAfterMs));
        continue;
      }
      return { ok: false, message: `Telegram menolak mesej: ${reason}` };
    } catch (err) {
      const detail = sanitizeTelegramError(err);
      console.warn(`[Telegram] Ralat rangkaian semasa menghantar mesej (percubaan ${attempt}/${maxAttempts}): ${detail}`);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt - 1] ?? 1500));
        continue;
      }
      return { ok: false, message: 'Ralat rangkaian semasa menghubungi Telegram.' };
    }
  }
  return { ok: false, message: 'Ralat rangkaian semasa menghubungi Telegram.' };
}

function buildTelegramSetupMessage(setup: TradeSetup): string {
  const instrumentLabel = setup.instrument === 'XAU_USD' ? 'XAU/USD' : 'WTI';
  const dirEmoji = setup.direction === 'BUY' ? '🟢' : '🔴';
  const e = escapeTelegramHtml;
  return [
    `🔔 <b>Setup Baru · Bonker Live</b>`,
    ``,
    `<b>Instrumen:</b> ${e(instrumentLabel)}`,
    `<b>Arah:</b> ${dirEmoji} ${e(setup.direction)}`,
    `<b>Tahap Risiko:</b> ${e(setup.tierLabel)}`,
    `<b>Status:</b> ${e(setup.statusLabel)}`,
    ``,
    `<b>Zon Entry:</b> ${e(formatPrice(setup.zoneBottom, setup.instrument))} – ${e(formatPrice(setup.zoneTop, setup.instrument))}`,
    `<b>Entry:</b> ${e(formatPrice(setup.entryPrice, setup.instrument))}`,
    `<b>SL:</b> ${e(formatPrice(setup.slPrice, setup.instrument))} (-${setup.slPips}p)`,
    `<b>TP:</b> ${e(formatPrice(setup.tpPrice, setup.instrument))} (+${setup.tpPips}p)`,
    `<b>R:R:</b> ${e(setup.riskReward)}`,
    ``,
    `<b>Rantaian:</b> ${e(setup.chainLabel)}`,
  ].join('\n');
}

async function notifyTelegramSetup(setup: TradeSetup): Promise<boolean> {
  if (!TELEGRAM_CONFIGURED) return false;
  if (!telegramTiers[setup.riskTier]) return false;
  if (telegramSentIds.has(setup.id) || telegramInFlightIds.has(setup.id)) return false;

  telegramInFlightIds.add(setup.id);
  try {
    const result = await sendTelegramMessage(buildTelegramSetupMessage(setup));
    if (result.ok) {
      rememberTelegramSentId(setup.id);
      console.log(`[Telegram] Setup dihantar: ${setup.instrument} ${setup.riskTier} ${setup.direction} (${setup.id})`);
      return true;
    }
    return false;
  } finally {
    telegramInFlightIds.delete(setup.id);
  }
}

// ---- Telegram TP/SL outcome notifications ----
const SERVER_BOOT_MS = Date.now();
const telegramOutcomeInFlightIds = new Set<string>();

async function notifyTelegramOutcome(entry: HistoryEntry): Promise<void> {
  if (!TELEGRAM_CONFIGURED) return;
  const key = telegramOutcomeId(entry);
  const decision = decideOutcomeNotification(entry, {
    bootMs: SERVER_BOOT_MS,
    nowMs: Date.now(),
    alreadySent: telegramSentIds.has(key),
    tierEnabled: Boolean(telegramTiers[entry.riskTier]),
  });
  if (decision === 'skip') return;
  if (decision === 'seed') {
    // Old/pre-boot outcome: remember silently so it is never announced.
    rememberTelegramSentId(key);
    return;
  }
  if (telegramOutcomeInFlightIds.has(key)) return;
  telegramOutcomeInFlightIds.add(key);
  try {
    // Same IPv4 + retry helper as setup alerts; mark sent only after Telegram confirms ok.
    const result = await sendTelegramMessage(buildTelegramOutcomeMessage(entry));
    if (result.ok) {
      rememberTelegramSentId(key);
      console.log(
        `[Telegram] Keputusan dihantar: ${entry.instrument} ${entry.riskTier} ${entry.direction} ${entry.outcome} (${entry.id})`
      );
    }
  } finally {
    telegramOutcomeInFlightIds.delete(key);
  }
}

async function dispatchTelegramOutcomeAlerts(): Promise<void> {
  if (!TELEGRAM_CONFIGURED) return;
  // Oldest first so notifications arrive in chronological order.
  const entries = [...serverHistory].sort((a, b) => a.closedAt - b.closedAt);
  for (const entry of entries) {
    await notifyTelegramOutcome(entry);
  }
}

const HISTORY_FILE = path.join(DATA_DIR, 'history-v3.json');
const HISTORY_MAX = 500;

function loadServerHistory(): HistoryEntry[] {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')) as unknown;
      if (Array.isArray(parsed)) {
        return parsed as HistoryEntry[];
      }
    }
  } catch {
    // Start clean if unreadable
  }
  return [];
}

let serverHistory: HistoryEntry[] = loadServerHistory();
const serverTrackedSetups: Partial<Record<InstrumentId, Partial<Record<RiskTier, TradeSetup>>>> = {};
const serverResolvedIds = new Set<string>(serverHistory.map((h) => h.id.replace(/^res-/, '')));

function saveServerHistory(): void {
  try {
    ensureDataDir();
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(serverHistory.slice(0, HISTORY_MAX)), { mode: 0o600 });
  } catch {
    // Keep in memory if write fails
  }
}

async function getLatestInstrumentPayload(instrument: InstrumentId, nowMs: number): Promise<MultiTfResponse | null> {
  if (HAS_OANDA_KEY) {
    try {
      const entries = await Promise.all(
        ALLOWED_TIMEFRAMES.map(async (tf) => [tf, await fetchOandaCandles(instrument, tf, 320)] as const)
      );
      const candlesByTf = Object.fromEntries(entries) as Record<Timeframe, Candle[]>;
      return {
        instrument,
        mode: 'oanda',
        environment: OANDA_ENV,
        bid: 0,
        ask: 0,
        changePct: 0,
        updatedAt: nowMs,
        candlesByTf,
      };
    } catch {
      return null;
    }
  }
  return getTvFeedPayload(instrument);
}

function syncInstrumentHistory(
  instrument: InstrumentId,
  candlesByTf: Record<Timeframe, Candle[]>,
  scan: ReturnType<typeof scanVariantBSetups>,
  nowMs: number
): void {
  const fromCandles = collectResolvedHistoryFromCandles(candlesByTf, instrument, nowMs);
  const latestByTf: Partial<Record<Timeframe, Candle | null>> = {
    M1: candlesByTf.M1?.[candlesByTf.M1.length - 1] ?? null,
    M5: candlesByTf.M5?.[candlesByTf.M5.length - 1] ?? null,
    M15: candlesByTf.M15?.[candlesByTf.M15.length - 1] ?? null,
  };
  const rec = reconcileTrackedSetups(
    serverTrackedSetups[instrument],
    scan.setups,
    latestByTf,
    nowMs,
    serverResolvedIds,
    scannerInitialized,
    candlesByTf
  );
  serverTrackedSetups[instrument] = rec.nextTracked;

  const prevLen = serverHistory.length;
  const merged = mergeHistoryEntries(rec.resolved, fromCandles, serverHistory).slice(0, HISTORY_MAX);
  const changed = merged.length !== prevLen || rec.resolved.length > 0 || fromCandles.some((e) => !serverHistory.some((s) => s.id === e.id));
  if (changed) {
    serverHistory = merged;
    for (const item of serverHistory) {
      serverResolvedIds.add(item.id.replace(/^res-/, ''));
    }
    saveServerHistory();
  }
}

async function dispatchSetupAlerts(
  instrument: InstrumentId,
  scan: ReturnType<typeof scanVariantBSetups>,
  nowMs: number,
  isBootSeed: boolean
): Promise<void> {
  for (const tier of ['low', 'medium', 'high'] as RiskTier[]) {
    const setup = scan.setups[tier];
    if (!setup) continue;

    if (isBootSeed) {
      const ageMs = nowMs - setup.entryBoCloseTime;
      if (ageMs > TELEGRAM_FRESH_ON_BOOT_MS) {
        // Seed older setups on cold-start so we don't spam stale alerts
        rememberSentId(setup.id);
        if (TELEGRAM_CONFIGURED && !telegramSentIds.has(setup.id)) rememberTelegramSentId(setup.id);
        continue;
      }
    }

    // Telegram alert (independent dedupe; only marks sent on confirmed delivery)
    await notifyTelegramSetup(setup);

    if (sentSetupIds.has(setup.id)) continue;
    rememberSentId(setup.id);

    await broadcastWebPush(
      {
        title: `Setup Baru · ${setup.symbol} ${setup.direction} (${setup.tierLabel})`,
        body: `Zon ${formatPrice(setup.zoneBottom, instrument)}–${formatPrice(setup.zoneTop, instrument)} · TP ${formatPrice(setup.tpPrice, instrument)} · SL ${formatPrice(setup.slPrice, instrument)}`,
        tag: setup.id,
        url: '/',
        instrument: setup.instrument,
        riskTier: setup.riskTier,
      },
      { filterTier: setup.riskTier }
    );
  }
}

async function runBackgroundSetupScan(): Promise<void> {
  const nowMs = Date.now();
  const isBootSeed = !scannerInitialized;
  let scannedAny = false;
  for (const instrument of ALLOWED_INSTRUMENTS) {
    const payload = await getLatestInstrumentPayload(instrument, nowMs);
    if (!payload) continue;
    scannedAny = true;

    const scan = scanVariantBSetups(payload.candlesByTf, instrument, nowMs);
    syncInstrumentHistory(instrument, payload.candlesByTf, scan, nowMs);
    await dispatchSetupAlerts(instrument, scan, nowMs, isBootSeed);
  }
  await dispatchTelegramOutcomeAlerts();
  if (scannedAny) {
    scannerInitialized = true;
  }
}

// Start live TradingView OANDA WebSocket streams immediately at boot
if (!HAS_OANDA_KEY) {
  connectTvFeed('XAU_USD');
  connectTvFeed('WTICO_USD');
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// Web Push API endpoints
app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
  res.json({ publicKey: vapidConfig.publicKey });
});

app.post('/api/push/subscribe', (req: Request, res: Response) => {
  const { subscription, tiers } = req.body ?? {};
  if (!isValidPushSubscription(subscription)) {
    res.status(400).json({ error: 'Objek langganan push tidak sah.' });
    return;
  }

  if (pushSubscriptions.size >= MAX_SUBSCRIPTIONS && !pushSubscriptions.has(subscription.endpoint)) {
    const oldestKey = pushSubscriptions.keys().next().value;
    if (oldestKey) pushSubscriptions.delete(oldestKey);
  }

  pushSubscriptions.set(subscription.endpoint, {
    subscription,
    tiers: normalizeTiers(tiers),
    updatedAt: Date.now(),
  });
  saveSubscriptions();

  res.json({ ok: true, count: pushSubscriptions.size });
});

app.post('/api/push/unsubscribe', (req: Request, res: Response) => {
  const { endpoint } = req.body ?? {};
  if (typeof endpoint !== 'string' || !endpoint) {
    res.status(400).json({ error: 'Endpoint diperlukan.' });
    return;
  }
  pushSubscriptions.delete(endpoint);
  saveSubscriptions();
  res.json({ ok: true, count: pushSubscriptions.size });
});

app.post('/api/push/test', async (req: Request, res: Response) => {
  const { endpoint, title, body } = req.body ?? {};
  const safeTitle =
    typeof title === 'string' && title.trim() ? title.trim().slice(0, 100) : 'Ujian Notifikasi · Bonker Live';
  const safeBody =
    typeof body === 'string' && body.trim()
      ? body.trim().slice(0, 240)
      : 'Push Notification aktif! Anda akan menerima makluman setup Low, Medium & High Risk.';

  const targetEndpoint =
    typeof endpoint === 'string' && isValidPushEndpoint(endpoint) ? endpoint : undefined;

  const result = await broadcastWebPush(
    {
      title: safeTitle,
      body: safeBody,
      tag: `bonker-test-${Date.now()}`,
      url: '/',
    },
    targetEndpoint ? { targetEndpoint } : undefined
  );

  res.json({
    ok: result.sent > 0,
    sent: result.sent,
    total: result.total,
    mode: result.sent > 0 ? 'web-push' : 'no-subscriber',
  });
});


// Telegram API endpoints (never expose token or chat id)
app.get('/api/telegram/status', (_req: Request, res: Response) => {
  res.json({
    configured: TELEGRAM_CONFIGURED,
    hasToken: Boolean(TELEGRAM_BOT_TOKEN),
    hasChatId: Boolean(TELEGRAM_CHAT_ID),
    tiers: { ...telegramTiers },
    outcomeAlerts: true,
    bootAt: SERVER_BOOT_MS,
  });
});

app.post('/api/telegram/test', async (_req: Request, res: Response) => {
  if (!TELEGRAM_CONFIGURED) {
    res.json({
      ok: false,
      message: 'Telegram belum disambung. Tetapkan TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di pelayan.',
    });
    return;
  }
  const result = await sendTelegramMessage(escapeTelegramHtml(TELEGRAM_TEST_TEXT));
  res.json({
    ok: result.ok,
    message: result.ok ? TELEGRAM_TEST_TEXT : result.message,
  });
});

app.post('/api/telegram/preferences', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const src = (body.tiers && typeof body.tiers === 'object' ? body.tiers : body) as Partial<
    Record<RiskTier, unknown>
  >;
  const next = { ...telegramTiers };
  for (const tier of ['low', 'medium', 'high'] as RiskTier[]) {
    if (typeof src[tier] === 'boolean') next[tier] = src[tier] as boolean;
  }
  telegramTiers = next;
  saveTelegramTiers();
  res.json({ ok: true, tiers: { ...telegramTiers } });
});

// Bonker Live Summary & Winrate endpoint (Gold & WTI RR 1:1 setups + Daily/Monthly winrate)
app.get('/api/bonker/summary', async (_req: Request, res: Response) => {
  const nowMs = Date.now();
  const instruments: Record<string, unknown> = {};

  for (const instrument of ALLOWED_INSTRUMENTS) {
    const payload = await getLatestInstrumentPayload(instrument, nowMs);
    if (!payload) {
      instruments[instrument] = { ready: false, setups: { low: null, medium: null, high: null } };
      continue;
    }
    const scan = scanVariantBSetups(payload.candlesByTf, instrument, nowMs);
    syncInstrumentHistory(instrument, payload.candlesByTf, scan, nowMs);
    dispatchSetupAlerts(instrument, scan, nowMs, !scannerInitialized).catch(() => {});
    instruments[instrument] = {
      ready: true,
      mode: payload.mode,
      bid: payload.bid,
      ask: payload.ask,
      updatedAt: payload.updatedAt,
      candleCueDaily: scan.candleCueDaily,
      candleCueHourly: scan.candleCueHourly,
      setups: scan.setups,
      tiers: scan.tiers,
    };
  }

  dispatchTelegramOutcomeAlerts().catch(() => {});
  res.json({
    updatedAt: nowMs,
    instruments,
    history: serverHistory,
    winrate: computeWinrate(serverHistory, nowMs),
  });
});

app.get('/api/market/status', (_req: Request, res: Response) => {
  if (HAS_OANDA_KEY) {
    const status: MarketFeedStatus = {
      mode: 'oanda',
      environment: OANDA_ENV,
      message: `Bersambung ke OANDA ${OANDA_ENV === 'live' ? 'Live' : 'Practice'} API`,
      updatedAt: Date.now(),
    };
    res.json(status);
    return;
  }

  const goldTvReady = getTvFeedPayload('XAU_USD') !== null;
  const status: MarketFeedStatus = goldTvReady
    ? {
        mode: 'tradingview_oanda',
        environment: 'tradingview',
        message: 'Suapan live disegerakkan terus dari TradingView (OANDA:XAUUSD & OANDA:WTICOUSD)',
        updatedAt: Math.max(tvFeeds.XAU_USD.updatedAt, tvFeeds.WTICO_USD.updatedAt) || Date.now(),
      }
    : {
        mode: 'simulation',
        environment: 'simulation',
        message: 'Menyambung semula ke TradingView OANDA (fallback simulasi sementara)',
        updatedAt: Date.now(),
      };
  res.json(status);
});

app.get('/api/market/candles', async (req: Request, res: Response) => {
  const instrument = parseInstrument(req.query.instrument ?? 'XAU_USD');
  const timeframe = parseTimeframe(req.query.timeframe ?? 'M15');
  const rawCount = Number(req.query.count ?? 320);
  const count = Number.isFinite(rawCount) ? Math.max(20, Math.min(400, Math.floor(rawCount))) : 320;

  if (!instrument || !timeframe) {
    res.status(400).json({ error: 'Parameter instrument atau timeframe tidak sah.' });
    return;
  }

  if (HAS_OANDA_KEY) {
    try {
      const candles = await fetchOandaCandles(instrument, timeframe, count);
      if (candles.length > 0) {
        res.json({
          instrument,
          timeframe,
          mode: 'oanda',
          environment: OANDA_ENV,
          candles,
          updatedAt: Date.now(),
        });
        return;
      }
    } catch (err) {
      console.error('[OANDA candles fallback]', (err as Error).message);
    }
  }

  const tvPayload = await waitForTvFeedReady(instrument, 2500);
  if (tvPayload) {
    res.json({
      instrument,
      timeframe,
      mode: 'tradingview_oanda',
      environment: 'tradingview',
      candles: tvPayload.candlesByTf[timeframe].slice(-count),
      updatedAt: tvPayload.updatedAt,
    });
    return;
  }

  advanceSimTick(instrument);
  const candles = simStores[instrument].candlesByTf[timeframe].slice(-count);
  res.json({
    instrument,
    timeframe,
    mode: 'simulation',
    environment: 'simulation',
    candles,
    updatedAt: Date.now(),
  });
});

app.get('/api/market/multi', async (req: Request, res: Response) => {
  const instrument = parseInstrument(req.query.instrument ?? 'XAU_USD');
  if (!instrument) {
    res.status(400).json({ error: 'Parameter instrument tidak sah.' });
    return;
  }

  const spread = instrument === 'XAU_USD' ? 0.25 : 0.03;

  if (HAS_OANDA_KEY) {
    try {
      const entries = await Promise.all(
        ALLOWED_TIMEFRAMES.map(async (tf) => {
          const candles = await fetchOandaCandles(instrument, tf, 320);
          return [tf, candles] as const;
        })
      );
      const candlesByTf = Object.fromEntries(entries) as Record<Timeframe, Candle[]>;
      const m15 = candlesByTf.M15;
      const d1 = candlesByTf.D1;
      const last = m15.length > 0 ? m15[m15.length - 1].close : 0;
      const dayOpen = d1.length > 0 ? d1[d1.length - 1].open : last;
      const changePct = dayOpen > 0 ? Math.round(((last - dayOpen) / dayOpen) * 10000) / 100 : 0;

      const payload: MultiTfResponse = {
        instrument,
        mode: 'oanda',
        environment: OANDA_ENV,
        bid: roundTo(last - spread / 2, 2),
        ask: roundTo(last + spread / 2, 2),
        changePct,
        updatedAt: Date.now(),
        candlesByTf,
      };
      res.json(payload);
      return;
    } catch (err) {
      console.error('[OANDA multi fallback]', (err as Error).message);
    }
  }

  const tvPayload = await waitForTvFeedReady(instrument, 3000);
  if (tvPayload) {
    res.json(tvPayload);
    return;
  }

  advanceSimTick(instrument);
  const store = simStores[instrument];
  const m15 = store.candlesByTf.M15;
  const last = m15[m15.length - 1].close;
  const changePct =
    store.baseOpen > 0
      ? Math.round(((last - store.baseOpen) / store.baseOpen) * 10000) / 100
      : 0;

  const payload: MultiTfResponse = {
    instrument,
    mode: 'simulation',
    environment: 'simulation',
    bid: roundTo(last - spread / 2, 2),
    ask: roundTo(last + spread / 2, 2),
    changePct,
    updatedAt: Date.now(),
    candlesByTf: store.candlesByTf,
  };
  res.json(payload);
});

async function startServer(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT ?? 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        const indexPath = path.resolve(distDir, 'index.html');
        if (!indexPath.startsWith(distDir + path.sep)) {
          res.status(403).end();
          return;
        }
        res.sendFile(indexPath);
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `[Bonker Live] Server berjalan di http://0.0.0.0:${port} (mod: ${HAS_OANDA_KEY ? `OANDA ${OANDA_ENV}` : 'TradingView OANDA Live'})`
    );
    // Initial scan 5s after boot, then every 60s for Variant B Web Push notifications
    setTimeout(() => {
      runBackgroundSetupScan().catch(() => {});
    }, 5_000);
    setInterval(() => {
      runBackgroundSetupScan().catch(() => {});
    }, 30_000);
  });
}

startServer().catch((err) => {
  console.error('[Bonker Live] Gagal memulakan pelayan:', err);
  process.exit(1);
});
