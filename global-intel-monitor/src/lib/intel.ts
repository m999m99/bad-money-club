/**
 * Cyber incident intelligence layer.
 *
 * Turns raw cyber headlines, ransomware leak-site claims and breach-dataset
 * notices into one record per incident:
 *  - clusters reports of the same incident across sources (entity + wording overlap)
 *  - keeps first-published, first-detected and first-confirmed times separately
 *  - grades each incident: CONFIRMED / REPORTED / CLAIMED / UNVERIFIED
 *  - flags conflicting figures, scores priority (Australia, finance, government,
 *    critical infrastructure, scale) and drafts publication copy from facts only.
 *
 * Everything here is heuristic text analysis. Organisation, sector and country are
 * auto-extracted and can be wrong; the tier says how a claim is sourced, not that
 * it is true. Copy is a draft for a human editor, never auto-published.
 */
import { cached, fetchJson } from './cache';
import { stableId } from './classify';
import { COUNTRY_BY_ISO, geocodeText } from './geo';
import { FUTURE_DROP_MS } from './news';
import type { NewsItem, SourceKind } from './types';

/* ---------------- Types ---------------- */

export type Tier = 'CONFIRMED' | 'REPORTED' | 'CLAIMED' | 'UNVERIFIED';
export type ReportKind = SourceKind | 'leaksite' | 'breachdb';

export interface IncidentReport {
  source: string;
  kind: ReportKind;
  title: string;
  link: string;
  publishedAt: string;
  /** When this monitor first saw the report. */
  detectedAt: string;
  /** Lead text from the source, verbatim (may be empty). */
  summary: string;
}

export interface Incident {
  id: string;
  headline: string;
  organisation: string | null;
  country: string | null;
  sector: string | null;
  type: string;
  tier: Tier;
  tierReason: string;
  confirmedBy: string | null;
  firstPublishedAt: string;
  firstDetectedAt: string;
  confirmedAt: string | null;
  /** Last time a new source or a tier upgrade was added. */
  updatedAt: string;
  originalSource: string;
  reports: IncidentReport[];
  figures: string[];
  /** Figures stated in the confirming source itself (official/confirmation report), if any. */
  confirmedFigures: string[];
  conflicts: string[];
  priority: number;
  priorityReasons: string[];
  /** Set when the incident crossed the alert threshold (or upgraded tier) in this run. */
  alert: 'NEW' | 'UPGRADED' | null;
  /** Publication draft, attached to higher-priority incidents only. */
  draft?: Draft;
}

export interface IntelSourceHealth {
  name: string;
  kind: ReportKind;
  /** Rolling run history, newest last: 1 = fetched OK, 0 = failed. */
  okRuns: number[];
  /** Rolling detection lags (minutes) for newly seen, recently published items. */
  lagsMin: number[];
}

export interface IntelState {
  incidents: Incident[];
  /** report key -> first detected ISO time, for latency and new-vs-recycled tracking. */
  seen: Record<string, string>;
  health: Record<string, IntelSourceHealth>;
  alerted: Record<string, Tier>;
}

export interface IntelResponse {
  incidents: Incident[];
  health: (IntelSourceHealth & { uptimePct: number | null; medianLagMin: number | null; p90LagMin: number | null })[];
  pipeline: { collectMs: number; reportsIn: number; newReports: number; incidents: number; alerts: number };
  method: string;
  fetchedAt: string;
}

/* ---------------- Carried state ---------------- */

const g = globalThis as unknown as { __gimIntel?: IntelState };
const emptyState = (): IntelState => ({ incidents: [], seen: {}, health: {}, alerted: {} });

export function seedIntel(prev: Partial<IntelState> | undefined) {
  if (!prev) return;
  g.__gimIntel = {
    incidents: Array.isArray(prev.incidents) ? prev.incidents : [],
    seen: prev.seen && typeof prev.seen === 'object' ? prev.seen : {},
    health: prev.health && typeof prev.health === 'object' ? prev.health : {},
    alerted: prev.alerted && typeof prev.alerted === 'object' ? prev.alerted : {},
  };
}

export function intelState(): IntelState {
  return (g.__gimIntel ??= emptyState());
}

/* ---------------- Extra sources: claims and breach datasets ---------------- */

interface RwVictim {
  victim?: string;
  group?: string;
  country?: string;
  activity?: string;
  attackdate?: string;
  discovered?: string;
  domain?: string;
  description?: string;
}

/** ransomware.live: victims posted on ransomware leak sites. These are threat-actor CLAIMS. */
async function loadLeakClaims(): Promise<IncidentReport[]> {
  const rows = await fetchJson<RwVictim[]>('https://api.ransomware.live/v2/recentvictims', {}, 15_000);
  if (!Array.isArray(rows)) throw new Error('ransomware.live returned no list');
  const now = new Date().toISOString();
  return rows
    .filter((r) => r.victim && (r.discovered || r.attackdate))
    .slice(0, 100)
    .map((r) => {
      const when = new Date(r.discovered || r.attackdate || now);
      const country = (r.country ?? '').toUpperCase();
      return {
        source: 'ransomware.live',
        kind: 'leaksite' as const,
        title: `${r.group ?? 'Unknown group'} claims attack on ${r.victim}${country ? ` (${country})` : ''}`,
        link: `https://www.ransomware.live/search?q=${encodeURIComponent(r.victim ?? '')}`,
        publishedAt: isNaN(when.getTime()) ? now : when.toISOString(),
        detectedAt: now,
        summary: [r.activity && r.activity !== 'Not Found' ? `Sector: ${r.activity}.` : '', country ? `Country: ${country}.` : '', r.domain ? `Domain: ${r.domain}.` : '']
          .filter(Boolean)
          .join(' '),
      };
    });
}

interface HibpBreach {
  Name?: string;
  Title?: string;
  Domain?: string;
  BreachDate?: string;
  AddedDate?: string;
  PwnCount?: number;
  IsVerified?: boolean;
  IsFabricated?: boolean;
}

/** Have I Been Pwned: breach datasets as they are loaded (verified by HIBP unless flagged). */
async function loadHibpLatest(): Promise<IncidentReport[]> {
  const b = await fetchJson<HibpBreach>('https://haveibeenpwned.com/api/v3/latestbreach', {}, 15_000);
  if (!b?.Name || !b.AddedDate) return [];
  const n = typeof b.PwnCount === 'number' ? b.PwnCount.toLocaleString('en-US') : 'an unknown number of';
  return [
    {
      source: 'Have I Been Pwned',
      kind: 'breachdb',
      title: `${b.Title ?? b.Name} data breach: ${n} accounts added to Have I Been Pwned`,
      link: `https://haveibeenpwned.com/PwnedWebsites#${encodeURIComponent(b.Name)}`,
      publishedAt: new Date(b.AddedDate).toISOString(),
      detectedAt: new Date().toISOString(),
      summary: `Breach date ${b.BreachDate ?? 'unknown'}. ${b.IsVerified ? 'Verified by HIBP.' : 'Not verified by HIBP.'}${b.IsFabricated ? ' Flagged as likely fabricated.' : ''} ${n} accounts.`,
    },
  ];
}

/* ---------------- Text analysis ---------------- */

const INCIDENT = /\b(incident\w*|breach\w*|ransomware|cyber ?-?attack\w*|attack(ed|s)?|hack\w*|compromis\w*|intrusion|exposed|exposure|leak\w*|stolen|theft|extort\w*|outage|disrupt\w*|exploit\w*|wiper|ddos|espionage|infiltrat\w*|data of|claims attack|zero-day|vulnerabilit\w*|advisory|alert)\b/i;
const NOT_INCIDENT = /\b(how to|webinar|podcast|review:|best \w+ for|deal:|sponsored|guide to|explained|week in|recap|newsletter|funding round|raises \$|acquires|appoints|hires)\b/i;
const HEDGE = /\b(reportedly|allegedly|alleged|unconfirmed|rumou?r\w*|possible|possibly|may have|might have|suspected|investigating claims)\b/i;
const CLAIM = /\b(claims?|claimed|leak site|threat actor says|hackers say|gang says)\b/i;
const CONFIRM = /\b(confirm(s|ed)?|discloses?|disclosed|notif(y|ies|ied)|statement|acknowledg\w*|admits?|SEC filing|8-K)\b/i;

const AU = /\b(australia\w*|aussie|nsw|victoria|queensland|tasmania|canberra|sydney|melbourne|brisbane|perth|adelaide|hobart|darwin|asx|acsc|asd|oaic|medibank|optus|telstra|qantas|latitude|woolworths|coles|anz|nab|westpac|commonwealth bank|cba|macquarie)\b/i;
// Australian search feeds also return global stories (e.g. Ryanair), so a story counts as
// Australian by source alone only when every report came from an Australian source.
const AU_SOURCE = /\bAU\b|Australia|ACSC/;
const COUNTRY_WORDS: [RegExp, string][] = [
  [AU, 'Australia'],
  [/\b(united states|u\.s\.|us government|american|fbi|cisa|pentagon|new york|california|texas)\b/i, 'United States'],
  [/\b(united kingdom|u\.k\.|uk|britain|british|england|scotland|wales|ncsc|london|nhs)\b/i, 'United Kingdom'],
  [/\b(new zealand|nz|kiwi)\b/i, 'New Zealand'],
  [/\b(canada|canadian)\b/i, 'Canada'],
  [/\b(germany|german)\b/i, 'Germany'],
  [/\b(france|french)\b/i, 'France'],
  [/\b(japan|japanese)\b/i, 'Japan'],
  [/\b(india|indian)\b/i, 'India'],
  [/\b(singapore)\b/i, 'Singapore'],
  [/\b(ukraine|ukrainian)\b/i, 'Ukraine'],
  [/\b(russia|russian)\b/i, 'Russia'],
  [/\b(china|chinese)\b/i, 'China'],
  [/\b(israel|israeli)\b/i, 'Israel'],
  [/\b(czech\w*)\b/i, 'Czech Republic'],
  [/\b(netherlands|dutch)\b/i, 'Netherlands'],
  [/\b(switzerland|swiss)\b/i, 'Switzerland'],
  [/\b(spain|spanish)\b/i, 'Spain'],
  [/\b(italy|italian)\b/i, 'Italy'],
  [/\b(poland|polish)\b/i, 'Poland'],
  [/\b(ireland|irish)\b/i, 'Ireland'],
  [/\b(taiwan\w*)\b/i, 'Taiwan'],
  [/\b(south korea\w*|korean)\b/i, 'South Korea'],
  [/\b(brazil\w*)\b/i, 'Brazil'],
  [/\b(iran|iranian)\b/i, 'Iran'],
  [/\b(european union|eu|europe)\b/i, 'European Union'],
];
const ISO_NAME: Record<string, string> = { AU: 'Australia', US: 'United States', GB: 'United Kingdom', UK: 'United Kingdom', NZ: 'New Zealand', CA: 'Canada', DE: 'Germany', FR: 'France', JP: 'Japan', IN: 'India', SG: 'Singapore', IT: 'Italy', ES: 'Spain', BR: 'Brazil', AE: 'United Arab Emirates', NL: 'Netherlands', MX: 'Mexico' };

const SECTORS: [RegExp, string][] = [
  [/\b(bank\w*|financ\w*|credit union|insur\w*|super ?fund|superannuation|payment\w*|fintech|crypto exchange|brokerage|asx)\b/i, 'Finance'],
  [/\b(defen[cs]e|military|army|navy|air force|pentagon|asd)\b/i, 'Defence'],
  [/\b(government|ministry|department|council|agency|parliament|federal|state-run|municipal|city of|public sector)\b/i, 'Government'],
  [/\b(energy|power|electricity|grid|utility|utilities|oil|gas|pipeline|nuclear|water)\b/i, 'Energy & utilities'],
  [/\b(telecom\w*|telco|carrier|mobile network|broadband|isp|optus|telstra|vodafone)\b/i, 'Telecommunications'],
  [/\b(hospital\w*|health\w*|medical|clinic|pharma\w*|patient\w*|medibank)\b/i, 'Healthcare'],
  [/\b(cloud|saas|aws|azure|microsoft 365|google cloud|data ?cent(er|re))\b/i, 'Cloud & IT'],
  [/\b(airlines?|airports?|port|shipping|rail|logistics|transport)\b/i, 'Transport'],
  [/\b(university|school|education|college)\b/i, 'Education'],
  [/\b(retail\w*|supermarkets?|stores?|e-?commerce)\b/i, 'Retail'],
];
// Well-known names whose sector the wording around them tends to get wrong.
const ORG_SECTORS: [RegExp, string][] = [
  [/^(woolworths|coles|aldi|kmart|bunnings|target|big w|guitar center)\b/i, 'Retail'],
  [/^(usps|australia post|royal mail|ryanair|jet2|qantas|virgin australia)\b/i, 'Transport'],
  [/^(origin energy|agl|energyaustralia)\b/i, 'Energy & utilities'],
  [/^(quest diagnostics|medibank)\b/i, 'Healthcare'],
  [/^(optus|telstra|vodafone)\b/i, 'Telecommunications'],
];
// Phrases that say what was stolen or which supplier was hit, not what the victim does:
// "payment card data", "financial information", "at payment provider".
const SECTOR_NOISE =
  /\b(payment|bank(ing)?|financial|(health )?insurance|credit) (cards?|data|info(rmation)?|details|records|accounts?( numbers?)?)\b|\b(at|via|through|by) (its |an? |the )?(third-party )?payment(s)?( service| services)? (provider|processor)\b/gi;

/**
 * Sector of the victim. The organisation's own name decides if it can; otherwise each
 * report's headline votes once per sector, and summaries only count when no headline helps.
 * (Matching all text at once let one stray "payment" or "bank" tag any story as Finance.)
 */
export function sectorOf(organisation: string | null, reports: Pick<IncidentReport, 'title' | 'summary'>[]): string | null {
  if (organisation) {
    const own = [...ORG_SECTORS, ...SECTORS].find(([re]) => re.test(organisation));
    if (own) return own[1];
  }
  const vote = (texts: string[]) => {
    const clean = texts.map((t) => t.replace(SECTOR_NOISE, ' '));
    let best: string | null = null;
    let top = 0;
    for (const [re, name] of SECTORS) {
      const n = clean.filter((t) => re.test(t)).length;
      if (n > top) [best, top] = [name, n];
    }
    return best;
  };
  return vote(reports.map((r) => r.title)) ?? vote(reports.map((r) => r.summary));
}

const CRITICAL_SECTORS = new Set(['Finance', 'Defence', 'Government', 'Energy & utilities', 'Telecommunications', 'Healthcare']);

const TYPES: [RegExp, string][] = [
  [/\bransomware\b/i, 'Ransomware'],
  [/\b(supply[- ]chain|dependency|npm package|pypi|malicious package)\b/i, 'Supply-chain compromise'],
  [/\b(state-sponsored|nation-state|apt\d*|espionage|chinese hackers|russian hackers|iranian hackers|north korean)\b/i, 'Nation-state operation'],
  [/\b(actively exploited|exploited in the wild|zero-day|known exploited|kev)\b/i, 'Exploited vulnerability'],
  [/\b(ddos|denial[- ]of[- ]service)\b/i, 'DDoS'],
  [/\b(outage|disruption|offline|down)\b/i, 'Outage / disruption'],
  [/\b(breach|leak\w*|exposed|exposure|stolen data|data of|records)\b/i, 'Data breach'],
  [/\b(advisory|vulnerabilit\w*|cve-\d{4}-\d+)\b/i, 'Vulnerability advisory'],
];

const GENERIC = new Set(
  ('The A An In On At For From By With As Of To And Or New Major Massive Huge Big Cyber Cyberattack Attack Attacks Data Breach Ransomware Hackers Hacker Hack Hacked ' +
    'Report Reports Exclusive Breaking Update Updates Alert Advisory Security Researchers Police Officials Government Australian Australia American British Chinese Russian Iranian ' +
    'Thousands Millions Customers Users Company Firm Group Gang Claims Says Said After Over Amid Following Why How What Who When Live Watch Video Here This That ' +
    'CISA NCSC CERT-EU ACSC FBI Microsoft Google Apple Week Today Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December ' +
    'Known Exploited Vulnerability Vulnerabilities Catalog Adds Critical Multiple Products Active Exploitation Warning Joint Statement Guidance ' +
    'Aus One Two Three Nothing Why Big Personal Mining Wave Supermarkets Customers Passengers Patients Several Some Another Top Inside Exclusive: Urgent ' +
    'Cyberattacks Cybersecurity Hacking Outage Outages Scam Scams Was Is Are Were Do Does Did Can Could Should Will Has Have Criminal Criminals Global Australians Americans Britons Regulators Experts Authorities ' +
    'City Town County Links Threat Threats PM Premier Minister Albanese Conversations Interview Podcast Opinion Analysis Explainer ' +
    'Czech Czechia German Dutch Swiss Spanish Italian Polish Irish Israeli Taiwanese Korean Brazilian Canadian Indian Japanese European').split(/\s+/),
);
// Verbs that end an organisation name in a headline ("GitHub Confirms ..." -> "GitHub").
const NAME_STOP = new Set(
  'Confirms Confirmed Says Said Hit Hits Suffers Suffered Reports Reported Discloses Disclosed Warns Warned Targets Targeted Target Pulls Pulled Probes Investigates Hacked Breached Shuts Takes Faces Fined Sued Denies Admits Notifies Urges Launches Restores Rescinds Issues Releases Reveals Reports Warns'.split(' '),
);

const AU_STATE: Record<string, string> = Object.fromEntries(
  ([['Tasmanian', 'tas tasmania tasmanian'], ['Queensland', 'qld queensland'], ['NSW', 'nsw'], ['Victorian', 'vic victoria victorian'],
    ['South Australian', 'sa'], ['WA', 'wa'], ['NT', 'nt'], ['ACT', 'act']] as const)
    .flatMap(([k, v]) => v.split(' ').map((a) => [a, k] as const)),
);
// Common short names, so reports using either form merge into one incident.
const ORG_ALIAS: Record<string, string> = { commbank: 'Commonwealth Bank', cba: 'Commonwealth Bank', nab: 'National Australia Bank', anz: 'ANZ', 'westpac group': 'Westpac' };

/** Best-effort organisation name: the leading run of capitalised words that isn't generic. */
// Names the capitalised-word heuristic gets wrong ("Australia" is a generic word, so
// "National Australia Bank" would come out as "National").
const KNOWN_ORGS: [RegExp, string][] = [
  [/\bnational australia bank\b/i, 'National Australia Bank'],
  [/\bregional australia bank\b/i, 'Regional Australia Bank'],
  [/\bbank of queensland\b/i, 'Bank of Queensland'],
  [/\b(commonwealth bank|commbank)\b/i, 'Commonwealth Bank'],
  [/\borigin energy\b|\b1bill\b|\benergy giant origin\b/i, 'Origin Energy'],
  [/\baustralia post\b/i, 'Australia Post'],
  [/\baustralian (taxation office|tax office)\b/i, 'Australian Taxation Office'],
];

const SECTOR_PLURALS = new Set(
  ('Groups Banks Lenders Retailers Businesses Companies Firms Agencies Departments Hospitals Clinics Insurers Telcos Telecoms Councils Schools Universities ' +
    'Organisations Organizations Gangs Nations Governments States Ministers Officials Providers Vendors Suppliers Utilities Airlines Airports Ports Exchanges Brokers Platforms Apps Sites Websites').split(/\s+/),
);
const PLACE_ONLY = new Set(
  ('singapore malaysia indonesia thailand vietnam philippines india pakistan china japan korea taiwan hongkong russia ukraine iran israel europe asia africa ' +
    'america canada mexico brazil argentina chile uk britain england scotland wales ireland france germany italy spain portugal netherlands belgium switzerland austria ' +
    'poland czechia sweden norway denmark finland nz zealand australia us usa').split(/\s+/),
);

export function extractOrg(title: string): string | null {
  const m = title.match(/claims attack on (.+?)(?: \([A-Z]{2}\))?$/);
  if (m) return m[1].trim();
  const known = KNOWN_ORGS.find(([re]) => re.test(title));
  if (known) return known[1];
  const words = title.replace(/[‘“”"]/g, '').split(/\s+/);
  let best: string[] = [];
  let cur: string[] = [];
  // Headlines lead with their subject, so take the first qualifying run of capitalised words.
  const flush = () => {
    if (cur.length && best.length === 0 && cur.join(' ').length >= 3) best = cur;
    cur = [];
  };
  for (const raw of words) {
    const w = raw.replace(/[’]/g, "'").replace(/[^\p{L}\p{N}&.'-]/gu, '').replace(/'s$/, '').replace(/[.']+$/, '');
    if (NAME_STOP.has(w)) {
      flush();
      continue;
    }
    // Bare figures ("8.5M") and descriptive compounds ("AI-powered", "Russia-linked") are never an organisation.
    if (w && /^[\p{Lu}0-9]/u.test(w) && !GENERIC.has(w) && w.length > 1 && !/^\d[\d.,]*[kmbKMB]?$/.test(w) && !/-(powered|linked|backed|based|led|related|driven|style)$/i.test(w)) cur.push(w);
    else flush();
    if (/[,:;?!]$/.test(raw)) flush();
  }
  flush();
  const name = best.join(' ').trim();
  if (name.length < 3) return null;
  // A lone sector plural ("Banks", "Groups") or a bare country/region is a topic, not an organisation.
  if (!name.includes(' ') && (SECTOR_PLURALS.has(name) || PLACE_ONLY.has(name.toLowerCase()))) return null;
  // "Tas government", "Tasmanian government" and "Tasmania's government" are one organisation.
  const state = AU_STATE[name.toLowerCase()];
  if (state && /\b(gov\w*|department|agency|health|police)\b/i.test(title)) return `${state} Government`;
  return ORG_ALIAS[name.toLowerCase()] ?? name;
}

const normOrg = (s: string) => s.toLowerCase().replace(/\b(inc|ltd|limited|pty|corp|corporation|group|plc|llc|co)\b\.?/g, '').replace(/[^a-z0-9]/g, '');

const STOP = new Set('the a an and or of to in on at for from by with as is are was were be its it this that after over amid says said new data cyber attack attacks breach hackers hacked ransomware report reports claims claimed million thousand customers users'.split(' '));
const tokens = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)));
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
};

const FIGURE = /(\d[\d,.]*\s*(?:million|m|billion|bn|thousand|k)?)\s+(records|customers|people|users|accounts|patients|members|individuals|clients|employees)/gi;
function figuresOf(text: string): { label: string; value: number; unit: string }[] {
  const out: { label: string; value: number; unit: string }[] = [];
  for (const m of text.matchAll(FIGURE)) {
    const raw = m[1].toLowerCase().replace(/,/g, '').trim();
    let v = parseFloat(raw);
    if (!isFinite(v)) continue;
    if (/billion|bn/.test(raw)) v *= 1e9;
    else if (/million|\bm\b|m$/.test(raw)) v *= 1e6;
    else if (/thousand|k$/.test(raw)) v *= 1e3;
    out.push({ label: `${m[1].trim()} ${m[2].toLowerCase()}`, value: v, unit: m[2].toLowerCase() });
  }
  return out;
}

const KIND_RANK: Record<ReportKind, number> = { official: 5, breachdb: 4, wire: 3, specialist: 3, general: 2, aggregator: 1, leaksite: 0 };

/* ---------------- Engine ---------------- */

export interface IntelInput {
  news: NewsItem[];
  newsSources: { name: string; status: string }[];
}

function reportsFromNews(items: NewsItem[], now: string): IncidentReport[] {
  const out: IncidentReport[] = [];
  for (const n of items) {
    const kind = n.kind ?? 'general';
    const text = `${n.title} ${n.summary}`;
    if (NOT_INCIDENT.test(n.title)) continue;
    // General outlets only count when the story is plainly a cyber incident.
    if (kind === 'general' && !(n.category === 'CYBER_AI' && /\b(cyber|ransomware|hack\w*|data breach|breach)\b/i.test(text))) continue;
    if (!INCIDENT.test(text)) continue;
    out.push({ source: n.source, kind, title: n.title, link: n.link, publishedAt: n.publishedAt, detectedAt: now, summary: n.summary });
  }
  return out;
}

const reportKey = (r: Pick<IncidentReport, 'source' | 'link'>) => stableId(r.source, r.link);

/** Country named in a headline, from the full country table (hotspots such as "Red Sea" don't count). */
const countryIn = (text: string) => {
  const p = geocodeText(text);
  if (!p) return null;
  // A named city counts as its country ("...hospital in London" -> United Kingdom).
  if (p.precision === 'city') return p.iso2 ? COUNTRY_BY_ISO[p.iso2]?.name ?? null : null;
  return p.name;
};

/** Cluster key evidence for one report. */
function sig(r: IncidentReport) {
  const org = extractOrg(r.title);
  return { org: org ? normOrg(org) : '', orgName: org, tok: tokens(r.title), t: Date.parse(r.publishedAt) };
}

const WINDOW_MS = 7 * 24 * 3600e3;
const KEEP_MS = 14 * 24 * 3600e3;

export const ALERT_THRESHOLD = 60;

function assess(reports: IncidentReport[], prev: Incident | undefined, nowIso: string): Omit<Incident, 'alert'> {
  const sorted = [...reports].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const first = sorted[0];
  const best = [...reports].sort((a, b) => KIND_RANK[b.kind] - KIND_RANK[a.kind] || a.publishedAt.localeCompare(b.publishedAt))[0];
  const all = reports.map((r) => `${r.title} ${r.summary}`).join(' \n ');
  const titles = reports.map((r) => r.title).join(' \n ');

  // Organisation: most common extracted name across reports.
  const orgCount = new Map<string, { name: string; n: number }>();
  for (const r of reports) {
    const o = extractOrg(r.title);
    if (!o) continue;
    const k = normOrg(o);
    const e = orgCount.get(k) ?? { name: o, n: 0 };
    e.n++;
    orgCount.set(k, e);
  }
  const organisation = [...orgCount.values()].sort((a, b) => b.n - a.n || a.name.length - b.name.length)[0]?.name ?? null;

  const leakIso = reports.find((r) => r.kind === 'leaksite')?.title.match(/\(([A-Z]{2})\)$/)?.[1];
  // Search-feed (aggregator) copies are often round-ups ("Cyberattacks hit Czech, UK, Australia"),
  // so when an outlet that reported the story itself exists, its wording decides the country.
  const primary = reports.filter((r) => r.kind !== 'aggregator');
  const placeText = primary.length ? primary.map((r) => `${r.title} ${r.summary}`).join(' \n ') : all;
  const country =
    (leakIso && ISO_NAME[leakIso]) ||
    COUNTRY_WORDS.find(([re]) => re.test(placeText))?.[1] ||
    // Countries missing from the list above (Portugal...), before assuming an Australian feed means Australia.
    countryIn(titles) ||
    (reports.every((r) => AU_SOURCE.test(r.source)) ? 'Australia' : null);
  const sector = sectorOf(organisation, reports);
  const type = TYPES.find(([re]) => re.test(all))?.[1] ?? 'Cyber incident';

  // Verification tier: how the incident is sourced.
  const official = sorted.find((r) => r.kind === 'official');
  const hibp = sorted.find((r) => r.kind === 'breachdb' && /Verified by HIBP/.test(r.summary));
  const confirmRep = sorted.find((r) => r.kind !== 'leaksite' && r.kind !== 'aggregator' && CONFIRM.test(r.title) && !HEDGE.test(r.title));
  const credible = reports.filter((r) => r.kind === 'specialist' || r.kind === 'wire' || r.kind === 'official' || r.kind === 'breachdb');
  const nonClaim = reports.filter((r) => r.kind !== 'leaksite' && !CLAIM.test(r.title));
  let tier: Tier;
  let tierReason: string;
  let confirmedBy: string | null = null;
  let confirmedAt: string | null = null;
  if (official) {
    tier = 'CONFIRMED';
    confirmedBy = official.source;
    confirmedAt = official.publishedAt;
    tierReason = `Published by an official agency (${official.source}).`;
  } else if (confirmRep) {
    tier = 'CONFIRMED';
    confirmedBy = `${confirmRep.source} (reports organisation confirmation)`;
    confirmedAt = confirmRep.publishedAt;
    tierReason = `${confirmRep.source} headline reports a confirmation or disclosure by the organisation.`;
  } else if (hibp) {
    tier = 'CONFIRMED';
    confirmedBy = 'Have I Been Pwned (verified dataset)';
    confirmedAt = hibp.publishedAt;
    tierReason = 'Breach dataset verified and loaded by Have I Been Pwned.';
  } else if (nonClaim.length === 0) {
    tier = 'CLAIMED';
    tierReason = reports.some((r) => r.kind === 'leaksite') ? 'Listed on a ransomware leak site; not independently confirmed.' : 'Reports describe a threat-actor claim only.';
  } else if (credible.length && !reports.every((r) => HEDGE.test(r.title))) {
    tier = 'REPORTED';
    tierReason = `Reported by ${credible.length} credible outlet${credible.length > 1 ? 's' : ''}; no official confirmation found yet.`;
  } else {
    tier = 'UNVERIFIED';
    tierReason = 'Only search-aggregated or hedged reports ("reportedly", "allegedly").';
  }

  // Figures and conflicts (only between figures with the same unit).
  const figs = figuresOf(all);
  const figures = [...new Set(figs.map((f) => f.label))].slice(0, 6);
  const confSrc = official ?? confirmRep ?? hibp;
  const confirmedFigures = confSrc ? [...new Set(figuresOf(`${confSrc.title} ${confSrc.summary}`).map((f) => f.label))] : [];
  const conflicts: string[] = [];
  const byUnit = new Map<string, number[]>();
  for (const f of figs) byUnit.set(f.unit, [...(byUnit.get(f.unit) ?? []), f.value]);
  for (const [unit, vals] of byUnit) {
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    if (lo > 0 && hi / lo > 1.25) conflicts.push(`Reported ${unit} differ: ${figs.filter((f) => f.unit === unit).map((f) => f.label).filter((v, i, a) => a.indexOf(v) === i).join(' vs ')}`);
  }
  if (tier !== 'CLAIMED' && reports.some((r) => r.kind === 'leaksite') && reports.some((r) => /\b(den(y|ies|ied)|no evidence)\b/i.test(r.title))) {
    conflicts.push('Organisation denial reported against a leak-site claim.');
  }

  // Priority.
  const maxFig = Math.max(0, ...figs.filter((f) => ['records', 'customers', 'people', 'users', 'accounts', 'patients', 'members', 'individuals', 'clients'].includes(f.unit)).map((f) => f.value));
  const sources = new Set(reports.map((r) => r.source));
  const reasons: string[] = [];
  let p = { CONFIRMED: 30, REPORTED: 20, CLAIMED: 10, UNVERIFIED: 5 }[tier];
  reasons.push(`${tier.toLowerCase()} (+${p})`);
  if (country === 'Australia') { p += 25; reasons.push('Australian (+25)'); }
  if (sector && CRITICAL_SECTORS.has(sector)) { p += 15; reasons.push(`${sector} (+15)`); }
  if (maxFig >= 1e6) { p += 15; reasons.push('≥1M people/records (+15)'); }
  else if (maxFig >= 1e5) { p += 8; reasons.push('≥100k people/records (+8)'); }
  if (type === 'Nation-state operation' || type === 'Supply-chain compromise') { p += 10; reasons.push(`${type} (+10)`); }
  if (type === 'Exploited vulnerability' && official) { p += 10; reasons.push('officially confirmed exploitation (+10)'); }
  if (sources.size >= 3) { p += 10; reasons.push(`${sources.size} independent sources (+10)`); }
  else if (sources.size === 2) { p += 5; reasons.push('2 sources (+5)'); }
  // Routine advisories and leak-site postings shouldn't swamp the list.
  if (type === 'Vulnerability advisory') { p -= 15; reasons.push('routine advisory (−15)'); }
  if (tier === 'CLAIMED' && country !== 'Australia' && !(sector && CRITICAL_SECTORS.has(sector))) { p -= 5; reasons.push('minor leak-site claim (−5)'); }
  const priority = Math.max(0, Math.min(100, p));

  const firstDetectedAt = sorted.map((r) => r.detectedAt).sort()[0];
  const grew = !prev || prev.reports.length !== reports.length || prev.tier !== tier;
  return {
    id: prev?.id ?? `inc-${stableId(reportKey(first))}`,
    headline: best.title,
    organisation,
    country,
    sector,
    type,
    tier,
    tierReason,
    confirmedBy,
    firstPublishedAt: first.publishedAt,
    firstDetectedAt,
    confirmedAt: prev?.confirmedAt ?? confirmedAt,
    updatedAt: grew ? nowIso : prev!.updatedAt,
    originalSource: first.source,
    reports: sorted,
    figures,
    confirmedFigures,
    conflicts,
    priority,
    priorityReasons: reasons,
  };
}

const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const pct = (a: number[], q: number) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
};

export async function getIntel(input: IntelInput): Promise<IntelResponse> {
  const t0 = Date.now();
  const nowIso = new Date().toISOString();
  const st = intelState();

  const [claims, hibp] = await Promise.all([
    cached('intel:rw', 10 * 60_000, loadLeakClaims, 2 * 60_000),
    cached('intel:hibp', 30 * 60_000, loadHibpLatest, 5 * 60_000),
  ]);

  let reports: IncidentReport[] = [...reportsFromNews(input.news, nowIso), ...(claims.data ?? []), ...(hibp.data ?? [])];

  // Detection time: keep the first time each report was ever seen. On a cold start
  // (no memory yet) everything is "new", so no latency is recorded that run.
  const warm = Object.keys(st.seen).length > 0;
  let newReports = 0;
  const pushHealth = (name: string, kind: ReportKind, ok: boolean) => {
    const h = (st.health[name] ??= { name, kind, okRuns: [], lagsMin: [] });
    h.kind = kind;
    h.okRuns = [...h.okRuns, ok ? 1 : 0].slice(-288);
  };
  for (const r of reports) {
    const k = reportKey(r);
    if (st.seen[k]) {
      r.detectedAt = st.seen[k];
    } else {
      st.seen[k] = nowIso;
      newReports++;
      // Latency only for items published within the last 6 h, so a cold start or a
      // feed backfill doesn't record days-old items as "slow detection".
      const lag = (Date.parse(nowIso) - Date.parse(r.publishedAt)) / 60000;
      const news = input.news.find((n) => n.link === r.link && n.source === r.source);
      if (lag >= 0 && lag <= 360 && news?.dateKnown !== false && warm) {
        const h = (st.health[r.source] ??= { name: r.source, kind: r.kind, okRuns: [], lagsMin: [] });
        h.lagsMin = [...h.lagsMin, Math.round(lag)].slice(-100);
      }
    }
  }
  // Uptime for every wire source, general news included: general feeds can still
  // carry cyber reports (and get a lag figure), so their uptime must be known too.
  for (const s of input.newsSources) {
    const kind = input.news.find((n) => n.source === s.name)?.kind ?? st.health[s.name]?.kind ?? 'general';
    pushHealth(s.name, kind, s.status !== 'DOWN');
  }
  pushHealth('ransomware.live', 'leaksite', claims.status !== 'DOWN');
  pushHealth('Have I Been Pwned', 'breachdb', hibp.status !== 'DOWN');

  // Merge with carried incidents (their old reports stay even after feeds drop them).
  const cutoff = Date.parse(nowIso) - KEEP_MS;
  const prevById = new Map(st.incidents.map((i) => [i.id, i]));
  const pool = new Map<string, IncidentReport>();
  for (const inc of st.incidents) for (const r of inc.reports) pool.set(reportKey(r), r);
  for (const r of reports) pool.set(reportKey(r), { ...(pool.get(reportKey(r)) ?? {}), ...r, detectedAt: pool.get(reportKey(r))?.detectedAt ?? r.detectedAt });
  // The upper bound clears future-dated event listings already held in memory.
  const latest = Date.parse(nowIso) + FUTURE_DROP_MS;
  reports = [...pool.values()].filter((r) => Date.parse(r.publishedAt) >= cutoff && Date.parse(r.publishedAt) <= latest);

  // Union-find clustering.
  const parent = reports.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const sigs = reports.map(sig);
  for (let i = 0; i < reports.length; i++) {
    for (let j = i + 1; j < reports.length; j++) {
      if (Math.abs(sigs[i].t - sigs[j].t) > WINDOW_MS) continue;
      const sameOrg = sigs[i].org && sigs[i].org === sigs[j].org && sigs[i].org.length >= 4;
      const similar = jaccard(sigs[i].tok, sigs[j].tok) >= 0.45;
      // Two leak-site postings for different victims never merge on wording alone.
      if (reports[i].kind === 'leaksite' && reports[j].kind === 'leaksite' && !sameOrg) continue;
      if (sameOrg || similar) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, IncidentReport[]>();
  reports.forEach((r, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), r]));

  // Keep incident identity stable: a group inherits the previous incident that held most of its reports.
  const prevOfReport = new Map<string, string>();
  for (const inc of st.incidents) for (const r of inc.reports) prevOfReport.set(reportKey(r), inc.id);

  // When a group splits, only the piece holding most of the old reports keeps the ID. Sharing it
  // opened the wrong incident on the page and hid the other piece from alerts.
  const voted = [...groups.values()].map((rs) => {
    const votes = new Map<string, number>();
    for (const r of rs) {
      const id = prevOfReport.get(reportKey(r));
      if (id) votes.set(id, (votes.get(id) ?? 0) + 1);
    }
    const [prevId, n] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [undefined, 0];
    return { rs, prevId, n };
  });
  voted.sort((a, b) => b.n - a.n);

  const incidents: Incident[] = [];
  const usedIds = new Set<string>();
  let alerts = 0;
  for (const { rs, prevId } of voted) {
    const base = assess(rs, prevId && !usedIds.has(prevId) ? prevById.get(prevId) : undefined, nowIso);
    // A split-off piece can hold the report its old ID was made from, so make the new ID distinct.
    for (let k = 2; usedIds.has(base.id); k++) base.id = `inc-${stableId(reportKey(base.reports[0]), String(k))}`;
    usedIds.add(base.id);
    let alert: Incident['alert'] = null;
    const was = st.alerted[base.id];
    if (base.priority >= ALERT_THRESHOLD && !warm) {
      // Cold start: record what already exists without alerting on it.
      st.alerted[base.id] = base.tier;
    } else if (base.priority >= ALERT_THRESHOLD) {
      if (!was) alert = 'NEW';
      else if (was !== 'CONFIRMED' && base.tier === 'CONFIRMED') alert = 'UPGRADED';
      if (alert) {
        st.alerted[base.id] = base.tier;
        alerts++;
      }
    }
    incidents.push({ ...base, alert });
  }

  incidents.sort((a, b) => b.priority - a.priority || b.updatedAt.localeCompare(a.updatedAt));
  // Keep the top 300 plus the 60 newest claims: claims score low and were evicted before they could be shown.
  const keepClaims = incidents.slice(300).filter((i) => i.tier === 'CLAIMED').sort((a, b) => b.firstDetectedAt.localeCompare(a.firstDetectedAt)).slice(0, 60);
  st.incidents = [...incidents.slice(0, 300), ...keepClaims];
  // Prune detection memory and alert ledger to the retention window.
  for (const [k, v] of Object.entries(st.seen)) if (Date.parse(v) < cutoff) delete st.seen[k];
  const live = new Set(st.incidents.map((i) => i.id));
  for (const k of Object.keys(st.alerted)) if (!live.has(k)) delete st.alerted[k];

  // Published copy: top incidents only, capped reports, drafts for the ones worth writing up.
  // Leak-site claims score low, so they rarely make the top 150; keep the 30 newest as well
  // so the CLAIMS view isn't empty.
  const top = st.incidents.slice(0, 150);
  const extraClaims = st.incidents.slice(150).filter((i) => i.tier === 'CLAIMED').sort((a, b) => b.firstDetectedAt.localeCompare(a.firstDetectedAt)).slice(0, 30);
  // Australian incidents get a priority bonus, so the top 150 is mostly Australian. Also
  // publish up to 10 of the best for each other country (120 at most, 4 reports each)
  // so readers elsewhere see their own incidents.
  const perCountry = new Map<string, number>();
  const regional = st.incidents
    .slice(150)
    .filter((i) => {
      if (!i.country || i.country === 'Australia' || i.tier === 'CLAIMED') return false;
      const n = perCountry.get(i.country) ?? 0;
      if (n >= 10) return false;
      perCountry.set(i.country, n + 1);
      return true;
    })
    .slice(0, 120)
    .map((i) => ({ ...i, reports: i.reports.slice(0, 4) }));
  const published = [...top, ...regional, ...extraClaims].map((i) => {
    const out: Incident = { ...i, reports: i.reports.slice(0, 12) };
    if (i.priority >= 40 && i.tier !== 'UNVERIFIED') out.draft = draftFor(i);
    return out;
  });
  return {
    incidents: published,
    health: Object.values(st.health).map((h) => ({
      ...h,
      uptimePct: h.okRuns.length ? Math.round((h.okRuns.reduce((a, b) => a + b, 0) / h.okRuns.length) * 1000) / 10 : null,
      medianLagMin: median(h.lagsMin),
      p90LagMin: pct(h.lagsMin, 0.9),
    })),
    pipeline: { collectMs: Date.now() - t0, reportsIn: reports.length, newReports, incidents: incidents.length, alerts },
    method:
      'Heuristic clustering of cyber reports by organisation name and headline overlap within 7 days. Tiers: CONFIRMED = official agency, organisation confirmation reported in a headline, or HIBP-verified dataset; REPORTED = credible outlet without confirmation; CLAIMED = threat-actor/leak-site claim only; UNVERIFIED = aggregated or hedged reports. Organisation, country and sector are auto-extracted and can be wrong. Latency = first detection minus source publish time, for items published within 6 h.',
    fetchedAt: nowIso,
  };
}

/* ---------------- Publication drafts (facts only) ---------------- */

const fmtDate = (iso: string) => new Date(iso).toUTCString().replace(/:\d\d GMT$/, ' UTC');
const tag = (s: string) => '#' + s.replace(/[^\p{L}\p{N}]/gu, '');

export interface Draft {
  brief: string;
  headline: string;
  caption: string;
  reel: string;
  hashtags: string;
}

/**
 * Drafts copy strictly from the incident record. Unknown fields stay "Not confirmed";
 * no detail is added that isn't in a source. CLAIMED/UNVERIFIED items are labelled as such
 * in every output.
 */
export function draftFor(i: Incident): Draft {
  const who = i.organisation ?? 'Organisation not confirmed';
  const status = i.tier === 'CONFIRMED' ? '' : i.tier === 'REPORTED' ? 'REPORTED: ' : i.tier === 'CLAIMED' ? 'CLAIM: ' : 'UNVERIFIED: ';
  const lead = i.reports.find((r) => r.summary && r.kind !== 'leaksite')?.summary ?? '';
  const sources = [...new Map(i.reports.map((r) => [r.source, r])).values()].slice(0, 5);
  const impact = i.confirmedFigures.length ? i.confirmedFigures.join('; ') : 'Not confirmed';
  const brief = [
    'BREAKING CYBER NEWS',
    `- Organisation: ${who}`,
    `- Country: ${i.country ?? 'Not confirmed'}`,
    `- Incident: ${i.type}`,
    `- Date reported: ${fmtDate(i.firstPublishedAt)} (first report: ${i.originalSource})`,
    `- What happened: ${i.headline}${lead ? ` — "${lead.slice(0, 220)}${lead.length > 220 ? '…' : ''}" (${i.reports.find((r) => r.summary === lead)?.source})` : ''}`,
    `- Confirmed impact: ${impact}`,
    `- Who confirmed it: ${i.confirmedBy ?? 'No confirmation yet'} · Status: ${i.tier}`,
    `- Sources: ${sources.map((r) => `${r.source} <${r.link}>`).join('; ')}`,
    ...(i.conflicts.length ? [`- Conflicting information: ${i.conflicts.join(' / ')}`] : []),
  ].join('\n');
  const hl = `${status}${i.organisation ? `${i.organisation}: ` : ''}${i.type}${i.country ? ` (${i.country})` : ''}`.slice(0, 90);
  const caption = [
    `${status}${i.headline}`,
    '',
    i.tier === 'CONFIRMED' ? `Confirmed by: ${i.confirmedBy}.` : i.tier === 'CLAIMED' ? 'This is a claim by a threat actor and has not been independently confirmed.' : 'This has not been officially confirmed.',
    i.confirmedFigures.length ? `Confirmed scale: ${i.confirmedFigures.join('; ')}.` : '',
    `Source: ${sources.map((r) => r.source).join(', ')}.`,
  ]
    .filter((x) => x !== '')
    .join('\n');
  const reel = [
    `[0–3s] ${hl}`,
    `[3–10s] ${i.headline}.`,
    `[10–18s] ${i.tier === 'CONFIRMED' ? `Confirmed by ${i.confirmedBy}.` : i.tier === 'CLAIMED' ? 'The claim comes from a threat actor and is not confirmed.' : 'There is no official confirmation yet.'}${i.confirmedFigures.length ? ` Confirmed scale: ${i.confirmedFigures[0]}.` : ''}`,
    `[18–24s] First reported by ${i.originalSource} on ${fmtDate(i.firstPublishedAt)}. We'll update as details are confirmed.`,
  ].join('\n');
  const hashtags = [
    '#CyberSecurity',
    '#CyberNews',
    i.type === 'Ransomware' ? '#Ransomware' : i.type === 'Data breach' ? '#DataBreach' : '#InfoSec',
    i.country ? tag(i.country) : '',
    i.sector ? tag(i.sector.split(' ')[0]) : '',
    i.organisation && i.organisation.length <= 24 ? tag(i.organisation) : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { brief, headline: hl, caption, reel, hashtags };
}
