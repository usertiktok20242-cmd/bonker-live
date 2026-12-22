export type InstrumentId = 'XAU_USD' | 'WTICO_USD';

export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';

export type Direction = 'BUY' | 'SELL' | 'NEUTRAL';

export type RiskTier = 'low' | 'medium' | 'high';

export type SetupStatus = 'AKTIF' | 'SEDIA' | 'MENUNGGU_VR' | 'MENUNGGU_CF';

export type TradeOutcome = 'TP' | 'SL';

export type InvalidationReason = 'sl_broken' | 'chain_broken' | 'expired' | 'tp_hit';

export interface InstrumentConfig {
  id: InstrumentId;
  symbol: string;
  label: string;
  shortLabel: string;
  pipSize: number;
  pipLabel: string;
  decimals: number;
  smallZoneMaxPips: number;
  pipValuePer001Lot: number; // USD per pip at 0.01 lot (Gold: $1 move = 10 pip = $1.00 => $0.10/pip)
  spreadPips: number;
  defaultBasePrice: number;
}

export interface Candle {
  time: number; // unix ms (candle open time)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  complete: boolean;
}

export interface PivotPoint {
  index: number;
  time: number;
  price: number; // close price (MA1 line point)
  tipWickPrice: number; // highest high for 'R', lowest low for 'S' in tip neighborhood
  type: 'R' | 'S';
}

export interface BreakoutEvent {
  index: number;
  time: number; // candle open time
  closeTime: number; // candle close time (time + TF duration)
  direction: 'BUY' | 'SELL';
  brokenPivot: PivotPoint;
  oppositePivot: PivotPoint;
  brokenPivotWick: number; // causal tip-area wick used for decisive 5-pip BO check
  oppositePivotWick: number; // causal opposite tip-area wick used for zone extension & SL
  closePrice: number;
}

export interface BoZone {
  id: string;
  instrument: InstrumentId;
  timeframe: Timeframe;
  direction: 'BUY' | 'SELL';
  topPrice: number;
  bottomPrice: number;
  rawTopPrice: number;
  rawBottomPrice: number;
  startIndex: number;
  startTime: number;
  brokenPivotPrice: number;
  oppositePivotPrice: number;
  brokenPivotWick: number;
  oppositePivotWick: number;
  sizePips: number;
  rawSizePips: number;
  isSmallZone: boolean;
  broken: boolean;
}

export interface TimeframeState {
  timeframe: Timeframe;
  direction: Direction;
  lastBreakout: BreakoutEvent | null;
  activeZone: BoZone | null;
  pivots: PivotPoint[];
  zones: BoZone[];
  breakouts: BreakoutEvent[];
  ma1: number[];
}

export interface H1DirectionSegment {
  direction: 'BUY' | 'SELL';
  flipBo: BreakoutEvent; // FIRST H1 BO of this consecutive direction run
  latestBo: BreakoutEvent; // Most recent H1 BO in this run
  breakouts: BreakoutEvent[];
}

export interface ChainStep {
  label: string;
  done: boolean;
  time?: number;
  detail?: string;
}

export type ChartProvider = 'bonker' | 'tradingview';

export interface TradingViewSymbolOption {
  id: string;
  symbol: string;
  label: string;
  provider: string;
}

export interface TradeSetup {
  id: string;
  instrument: InstrumentId;
  symbol: string;
  directionTf: Timeframe;
  tradeTf: Timeframe;
  triggerTf: Timeframe;
  riskTier: RiskTier;
  tierLabel: string;
  cfTypeLabel: string;
  direction: 'BUY' | 'SELL';
  status: SetupStatus;
  statusLabel: string;
  entryPrice: number; // Near pullback edge (first touch price)
  entryEdgePrice: number; // Furthest entry edge closest to SL (TP measured from here)
  zoneTop: number;
  zoneBottom: number;
  zoneSizePips: number;
  rawZonePips: number;
  isSmallZone: boolean;
  zoneActionLabel: string;
  tpPrice: number;
  slPrice: number;
  tpPips: number;
  slPips: number;
  riskReward: string;
  hasVr: boolean;
  vrTf: Timeframe | null;
  vrNote: string;
  cfNote: string;
  sopSummary: string;
  chainLabel: string;
  h1FlipTime: number;
  entryBoTime: number;
  entryBoCloseTime: number;
  expiresAt: number; // 1 hour from entry-TF BO candle close
  enteredZone: boolean;
  createdAt: number;
  sourceZoneId: string;
  locked: boolean;
  lockedAt: number;
  resolvedOutcome?: TradeOutcome;
  invalidationReason?: InvalidationReason;
}

export interface TierScanResult {
  tier: RiskTier;
  tierLabel: string;
  subtitle: string;
  setup: TradeSetup | null;
  stage: string;
  chainLabel: string;
  steps: ChainStep[];
  reason?: string;
  yieldedToLow?: boolean;
}

export interface VariantBScanResult {
  states: Record<Timeframe, TimeframeState>;
  h1Segments: H1DirectionSegment[];
  h1Anchor: H1DirectionSegment | null;
  tiers: Record<RiskTier, TierScanResult>;
  setups: Record<RiskTier, TradeSetup | null>;
  candleCueDaily: Direction;
  candleCueHourly: Direction;
}

export interface HistoryEntry {
  id: string;
  instrument: InstrumentId;
  symbol: string;
  riskTier: RiskTier;
  direction: 'BUY' | 'SELL';
  directionTf: Timeframe;
  tradeTf: Timeframe;
  entryPrice: number;
  zoneTop: number;
  zoneBottom: number;
  tpPrice: number;
  slPrice: number;
  outcome: TradeOutcome;
  pips: number; // positive for TP, negative for SL
  openedAt: number;
  closedAt: number;
  note: string;
}

export interface TierWinrate {
  tier: RiskTier;
  wins: number;
  losses: number;
  total: number;
  winrate: number;
  netPips: number;
}

export interface WinratePeriod {
  wins: number;
  losses: number;
  total: number;
  winrate: number;
  netPips: number;
  goldWinrate: number;
  wtiWinrate: number;
  byTier: Record<RiskTier, TierWinrate>;
}

export interface WinrateStats {
  daily: WinratePeriod;
  monthly: WinratePeriod;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  instrument: InstrumentId;
  riskTier?: RiskTier;
  direction?: 'BUY' | 'SELL';
  kind: 'SETUP_BARU' | 'TP' | 'SL' | 'INFO';
  timestamp: number;
}

export interface PushPreferences {
  enabled: boolean;
  tiers: Record<RiskTier, boolean>;
}

export interface MarketFeedStatus {
  mode: 'oanda' | 'tradingview_oanda' | 'simulation';
  environment: 'practice' | 'live' | 'tradingview' | 'simulation';
  message: string;
  updatedAt: number;
}

export interface MultiTfResponse {
  instrument: InstrumentId;
  mode: 'oanda' | 'tradingview_oanda' | 'simulation';
  environment: 'practice' | 'live' | 'tradingview' | 'simulation';
  bid: number;
  ask: number;
  changePct: number;
  updatedAt: number;
  candlesByTf: Record<Timeframe, Candle[]>;
}

export interface DirectionPair {
  id: string;
  label: string;
  directionTf: Timeframe;
  tradeTf: Timeframe;
  earlyTf: Timeframe;
  caption: string;
}
