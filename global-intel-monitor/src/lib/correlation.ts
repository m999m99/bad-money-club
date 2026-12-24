import { SCORE_FEEDS } from './news';
import { isAiInfraText, isCyberText } from './classify';
import { getEvents } from './events';
import { CHOKEPOINTS, inGulfRedSeaRegion, pointInPolygon } from './geo';
import { ASSETS, getMarkets } from './markets';
import { getNews } from './news';
import type { CorrelationResponse, EventsResponse, MarketsResponse, NewsResponse, PatternSignal, Quote, ScoreComponent } from './types';

const H = 3600_000;
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const pctStr = (v: number | null | undefined) => (v == null ? 'n/a' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`);
const fmt = (v: number, dp = 2) => v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });

export const METHODOLOGY =
  'Heuristic composite, not a backtested model. Score = 30% incident velocity (Σ severity of 24h events) + 25% Hormuz/Red Sea activity (regional maritime events + Gulf/oil headlines) + 20% critical cyber (10 pts per sev≥8 cyber event in 7d + 3 per cyber headline in 24h) + 25% Gold/WTI/Brent volatility (|Δ%| ÷ per-asset alert threshold, averaged). Each part is scored as the percentile of today\'s value within the monitor\'s own last 30 days (50 = a typical day, 90 = higher than 90% of the month), so the score shows how unusual conditions are, not an absolute level. Levels: LOW <35, GUARDED <50, ELEVATED <65, HIGH <80, SEVERE 80+. Until 24 h of samples exist, fixed scales are used. A month that is itself extreme becomes the new normal; compare with the raw counts shown.';

/* ---------------- Rolling baseline ----------------
 * The fixed scales (e.g. severity sum / 400) were exceeded every day once GDELT
 * conflict exports arrived, so three of four components sat at 100 and the score
 * could not show escalation. Each component is now the percentile of today's raw
 * value within the last 30 days of the monitor's own samples: 50 = a typical day,
 * 95 = higher than 95% of the past month. Until enough samples exist, the old fixed
 * scales are used and the dashboard says it is calibrating.
 */
export interface BaselineSample { t: string; r: [number, number, number, number] }
const BASELINE_DAYS = 30;
const SAMPLE_EVERY_MS = 30 * 60_000;
const MIN_SAMPLES = 48; // one full day at 30-minute spacing
const gb = globalThis as unknown as { __gimBaseline?: BaselineSample[] };
export function seedScoreBaseline(prev: unknown) {
  if (Array.isArray(prev)) gb.__gimBaseline = prev.filter((x) => x && typeof x.t === 'string' && Array.isArray(x.r) && x.r.length === 4);
}
export const scoreBaseline = (): BaselineSample[] => gb.__gimBaseline ?? [];

/** Mid-rank percentile of v among xs (ties count half), 0-100. */
function pctRank(xs: number[], v: number): number {
  let below = 0, equal = 0;
  for (const x of xs) { if (x < v) below++; else if (x === v) equal++; }
  return ((below + equal / 2) / xs.length) * 100;
}

export function computeCorrelation(m: MarketsResponse, ev: EventsResponse, nw: NewsResponse, now = Date.now()): CorrelationResponse {
  const q = (k: Quote['key']) => m.quotes.find((x) => x.key === k);
  const gold = q('XAU');
  const btc = q('BTC');
  const wti = q('WTI');
  const brent = q('BRENT');
  const dxy = q('DXY');

  // Only the score's original feeds count (see SCORE_FEEDS), so added sources don't shift it.
  const scored = (e: { source: string }) => !e.source.startsWith('News · ') || SCORE_FEEDS.has(e.source.slice(7));
  const ev24 = ev.events.filter((e) => scored(e) && now - new Date(e.timestamp).getTime() <= 24 * H);
  const ev7d = ev.events.filter((e) => scored(e) && now - new Date(e.timestamp).getTime() <= 7 * 24 * H);
  const news24 = nw.items.filter((n) => SCORE_FEEDS.has(n.source) && now - new Date(n.publishedAt).getTime() <= 24 * H);

  /* --- 1. incident velocity --- */
  const sevSum = ev24.reduce((s, e) => s + e.severity, 0);
  const avgSev = ev24.length ? sevSum / ev24.length : 0;
  const velocity = clamp((sevSum / 400) * 100);

  /* --- 2. Hormuz / Red Sea --- */
  const [hormuzPoly, babPoly] = [CHOKEPOINTS[0].polygon, CHOKEPOINTS[1].polygon];
  const regionalMaritime = ev24.filter(
    (e) =>
      pointInPolygon(e.lng, e.lat, hormuzPoly) ||
      pointInPolygon(e.lng, e.lat, babPoly) ||
      (e.category === 'MARITIME_HORMUZ' && inGulfRedSeaRegion(e.lng, e.lat)),
  );
  const gulfHeadlines = news24.filter(
    (n) => n.category === 'HORMUZ_OIL' && /\b(hormuz|tanker|iran|red sea|houthi|gulf|strait|saudi|shipping)\b/i.test(n.title),
  );
  const hormuzHits = regionalMaritime.length + gulfHeadlines.length;
  const hormuz = clamp(hormuzHits * 8);

  /* --- 3. critical cyber --- */
  const critCyber = ev7d.filter((e) => e.category === 'CYBER' && e.severity >= 8);
  const cyberNews = news24.filter((n) => isCyberText(`${n.title} ${n.summary}`));
  const cyber = clamp(critCyber.length * 10 + cyberNews.length * 3);

  /* --- 4. market volatility --- */
  const volParts = (['XAU', 'WTI', 'BRENT'] as const)
    .map((k) => {
      const qq = q(k);
      const thr = ASSETS.find((a) => a.key === k)!.volThresholdPct;
      return qq?.changePct == null ? null : Math.min(1, Math.abs(qq.changePct) / thr);
    })
    .filter((v): v is number => v != null);
  const marketVol = volParts.length ? clamp((volParts.reduce((a, b) => a + b, 0) / volParts.length) * 100) : 0;

  // Raw measurements, before any scaling.
  const raw: [number, number, number, number] = [
    sevSum,
    hormuzHits,
    critCyber.length * 10 + cyberNews.length * 3,
    volParts.length ? volParts.reduce((a, b) => a + b, 0) / volParts.length : 0,
  ];
  const fixed = [velocity, hormuz, cyber, marketVol];
  const all = scoreBaseline();
  const recent = all.filter((x) => now - Date.parse(x.t) <= BASELINE_DAYS * 24 * H);
  const calibrated = recent.length >= MIN_SAMPLES;
  const val = (i: number) => Math.round(calibrated ? pctRank(recent.map((x) => x.r[i]), raw[i]) : fixed[i]);
  const vs = (i: number) => (calibrated ? ` · vs 30d: higher than ${val(i)}%` : '');

  const components: ScoreComponent[] = [
    { key: 'velocity', label: '24h Incident Velocity', value: val(0), raw: raw[0], weight: 0.3, detail: `${ev24.length} events · avg severity ${avgSev.toFixed(1)}${vs(0)}` },
    { key: 'hormuz', label: 'Hormuz / Red Sea Activity', value: val(1), raw: raw[1], weight: 0.25, detail: `${regionalMaritime.length} regional maritime events + ${gulfHeadlines.length} Gulf/oil headlines${vs(1)}` },
    { key: 'cyber', label: 'Critical Cyber Spike', value: val(2), raw: raw[2], weight: 0.2, detail: `${critCyber.length} sev≥8 cyber events (7d) · ${cyberNews.length} cyber headlines (24h)${vs(2)}` },
    { key: 'marketvol', label: 'Gold / Oil Volatility', value: val(3), raw: Number(raw[3].toFixed(4)), weight: 0.25, detail: `Gold ${pctStr(gold?.changePct)} · WTI ${pctStr(wti?.changePct)} · Brent ${pctStr(brent?.changePct)}${vs(3)}` },
  ];
  const score = Math.round(components.reduce((s, c) => s + c.value * c.weight, 0));
  // Percentile components average about 50 on a normal day, so the bands sit higher:
  // SEVERE needs most components in roughly their top fifth at the same time.
  const level: CorrelationResponse['level'] = calibrated
    ? score < 35 ? 'LOW' : score < 50 ? 'GUARDED' : score < 65 ? 'ELEVATED' : score < 80 ? 'HIGH' : 'SEVERE'
    : score < 20 ? 'LOW' : score < 40 ? 'GUARDED' : score < 60 ? 'ELEVATED' : score < 80 ? 'HIGH' : 'SEVERE';
  const calibration = { mode: calibrated ? ('percentile' as const) : ('fixed' as const), samples: recent.length, needed: MIN_SAMPLES, windowDays: BASELINE_DAYS };

  // Record this measurement (after scoring, so today isn't ranked against itself), thinned to one per 30 min.
  const last = all[all.length - 1];
  if (!last || now - Date.parse(last.t) >= SAMPLE_EVERY_MS) {
    gb.__gimBaseline = [...recent, { t: new Date(now).toISOString(), r: [raw[0], raw[1], raw[2], Number(raw[3].toFixed(4))] }];
  }

  /* ---------------- Patterns ---------------- */
  const signals: PatternSignal[] = [];

  // 1. Energy Chokepoint Squeeze
  {
    const f = [
      { label: 'Hormuz / ME maritime spike (≥6 hits in 24h)', met: hormuzHits >= 6, detail: `${hormuzHits} hits` },
      { label: 'WTI (CL=F) > +1.5%', met: (wti?.changePct ?? -Infinity) > 1.5, detail: pctStr(wti?.changePct) },
      { label: 'Gold futures positive', met: (gold?.changePct ?? -Infinity) > 0, detail: pctStr(gold?.changePct) },
    ];
    const watch: string[] = [];
    if (wti?.price != null && wti.prevClose != null) {
      watch.push(`WTI intraday high ${wti.dayHigh != null ? '$' + fmt(wti.dayHigh) : 'n/a'} — break = momentum continuation`);
      watch.push(`WTI +3% / +5% vs prior close: $${fmt(wti.prevClose * 1.03)} / $${fmt(wti.prevClose * 1.05)}`);
    }
    if (brent?.prevClose != null) watch.push(`Brent +5% shock level: $${fmt(brent.prevClose * 1.05)}`);
    if (gold?.prevClose != null) watch.push(`Gold +1% / +2% vs prior close: $${fmt(gold.prevClose * 1.01)} / $${fmt(gold.prevClose * 1.02)}`);
    watch.push('Fade risk: if oil gives back >50% of the spike within the session, treat as headline-only');
    signals.push({
      id: 'energy-squeeze',
      name: 'Energy Chokepoint Squeeze',
      active: f.every((x) => x.met),
      confidence: f.filter((x) => x.met).length / f.length,
      description: 'Gulf maritime/conflict escalation coinciding with a crude bid and gold strength — classic supply-shock + flight-to-safety setup.',
      precedent: [
        'Sep 2019 Abqaiq/Khurais drone strikes: Brent settled ~+14.6% next session; spike largely faded within ~2 weeks.',
        'Jan 2020 Soleimani strike: Brent ~+3.5%, gold ~+1.5% on the day; both retraced within days after de-escalation.',
        'Jun 2025 Israel–Iran strikes: Brent ~+7% on the day; premium unwound after ceasefire ~10 days later.',
        'Pattern: geopolitical oil spikes without actual supply loss have historically mean-reverted fast.',
      ],
      watch,
      factors: f,
    });
  }

  // 2. Cyber-Infrastructure Contagion
  {
    const cyberEv24 = ev24.filter((e) => e.category === 'CYBER').length;
    const recentKev = ev.events.filter((e) => e.source === 'CISA KEV' && now - new Date(e.timestamp).getTime() <= 48 * H).length;
    const aiInfraHeadlines = news24.filter((n) => isAiInfraText(n.title) && /\b(outage|grid|blackout|data ?cent|cable|telecom|cloud|chip|ai|attack|disrupt)/i.test(n.title)).length;
    const ransomKev = ev7d.filter((e) => e.source === 'CISA KEV' && e.severity >= 9).length;
    const f = [
      { label: 'Cyber alert surge (≥15 cyber events 24h or ≥3 KEV adds 48h)', met: cyberEv24 >= 15 || recentKev >= 3, detail: `${cyberEv24} cyber events · ${recentKev} KEV adds` },
      { label: 'AI / telecom / grid headlines ≥3 (24h)', met: aiInfraHeadlines >= 3, detail: `${aiInfraHeadlines} headlines` },
      { label: 'High-severity KEV (ransomware-linked or fresh) in 7d', met: ransomKev >= 1, detail: `${ransomKev} entries` },
    ];
    signals.push({
      id: 'cyber-contagion',
      name: 'Cyber-Infrastructure Contagion',
      active: f[0].met && f[1].met,
      confidence: f.filter((x) => x.met).length / f.length,
      description: 'Rising exploitation telemetry overlapping with AI/telecom/grid disruption news — systemic disruption risk. Watch defensive tech (cyber equities) bid and DXY as a risk-off proxy.',
      precedent: [
        'Jun 2017 NotPetya: Maersk/Merck operations halted; est. ~$10B global damage.',
        'May 2021 Colonial Pipeline ransomware: 5-day shutdown, US gasoline futures spiked to multi-year highs.',
        'Jul 2024 CrowdStrike update failure: ~8.5M Windows hosts down; CRWD fell ~11% next session.',
      ],
      watch: [
        `DXY now ${pctStr(dxy?.changePct)} — a DXY bid alongside this pattern signals risk-off rotation`,
        'Cyber-security equity basket (e.g. HACK/CIBR ETFs) relative strength vs Nasdaq',
        'Any KEV entry tagged "Known" ransomware use against energy/telecom vendors',
      ],
      factors: f,
    });
  }

  // 3. Macro Liquidity & Safe-Haven Divergence
  {
    const dxyPct = dxy?.changePct ?? null;
    const f = [
      { label: 'Gold rising', met: (gold?.changePct ?? -Infinity) > 0, detail: pctStr(gold?.changePct) },
      { label: 'BTC rising', met: (btc?.changePct ?? -Infinity) > 0, detail: pctStr(btc?.changePct) },
      { label: 'DXY weakening (≤ −0.2%) or spiking (≥ +0.5%)', met: dxyPct != null && (dxyPct <= -0.2 || dxyPct >= 0.5), detail: pctStr(dxyPct) },
    ];
    const mode = dxyPct != null && dxyPct >= 0.5 ? 'DXY SPIKE variant: hard assets bid despite dollar strength → stress/hedging demand' : 'DXY WEAKNESS variant: debasement / rate-cut hedging';
    signals.push({
      id: 'safe-haven-divergence',
      name: 'Macro Liquidity & Safe-Haven Divergence',
      active: f.every((x) => x.met),
      confidence: f.filter((x) => x.met).length / f.length,
      description: `Gold and BTC bid together while the dollar moves sharply — sovereign-debt / rate-shift hedging. ${mode}.`,
      precedent: [
        'Mar 2023 SVB/regional-bank stress: gold and BTC both rallied as DXY fell on rate-cut repricing.',
        'H1 2025: DXY posted its weakest first half in decades while gold and BTC set record highs.',
      ],
      watch: [
        gold?.dayHigh != null ? `Gold intraday high $${fmt(gold.dayHigh)}` : 'Gold intraday high n/a',
        btc?.dayHigh != null ? `BTC 24h high $${fmt(btc.dayHigh, 0)}` : 'BTC 24h high n/a',
        dxy?.price != null ? `DXY ${fmt(dxy.price, 3)} — confirm with US 10Y yield direction (not monitored here)` : 'DXY n/a',
      ],
      factors: f,
    });
  }

  const live = (arr: { status: string }[]) => (arr.length ? arr.filter((s) => s.status !== 'DOWN').length / arr.length : 0);

  return {
    score,
    level,
    components,
    calibration,
    signals,
    dataQuality: {
      markets: live(m.quotes),
      events: live(ev.sources),
      news: live(nw.sources),
    },
    fetchedAt: new Date(now).toISOString(),
    methodology: METHODOLOGY,
  };
}

export async function getCorrelation(): Promise<CorrelationResponse> {
  const [m, ev, nw] = await Promise.all([getMarkets(), getEvents(), getNews()]);
  return computeCorrelation(m, ev, nw);
}
