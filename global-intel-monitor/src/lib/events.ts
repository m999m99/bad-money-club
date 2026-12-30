import { cached, fetchJson, fetchWithTimeout } from './cache';
import { classifyEvent, scoreSeverity } from './classify';
import { carriedGdelt, loadGdeltEvents } from './gdelt';
import { COUNTRY_BY_ISO, countryFromHost, findCity, geocodeStory, jitter, vendorHq } from './geo';
import { AU_CYBER_FEED, getNews } from './news';

// Search feeds restricted to Australian stories: a headline naming only a company still belongs in Australia.
const AU_ONLY_FEEDS = new Set([AU_CYBER_FEED, 'AU critical-sector cyber (via Google News)', 'ACSC (via Google News)']);
import type { EventsResponse, IntelEvent, SourceStatus } from './types';

export const EVENTS_POLL_MS = 90_000;

const CISA_KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const URLHAUS_URL = 'https://urlhaus-api.abuse.ch/v1/urls/recent/limit/25/';

const g = globalThis as unknown as { __gimIpGeo?: Map<string, GeoHit | null> };
const ipGeoCache = (g.__gimIpGeo ??= new Map());

/* ---------------- CISA KEV ---------------- */

interface KevVuln {
  cveID: string;
  vendorProject: string;
  product: string;
  vulnerabilityName: string;
  dateAdded: string;
  shortDescription: string;
  requiredAction?: string;
  dueDate?: string;
  knownRansomwareCampaignUse?: string;
}

async function loadKev(): Promise<IntelEvent[]> {
  const json = await fetchJson<{ vulnerabilities?: KevVuln[] }>(CISA_KEV_URL, {}, 20_000);
  const vulns = (json.vulnerabilities ?? [])
    .filter((v) => v.cveID && v.dateAdded)
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded))
    .slice(0, 40);
  const now = Date.now();
  return vulns.map((v) => {
    const hq = vendorHq(v.vendorProject);
    const [dx, dy] = jitter(v.cveID, hq.known ? 0.35 : 1.2);
    const ts = new Date(`${v.dateAdded}T00:00:00Z`);
    const ageDays = (now - ts.getTime()) / 86_400_000;
    let sev = 7;
    if (v.knownRansomwareCampaignUse === 'Known') sev += 2;
    if (ageDays <= 2) sev += 1;
    return {
      id: `kev-${v.cveID}`,
      title: `${v.cveID} · ${v.vendorProject} ${v.product}`,
      category: 'CYBER' as const,
      severity: Math.min(10, sev),
      lat: hq.lat + dy,
      lng: hq.lng + dx,
      timestamp: ts.toISOString(),
      source: 'CISA KEV',
      url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(v.cveID)}`,
      summary: `${v.vulnerabilityName}. ${v.shortDescription}${
        v.knownRansomwareCampaignUse === 'Known' ? ' Known ransomware campaign use.' : ''
      }${v.dueDate ? ` Federal remediation due ${v.dueDate}.` : ''} Plotted at vendor HQ (${hq.label}) — approximate, not attack origin.`,
      geoPrecision: 'approx' as const,
    };
  });
}

/* ---------------- abuse.ch URLhaus ---------------- */

interface UrlhausEntry {
  id: string;
  url: string;
  url_status: string;
  host: string;
  date_added: string;
  threat: string;
  tags: string[] | null;
  urlhaus_reference: string;
}

interface GeoHit {
  lat: number;
  lng: number;
  label: string;
  precision: IntelEvent['geoPrecision'];
}

/** Resolve hosts/IPs via ip-api.com batch (free, no key, ≤100/request); ccTLD fallback. */
async function geolocateHosts(hosts: string[]): Promise<Map<string, GeoHit | null>> {
  const todo = [...new Set(hosts)].filter((h) => !ipGeoCache.has(h));
  if (todo.length) {
    try {
      const res = await fetchWithTimeout(
        'http://ip-api.com/batch?fields=status,lat,lon,country,city,query',
        { method: 'POST', body: JSON.stringify(todo.slice(0, 100)), headers: { 'Content-Type': 'application/json' } },
        8000,
      );
      const arr = (await res.json()) as Array<{ status: string; lat?: number; lon?: number; country?: string; city?: string; query: string }>;
      for (const r of arr) {
        if (r.status === 'success' && typeof r.lat === 'number' && typeof r.lon === 'number') {
          ipGeoCache.set(r.query, { lat: r.lat, lng: r.lon, label: [r.city, r.country].filter(Boolean).join(', '), precision: 'city' });
        }
      }
    } catch {
      /* fall through to TLD mapping */
    }
    for (const h of todo) {
      if (ipGeoCache.has(h)) continue;
      const c = countryFromHost(h);
      // Only cache TLD guesses briefly-ish by storing them; IP lookups may succeed next sweep.
      ipGeoCache.set(h, c ? { lat: c.lat, lng: c.lng, label: `${c.name} (ccTLD)`, precision: 'country' } : null);
    }
    if (ipGeoCache.size > 4000) ipGeoCache.clear();
  }
  return new Map(hosts.map((h) => [h, ipGeoCache.get(h) ?? null]));
}

async function loadUrlhaus(): Promise<IntelEvent[]> {
  const key = process.env.URLHAUS_AUTH_KEY?.trim();
  const headers: Record<string, string> = {};
  if (key) headers['Auth-Key'] = key;
  let json: { query_status?: string; urls?: UrlhausEntry[] };
  try {
    json = await fetchJson(URLHAUS_URL, { headers }, 10_000);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/HTTP 401|HTTP 403/.test(msg) && !key) throw new Error('URLhaus requires a free Auth-Key (set URLHAUS_AUTH_KEY)');
    throw e;
  }
  if (json.query_status && json.query_status !== 'ok') throw new Error(`URLhaus: ${json.query_status}`);
  const urls = json.urls ?? [];
  const geo = await geolocateHosts(urls.map((u) => u.host));
  const out: IntelEvent[] = [];
  for (const u of urls) {
    const hit = geo.get(u.host);
    if (!hit) continue;
    const [dx, dy] = jitter(u.id, hit.precision === 'country' ? 1.5 : 0.08);
    const d = new Date(u.date_added.replace(' UTC', 'Z').replace(' ', 'T'));
    const tags = (u.tags ?? []).join(', ');
    out.push({
      id: `urlhaus-${u.id}`,
      title: `${u.threat.replace(/_/g, ' ')} host · ${u.host}`,
      category: 'CYBER',
      severity: u.url_status === 'online' ? 7 : 5,
      lat: hit.lat + dy,
      lng: hit.lng + dx,
      timestamp: isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(),
      source: 'abuse.ch URLhaus',
      url: u.urlhaus_reference,
      summary: `Malware distribution URL (${u.url_status}). Tags: ${tags || 'none'}. Hosting geolocated to ${hit.label}. URL defanged: ${u.url.replace(/^http/i, 'hxxp').replace(/\./g, '[.]')}`,
      geoPrecision: hit.precision,
    });
  }
  return out;
}

/* ---------------- News-derived geolocated events ---------------- */

async function newsEvents(): Promise<{ events: IntelEvent[]; ok: boolean }> {
  const news = await getNews();
  const cutoff = Date.now() - 24 * 3600_000;
  const events: IntelEvent[] = [];
  for (const n of news.items) {
    if (new Date(n.publishedAt).getTime() < cutoff) continue;
    const text = `${n.title} ${n.summary}`;
    // The AU cyber search feed only returns Australian stories, so a headline that
    // names just a company ("Medibank hack: Russian man sanctioned") still belongs in Australia.
    let place = geocodeStory(n.title, n.summary);
    if (AU_ONLY_FEEDS.has(n.source)) {
      // These feeds only carry Australian stories: keep an Australian city if one is named, else Australia.
      const auCity = findCity(text);
      place = auCity?.iso2 === 'AU' ? auCity : /australia|aussie/i.test(text) ? COUNTRY_BY_ISO.AU : place ?? COUNTRY_BY_ISO.AU;
    }
    if (!place) continue;
    // Cities: a ~2 km spread so stacked stories stay visible but sit on the city.
    // Countries: wider spread, and the pin is labelled country-level in its summary.
    const [dx, dy] = jitter(n.id, place.precision === 'country' ? 1.4 : 0.02);
    const cyberFeed = AU_ONLY_FEEDS.has(n.source) || (!!n.kind && n.kind !== 'general');
    const guess = classifyEvent(text);
    events.push({
      id: `news-${n.id}`,
      title: n.title,
      // Stories from cyber-specific feeds stay on the cyber layer whatever else they mention.
      // ...unless nothing in the story is cyber and it is about infrastructure (e.g. a bank
      // app outage with no attack reported), which belongs on the AI & INFRA layer.
      category: cyberFeed && guess !== 'AI_INFRA' ? 'CYBER' : guess,
      severity: scoreSeverity(text),
      lat: place.lat + dy,
      lng: place.lng + dx,
      timestamp: n.publishedAt,
      source: `News · ${n.source}`,
      url: n.link,
      summary: `${n.summary || n.title} — Geocoded from headline text to ${place.name} (${place.precision}-level).`,
      geoPrecision: place.precision,
    });
  }
  return { events, ok: news.sources.some((s) => s.status !== 'DOWN') };
}

/* ---------------- Aggregate ---------------- */

export async function getEvents(): Promise<EventsResponse> {
  // URLhaus is optional: without a free Auth-Key it is switched off and not listed.
  const urlhausOn = !!process.env.URLHAUS_AUTH_KEY?.trim();
  const off = { status: 'DOWN' as const, data: null, fetchedAt: null };
  const [gdeltLive, kev, urlhaus, news] = await Promise.all([
    cached('ev:gdelt', 5 * 60_000, loadGdeltEvents, 60_000),
    cached('ev:kev', 30 * 60_000, loadKev, 120_000),
    urlhausOn ? cached('ev:urlhaus', 5 * 60_000, loadUrlhaus, 120_000) : off,
    newsEvents().catch(() => ({ events: [] as IntelEvent[], ok: false })),
  ]);
  // GDELT sometimes 404s for a while. Keep showing the carried 24h events, marked CACHED.
  const held = gdeltLive.data ? [] : carriedGdelt();
  const gdelt = held.length ? { ...gdeltLive, status: 'CACHED' as const, data: held, fetchedAt: Date.now() } : gdeltLive;

  const mk = (name: string, r: { status: SourceStatus['status']; data: IntelEvent[] | null; fetchedAt: number | null; error?: string }): SourceStatus => ({
    name,
    status: r.status,
    count: r.data?.length ?? 0,
    updatedAt: r.fetchedAt ? new Date(r.fetchedAt).toISOString() : null,
    error: r.error,
  });

  const sources: SourceStatus[] = [
    mk('GDELT 2.0 Events', gdelt),
    mk('CISA KEV', kev),
    ...(urlhausOn ? [mk('abuse.ch URLhaus', urlhaus)] : []),
    { name: 'News geocoder', status: news.ok ? 'LIVE' : 'DOWN', count: news.events.length, updatedAt: new Date().toISOString() },
  ];

  const byId = new Map<string, IntelEvent>();
  for (const e of [...(gdelt.data ?? []), ...(kev.data ?? []), ...(urlhaus.data ?? []), ...news.events]) {
    if (e.lat < -85 || e.lat > 85 || e.lng < -180 || e.lng > 180) continue;
    byId.set(e.id, e);
  }
  const events = [...byId.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 600);
  return { events, sources, fetchedAt: new Date().toISOString() };
}

