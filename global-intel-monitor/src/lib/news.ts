import Parser from 'rss-parser';
import { cached, UA } from './cache';
import { classifyNews, extractKeywords, isCyberHeadline, stableId, stripHtml } from './classify';
import type { NewsItem, NewsResponse, SourceKind, SourceStatus, TrendingCluster } from './types';

export const NEWS_POLL_MS = 60_000;
const FEED_TTL = 55_000;
const TREND_WINDOW_MS = 60 * 60_000;
const TREND_MIN = 3;

const WIRE_CYBER_FEED = 'Reuters/AP cyber (via Google News)';
export const AU_CYBER_FEED = 'Google News AU Cyber';
/** Search feeds return up to 100 items each; cap them so they can't crowd other sources off the wire. */
const SEARCH_FEED_MAX = 30;

const gnews = (q: string, au = false) =>
  'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + (au ? '&hl=en-AU&gl=AU&ceid=AU:en' : '&hl=en-US&gl=US&ceid=US:en');
const gnewsGB = (q: string) => 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-GB&gl=GB&ceid=GB:en';
const CYBER_TERMS = '(cyberattack OR "cyber attack" OR "cyber incident" OR "data breach" OR ransomware OR hackers OR hacked)';

/**
 * Feeds the escalation score was built on. Feeds added later (official agencies,
 * specialist cyber outlets) drive the wire, map and incident engine but are kept
 * out of the score, so its history stays comparable until it has been back-tested.
 */
export const SCORE_FEEDS = new Set(['BBC World', 'Al Jazeera', 'BleepingComputer', 'The Hacker News', 'OilPrice.com', AU_CYBER_FEED]);

export const FEEDS: { name: string; url: string; kind: SourceKind }[] = [
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', kind: 'general' },
  { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml', kind: 'general' },
  { name: 'BleepingComputer', url: 'https://www.bleepingcomputer.com/feed/', kind: 'specialist' },
  { name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews', kind: 'specialist' },
  { name: 'OilPrice.com', url: 'https://oilprice.com/rss/main', kind: 'general' },
  // Official agencies: the primary source for confirmed exploitation and advisories.
  { name: 'CISA Advisories', url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml', kind: 'official' },
  { name: 'CERT-EU', url: 'https://cert.europa.eu/publications/security-advisories-rss', kind: 'official' },
  { name: 'NCSC UK', url: 'https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml', kind: 'official' },
  // cyber.gov.au refuses connections from GitHub's runners, so ACSC items come via search.
  { name: 'ACSC (via Google News)', url: gnews('site:cyber.gov.au when:7d', true), kind: 'official' },
  // Specialist cyber newsrooms: usually first with breach and ransomware stories.
  { name: 'The Record', url: 'https://therecord.media/feed', kind: 'specialist' },
  { name: 'SecurityWeek', url: 'https://www.securityweek.com/feed/', kind: 'specialist' },
  { name: 'DataBreaches.net', url: 'https://databreaches.net/feed/', kind: 'specialist' },
  { name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/', kind: 'specialist' },
  { name: 'Dark Reading', url: 'https://www.darkreading.com/rss.xml', kind: 'specialist' },
  // Wires: Reuters and AP publish no free RSS, so they are reached through a site-restricted search.
  { name: WIRE_CYBER_FEED, url: gnews(`${CYBER_TERMS} (site:reuters.com OR site:apnews.com) when:2d`), kind: 'wire' },
  { name: 'AU critical-sector cyber (via Google News)', url: gnews(`${CYBER_TERMS} (bank OR government OR telco OR hospital OR energy OR water OR defence) Australia when:2d`, true), kind: 'aggregator' },
  // None of the feeds above is Australian, so Australian cyber incidents only showed
  // up when a global outlet happened to cover one. This search feed adds them.
  {
    name: AU_CYBER_FEED,
    kind: 'aggregator',
    url:
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent('(cyberattack OR "cyber attack" OR "cyber incident" OR "data breach" OR ransomware OR hackers OR hacked) Australia when:2d') +
      '&hl=en-AU&gl=AU&ceid=AU:en',
  },
  // AI & infrastructure layer. Before these, the map's AI/INFRA layer depended on world-news
  // headlines happening to mention chips or outages, and it was often empty.
  { name: 'DatacenterDynamics', url: 'https://www.datacenterdynamics.com/en/rss/', kind: 'general' },
  // Regional cyber searches. Without them most incidents were Australian (the AU feeds
  // above), so customers elsewhere saw few local alerts. Kept to three searches so Google
  // isn't hit harder than needed; each is capped by SEARCH_FEED_MAX and kept out of the score.
  {
    name: 'UK & Europe cyber (via Google News)',
    url: gnewsGB(`${CYBER_TERMS} (UK OR Britain OR Ireland OR Germany OR France OR Spain OR Italy OR Netherlands OR Europe) when:2d`),
    kind: 'aggregator',
  },
  {
    name: 'Americas cyber (via Google News)',
    url: gnews(`${CYBER_TERMS} (bank OR hospital OR government OR school OR retailer OR airline OR telecom OR utility OR city) ("United States" OR Canada OR Brazil OR Mexico) when:2d`),
    kind: 'aggregator',
  },
  {
    name: 'Asia, Middle East & Africa cyber (via Google News)',
    url: gnews(`${CYBER_TERMS} (Singapore OR India OR Japan OR Philippines OR Malaysia OR Indonesia OR "Hong Kong" OR "South Africa" OR Nigeria OR Kenya OR UAE OR "Saudi Arabia" OR "New Zealand") when:2d`),
    kind: 'aggregator',
  },
  {
    name: 'Infrastructure outages (via Google News)',
    url: gnews('("subsea cable" OR "undersea cable" OR "internet outage" OR "internet shutdown" OR "cloud outage" OR "data center outage" OR "data centre outage" OR "nationwide blackout" OR "grid failure" OR "chip export") when:2d'),
    kind: 'general',
  },
];

// JavaScript's Date only understands GMT/UTC and US zone names. Some feeds (CERT-EU)
// write "CET"/"CEST", which parsed as invalid and made every item look brand new.
const TZ_ABBR: Record<string, string> = {
  CET: '+0100', CEST: '+0200', WET: '+0000', WEST: '+0100', EET: '+0200', EEST: '+0300', BST: '+0100', IST: '+0530',
  AEST: '+1000', AEDT: '+1100', ACST: '+0930', ACDT: '+1030', AWST: '+0800', NZST: '+1200', NZDT: '+1300', JST: '+0900', KST: '+0900', SGT: '+0800', HKT: '+0800',
};
export function parseFeedDate(s?: string | null): Date | null {
  if (!s) return null;
  let d = new Date(s);
  if (isNaN(d.getTime())) {
    const m = s.trim().match(/^(.*\d)\s+([A-Z]{2,5})$/);
    if (m && TZ_ABBR[m[2]]) d = new Date(`${m[1]} ${TZ_ABBR[m[2]]}`);
  }
  return isNaN(d.getTime()) ? null : d;
}

// Feeds list upcoming webinars under the event's date, weeks ahead. Those would sort above
// every real story and read "0s ago", so items dated over a day ahead are dropped. Smaller
// offsets are usually a feed writing the wrong time zone: keep the story, distrust its date.
export const FUTURE_DROP_MS = 24 * 3600_000;
const FUTURE_SKEW_MS = 10 * 60_000;

const parser = new Parser({
  timeout: 10_000,
  headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' },
});

type RawItem = Omit<NewsItem, 'trending'>;

async function loadFeed(name: string, url: string, kind: SourceKind): Promise<RawItem[]> {
  const feed = await parser.parseURL(url);
  const items: RawItem[] = [];
  for (const it of feed.items ?? []) {
    let title = stripHtml(it.title ?? '').trim();
    // Google News appends " - Publisher" to titles; drop it so a masthead such as
    // "The Washington Post" isn't geocoded as the story's location.
    if (url.includes('news.google.com')) title = title.replace(/\s+-\s+[^-]+$/, '').trim();
    const link = (it.link ?? it.guid ?? '').trim();
    if (!title || !link) continue;
    if (name === WIRE_CYBER_FEED && !isCyberHeadline(title)) continue;
    const d = parseFeedDate(it.isoDate ?? it.pubDate);
    const ahead = d ? d.getTime() - Date.now() : 0;
    if (ahead > FUTURE_DROP_MS) continue;
    const dateKnown = !!d && ahead <= FUTURE_SKEW_MS;
    // Fall back to fetch time only for display; dateKnown=false keeps it out of latency stats.
    const publishedAt = dateKnown ? d!.toISOString() : new Date().toISOString();
    // Google News summaries are only the title and publisher again, so skip them.
    const summary = url.includes('news.google.com') ? '' : stripHtml(it.contentSnippet ?? it.summary ?? it.content ?? '').slice(0, 320);
    items.push({
      id: stableId(name, link),
      title,
      link,
      source: name,
      publishedAt,
      summary,
      category: classifyNews(`${title} ${summary}`),
      keywords: extractKeywords(title),
      kind,
      dateKnown,
    });
  }
  return items;
}

function normTitle(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').slice(0, 70);
}

export function computeTrending(items: Pick<NewsItem, 'id' | 'keywords' | 'publishedAt'>[], now = Date.now()): TrendingCluster[] {
  const map = new Map<string, Set<string>>();
  for (const it of items) {
    if (now - new Date(it.publishedAt).getTime() > TREND_WINDOW_MS) continue;
    for (const k of it.keywords) {
      if (!map.has(k)) map.set(k, new Set());
      map.get(k)!.add(it.id);
    }
  }
  const clusters = [...map.entries()]
    .filter(([, ids]) => ids.size >= TREND_MIN)
    .map(([keyword, ids]) => ({ keyword, count: ids.size, itemIds: [...ids] }))
    .sort((a, b) => b.count - a.count);
  // Drop clusters that are strict subsets of a bigger one (e.g. "iran" vs "iranian" on identical headlines).
  const kept: TrendingCluster[] = [];
  for (const c of clusters) {
    const dup = kept.some((k) => k.count >= c.count && c.itemIds.every((id) => k.itemIds.includes(id)));
    if (!dup) kept.push(c);
  }
  return kept.slice(0, 12);
}

// Google News sometimes ignores "when:2d" on long queries and returns stories months old,
// so search feeds keep only the last 7 days, newest first, capped.
const SEARCH_MAX_AGE_MS = 7 * 24 * 3600_000;
const searchItems = (items: RawItem[]) =>
  items
    .filter((it) => it.dateKnown === false || Date.now() - Date.parse(it.publishedAt) <= SEARCH_MAX_AGE_MS)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, SEARCH_FEED_MAX);

let lastAll: RawItem[] = [];
/** Every item from the last getNews() call, before cross-feed de-duplication (the incident engine merges copies itself). */
export const allFeedItems = (): NewsItem[] => lastAll.map((it) => ({ ...it, trending: [] }));

export async function getNews(): Promise<NewsResponse> {
  const results = await Promise.all(
    FEEDS.map(async (f) => ({ f, res: await cached(`news:${f.url}`, FEED_TTL, () => loadFeed(f.name, f.url, f.kind), 45_000) })),
  );

  const sources: SourceStatus[] = results.map(({ f, res }) => ({
    name: f.name,
    status: res.status,
    count: res.data?.length ?? 0,
    updatedAt: res.fetchedAt ? new Date(res.fetchedAt).toISOString() : null,
    error: res.error,
  }));

  const seenLink = new Set<string>();
  const seenTitle = new Set<string>();
  const merged: RawItem[] = [];
  // The original (score) feeds go first, so when a new feed carries the same story the
  // original keeps its copy and the escalation score's inputs stay comparable with history.
  const ordered = [...results].sort((a, b) => Number(!SCORE_FEEDS.has(a.f.name)) - Number(!SCORE_FEEDS.has(b.f.name)));
  lastAll = ordered.flatMap(({ f, res }) => (f.url.includes('news.google.com') ? searchItems(res.data ?? []) : res.data ?? []));
  for (const { f, res } of ordered) {
    const items = f.url.includes('news.google.com') ? searchItems(res.data ?? []) : res.data ?? [];
    for (const it of items) {
      const nt = normTitle(it.title);
      if (seenLink.has(it.link) || seenTitle.has(nt)) continue;
      seenLink.add(it.link);
      seenTitle.add(nt);
      merged.push(it);
    }
  }
  merged.sort((a, b) => Number(a.dateKnown === false) - Number(b.dateKnown === false) || b.publishedAt.localeCompare(a.publishedAt));
  const top = merged.slice(0, 400);

  // Undated items carry the fetch time, so they would always look fresh: leave them out of trending.
  const trending = computeTrending(top.filter((it) => it.dateKnown !== false));
  const trendByItem = new Map<string, string[]>();
  for (const c of trending) for (const id of c.itemIds) trendByItem.set(id, [...(trendByItem.get(id) ?? []), c.keyword]);

  return {
    items: top.map((it) => ({ ...it, trending: trendByItem.get(it.id) ?? [] })),
    trending,
    sources,
    fetchedAt: new Date().toISOString(),
  };
}
