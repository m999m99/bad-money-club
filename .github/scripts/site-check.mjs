// Daily safety & link check for the public site. No dependencies (Node 20+).
// Writes status.json (latest result + history) to the directory given as argv[2]; results also print in the run log.
// Every check is a real request made at run time; nothing is assumed.
import fs from 'node:fs';
import path from 'node:path';

// Repo name comes from the workflow, so the check keeps working if the repository is renamed.
const REPO = (process.env.GITHUB_REPOSITORY || 'm999m99/bad-money-club').split('/')[1];
const SITE = `https://m999m99.github.io/${REPO}/`;
const DATA = `https://raw.githubusercontent.com/m999m99/${REPO}/monitor-data/data.json`;
const STORE_HOST = 'thebadmoneyclub.gumroad.com';
const PRODUCTS = [
  { name: 'Free checklist (Gumroad)', url: `https://${STORE_HOST}/l/hleecq`, expect: '72-Hour Blackout' },
  { name: 'Complete kit (Gumroad)', url: `https://${STORE_HOST}/l/hrwsur`, expect: 'Survival Kit' },
];
const PAGES = [
  { name: 'Main address (forwards to dashboard)', url: SITE, expect: "location.replace('monitor/'" },
  { name: 'Desktop dashboard', url: SITE + 'monitor/', expect: 'GLOBAL INTEL MONITOR' },
  { name: 'Mobile app', url: SITE + 'monitor/app/', expect: 'Intel Monitor' },
];
// Hosts the site is allowed to link to or load from. Anything else fails the check.
const ALLOWED = new Set([STORE_HOST, 'public-files.gumroad.com', 'fonts.googleapis.com', 'fonts.gstatic.com',
  'raw.githubusercontent.com', 'm999m99.github.io', 'www.forexfactory.com', 'github.com']);
const BANNED = [/snypratrades/i];
const SECRET = /(ghp_[A-Za-z0-9]{20,}|github_pat_|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{24,}|xox[bp]-|BEGIN (RSA|EC|OPENSSH) PRIVATE KEY)/;

const checks = [];
const add = (group, name, ok, detail) => checks.push({ group, name, ok: !!ok, detail });
async function get(url) {
  const t0 = Date.now();
  const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'bmc-site-check/1.0' }, signal: AbortSignal.timeout(20000) });
  return { r, body: await r.text(), ms: Date.now() - t0 };
}

for (const p of [...PAGES, ...PRODUCTS]) {
  const group = PRODUCTS.includes(p) ? 'Storefront' : 'Site';
  try {
    const { r, body, ms } = await get(p.url);
    const final = new URL(r.url);
    const okHost = group === 'Storefront' ? final.hostname === STORE_HOST : final.hostname === 'm999m99.github.io';
    const ok = r.ok && final.protocol === 'https:' && okHost && body.includes(p.expect);
    add(group, p.name, ok, ok ? `HTTPS ${r.status} · official address · ${ms} ms`
      : `status ${r.status}, landed on ${final.hostname}${body.includes(p.expect) ? '' : ', expected content missing'}`);
    if (group === 'Site' && r.ok) {
      const urls = [...body.matchAll(/(?:src|href|action)\s*=\s*"(https?:\/\/[^"]+)"/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
      const bad = urls.filter((u) => { try { return !ALLOWED.has(new URL(u).hostname); } catch { return true; } });
      const banned = urls.filter((u) => BANNED.some((b) => b.test(u)));
      const http = urls.filter((u) => u.startsWith('http:'));
      add('Links', `${p.name}: links & scripts`, !bad.length && !banned.length && !http.length,
        bad.length || banned.length || http.length ? `unexpected: ${[...new Set([...bad, ...banned, ...http])].slice(0, 5).join(', ')}` : `${urls.length} external links, all to approved addresses`);
      add('Security', `${p.name}: no exposed keys`, !SECRET.test(body), SECRET.test(body) ? 'key-like text found' : 'none found');
    }
  } catch (e) {
    add(group, p.name, false, `could not load (${e.name === 'TimeoutError' ? 'timeout' : e.message})`);
  }
}

// Product cover images shown on the home page (hosted by Gumroad)
for (const u of ['https://public-files.gumroad.com/3inmg461n9r62rhy0ka7l34tsels', 'https://public-files.gumroad.com/e8x4nz8lwn9p7xzmuegsoj7ommoa']) {
  try {
    const r = await fetch(u, { headers: { 'user-agent': 'bmc-site-check/1.0' }, signal: AbortSignal.timeout(20000) });
    const ct = r.headers.get('content-type') || '';
    add('Storefront', `Product image ${u.slice(-6)}`, r.ok && ct.startsWith('image/'), `${r.status} ${ct.split(';')[0]}`);
  } catch (e) { add('Storefront', `Product image ${u.slice(-6)}`, false, `could not load (${e.message})`); }
}

try {
  const { r, body } = await get(DATA);
  const d = JSON.parse(body);
  const age = (Date.now() - Date.parse(d.generatedAt)) / 60000;
  add('Data', 'Live data feed', r.ok && age < 45, `updated ${Math.round(age)} min ago`);
  // An item dated in the future sits above every real story until that date arrives.
  const future = (d.news?.items || []).filter((n) => Date.parse(n.publishedAt) > Date.parse(d.generatedAt) + 15 * 60000);
  add('Data', 'News: no future-dated items', !future.length, future.length ? `${future.length} found, e.g. ${future[0].source}: ${future[0].title.slice(0, 80)}` : 'none found');
  add('Security', 'Live data: no exposed keys', !SECRET.test(body), SECRET.test(body) ? 'key-like text found' : 'none found');
} catch (e) {
  add('Data', 'Live data feed', false, `could not load (${e.message})`);
}

const out = process.argv[2] || '.';
const file = path.join(out, 'status.json');
let prev = { history: [] };
try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
const now = new Date().toISOString();
const passed = checks.filter((c) => c.ok).length;
const status = {
  checkedAt: now, passed, total: checks.length, allPassed: passed === checks.length,
  runUrl: process.env.RUN_URL || null, checks,
  // Only the scheduled daily run (and manual runs) go into the public history;
  // runs triggered by editing the checker itself are test runs.
  history: [{ checkedAt: now, passed, total: checks.length, event: process.env.EVENT || 'manual' }, ...(prev.history || [])]
    .filter((h) => h.event === 'schedule' || h.event === 'workflow_dispatch').slice(0, 60),
};
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(file, JSON.stringify(status, null, 2));
for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  [${c.group}] ${c.name}: ${c.detail}`);
console.log(`${passed}/${checks.length} passed`);
// A failed daily run marks the workflow red, so GitHub emails the repo owner.
// Test runs (push) only report, because the live site can lag behind the change.
if (passed < checks.length && process.env.EVENT !== 'push') process.exitCode = 1;
