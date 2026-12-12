# Cyber intelligence upgrade: audit, plan and results

Date: 12 Dec 2026. Scope: the collector (`scripts/collect.ts`, GitHub Actions `intel-monitor-data.yml`) and the static dashboard (`monitor/index.html`).

## Stage 1: Audit (measured before changes)

| Area | Finding |
|---|---|
| Pipeline | One Actions run loops for about 5.5 h, collecting every 10 min, then starts its successor. History on 12 Dec: 544 rows; the only gap since the loop fix was 20 min. |
| Cyber sources | 2 specialist feeds (BleepingComputer, The Hacker News) plus one Google News AU search. No official agency feed (ACSC, CISA, CERT-EU, NCSC). No wire service. |
| Source freshness (newest / median item age) | Al Jazeera 23 m / 204 m, BBC 64 m, Google News AU cyber 98 m, The Hacker News 104 m, BleepingComputer 981 m / 1539 m. |
| Deduplication | Exact normalised title or link only. The same breach from 4 outlets appeared as 4 items. |
| Verification | None. Claims, reports and confirmations looked the same. |
| Dates | Items without a published date were stamped "now", which made them look new. |
| Alerts | None. The dashboard had to be open. |
| Latency measurement | None. |
| Security | No secrets in the frontend; collector token limited to `contents: write` and `actions: write`; all feed text HTML-escaped and links scheme-checked. One weakness: the map library loaded from a third-party CDN (unpkg) with no integrity check. |

## Stage 2: Gaps against the mission

1. No official sources, so nothing could be marked confirmed.
2. No incident records: no first-detected / confirmed time, no conflicts, no confidence.
3. No way to tell a ransomware gang's claim from a confirmed breach.
4. No alerting, and no "only new and material" rule.
5. No latency or uptime numbers.
6. No content drafts.
7. 10-minute cycle adds up to 10 min of avoidable delay.
8. CDN supply-chain risk.

## Stage 3: Plan (benefit / risk / cost)

| # | Change | Benefit | Risk | Cost |
|---|---|---|---|---|
| 1 | Add official feeds: CISA advisories, CERT-EU, NCSC UK, ACSC (via Google News) | Confirmations from the source | ACSC blocks GitHub servers, so it comes via Google News with delay | Free |
| 2 | Add specialist and wire feeds: The Record, SecurityWeek, DataBreaches.net, Krebs, Dark Reading, Reuters/AP via Google News, AU critical-sector search | Earlier discovery, corroboration | More noise; mitigated by the cyber-wording filter and incident merging | Free |
| 3 | ransomware.live recent victims, HIBP latest breach | Earliest signal (claims), verified breach sizes | Leak-site data is criminal claims; labelled CLAIMED | Free, no key |
| 4 | Incident engine with tiers, conflicts, priority, alert ledger | The core ask | Heuristic extraction can mis-merge or mis-label; every record links its sources | Free |
| 5 | Phone alerts via ntfy.sh | Push alerts without the page open | Topic name works like a password; stored as a GitHub secret | Free |
| 6 | Latency / uptime dashboard | Measurable performance | None | Free |
| 7 | 5-minute cycle | Halves the worst-case wait | More Actions minutes; free on a public repo | Free |
| 8 | Self-host MapLibre | Removes the CDN dependency | None; files verified against the npm registry hash | Free |
| — | Not done: X/Twitter API | Fastest for some claims | Paid (about US$200/month for basic access) and unreliable for verification | Paid |
| — | Not done: direct ACSC RSS | Faster ACSC | Blocked from GitHub's servers | — |

The escalation score was left unchanged on purpose: it still uses only the original five feeds, so its history remains comparable.

## Stage 4: Implemented

- `src/lib/news.ts`: 12 new feeds with a source kind (official / specialist / wire / aggregator / general). Undated items are flagged `dateKnown: false` instead of silently looking new. All Google News searches capped at 30 items.
- `src/lib/intel.ts` (new): incident engine. See the README section "Cyber incident engine and alerts" for the tiers and scoring.
- `scripts/collect.ts`: runs the engine, writes `state.json` (seen items, alert ledger, source health), sends up to 5 ntfy alerts per cycle if `NTFY_TOPIC` is set.
- Workflow: carries `state.json` between runs, passes the `NTFY_TOPIC` secret, 5-minute cycle (66 × 5 min = 5.5 h per run).
- Dashboard: two new tabs in the bottom dock: CYBER INCIDENTS (filters, tier, timeline, conflicts, copy-ready drafts) and SOURCE LATENCY (cycle, fetch and engine time, data age, per-source uptime / median / p90 lag). No existing panel changed.
- MapLibre 5.24.1 now served from `monitor/vendor/` (BSD-3 licence included). The tarball's sha512 matched the npm registry before the files were copied.

No existing data was deleted. Existing integrations were kept.

## Stage 5: Tests

- TypeScript typecheck passes.
- Engine run on a real collector snapshot: 74 incidents. A synthetic multi-source Australian bank breach merged 3 reports into one CONFIRMED incident (priority 95), flagged a 25%+ figure conflict, and produced drafts. On a second run an ACSC report joined the same incident (4 reports, same ID), the confirming source switched to ACSC, and no duplicate alert fired.
- First run after deploy records everything as seen and sends no alerts, so you don't get flooded at deploy time.
- Dashboard tabs rendered in a headless browser with no page errors.
- Live latency and uptime numbers appear from the second collector cycle after merge. They are measured, not estimated.

## Security review

- No credentials in frontend code. The only new secret (`NTFY_TOPIC`) lives in GitHub Actions secrets and is never written to `data.json` or `state.json`.
- No protections disabled. Workflow permissions unchanged (`contents: write`, `actions: write`).
- All new text rendered through the existing HTML escaper; links go through the existing http/https check.
- Third-party CDN script removed.
- Remaining risks: feed content is untrusted (handled by escaping); Google News redirect links point to Google, not the publisher; anyone who learns the ntfy topic can read alerts.

## Known limits

- Organisation, country and sector come from headline text and can be wrong.
- "Confirmed (reports organisation confirmation)" relies on the outlet's report of a confirmation.
- Forex Factory calendar still has no actual results (unchanged).
- The public page can trail the collector by about 5 minutes because of GitHub's CDN cache.
