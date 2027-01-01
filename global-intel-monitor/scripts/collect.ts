/**
 * One-shot collector for the static GitHub Pages monitor.
 * Fetches every live source with the same code the Next.js API routes use and
 * writes one JSON snapshot. Usage: tsx scripts/collect.ts <out.json> [previous.json] [state.json]
 * state.json carries the incident engine's memory between runs (read, then rewritten).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { getMarkets } from '../src/lib/markets';
import { getEvents } from '../src/lib/events';
import { seedGdelt } from '../src/lib/gdelt';
import { allFeedItems, getNews } from '../src/lib/news';
import { getCalendar, seedCalendar } from '../src/lib/calendar';
import { computeCorrelation, scoreBaseline, seedScoreBaseline } from '../src/lib/correlation';
import { getIntel, intelState, seedIntel, type Incident } from '../src/lib/intel';
import type { CalendarResponse, EventsResponse } from '../src/lib/types';
import { sendServiceAlerts } from './service-alerts';

async function main() {
  const [out, prevPath, statePath] = process.argv.slice(2);
  if (!out) throw new Error('usage: collect.ts <out.json> [previous.json]');

  if (prevPath) {
    try {
      const prev = JSON.parse(readFileSync(prevPath, 'utf8')) as { events?: EventsResponse; calendar?: CalendarResponse };
      seedGdelt(prev.events?.events ?? []);
      seedCalendar(prev.calendar?.events);
    } catch {
      console.warn('No usable previous snapshot; GDELT history starts from the latest files.');
    }
  }

  let plusLedger: string[] | undefined;
  if (statePath && existsSync(statePath)) {
    try {
      const st = JSON.parse(readFileSync(statePath, 'utf8'));
      seedIntel(st);
      seedScoreBaseline(st.scoreBaseline);
      plusLedger = Array.isArray(st.plusAlerted) ? st.plusAlerted : undefined;
    } catch {
      console.warn('Unreadable intel state; incident memory starts fresh.');
    }
  }

  const t0 = Date.now();
  const [markets, events, news, calendar] = await Promise.all([getMarkets(), getEvents(), getNews(), getCalendar()]);
  const fetchMs = Date.now() - t0;
  const correlation = computeCorrelation(markets, events, news);
  const intel = await getIntel({ news: allFeedItems(), newsSources: news.sources });
  const snapshot = { generatedAt: new Date().toISOString(), markets, events, news, correlation, calendar, intel: { ...intel, pipeline: { ...intel.pipeline, fetchMs } } };
  writeFileSync(out, JSON.stringify(snapshot));
  await sendAlerts(intel.incidents.filter((i) => i.alert));
  // Plus per-service pushes (off unless PLUS_TOPIC_PREFIX is set). The ledger lives in state.json.
  let plusAlerted = plusLedger;
  try {
    const r = await sendServiceAlerts(intel.incidents, plusLedger);
    plusAlerted = r.ledger;
  } catch (e) {
    console.warn(`plus alerts failed: ${e instanceof Error ? e.message : e}`);
  }
  if (statePath) writeFileSync(statePath, JSON.stringify({ ...intelState(), scoreBaseline: scoreBaseline(), ...(plusAlerted ? { plusAlerted } : {}) }));

  const line = (n: string, s: { status: string; count?: number; error?: string }) => `${n}: ${s.status}${s.count != null ? ` (${s.count})` : ''}${s.error ? ` — ${s.error}` : ''}`;
  for (const q of markets.quotes) console.log(line(`market ${q.key}`, { status: q.status, error: q.price == null ? 'no price' : undefined }));
  for (const s of events.sources) console.log(line(`events ${s.name}`, s));
  for (const s of news.sources) console.log(line(`news ${s.name}`, s));
  console.log(line(`calendar ${calendar.source.name}`, calendar.source));
  for (const h of intel.health) console.log(`intel source ${h.name}: uptime ${h.uptimePct ?? '—'}% · median lag ${h.medianLagMin ?? '—'}m`);
  console.log(`intel: ${intel.incidents.length} incidents, ${intel.pipeline.newReports} new reports, ${intel.pipeline.alerts} alerts; fetch ${fetchMs}ms, intel ${intel.pipeline.collectMs}ms`);
  const cal = correlation.calibration;
  console.log(`score ${correlation.score} ${correlation.level} (${cal?.mode}, ${cal?.samples}/${cal?.needed} baseline samples); raw ${correlation.components.map((c) => `${c.key}=${c.raw}`).join(' ')}; ${events.events.length} events, ${news.items.length} headlines`);
}

/**
 * Optional push alerts through ntfy.sh (free; install the ntfy app and subscribe to
 * your topic). Enabled only when the NTFY_TOPIC secret is set. Each incident alerts
 * once when it crosses the priority threshold, and once more if it becomes CONFIRMED.
 */
async function sendAlerts(list: Incident[]) {
  const topic = process.env.NTFY_TOPIC?.trim();
  if (!topic || !list.length) return;
  for (const i of list.slice(0, 5)) {
    const label = i.alert === 'UPGRADED' ? 'NOW CONFIRMED' : i.tier;
    const body = [
      i.headline,
      `${label} · priority ${i.priority} · ${i.type}${i.country ? ` · ${i.country}` : ''}`,
      `First reported by ${i.originalSource}${i.confirmedBy ? ` · confirmed by ${i.confirmedBy}` : ''}`,
      `${i.reports.length} report(s)`,
    ].join('\n');
    try {
      const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
        method: 'POST',
        body,
        headers: {
          Title: `${label}: ${i.organisation ?? i.type}`.slice(0, 120),
          Priority: i.priority >= 80 ? 'high' : 'default',
          Tags: i.tier === 'CONFIRMED' ? 'rotating_light' : 'warning',
          Click: i.reports[0]?.link ?? '',
        },
        signal: AbortSignal.timeout(10_000),
      });
      console.log(`alert ${i.id}: ntfy ${res.status}`);
    } catch (e) {
      console.warn(`alert ${i.id} failed: ${e instanceof Error ? e.message : e}`);
    }
  }
}

// Exit explicitly: keep-alive sockets from the feed fetches otherwise hold the
// process open until the CI job times out, and the snapshot never gets published.
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
