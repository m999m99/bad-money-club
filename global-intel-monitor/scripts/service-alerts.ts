/**
 * Bad Money Club Plus: instant per-service alerts, delivered even when the app is closed.
 *
 * Each service in club/services.js gets its own ntfy.sh topic, `${PLUS_TOPIC_PREFIX}-${serviceId}`.
 * When a new incident mentions a service (same matching rules as the app), one push goes to that
 * service's topic. Plus members subscribe to the topics for their own services from the app.
 *
 * OFF unless the PLUS_TOPIC_PREFIX secret is set, so nothing is sent until launch.
 * First run after switching on only records what already exists (no flood of old alerts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import type { Incident } from '../src/lib/intel';

type Service = [id: string, name: string, category: string, pattern: string];

/** Most pushes per 5-minute cycle: keeps well inside ntfy.sh's free publishing limits. */
const MAX_PER_CYCLE = 20;
/** Ledger size: incident ids already handled. */
const LEDGER_MAX = 3000;
/** Only incidents first seen in the last few hours can alert (guards against restarts replaying old news). */
const FRESH_MS = 6 * 60 * 60_000;

export function loadServices(file = join(__dirname, '..', '..', 'club', 'services.js')): Service[] {
  const sandbox: { window: { BMC_SERVICES?: Record<string, unknown> } } = { window: {} };
  vm.runInNewContext(readFileSync(file, 'utf8'), sandbox, { timeout: 1000 });
  const all = sandbox.window.BMC_SERVICES ?? {};
  const seen = new Map<string, Service>();
  for (const [key, list] of Object.entries(all)) {
    if (key === 'CATS' || !Array.isArray(list)) continue;
    for (const s of list as Service[]) if (Array.isArray(s) && s.length >= 4 && !seen.has(s[0])) seen.set(s[0], s);
  }
  return [...seen.values()];
}

/** Same rules as the app: top-level `|` alternatives; a leading `=` means case-sensitive. */
function splitTop(src: string): string[] {
  const out: string[] = [];
  let d = 0;
  let cur = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { cur += c + src[++i]; continue; }
    if (c === '(') d++;
    if (c === ')') d--;
    if (c === '|' && d === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
export function matcher(src: string): (t: string) => boolean {
  const rs = splitTop(src).map((p) => (p[0] === '=' ? new RegExp(p.slice(1)) : new RegExp(p, 'i')));
  return (t) => rs.some((r) => r.test(t));
}

export const topicFor = (prefix: string, serviceId: string) => `${prefix}-${serviceId}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);

export interface ServiceAlertResult { ledger: string[]; sent: number; }

export async function sendServiceAlerts(incidents: Incident[], ledgerIn: string[] | undefined, now = Date.now()): Promise<ServiceAlertResult> {
  const prefix = process.env.PLUS_TOPIC_PREFIX?.trim();
  const ledger = Array.isArray(ledgerIn) ? ledgerIn : [];
  if (!prefix) return { ledger, sent: 0 };

  const done = new Set(ledger);
  // First run after switching on: remember everything current, send nothing.
  if (!ledger.length) {
    const seeded = incidents.map((i) => i.id);
    console.log(`plus alerts: first run, recorded ${seeded.length} existing incidents without sending`);
    return { ledger: seeded.slice(-LEDGER_MAX), sent: 0 };
  }

  const services = loadServices().map((s) => ({ id: s[0], name: s[1], test: matcher(s[3]) }));
  let sent = 0;
  for (const i of incidents) {
    if (done.has(i.id)) continue;
    if (now - Date.parse(i.firstDetectedAt) > FRESH_MS) { done.add(i.id); ledger.push(i.id); continue; }
    if (sent >= MAX_PER_CYCLE) break; // the rest wait for the next cycle
    const text = [i.headline, i.organisation].filter(Boolean).join(' \n ');
    const hits = services.filter((s) => s.test(text));
    for (const s of hits) {
      if (sent >= MAX_PER_CYCLE) break;
      try {
        const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topicFor(prefix, s.id))}`, {
          method: 'POST',
          body: `${i.headline.replace(/^[A-Z]{2}:\s*/, '')}\n\nOpen The Bad Money Club for what to do.`,
          headers: {
            Title: `Heads-up: ${s.name}`.slice(0, 120),
            Priority: i.tier === 'CONFIRMED' || i.priority >= 80 ? 'high' : 'default',
            Tags: 'warning',
            Click: `https://m999m99.github.io/bad-money-club/club/#you`,
          },
          signal: AbortSignal.timeout(10_000),
        });
        sent++;
        console.log(`plus alert ${i.id} -> ${s.id}: ntfy ${res.status}`);
      } catch (e) {
        console.warn(`plus alert ${i.id} -> ${s.id} failed: ${e instanceof Error ? e.message : e}`);
      }
    }
    done.add(i.id);
    ledger.push(i.id);
  }
  return { ledger: ledger.slice(-LEDGER_MAX), sent };
}
