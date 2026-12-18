/**
 * Prints one compact JSON line summarising a data.json snapshot, for the
 * append-only history log on the `monitor-history` branch. The log is what lets
 * the score and pattern signals be checked against later price moves.
 * Usage: tsx scripts/history-row.ts <data.json>
 */
import { readFileSync } from 'node:fs';
import type { CalendarResponse, CorrelationResponse, EventsResponse, MarketsResponse, NewsResponse } from '../src/lib/types';

interface Snapshot {
  generatedAt: string;
  markets: MarketsResponse;
  events: EventsResponse;
  news: NewsResponse;
  correlation: CorrelationResponse;
  calendar?: CalendarResponse;
}

const d = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Snapshot;
const now = Date.parse(d.generatedAt);
const r = (v: number | null | undefined, dp = 4) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(dp)));

const ev24 = d.events.events.filter((e) => now - Date.parse(e.timestamp) <= 24 * 3600e3);
const byCat: Record<string, number> = {};
const sevCat: Record<string, number> = {};
for (const e of ev24) {
  byCat[e.category] = (byCat[e.category] ?? 0) + 1;
  sevCat[e.category] = (sevCat[e.category] ?? 0) + e.severity;
}

const row = {
  t: d.generatedAt,
  score: d.correlation.score,
  level: d.correlation.level,
  comp: Object.fromEntries(d.correlation.components.map((c) => [c.key, Math.round(c.value)])),
  // Unscaled measurements, so the score can be re-derived and backtested later.
  raw: Object.fromEntries(d.correlation.components.map((c) => [c.key, c.raw ?? null])),
  cal: d.correlation.calibration?.mode ?? 'fixed',
  sig: Object.fromEntries(d.correlation.signals.map((s) => [s.id, { a: s.active ? 1 : 0, c: r(s.confidence, 2) }])),
  // price, % change vs basis, status (L/C/D)
  q: Object.fromEntries(d.markets.quotes.map((q) => [q.key, [r(q.price, 5), r(q.changePct, 3), q.status[0]]])),
  ev: { n: ev24.length, cat: byCat, sev: sevCat },
  news: { n: d.news.items.length, trend: d.news.trending.slice(0, 5).map((t) => [t.keyword, t.count]) },
  down: [...d.events.sources, ...d.news.sources, ...(d.calendar ? [d.calendar.source] : [])].filter((s) => s.status === 'DOWN').map((s) => s.name),
};
process.stdout.write(JSON.stringify(row) + '\n');
