import { cached, fetchJson } from './cache';
import type { AssetKey, MarketsResponse, Quote } from './types';

export const MARKET_POLL_MS = 45_000;
const QUOTE_TTL = 40_000;

interface AssetDef {
  key: AssetKey;
  label: string;
  symbol: string;
  unit: string;
  yahoo: string;
  dp: number;
  /** |% change| that trips the volatility badge. Heuristic ~2x typical daily move. */
  volThresholdPct: number;
}

export const ASSETS: AssetDef[] = [
  { key: 'XAU', label: 'GOLD FUT', symbol: 'COMEX · GC=F', unit: '$', yahoo: 'GC=F', dp: 2, volThresholdPct: 1.5 },
  { key: 'BTC', label: 'BITCOIN', symbol: 'BTC/USD', unit: '$', yahoo: 'BTC-USD', dp: 0, volThresholdPct: 4 },
  { key: 'WTI', label: 'CRUDE WTI', symbol: 'CL=F', unit: '$', yahoo: 'CL=F', dp: 2, volThresholdPct: 3 },
  { key: 'BRENT', label: 'CRUDE BRENT', symbol: 'BZ=F', unit: '$', yahoo: 'BZ=F', dp: 2, volThresholdPct: 3 },
  { key: 'DXY', label: 'US DOLLAR IDX', symbol: 'DX-Y.NYB', unit: '', yahoo: 'DX-Y.NYB', dp: 3, volThresholdPct: 0.6 },
  // Rates, risk and FX: the markets CPI and central-bank decisions hit first.
  { key: 'US10Y', label: 'US 10Y YIELD', symbol: '^TNX · %', unit: '', yahoo: '^TNX', dp: 3, volThresholdPct: 2.5 },
  { key: 'VIX', label: 'VIX', symbol: '^VIX', unit: '', yahoo: '^VIX', dp: 2, volThresholdPct: 12 },
  { key: 'ES', label: 'S&P 500 FUT', symbol: 'ES=F', unit: '', yahoo: 'ES=F', dp: 2, volThresholdPct: 1.5 },
  { key: 'EURUSD', label: 'EUR/USD', symbol: 'EURUSD=X', unit: '', yahoo: 'EURUSD=X', dp: 4, volThresholdPct: 0.7 },
  { key: 'USDJPY', label: 'USD/JPY', symbol: 'JPY=X', unit: '', yahoo: 'JPY=X', dp: 3, volThresholdPct: 0.9 },
];

interface RawQuote {
  price: number;
  prevClose: number | null;
  changePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  sparkline: number[];
  source: string;
  changeBasis: string;
  session?: MarketSession;
}

/** Epoch milliseconds, as reported by the price source. */
export interface MarketSession {
  lastTrade: number | null;
  open: number | null;
  close: number | null;
}

const CLOSED_AFTER_MS = 20 * 60_000;
const STALE_TRADE_MS = 60 * 60_000;

/**
 * Closed = no recent trade. Outside session hours 20 min is enough (Yahoo quotes run up to
 * 15 min late); inside them it takes 60 min, which catches holidays without flagging a quiet
 * market. Hours alone are not used: futures already trade on Sunday evening while Yahoo's
 * session window can still point at Monday. With no trade time, nothing is claimed.
 */
export function isMarketClosed(s: MarketSession | undefined, now = Date.now()): boolean {
  if (!s?.lastTrade) return false;
  const age = now - s.lastTrade;
  const outside = s.open != null && s.close != null && (now < s.open || now >= s.close);
  return age > (outside ? CLOSED_AFTER_MS : STALE_TRADE_MS);
}

/* ---------- Yahoo Finance v8 chart ---------- */

interface YahooChart {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
        currentTradingPeriod?: { regular?: { start?: number; end?: number } };
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
      };
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
    error?: { description?: string } | null;
  };
}

async function yahooQuote(symbol: string): Promise<RawQuote> {
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d&includePrePost=false`;
  let json: YahooChart;
  try {
    json = await fetchJson<YahooChart>(`https://query1.finance.yahoo.com${path}`, {}, 8000);
  } catch {
    json = await fetchJson<YahooChart>(`https://query2.finance.yahoo.com${path}`, {}, 8000);
  }
  const r = json.chart?.result?.[0];
  if (!r?.meta) throw new Error(json.chart?.error?.description ?? `Yahoo: empty result for ${symbol}`);
  const closes = (r.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && isFinite(v));
  const price = r.meta.regularMarketPrice ?? closes.at(-1);
  if (typeof price !== 'number' || !isFinite(price)) throw new Error(`Yahoo: no price for ${symbol}`);
  const ms = (sec?: number) => (typeof sec === 'number' && isFinite(sec) ? sec * 1000 : null);
  const hours = r.meta.currentTradingPeriod?.regular;
  const prevClose = r.meta.chartPreviousClose ?? r.meta.previousClose ?? null;
  return {
    price,
    prevClose,
    changePct: prevClose ? ((price - prevClose) / prevClose) * 100 : null,
    // Before the session opens Yahoo sends 0 for the day range, so || rather than ??.
    dayHigh: r.meta.regularMarketDayHigh || (closes.length ? Math.max(...closes) : null),
    dayLow: r.meta.regularMarketDayLow || (closes.length ? Math.min(...closes) : null),
    sparkline: downsample(closes, 72),
    source: 'Yahoo Finance',
    changeBasis: symbol === 'BTC-USD' ? 'vs 00:00 UTC' : 'vs prior session close',
    session: { lastTrade: ms(r.meta.regularMarketTime), open: ms(hours?.start), close: ms(hours?.end) },
  };
}

/* ---------- CoinGecko (BTC) ---------- */

async function coingeckoBtc(): Promise<RawQuote> {
  const simple = await fetchJson<{ bitcoin?: { usd?: number; usd_24h_change?: number } }>(
    'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true',
    {},
    8000,
  );
  const price = simple.bitcoin?.usd;
  const pct = simple.bitcoin?.usd_24h_change;
  if (typeof price !== 'number') throw new Error('CoinGecko: no BTC price');
  const prevClose = typeof pct === 'number' ? price / (1 + pct / 100) : null;

  // Sparkline is a separate, slower-moving call: cache 5 min to stay well inside the free rate limit.
  const spark = await cached('cg:btc:chart', 5 * 60_000, async () => {
    const chart = await fetchJson<{ prices?: [number, number][] }>(
      'https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=1',
      {},
      8000,
    );
    return (chart.prices ?? []).map((p) => p[1]).filter((v) => isFinite(v));
  });
  const series = spark.data ?? [];
  const withLast = series.length ? [...series, price] : [];
  return {
    price,
    prevClose,
    changePct: typeof pct === 'number' ? pct : null,
    dayHigh: withLast.length ? Math.max(...withLast) : null,
    dayLow: withLast.length ? Math.min(...withLast) : null,
    sparkline: downsample(withLast, 72),
    source: 'CoinGecko',
    changeBasis: 'rolling 24h',
  };
}

async function btcQuote(): Promise<RawQuote> {
  try {
    return await coingeckoBtc();
  } catch (e) {
    // CoinGecko rate-limits aggressively; Yahoo BTC-USD is a reasonable backup.
    try {
      return await yahooQuote('BTC-USD');
    } catch {
      throw e;
    }
  }
}

/* ---------- Assemble ---------- */

function downsample(arr: number[], n: number): number[] {
  if (arr.length <= n) return arr;
  const out: number[] = [];
  const step = (arr.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) out.push(arr[Math.round(i * step)]);
  return out;
}

export async function getMarkets(): Promise<MarketsResponse> {
  const quotes = await Promise.all(
    ASSETS.map(async (a): Promise<Quote> => {
      const res = await cached<RawQuote>(`mkt:${a.key}`, QUOTE_TTL, () =>
        a.key === 'BTC' ? btcQuote() : yahooQuote(a.yahoo),
      );
      const d = res.data;
      const change = d && d.prevClose != null ? d.price - d.prevClose : null;
      const absPct = Math.abs(d?.changePct ?? 0);
      const rangePct =
        d && d.dayHigh != null && d.dayLow != null && d.prevClose ? ((d.dayHigh - d.dayLow) / d.prevClose) * 100 : 0;
      let volatilityAlert = false;
      let volatilityReason: string | undefined;
      if (absPct >= a.volThresholdPct) {
        volatilityAlert = true;
        volatilityReason = `|Δ| ${absPct.toFixed(2)}% ≥ ${a.volThresholdPct}% threshold`;
      } else if (rangePct >= a.volThresholdPct * 1.5) {
        volatilityAlert = true;
        volatilityReason = `Intraday range ${rangePct.toFixed(2)}% ≥ ${(a.volThresholdPct * 1.5).toFixed(1)}%`;
      }
      return {
        key: a.key,
        label: a.label,
        symbol: a.symbol,
        unit: a.unit,
        dp: a.dp,
        price: d?.price ?? null,
        prevClose: d?.prevClose ?? null,
        change,
        changePct: d?.changePct ?? null,
        dayHigh: d?.dayHigh ?? null,
        dayLow: d?.dayLow ?? null,
        sparkline: d?.sparkline ?? [],
        status: res.status,
        source: d?.source ?? (a.key === 'BTC' ? 'CoinGecko' : 'Yahoo Finance'),
        updatedAt: res.fetchedAt ? new Date(res.fetchedAt).toISOString() : null,
        marketClosed: res.status === 'LIVE' && isMarketClosed(d?.session),
        lastTradeAt: d?.session?.lastTrade ? new Date(d.session.lastTrade).toISOString() : null,
        volatilityAlert,
        volatilityReason,
        changeBasis: d?.changeBasis ?? '',
      };
    }),
  );
  return { quotes, fetchedAt: new Date().toISOString(), pollMs: MARKET_POLL_MS };
}
