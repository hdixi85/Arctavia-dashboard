// A Meta-eladások böngésző-bővítményének próbája valódi Chromiumban, KITALÁLT Meta-oldallal (a helyi gépen; a valódi Metához semmi nem megy ki).
// Futtatás: futó szerver mellett (friss próba-adatbázis) → npm run e2e:bovitmeny
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import pg from 'pg';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.E2E_BASE ?? 'http://localhost:3000';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
const one = async (s, p = []) => (await db.query(s, p)).rows[0];
let bad = 0;
const check = (n, ok, x = '') => { if (!ok) bad++; console.log(`${ok ? '✔' : '✘'} ${n}${x && !ok ? ` – ${x}` : ''}`); };
const until = async (f, ms = 40_000) => { const t = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t > ms) return v; await new Promise((r) => setTimeout(r, 400)); } };

// ---- kitalált jelentés
const zip = (files) => { const a = [], d = []; let at = 0; for (const [n, t] of files) { const nb = Buffer.from(n), b = Buffer.from(t), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc32(b) >>> 0, 14); h.writeUInt32LE(b.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(nb.length, 26);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42); a.push(h, nb, b); d.push(c, nb); at += 30 + nb.length + b.length; }
  const x = Buffer.concat(d), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(x.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...a, x, e]); };
const iso = (d) => d.toISOString().slice(0, 10);
const now = new Date(), first = (back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
// elsején a folyó hónap jelentése még üres, abból nem lehet tanulni: ilyenkor az előző hónapéval tanítunk (2027-01-01: a próba minden hónap elsején elbukott)
const teach = now.getUTCDate() === 1 ? 1 : 0;
const report = (back) => { const out = []; for (let d = first(back); iso(d) < iso(now) && d.getUTCMonth() === first(back).getUTCMonth(); d = new Date(d.getTime() + 864e5)) { const x = iso(d);
  out.push([`${x}.csv`, `RH, 77, daily_detail, ${x} 00:00:00 PST, ${x} 23:59:59 PST, 1\nSH, 77, payment_detail\nCH, date, app_id, action_type, geo_country, payment_id, count, recv_currency, recv_amount, recv_usd_amount, dev_usd_amount, fb_usd_amount, tax_usd_amount\nSD, ${x}, 9001000000000009, S, HU, ${x.replace(/-/g, '')}, 1, EUR, 11, 12, 7, 3, 2\nSF, 1\nRF, 1\n`]); }
  return zip(out.length ? out : [['ures.csv', 'x']]); };
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const label = (b) => `${MONTH[first(b).getUTCMonth()]} ${first(b).getUTCFullYear()}`;
let login = false, moved = false, seenCookies = 0;
const cdn = 'files.fbcdn.net';
const work = mkdtempSync(path.join(tmpdir(), 'bov-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=proba', '-keyout', `${work}/k.pem`, '-out', `${work}/c.pem`], { stdio: 'ignore' });
const srv = https.createServer({ key: readFileSync(`${work}/k.pem`), cert: readFileSync(`${work}/c.pem`) }, (q, r) => {
  const u = new URL(q.url, `https://${q.headers.host}`), html = (t) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(t); };
  if (u.hostname === cdn) { if (q.headers.cookie) seenCookies++; r.setHeader('content-type', 'application/zip'); r.setHeader('content-disposition', 'attachment; filename="report.zip"'); return r.end(u.pathname === '/mas.zip' ? zip([['a.txt', 'nem jelentés']]) : report(Number(u.searchParams.get('b')))); }
  if (u.hostname !== 'developers.meta.com') return html('<h1>Log in</h1>');
  if (login) { r.statusCode = 302; r.setHeader('location', 'https://auth.belepes.test/login'); return r.end(); }
  if (u.pathname === '/blob.zip') return r.end(report(Number(u.searchParams.get('b'))));
  if (u.pathname === '/vr/manage/link/') return html(`<h1>Financial Reports</h1><a href="https://${cdn}/mas.zip" id=other>Other file</a>${moved ? '' : [0, 1].map((b) => `<p>${label(b)} <a class=dl href="https://${cdn}/r.zip?b=${b}">Monthly Report (.csv)</a></p>`).join('')}`);
  // a másik lehetséges alak: hónapválasztó menü + a böngészőben összerakott fájl
  return html(`<h1>Financial Reports</h1><div id=app></div><script>setTimeout(()=>{app.innerHTML='<button id=m>Select month</button><div id=l hidden>${[0, 1].map((b) => `<div role=option data-b=${b}>${label(b)}</div>`).join('')}</div><button id=d>Download</button>';let b=null;
    m.onclick=()=>{l.hidden=false};l.onclick=e=>{b=e.target.dataset.b;l.hidden=true};d.onclick=async()=>{if(b===null)return;const x=await fetch('/blob.zip?b='+b).then(r=>r.blob());const a=document.createElement('a');a.href=URL.createObjectURL(x);a.download='report.zip';a.click();URL.revokeObjectURL(a.href)}},700)</script>`);
}).listen(0);
await new Promise((r) => srv.once('listening', r));
const port = srv.address().port;

// ---- a bővítmény másolata: csak az app címe más
const ext = path.join(work, 'ext'); cpSync('extension/meta-eladasok', ext, { recursive: true });
for (const f of ['manifest.json', 'sw.js']) writeFileSync(path.join(ext, f), readFileSync(path.join(ext, f), 'utf8').replaceAll('https://arctavia-desk.onrender.com', new URL(BASE).origin));
const m = JSON.parse(readFileSync(path.join(ext, 'manifest.json'), 'utf8')); for (const k of [m.host_permissions, m.content_scripts[0].matches]) k[0] = `${new URL(BASE).protocol}//${new URL(BASE).hostname}/*`; writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(m));
const ctx = await chromium.launchPersistentContext(path.join(work, 'profil'), { channel: 'chromium', headless: true, ignoreHTTPSErrors: true, acceptDownloads: true, locale: 'hu-HU', viewport: { width: 1100, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP developers.meta.com 127.0.0.1:${port}, MAP ${cdn} 127.0.0.1:${port}, MAP auth.belepes.test 127.0.0.1:${port}`] });
try {
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 15_000 });
  const mem = () => sw.evaluate(() => chrome.storage.local.get(null));
  const page = await ctx.newPage();
  await page.goto(`${BASE}/belepes`); await page.fill('#email', 'dani@arctavia.games'); await page.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo'); await page.click('button:has-text("Belépés")'); await page.waitForURL('**/ma');
  const own = () => page.goto(`${BASE}/beallitasok/sajat-adatok`);
  await own();
  await page.waitForSelector('[data-testid=meta-auto]');
  await page.fill('[data-testid=meta-note]', 'Próba: szóbeli engedély'); await page.click('[data-testid=meta-auto-toggle]');
  check('engedély-megjegyzéssel bekapcsolható', !!(await until(() => one(`SELECT 1 FROM app_settings WHERE key = 'meta_fin' AND (value->>'auto')::boolean`))));
  await page.waitForFunction(() => /még nincs összekapcsolva/.test(document.querySelector('[data-testid=meta-ext-state]')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => null);
  // Dani 2026-12-29: „telepítsd a bővítményt”, pedig már fent volt – a gombnál azt írja, ami hiányzik (összekapcsolás), és ott helyben elintézhető
  await own(); await page.waitForSelector('[data-testid=refresh-pair]', { timeout: 8000 }).catch(() => null);
  check('fent lévő bővítménynél nem telepítést kér, hanem összekapcsolást', /fent van/.test(await page.textContent('[data-testid=refresh-meta]')) && !/telepít/.test(await page.textContent('[data-testid=refresh-meta]')));
  await page.click('[data-testid=refresh-pair]'); await until(async () => (await mem()).key?.startsWith('mu_'));
  check('összekapcsolás a frissítés gombjánál', !!(await until(async () => (await one(`SELECT 1 FROM meta_fin_keys WHERE revoked_at IS NULL AND version IS NOT NULL`)) && (await page.locator('[data-testid=refresh-pair]').count()) === 0, 15_000)));
  await page.click('[data-testid=meta-pair]');
  check('összekapcsolás egy gombbal', !!(await until(async () => (await mem()).key?.startsWith('mu_'))) && !!(await one(`SELECT 1 FROM meta_fin_keys WHERE version IS NOT NULL`)));

  const run = () => one(`SELECT id, status, code, days, source, message FROM meta_fin_runs ORDER BY requested_at DESC LIMIT 1`);
  const press = async () => { const old = (await run())?.id; await own(); await page.click('[data-testid=refresh-go]'); return until(async () => { const r = await run(); return r && r.id !== old && ['kesz', 'hiba'].includes(r.status) && r.source === 'gomb' ? r : null; }, 100_000); };
  const meta = await ctx.newPage();

  let r = await press();
  check('betanítás előtt: kiírja, hogy előbb meg kell mutatni', r?.code === 'nincs_tanitva', JSON.stringify(r));

  // más fájl: nem jelentés → nem küldi el, nem tanulja meg
  await meta.goto('https://developers.meta.com/vr/manage/link/'); await meta.click('#other'); await meta.waitForTimeout(2500);
  check('más letöltés: nem kerül az appba, és nem tanulja meg', !(await mem()).places && !(await one(`SELECT 1 FROM meta_fin_days`)));

  // 1. alak: sima letöltő link
  await meta.reload(); await meta.locator('.dl').nth(teach).click();
  check('betanítás: az egyszeri kézi letöltésből megtanulja, és a fájlt be is küldi', !!(await until(async () => (await mem()).places?.length === 1)) && !!(await until(() => one(`SELECT 1 FROM meta_fin_runs WHERE source = 'bovitmeny' AND status = 'kesz'`))), JSON.stringify(await mem()).replace(/mu_[\w-]+/, 'mu_…'));
  await db.query(`DELETE FROM meta_fin_days`);
  r = await press();
  const cov = await one(`SELECT min(day)::text AS a, max(day)::text AS b, count(*)::int AS n FROM meta_fin_days`);
  const yesterday = iso(new Date(now.getTime() - 864e5));
  check('egy kattintás: a folyó és (ha hiányzik) az előző hónap is megjön, tegnapig', r?.status === 'kesz' && cov.b === yesterday && cov.a === iso(first(1)), JSON.stringify([r, cov]));
  await page.waitForFunction(() => document.querySelector('[data-testid=refresh-meta]')?.dataset.state === 'kesz', null, { timeout: 15_000 }).catch(() => null);
  check('az oldal magától „Rendben”-re vált', (await page.getAttribute('[data-testid=refresh-meta]', 'data-state')) === 'kesz');
  check('a háttérben nyitott Meta-lap bezárul', ctx.pages().filter((p) => p.url().includes('developers.meta.com')).length === 1);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/144-meta-frissites.png`, fullPage: true });

  // 2. alak: hónapválasztó + blob
  await sw.evaluate(() => chrome.storage.local.remove('places')); await db.query(`DELETE FROM meta_fin_days`);
  await meta.goto('https://developers.meta.com/vr/manage/menu/'); await meta.click('#m'); await meta.locator('[role=option]').nth(teach).click(); await meta.click('#d');
  await until(async () => (await mem()).places?.length === 1); await db.query(`DELETE FROM meta_fin_days`);
  r = await press();
  const c2 = await one(`SELECT min(day)::text AS a, max(day)::text AS b FROM meta_fin_days`);
  check('másik oldalalak (hónapválasztó, a böngészőben készülő fájl): ott is egy kattintás', r?.status === 'kesz' && c2.b === yesterday && c2.a === iso(first(1)), JSON.stringify([r, c2, (await mem()).places]));

  // lejárt belépés: megáll és kiírja, nem kerül meg semmit
  login = true; await db.query(`DELETE FROM meta_fin_days`);
  r = await press();
  check('lejárt belépés: megáll, kiírja, és elöl hagyja a belépő lapot', r?.code === 'belepes' && ctx.pages().some((p) => p.url().includes('auth.belepes.test')) && !(await one(`SELECT 1 FROM meta_fin_days`)), JSON.stringify(r));
  login = false;

  // módosító gombot soha nem tanul meg
  await sw.evaluate(() => chrome.storage.local.remove('places'));
  await meta.goto('https://developers.meta.com/vr/manage/link/'); await meta.evaluate(() => { const b = document.createElement('button'); b.id = 'del'; b.textContent = 'Delete account'; document.body.append(b); });
  await meta.click('#del'); await meta.locator('.dl').nth(teach).click();
  await until(async () => (await mem()).issue, 8000);
  check('módosító gombot (pl. törlés) nem tanul meg', !(await mem()).places && /biztonságosan/.test((await mem()).issue ?? ''));

  // leválasztás
  await own(); page.once('dialog', (d) => d.accept()); await page.click('[data-testid=meta-key-revoke]');
  await until(() => one(`SELECT 1 FROM meta_fin_keys WHERE revoked_at IS NOT NULL`));
  await sw.evaluate(() => chrome.storage.local.set({ places: [{ url: 'https://developers.meta.com/', steps: [{ sig: 'x', index: 0 }] }] }));
  await page.evaluate(() => window.postMessage({ from: 'arctavia-app', type: 'indul', id: 'x' }, location.origin));
  check('leválasztás után a kulcs a gépről is törlődik', !!(await until(async () => !(await mem()).key, 10_000)));
} catch (e) { check('a próba végigfutott', false, String(e?.message ?? e).slice(0, 400)); } finally {
  await ctx.close(); srv.close(); await db.end(); rmSync(work, { recursive: true, force: true });
}
console.log(bad ? `✘ ${bad} hiba` : '✔ bővítmény: minden rendben');
process.exit(bad ? 1 : 0);
