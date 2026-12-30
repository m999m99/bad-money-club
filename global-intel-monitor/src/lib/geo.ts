/**
 * Offline geocoding helpers. Coordinates are approximate centroids / city centres
 * — good enough for plotting at world/regional zoom, not for targeting.
 */

import { CITY_ROWS } from './cities';

export interface Place {
  name: string;
  lat: number;
  lng: number;
  aliases: string[];
  precision: 'city' | 'country';
  iso2?: string;
}

// [iso2, name, lat, lng, ...aliases]
const COUNTRY_ROWS: Array<[string, string, number, number, ...string[]]> = [
  ['US', 'United States', 39.8, -98.6, 'u.s.', 'usa', 'america', 'washington', 'pentagon', 'white house',
    // US states (not Georgia, which is also a country), so US data-centre and outage stories can be placed.
    'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska', 'nevada', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'tennessee', 'texas', 'utah', 'vermont', 'virginia', 'wisconsin', 'wyoming', 'new york', 'new jersey', 'new mexico', 'north carolina', 'south carolina', 'north dakota', 'south dakota', 'west virginia', 'rhode island', 'new hampshire'],
  ['CA', 'Canada', 56.1, -106.3, 'canadian', 'ottawa'],
  ['MX', 'Mexico', 23.6, -102.5, 'mexican'],
  ['BR', 'Brazil', -14.2, -51.9, 'brazilian'],
  ['AR', 'Argentina', -38.4, -63.6, 'argentine'],
  ['VE', 'Venezuela', 6.4, -66.6, 'venezuelan', 'caracas'],
  ['CO', 'Colombia', 4.6, -74.3, 'colombian'],
  ['CL', 'Chile', -35.7, -71.5, 'chilean'],
  ['PE', 'Peru', -9.2, -75.0, 'peruvian'],
  ['CU', 'Cuba', 21.5, -77.8, 'cuban', 'havana'],
  ['HT', 'Haiti', 18.97, -72.3, 'haitian'],
  ['PA', 'Panama', 8.5, -80.8, 'panama canal'],
  ['GB', 'United Kingdom', 54.0, -2.0, 'uk', 'britain', 'british', 'london', 'england', 'scotland'],
  ['IE', 'Ireland', 53.4, -8.2, 'irish', 'dublin'],
  ['FR', 'France', 46.2, 2.2, 'french', 'paris'],
  ['DE', 'Germany', 51.2, 10.4, 'german', 'berlin'],
  ['NL', 'Netherlands', 52.1, 5.3, 'dutch', 'amsterdam'],
  ['BE', 'Belgium', 50.5, 4.5, 'belgian', 'brussels', 'nato'],
  ['ES', 'Spain', 40.5, -3.7, 'spanish', 'madrid'],
  ['PT', 'Portugal', 39.4, -8.2, 'portuguese', 'lisbon'],
  ['IT', 'Italy', 41.9, 12.6, 'italian', 'rome'],
  ['CH', 'Switzerland', 46.8, 8.2, 'swiss', 'geneva', 'zurich'],
  ['AT', 'Austria', 47.5, 14.6, 'austrian', 'vienna'],
  ['PL', 'Poland', 51.9, 19.1, 'polish', 'warsaw'],
  ['CZ', 'Czechia', 49.8, 15.5, 'czech', 'prague'],
  ['SE', 'Sweden', 60.1, 18.6, 'swedish', 'stockholm'],
  ['NO', 'Norway', 60.5, 8.5, 'norwegian', 'oslo'],
  ['FI', 'Finland', 61.9, 25.7, 'finnish', 'helsinki'],
  ['DK', 'Denmark', 56.3, 9.5, 'danish', 'copenhagen', 'greenland'],
  ['EE', 'Estonia', 58.6, 25.0, 'estonian', 'tallinn'],
  ['LV', 'Latvia', 56.9, 24.6, 'latvian', 'riga'],
  ['LT', 'Lithuania', 55.2, 23.9, 'lithuanian', 'vilnius'],
  ['UA', 'Ukraine', 48.4, 31.2, 'ukrainian', 'kyiv', 'kiev', 'kharkiv', 'odesa', 'zaporizhzhia', 'donbas', 'crimea'],
  ['RU', 'Russia', 61.5, 105.3, 'russian', 'moscow', 'kremlin', 'putin'],
  ['BY', 'Belarus', 53.7, 27.95, 'belarusian', 'minsk'],
  ['MD', 'Moldova', 47.4, 28.4, 'moldovan'],
  ['RO', 'Romania', 45.9, 24.97, 'romanian', 'bucharest'],
  ['BG', 'Bulgaria', 42.7, 25.5, 'bulgarian'],
  ['GR', 'Greece', 39.1, 21.8, 'greek', 'athens'],
  ['TR', 'Turkey', 38.96, 35.2, 'turkish', 'türkiye', 'ankara', 'istanbul', 'erdogan'],
  ['RS', 'Serbia', 44.0, 21.0, 'serbian', 'belgrade'],
  ['HU', 'Hungary', 47.2, 19.5, 'hungarian', 'budapest'],
  ['GE', 'Georgia', 42.3, 43.4, 'tbilisi'],
  ['AM', 'Armenia', 40.1, 45.0, 'armenian', 'yerevan'],
  ['AZ', 'Azerbaijan', 40.1, 47.6, 'azerbaijani', 'baku'],
  ['IL', 'Israel', 31.05, 34.85, 'israeli', 'tel aviv', 'jerusalem', 'idf', 'netanyahu'],
  ['PS', 'Palestine', 31.9, 35.2, 'palestinian', 'gaza', 'west bank', 'hamas', 'rafah'],
  ['LB', 'Lebanon', 33.85, 35.86, 'lebanese', 'beirut', 'hezbollah'],
  ['SY', 'Syria', 34.8, 38.99, 'syrian', 'damascus', 'aleppo'],
  ['JO', 'Jordan', 30.6, 36.2, 'jordanian', 'amman'],
  ['IQ', 'Iraq', 33.2, 43.7, 'iraqi', 'baghdad', 'basra', 'kurdistan'],
  ['IR', 'Iran', 32.4, 53.7, 'iranian', 'tehran', 'irgc', 'khamenei', 'isfahan', 'bandar abbas'],
  ['SA', 'Saudi Arabia', 23.9, 45.1, 'saudi', 'riyadh', 'aramco', 'jeddah'],
  ['AE', 'United Arab Emirates', 23.4, 53.8, 'uae', 'emirati', 'dubai', 'abu dhabi', 'fujairah'],
  ['QA', 'Qatar', 25.35, 51.2, 'qatari', 'doha'],
  ['KW', 'Kuwait', 29.3, 47.5, 'kuwaiti'],
  ['BH', 'Bahrain', 26.07, 50.56, 'bahraini', 'manama'],
  ['OM', 'Oman', 21.5, 55.9, 'omani', 'muscat'],
  ['YE', 'Yemen', 15.55, 48.5, 'yemeni', 'houthi', 'houthis', 'sanaa', 'hodeidah', 'aden'],
  ['EG', 'Egypt', 26.8, 30.8, 'egyptian', 'cairo', 'suez'],
  ['LY', 'Libya', 26.3, 17.2, 'libyan', 'tripoli', 'benghazi'],
  ['TN', 'Tunisia', 33.9, 9.5, 'tunisian'],
  ['DZ', 'Algeria', 28.0, 1.7, 'algerian', 'algiers'],
  ['MA', 'Morocco', 31.8, -7.1, 'moroccan', 'rabat'],
  ['SD', 'Sudan', 12.9, 30.2, 'sudanese', 'khartoum', 'darfur', 'rsf'],
  ['SS', 'South Sudan', 6.9, 31.3, 'juba'],
  ['ET', 'Ethiopia', 9.15, 40.5, 'ethiopian', 'addis ababa', 'tigray'],
  ['ER', 'Eritrea', 15.2, 39.8, 'eritrean'],
  ['DJ', 'Djibouti', 11.8, 42.6, 'djiboutian'],
  ['SO', 'Somalia', 5.15, 46.2, 'somali', 'mogadishu', 'al-shabaab'],
  ['KE', 'Kenya', -0.02, 37.9, 'kenyan', 'nairobi'],
  ['NG', 'Nigeria', 9.1, 8.7, 'nigerian', 'lagos', 'abuja'],
  ['ML', 'Mali', 17.6, -4.0, 'malian', 'bamako'],
  ['NE', 'Niger', 17.6, 8.1, 'niamey'],
  ['BF', 'Burkina Faso', 12.2, -1.6, 'ouagadougou'],
  ['CD', 'DR Congo', -4.0, 21.8, 'congo', 'kinshasa', 'goma', 'm23'],
  ['ZA', 'South Africa', -30.6, 22.9, 'south african', 'johannesburg', 'pretoria', 'cape town'],
  ['AF', 'Afghanistan', 33.9, 67.7, 'afghan', 'kabul', 'taliban'],
  ['PK', 'Pakistan', 30.4, 69.3, 'pakistani', 'islamabad', 'karachi', 'lahore'],
  ['IN', 'India', 20.6, 78.96, 'indian', 'new delhi', 'delhi', 'mumbai', 'bengaluru', 'kashmir'],
  ['BD', 'Bangladesh', 23.7, 90.4, 'bangladeshi', 'dhaka'],
  ['LK', 'Sri Lanka', 7.9, 80.8, 'sri lankan', 'colombo'],
  ['MM', 'Myanmar', 21.9, 95.96, 'burma', 'myanmar junta', 'yangon'],
  ['TH', 'Thailand', 15.9, 100.99, 'thai', 'bangkok'],
  ['KH', 'Cambodia', 12.6, 104.99, 'cambodian', 'phnom penh'],
  ['VN', 'Vietnam', 14.1, 108.3, 'vietnamese', 'hanoi'],
  ['MY', 'Malaysia', 4.2, 101.98, 'malaysian', 'kuala lumpur', 'malacca'],
  ['SG', 'Singapore', 1.35, 103.82, 'singaporean'],
  ['ID', 'Indonesia', -0.8, 113.9, 'indonesian', 'jakarta'],
  ['PH', 'Philippines', 12.9, 121.8, 'philippine', 'filipino', 'manila'],
  ['CN', 'China', 35.9, 104.2, 'chinese', 'beijing', 'shanghai', 'xi jinping', 'pla', 'shenzhen', 'hong kong'],
  ['TW', 'Taiwan', 23.7, 121.0, 'taiwanese', 'taipei', 'tsmc'],
  ['KP', 'North Korea', 40.3, 127.5, 'pyongyang', 'kim jong un', 'dprk'],
  ['KR', 'South Korea', 35.9, 127.8, 'seoul', 'korean'],
  ['JP', 'Japan', 36.2, 138.25, 'japanese', 'tokyo'],
  ['MN', 'Mongolia', 46.9, 103.8, 'mongolian'],
  ['KZ', 'Kazakhstan', 48.0, 66.9, 'kazakh', 'astana'],
  ['UZ', 'Uzbekistan', 41.4, 64.6, 'uzbek', 'tashkent'],
  ['AU', 'Australia', -25.3, 133.8, 'australian', 'australians', 'aussie', 'sydney', 'canberra', 'melbourne', 'brisbane', 'adelaide', 'hobart', 'queensland', 'new south wales', 'nsw', 'tasmania', 'western australia'],
  ['NZ', 'New Zealand', -40.9, 174.9, 'zealand', 'wellington', 'auckland'],
];

export const COUNTRIES: Place[] = COUNTRY_ROWS.map(([iso2, name, lat, lng, ...aliases]) => ({
  iso2,
  name,
  lat,
  lng,
  aliases: [name.toLowerCase(), ...aliases],
  precision: 'country',
}));

export const COUNTRY_BY_ISO: Record<string, Place> = Object.fromEntries(COUNTRIES.map((c) => [c.iso2!, c]));

/** High-value maritime / strategic places, matched before countries. */
export const HOTSPOTS: Place[] = [
  { name: 'Strait of Hormuz', lat: 26.57, lng: 56.25, aliases: ['hormuz', 'strait of hormuz', 'persian gulf', 'gulf of oman'], precision: 'city' },
  { name: 'Bab el-Mandeb', lat: 12.58, lng: 43.33, aliases: ['bab el-mandeb', 'bab al-mandab', 'mandeb', 'red sea', 'gulf of aden'], precision: 'city' },
  { name: 'Suez Canal', lat: 30.6, lng: 32.33, aliases: ['suez canal'], precision: 'city' },
  { name: 'Taiwan Strait', lat: 24.4, lng: 119.6, aliases: ['taiwan strait'], precision: 'city' },
  { name: 'South China Sea', lat: 12.0, lng: 114.0, aliases: ['south china sea', 'spratly', 'scarborough'], precision: 'city' },
  { name: 'Black Sea', lat: 43.4, lng: 34.0, aliases: ['black sea'], precision: 'city' },
  { name: 'Baltic Sea', lat: 58.0, lng: 20.0, aliases: ['baltic sea', 'baltic cable', 'baltic'], precision: 'city' },
  { name: 'Strait of Malacca', lat: 2.5, lng: 101.3, aliases: ['strait of malacca'], precision: 'city' },
];

const ALL_PLACES = [...HOTSPOTS, ...COUNTRIES];
const PLACE_PATTERNS = ALL_PLACES.flatMap((p) =>
  p.aliases.map((a) => ({ place: p, re: new RegExp(`(^|[^a-z])${escapeRe(a)}([^a-z]|$)`, 'i'), len: a.length })),
).sort((a, b) => b.len - a.len);

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Cities (Natural Earth), matched case-sensitively as whole words: "London" yes, "London-based" no.
 * Sports teams and events named after a city ("Manchester City", "Real Madrid", "Paris Masters") are not places.
 */
export const CITIES: Place[] = CITY_ROWS.map(([name, iso2, lat, lng, ...alts]) => ({ name, iso2, lat, lng, aliases: [name, ...alts], precision: 'city' as const }));
const CITY_PATTERNS = CITIES.flatMap((c) =>
  c.aliases.map((a) => ({ place: c, len: a.length, re: new RegExp(`(?<![\\p{L}\\p{N}-])(?<!(?:Real|Atletico|Atlético|Inter|AC|Sporting|Dynamo|Dinamo|Lokomotiv|Spartak|Red Star) )${escapeRe(a)}(?![\\p{L}\\p{N}]|-based|-headquartered| (?:City|United|FC|Saint-Germain|Rovers|Wanderers|Athletic|Thunder|Lakers|Knicks|Bulls|Rangers|Celtic|Giants|Jets|Raiders|Storm|Victory|Heat|Kings|Spurs|Marathon|Open|Masters|Grand Prix|Test|Olympics|Fashion Week)\\b)`, 'u') })),
);

/** The city named first in the text (longest name wins a tie, so "New Delhi" beats "Delhi"). */
export function findCity(text: string): Place | null {
  let best: { place: Place; at: number; len: number } | null = null;
  for (const p of CITY_PATTERNS) {
    const m = p.re.exec(text);
    if (m && (!best || m.index < best.at || (m.index === best.at && p.len > best.len))) best = { place: p.place, at: m.index, len: p.len };
  }
  return best?.place ?? null;
}

function findCountry(text: string): Place | null {
  for (const p of PLACE_PATTERNS) if (p.re.test(text)) return p.place;
  return null;
}

/** Find the most specific place mentioned in free text: sea-lane hotspots, then cities, then countries. */
export function geocodeText(text: string): Place | null {
  for (const h of HOTSPOTS) {
    for (const a of h.aliases) if (new RegExp(`(^|[^a-z])${escapeRe(a)}([^a-z]|$)`, 'i').test(text)) return h;
  }
  return findCity(text) ?? findCountry(text);
}

/**
 * Headline first; if the headline only names a country, use a city from the summary
 * when that city is in the same country (so "UK hospital hit..." + "...in Manchester" lands on Manchester).
 */
export function geocodeStory(title: string, summary = ''): Place | null {
  const t = geocodeText(title);
  if (t && t.precision === 'city') return t;
  if (t?.iso2) {
    const c = findCity(summary);
    if (c && c.iso2 === t.iso2) return c;
    return t;
  }
  return t ?? geocodeText(summary);
}

/** ccTLD → country, used when an IP geolocation lookup isn't available. */
export function countryFromHost(host: string): Place | null {
  const tld = host.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = { uk: 'GB', su: 'RU' };
  const iso = (map[tld] ?? tld).toUpperCase();
  return iso.length === 2 ? COUNTRY_BY_ISO[iso] ?? null : null;
}

/** Deterministic small offset so co-located pins don't stack perfectly. */
export function jitter(seed: string, amountDeg = 0.9): [number, number] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const a = ((h >>> 0) % 1000) / 1000;
  const b = (((h >>> 10) >>> 0) % 1000) / 1000;
  return [(a - 0.5) * 2 * amountDeg, (b - 0.5) * 2 * amountDeg];
}

/* ---------- Vendor HQs for CISA KEV plotting (approximate) ---------- */

const VENDOR_HQ: Array<[RegExp, string, number, number]> = [
  [/microsoft/i, 'Redmond, WA', 47.67, -122.12],
  [/apple/i, 'Cupertino, CA', 37.32, -122.03],
  [/google|android|chrom/i, 'Mountain View, CA', 37.42, -122.08],
  [/cisco/i, 'San Jose, CA', 37.41, -121.95],
  [/fortinet/i, 'Sunnyvale, CA', 37.39, -122.03],
  [/palo alto/i, 'Santa Clara, CA', 37.38, -121.97],
  [/ivanti|pulse secure/i, 'South Jordan, UT', 40.56, -111.93],
  [/vmware|broadcom/i, 'Palo Alto, CA', 37.44, -122.14],
  [/oracle/i, 'Austin, TX', 30.27, -97.74],
  [/adobe/i, 'San Jose, CA', 37.33, -121.89],
  [/citrix|cloud software/i, 'Fort Lauderdale, FL', 26.12, -80.14],
  [/sonicwall/i, 'Milpitas, CA', 37.43, -121.9],
  [/juniper/i, 'Sunnyvale, CA', 37.41, -122.03],
  [/f5/i, 'Seattle, WA', 47.6, -122.33],
  [/atlassian/i, 'Sydney, AU', -33.87, 151.21],
  [/sap/i, 'Walldorf, DE', 49.31, 8.64],
  [/siemens/i, 'Munich, DE', 48.14, 11.58],
  [/samsung/i, 'Suwon, KR', 37.26, 127.03],
  [/qnap|zyxel|d-link|synology/i, 'Taipei, TW', 25.03, 121.56],
  [/hikvision|dahua|huawei/i, 'Hangzhou/Shenzhen, CN', 30.27, 120.15],
  [/tp-link/i, 'Shenzhen, CN', 22.54, 114.06],
  [/mozilla/i, 'San Francisco, CA', 37.77, -122.42],
  [/linux|kernel/i, 'San Francisco, CA (Linux Foundation)', 37.77, -122.41],
  [/apache/i, 'Wilmington, DE (ASF)', 39.74, -75.55],
  [/progress|moveit/i, 'Burlington, MA', 42.5, -71.2],
  [/check point/i, 'Tel Aviv, IL', 32.08, 34.78],
  [/sophos/i, 'Abingdon, GB', 51.67, -1.28],
  [/trend micro/i, 'Tokyo, JP', 35.68, 139.69],
  [/ibm/i, 'Armonk, NY', 41.13, -73.71],
  [/dell|emc/i, 'Round Rock, TX', 30.51, -97.68],
  [/hp|hewlett|aruba/i, 'Spring, TX', 30.08, -95.42],
  [/connectwise/i, 'Tampa, FL', 27.95, -82.46],
  [/solarwinds/i, 'Austin, TX', 30.4, -97.73],
  [/zimbra|synacor/i, 'Buffalo, NY', 42.89, -78.88],
  [/craft ?cms|wordpress|automattic/i, 'San Francisco, CA', 37.78, -122.4],
];

export function vendorHq(vendor: string): { label: string; lat: number; lng: number; known: boolean } {
  for (const [re, label, lat, lng] of VENDOR_HQ) if (re.test(vendor)) return { label, lat, lng, known: true };
  // Unknown vendor: plot near CISA HQ (Arlington, VA) so it still appears, flagged as approximate.
  return { label: 'CISA HQ (vendor location unknown)', lat: 38.88, lng: -77.1, known: false };
}

/* ---------- Chokepoint geofences (simplified polygons, [lng, lat]) ---------- */

export interface Chokepoint {
  id: string;
  name: string;
  center: [number, number];
  zoom: number;
  polygon: [number, number][];
}

export const CHOKEPOINTS: Chokepoint[] = [
  {
    id: 'hormuz',
    name: 'Strait of Hormuz',
    center: [56.3, 26.4],
    zoom: 6.2,
    polygon: [
      [54.6, 27.2], [56.0, 27.2], [57.2, 26.9], [57.6, 25.9], [57.0, 24.9], [56.4, 24.9], [56.1, 25.8], [55.2, 26.1], [54.6, 26.4], [54.6, 27.2],
    ],
  },
  {
    id: 'bab',
    name: 'Red Sea / Bab el-Mandeb',
    center: [42.2, 15.0],
    zoom: 5,
    polygon: [
      [41.4, 17.5], [42.8, 17.0], [43.6, 13.2], [45.2, 12.4], [44.8, 11.4], [43.3, 11.6], [42.6, 12.7], [41.2, 14.4], [40.2, 16.4], [41.4, 17.5],
    ],
  },
  {
    id: 'taiwan',
    name: 'Taiwan Strait',
    center: [119.8, 24.2],
    zoom: 5.8,
    polygon: [
      [118.2, 25.9], [120.4, 26.2], [121.2, 25.3], [120.3, 23.0], [120.4, 22.2], [118.5, 22.6], [117.4, 23.6], [118.2, 25.9],
    ],
  },
];

export function pointInPolygon(lng: number, lat: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Loose regional box (Persian Gulf → Red Sea) used for "Middle East maritime" counts. */
export function inGulfRedSeaRegion(lng: number, lat: number): boolean {
  return lng >= 32 && lng <= 62 && lat >= 10 && lat <= 31;
}
