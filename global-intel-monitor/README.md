# Global Intel Monitor

Dark-mode operations dashboard: live macro telemetry, a geospatial cyber/maritime/geopolitical threat map, an aggregated intel wire, and a heuristic cross-asset pattern engine.

Next.js 15 (App Router), TypeScript, Tailwind CSS, MapLibre GL, rss-parser.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build && npm start   # production
```

Optional: copy `.env.example` to `.env.local` and set `URLHAUS_AUTH_KEY` (free from https://auth.abuse.ch/). abuse.ch requires an Auth-Key for the URLhaus API. Without one, that source shows `DOWN` and everything else keeps working.

## Data sources

| Panel | Route | Upstream | Poll / server cache |
|---|---|---|---|
| Telemetry bar | `/api/markets` | CoinGecko (BTC, falls back to Yahoo `BTC-USD`), Yahoo Finance v8 chart (`GC=F`, `CL=F`, `BZ=F`, `DX-Y.NYB`) | 45s / 40s |
| Threat map | `/api/events` | GDELT 2.0 event exports (15-min files), CISA KEV, abuse.ch URLhaus (+ ip-api.com batch geolocation), headlines geocoded from the news wire | 90s / 5–30 min per source |
| Economic calendar | `/api/calendar` | Forex Factory weekly calendar feed (high-impact releases only: rate decisions, CPI, NFP, GDP...) | 10 min |
| Intel wire | `/api/news` | BBC World, Al Jazeera, BleepingComputer, The Hacker News, OilPrice.com; official: CISA advisories, CERT-EU, NCSC UK, ACSC (via Google News `site:cyber.gov.au`); specialist: The Record, SecurityWeek, DataBreaches.net, Krebs on Security, Dark Reading; wire: Reuters/AP cyber (via Google News); Google News AU cyber + AU critical-sector searches; AI & infrastructure: DatacenterDynamics, infrastructure-outage search (via Google News) | 60s / 55s |
| Cyber incidents | collector only (`src/lib/intel.ts`) | Every cyber item from the wire, plus ransomware.live recent victims (leak-site claims) and Have I Been Pwned latest breach | each collector cycle (5 min) |
| Pattern engine | `/api/correlation` | Computed from the three above | 60s |

Every upstream call has a timeout and goes through a stale-while-error cache (`src/lib/cache.ts`). When a source fails, the last good data is served with a `CACHED` pill. A source with no data yet shows `DOWN`, and its error appears in the tooltip. A quote whose market isn't trading shows `CLOSED` (feed fine, price is the last close).

## Cyber incident engine and alerts

`src/lib/intel.ts` turns individual reports into incident records. Reports about the same organisation (or with near-identical headlines) within 7 days are merged. Each incident keeps its original source, first published time, first detected time, confirmed time (if any), every report in order, figures mentioned, and conflicts between sources.

Verification tiers:

| Tier | Meaning |
|---|---|
| CONFIRMED | An official agency (CISA, CERT-EU, NCSC, ACSC) published it, a credible outlet reports that the organisation confirmed it, or HIBP lists it as verified. |
| REPORTED | Credible media report it without hedging, and there is no confirmation yet. |
| CLAIMED | Only a threat actor claims it (ransomware leak site). Not verified. |
| UNVERIFIED | Hedged reporting ("allegedly", "reportedly") or aggregator-only. |

Priority (0–100) favours Australia, finance, government, critical infrastructure, large data exposures, nation-state and supply-chain activity, and multi-source corroboration. Incidents scoring 60 or more raise an alert once when they first appear, and again only if they are upgraded (for example, a claim becomes confirmed). Incidents with priority 40+ that aren't UNVERIFIED get a content draft (brief, headline, Instagram caption, Reel script, hashtags) built only from the stored facts. Unknown fields say "Not confirmed".

The collector keeps a small state file (`state.json` on `monitor-data`) so it knows what it has already seen and alerted, and can measure per-source latency and uptime.

**Phone alerts (optional, free):** install the ntfy app (ntfy.sh), subscribe to a long random topic name (treat it like a password: anyone who knows it can read the alerts), then add a repository secret `NTFY_TOPIC` with that name (Settings → Secrets and variables → Actions). Without the secret, no alerts are sent and everything else works.

## Mobile app

`monitor/app/` is a phone-first version of the static dashboard, published at
https://m999m99.github.io/bad-money-club/monitor/app/. It reads the same
`data.json` and adds no data sources or dependencies (MapLibre and `world.json` are
shared with `monitor/`).

- Tabs: Overview (score, markets, next release, top incidents, health), Map, Cyber, News, Calendar.
- Bottom sheets for incident, map-pin, market and source details; the Back button closes them.
- "NEW" marks cyber incidents first detected since the previous visit (stored in the browser only).
- Installable: `manifest.webmanifest` + icons. `sw.js` is network-first and only falls back to
  the cached app shell and last data snapshot when offline.
- The desktop page shows an "Open the mobile app" link on screens under 720px.

## Accuracy caveats

- **"24h change"** for futures and DXY is measured against the prior session close (Yahoo `chartPreviousClose`). For BTC from CoinGecko it is a rolling 24h change. Each ticker's tooltip states its basis.
- **History log:** every collector run appends one line (score, components, signals, all 10 prices, event and news counts) to `history/YYYY-MM.jsonl` on the `monitor-history` branch, and saves the week's high-impact calendar to `history/calendar/`. Use it to back-test the score before relying on it.
- **The economic calendar has forecasts and previous values, not actual results,** and covers the current week only. Check releases at the source.
- **GDELT events are machine-coded from news, not confirmed incidents.** The GEO 2.0 API was retired, so the monitor reads GDELT's raw 15-minute event exports. It keeps only armed clashes, assaults, mass violence and cross-border force posture, and drops business, court and other non-conflict stories. Some miscoding still gets through (for example, a plane crash coded as a clash), and a country-level location is placed at the country's centre point. Treat each event as a lead and check its source link. These events feed the 24h incident-velocity part of the score.
- **CISA KEV entries are plotted at the vendor's HQ**, which is approximate (`geoPrecision: approx`) and is not where an attack came from. KEV `dateAdded` is a date only, so use the `7D` window to see them.
- **URLhaus hosts** are geolocated with ip-api.com. If that lookup fails, the host's ccTLD country centroid is used instead.
- **News-derived pins** are geocoded from headline text to a country or hotspot centroid.
- **Cyber incident fields are extracted heuristically from headlines.** Organisation, country and sector can be wrong, and two unrelated stories can occasionally merge. "Confirmed (reports organisation confirmation)" means a credible outlet's headline says the organisation confirmed it, not that this monitor checked the organisation's own statement. Always open the source before publishing.
- **Ransomware leak-site entries are criminal claims.** They are labelled CLAIMED and never shown as fact.
- **Latency** is measured only for items published in the last 6 hours, from the source's own timestamp, and only after the collector has run once with saved state. The page itself can lag up to ~5 minutes behind the collector because GitHub's raw-file CDN caches `data.json`.
- **The ACSC website blocks GitHub's servers,** so ACSC items arrive via Google News, which adds delay.
- **Google News searches keep only the last 7 days.** Google sometimes ignores the date limit on long queries and returns stories months old.
- **Feed dates with European or Australian zone names** (CET, CEST, AEDT...) are converted; JavaScript can't read them natively. An item with no readable date shows the fetch time, is listed after dated items, and is left out of trending and latency stats.
- **The AI & INFRA map layer is thin at weekends.** Map pins cover the last 24 h, and infrastructure trade press publishes mostly on weekdays. Stories from cyber feeds that mention only an outage (no attack) go on this layer, not the cyber layer.
- New feeds feed the incident engine and the map, but **the escalation score still uses only the original five feeds** so its history stays comparable.
- **The escalation score is relative, not absolute.** Each of its four parts is the percentile of today's raw value within the monitor's own last 30 days (50 = a typical day). The original fixed scales were exceeded every day once GDELT conflict exports were added, which pinned the score at SEVERE. Until 24 h of samples exist after a fresh start, the fixed scales are used and the panel says "Calibrating". A month that is itself extreme becomes the new normal, so check the raw counts shown under each part. Raw values are logged in the history (`raw`) for backtesting.
- **The escalation score and pattern thresholds are heuristics and have not been backtested.** The weights are documented in `src/lib/correlation.ts`. Historical precedents are approximate context, not forecasts.

## Layout

```
src/app/api/{markets,events,news,correlation}/route.ts   server routes (nodejs, no-store)
src/lib/        cache, markets, events, news, correlation, geo, classify, types, utils, audio
src/hooks/      usePolling, useLocalStorage (SSR-safe), useNow
src/components/ Dashboard, IntelProvider (shared state + polling), Header, TelemetryBar, ThreatMap,
                InspectorDrawer, NewsPanel, BottomDock, PatternEngine, RuleBuilder, InvestigationBoard
```

Pins, custom rules, notes and the mute setting are stored in `localStorage` under keys prefixed `gim.`.
