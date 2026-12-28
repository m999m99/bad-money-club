export type FeedStatus = 'LIVE' | 'CACHED' | 'DOWN';

export interface SourceStatus {
  name: string;
  status: FeedStatus;
  count: number;
  updatedAt: string | null;
  error?: string;
}

/* ---------------- Markets ---------------- */

export type AssetKey = 'XAU' | 'BTC' | 'WTI' | 'BRENT' | 'DXY' | 'US10Y' | 'VIX' | 'ES' | 'EURUSD' | 'USDJPY';

export interface Quote {
  key: AssetKey;
  label: string;
  symbol: string;
  unit: string;
  /** Decimal places to display. */
  dp: number;
  price: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  sparkline: number[];
  status: FeedStatus;
  source: string;
  updatedAt: string | null;
  /** The feed is fine but the market is not trading, so the price is the last close. */
  marketClosed: boolean;
  lastTradeAt: string | null;
  volatilityAlert: boolean;
  volatilityReason?: string;
  changeBasis: string;
}

export interface MarketsResponse {
  quotes: Quote[];
  fetchedAt: string;
  pollMs: number;
}

/* ---------------- Events ---------------- */

export type EventCategory = 'CYBER' | 'MARITIME_HORMUZ' | 'AI_INFRA' | 'GEOPOLITICAL';

export interface IntelEvent {
  id: string;
  title: string;
  category: EventCategory;
  severity: number; // 1-10
  lat: number;
  lng: number;
  timestamp: string; // ISO
  source: string;
  url: string;
  summary: string;
  geoPrecision: 'exact' | 'city' | 'country' | 'approx';
}

export interface EventsResponse {
  events: IntelEvent[];
  sources: SourceStatus[];
  fetchedAt: string;
}

/* ---------------- News ---------------- */

export type NewsCategory = 'HORMUZ_OIL' | 'CYBER_AI' | 'MACRO' | 'GENERAL';

export interface NewsItem {
  id: string;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
  summary: string;
  category: NewsCategory;
  keywords: string[];
  trending: string[];
  /** Source type: official agency, specialist cyber outlet, news wire, search aggregator or general news. */
  kind?: SourceKind;
  /** False when the feed gave no publish date and publishedAt is the fetch time. */
  dateKnown?: boolean;
}

export type SourceKind = 'official' | 'specialist' | 'wire' | 'aggregator' | 'general';

export interface TrendingCluster {
  keyword: string;
  count: number;
  itemIds: string[];
}

export interface NewsResponse {
  items: NewsItem[];
  trending: TrendingCluster[];
  sources: SourceStatus[];
  fetchedAt: string;
}

/* ---------------- Correlation ---------------- */

export interface ScoreComponent {
  key: string;
  label: string;
  value: number; // 0-100
  weight: number; // 0-1
  detail: string;
  /** Underlying measurement before scaling (severity sum, hit count, points, or avg move ratio). */
  raw?: number;
}

export interface PatternFactor {
  label: string;
  met: boolean;
  detail: string;
}

export interface PatternSignal {
  id: string;
  name: string;
  active: boolean;
  confidence: number; // 0-1 fraction of factors met
  description: string;
  precedent: string[];
  watch: string[];
  factors: PatternFactor[];
}

export interface CorrelationResponse {
  score: number;
  level: 'LOW' | 'GUARDED' | 'ELEVATED' | 'HIGH' | 'SEVERE';
  components: ScoreComponent[];
  signals: PatternSignal[];
  dataQuality: { markets: number; events: number; news: number };
  fetchedAt: string;
  methodology: string;
  /** 'percentile': each component ranks today against the last 30 days. 'fixed': fallback fixed scales while that history builds up. */
  calibration?: { mode: 'percentile' | 'fixed'; samples: number; needed: number; windowDays: number };
}

/* ---------------- Client-side ---------------- */

export type RuleAsset = AssetKey;
export type RuleOp = '>' | '<' | 'abs>';

export interface CustomRule {
  id: string;
  name: string;
  keyword: string;
  minMentions: number;
  windowHours: number;
  asset: RuleAsset;
  op: RuleOp;
  pct: number;
  enabled: boolean;
  createdAt: string;
}

/* ---------------- Economic calendar ---------------- */

export interface CalendarEvent {
  id: string;
  title: string;
  /** Currency the release moves, e.g. USD, EUR. */
  currency: string;
  /** Release time, ISO UTC. */
  time: string;
  forecast: string;
  previous: string;
}

export interface CalendarResponse {
  events: CalendarEvent[];
  source: SourceStatus;
  /** First and last day the feed covers (ISO UTC); the feed only publishes the current week. */
  coverage: { from: string | null; to: string | null };
  fetchedAt: string;
}
