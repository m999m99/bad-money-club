import type { EventCategory, NewsCategory } from './types';

const MARITIME = /\b(hormuz|tanker|tankers|strait|shipping|maritime|vessel|vessels|red sea|houthi|houthis|bab el-mandeb|suez|navy|naval|frigate|warship|seized ship|cargo ship|freighter|gulf of oman|persian gulf|port of|blockade|lng carrier)\b/i;
const CYBER = /\b(cyber|cyberattack|cyber-attack|ransomware|hack|hacked|hacker|hackers|breach|data leak|malware|ddos|vulnerabilit(y|ies)|cve-\d{4}-\d+|exploit|exploited|phishing|botnet|zero-day|0-day|backdoor|apt\d*|infostealer|spyware|trojan|wiper)\b/i;
const AI_INFRA = /\b(artificial intelligence|a\.i\.|ai|openai|anthropic|nvidia|gpu|chip|chips|semiconductor|tsmc|data ?cent(er|re)s?|outage|outages|blackout|power grid|grid|subsea cable|undersea cable|telecom|5g|satellite|starlink|cloud|aws|azure|internet disruption)\b/i;
const OIL = /\b(oil|crude|brent|wti|opec|opec\+|barrel|refinery|lng|natural gas|petrol|gasoline|diesel|aramco|energy prices?)\b/i;
const MACRO = /\b(fed|federal reserve|ecb|boj|bank of england|central bank|interest rates?|rate (cut|hike)|inflation|cpi|pce|gdp|recession|treasur(y|ies)|bond yields?|yields|dollar|dxy|gold|bitcoin|crypto|tariffs?|trade war|stocks?|equities|wall street|s&p|nasdaq|dow|jobs report|payrolls|unemployment|debt ceiling|imf|world bank|currency|yuan|yen|euro)\b/i;

const KINETIC = /\b(missile|missiles|drone strike|airstrike|air strike|strike|strikes|bombing|explosion|blast|killed|dead|casualties|invasion|shelling|attack|attacked|war|clash|clashes|ballistic|nuclear|warhead|troops|offensive)\b/i;
const CRITICAL = /\b(nuclear|ballistic|mass casualty|state of emergency|martial law|declares war|closure of|closes the strait|shut(s)? down|critical infrastructure|nationwide outage|zero-day|actively exploited|emergency directive)\b/i;

// Unambiguous cyber wording wins over maritime, so "Port of Melbourne cyber attack" is CYBER.
const STRONG_CYBER = /\b(cyber\w*|ransomware|malware|hack|hacks|hacked|hacking|hacker|hackers|ddos|data breach)\b/i;

// Google News also matches a page's body and sidebar links, so a site-wide search returns
// stories that only sit next to a cyber headline. This checks the headline itself.
const CYBER_HEADLINE =
  /\b(cyber\w*|hack(s|ed|er|ers|ing)?|ransomware|malware|spyware|phishing|ddos|botnets?|infostealers?|wiper|zero-day|breach(es|ed)?|vulnerabilit(y|ies)|(security|data|privacy|it) (incident|flaw|leak|theft|lapse)s?|(stolen|leaked|exposed|customer|personal) (data|records|information))\b/i;
export const isCyberHeadline = (title: string) => CYBER_HEADLINE.test(title);

export function classifyEvent(text: string): EventCategory {
  if (STRONG_CYBER.test(text)) return 'CYBER';
  if (MARITIME.test(text)) return 'MARITIME_HORMUZ';
  if (CYBER.test(text)) return 'CYBER';
  if (AI_INFRA.test(text)) return 'AI_INFRA';
  return 'GEOPOLITICAL';
}

export function classifyNews(text: string): NewsCategory {
  if (MARITIME.test(text) || OIL.test(text) || /\b(iran|gulf|opec)\b/i.test(text)) return 'HORMUZ_OIL';
  if (CYBER.test(text) || AI_INFRA.test(text)) return 'CYBER_AI';
  if (MACRO.test(text)) return 'MACRO';
  return 'GENERAL';
}

/** Heuristic 1-10 severity from wording + optional volume signal (e.g. GDELT article count). */
export function scoreSeverity(text: string, volume = 1): number {
  let s = 3;
  if (KINETIC.test(text)) s += 2;
  if (CRITICAL.test(text)) s += 3;
  if (/\b(ransomware|wiper|actively exploited)\b/i.test(text)) s += 2;
  if (MARITIME.test(text) && /\b(seiz|attack|strike|mine|explosion|hijack)/i.test(text)) s += 2;
  if (volume >= 5) s += 1;
  if (volume >= 20) s += 1;
  if (volume >= 75) s += 1;
  return Math.max(1, Math.min(10, s));
}

export const isOilText = (t: string) => OIL.test(t);
export const isCyberText = (t: string) => CYBER.test(t);
export const isAiInfraText = (t: string) => AI_INFRA.test(t);
export const isMaritimeText = (t: string) => MARITIME.test(t);

const STOP = new Set(
  (
    'the a an and or but of to in on at for from by with as is are was were be been being it its this that these those ' +
    'after before over under into about amid against says said say new news report reports reported live update updates ' +
    'will would could should may might can than then more most what when where which who why how has have had not no ' +
    'year years week weeks day days today first last just also still back amid while during its their there here ' +
    'people government official officials minister president world video watch latest week\'s says uk us'
  ).split(/\s+/),
);

/** Significant lowercase tokens (len ≥ 4, not stop-words) + matched watch phrases. */
export function extractKeywords(title: string): string[] {
  const out = new Set<string>();
  const lower = title.toLowerCase();
  for (const phrase of ['strait of hormuz', 'red sea', 'artificial intelligence', 'data center', 'interest rates', 'oil prices', 'zero-day', 'gaza', 'ukraine', 'taiwan', 'iran', 'israel', 'china', 'russia', 'opec', 'ransomware', 'tariff']) {
    if (lower.includes(phrase)) out.add(phrase);
  }
  for (const raw of lower.replace(/[^a-z0-9\-\s]/g, ' ').split(/\s+/)) {
    const w = raw.replace(/^-+|-+$/g, '');
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(w.endsWith('s') && w.length > 5 && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return [...out];
}

export function stableId(...parts: string[]): string {
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c6ce57 ^ 0;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
