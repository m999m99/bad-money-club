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
  'Heuristic composite, not a backtested model. Score = 30% incident velocity (Σ severity of 24h events / 400) + 25% Hormuz/Red Sea activity (8 pts per regional maritime event or Gulf/oil headline) + 20% critical cyber (10 pts per sev≥8 cyber event in 7d, 3 per cyber headline in 24h) + 25% Gold/WTI/Brent volatility (|Δ%| ÷ per-asset alert threshold, averaged). Calibrate thresholds against your own history before trading on it.';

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

  const components: ScoreComponent[] = [
    { key: 'velocity', label: '24h Incident Velocity', value: Math.round(velocity), weight: 0.3, detail: `${ev24.length} events · avg severity ${avgSev.toFixed(1)}` },
    { key: 'hormuz', label: 'Hormuz / Red Sea Activity', value: Math.round(hormuz), weight: 0.25, detail: `${regionalMaritime.length} regional maritime events + ${gulfHeadlines.length} Gulf/oil headlines` },
    { key: 'cyber', label: 'Critical Cyber Spike', value: Math.round(cyber), weight: 0.2, detail: `${critCyber.length} sev≥8 cyber events (7d) · ${cyberNews.length} cyber headlines (24h)` },
    { key: 'marketvol', label: 'Gold / Oil Volatility', value: Math.round(marketVol), weight: 0.25, detail: `XAU ${pctStr(gold?.changePct)} · WTI ${pctStr(wti?.changePct)} · Brent ${pctStr(brent?.changePct)}` },
  ];
  const score = Math.round(components.reduce((s, c) => s + c.value * c.weight, 0));
  const level: CorrelationResponse['level'] = score < 20 ? 'LOW' : score < 40 ? 'GUARDED' : score < 60 ? 'ELEVATED' : score < 80 ? 'HIGH' : 'SEVERE';

  /* ---------------- Patterns ---------------- */
  const signals: PatternSignal[] = [];

  // 1. Energy Chokepoint Squeeze
  {
    const f = [
      { label: 'Hormuz / ME maritime spike (≥6 hits in 24h)', met: hormuzHits >= 6, detail: `${hormuzHits} hits` },
      { label: 'WTI (CL=F) > +1.5%', met: (wti?.changePct ?? -Infinity) > 1.5, detail: pctStr(wti?.changePct) },
      { label: 'Gold (XAU) positive', met: (gold?.changePct ?? -Infinity) > 0, detail: pctStr(gold?.changePct) },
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
