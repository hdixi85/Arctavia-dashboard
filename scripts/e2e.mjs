// Végponttól végpontig teszt keskeny mobilkijelzőn (iPhone 13 méret), a futó szerver ellen.
// Futtatás: npm run db:reset && npm run build && npm start   (másik terminálban)  →  npm run e2e
// Lefedi az 1. fázis (Levelek, küldés, köteg, hibák), a 2. fázis (projektek, emlékeztetők, kuka, Asztalon, pénzügy)
// és a 3. fázis (utánkövetés, projektjavaslat, feladói szabály, AI-állapot, jelszó) elfogadási feltételeit.
import { createRequire } from 'node:module';
// playwright: helyben `npm i -D playwright && npx playwright install chromium`
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { mkdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const BASE = process.env.E2E_BASE ?? 'http://localhost:3000';
const DB = process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/arctavia_desk';
const SHOTS = process.env.E2E_SHOTS ?? 'e2e-screens';
mkdirSync(SHOTS, { recursive: true });
const db = new pg.Client({ connectionString: DB });
await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const results = [];
// a meeting létrehozásánál megjelenő megerősítést is elfogadjuk
const check = (name, ok, extra = '') => { results.push({ name, ok, extra }); console.log(`${ok ? '✔' : '✘'} ${name}${extra ? ' – ' + extra : ''}`); };

// ál-videótár (R2 helyett): a szerver R2_TEST_ENDPOINT=http://127.0.0.1:3199 beállítással ide aláír, a böngésző ide tölt fel
const storeFiles = new Map();
const r2Server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), k = u.pathname, chunks = [], signed = u.searchParams.has('X-Amz-Signature');
  res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', 'content-type'); res.setHeader('access-control-allow-methods', 'PUT');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  if (!signed) return res.writeHead(403).end();
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    if (req.method === 'PUT') { storeFiles.set(k, Buffer.concat(chunks)); return res.writeHead(200).end(); }
    if (req.method === 'DELETE') { storeFiles.delete(k); return res.writeHead(204).end(); }
    const f = storeFiles.get(k); if (!f) return res.writeHead(404).end();
    res.setHeader('etag', `"${createHash('md5').update(f).digest('hex')}"`); res.setHeader('content-type', 'video/webm'); res.setHeader('accept-ranges', 'bytes');
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    if (m) { const a = Number(m[1]), b = Math.min(m[2] ? Number(m[2]) : f.length - 1, f.length - 1); res.writeHead(206, { 'content-range': `bytes ${a}-${b}/${f.length}`, 'content-length': b - a + 1 }); return res.end(f.subarray(a, b + 1)); }
    res.writeHead(200, { 'content-length': f.length }); res.end(req.method === 'HEAD' ? undefined : f);
  });
}).listen(3199, '127.0.0.1');
const browser = await chromium.launch();
// Beállítások: az összecsukott szakaszokat a próba betöltés után kinyitja (az alapállapotot külön ellenőrizzük: „menü 2. lépés”)
const openSecs = (p) => p.evaluate(() => { if (location.pathname === '/beallitasok') document.querySelectorAll('details.set-sec:not([open])').forEach((d) => { d.open = true; }); }).catch(() => null);
// a betöltési váz (loading.tsx) után jön a tartalom: minden oldalnyitás megvárja, különben az azonnali ellenőrzés a vázat nézné (2026-12-30)
const shown = (p) => p.waitForFunction(() => !document.querySelector('.skeleton'), null, { timeout: 15000 }).catch(() => null);
const rawContext = browser.newContext.bind(browser);
browser.newContext = async (o) => {
  const c = await rawContext(o); await c.addCookies([{ name: 'ma_nezet', value: 'egyben', url: BASE }]);   // a régi ellenőrzések a Ma teljes nézetét nézik; az egyesével nézetnek külön blokkja van
  const np = c.newPage.bind(c);
  c.newPage = async () => { const p = await np(); for (const m of ['goto', 'reload']) { const f = p[m].bind(p); p[m] = async (...a) => { const x = await f(...a); await shown(p); await openSecs(p); return x; }; } return p; };
  return c;
};
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
// Dani 2026-12-30: a levél oldalán a részletek összecsukva vannak. A részleteket vizsgáló ellenőrzésekhez itt magától kinyitjuk; az összecsukott alapállapotot külön pont nézi.
await ctx.addInitScript(() => { const seen = new WeakSet(); const go = () => { if (sessionStorage.getItem('e2e-zarva')) return; document.querySelectorAll('details.fold').forEach((d) => { if (!seen.has(d)) { seen.add(d); d.open = true; } }); };
  new MutationObserver(go).observe(document, { childList: true, subtree: true }); });
// HAPTIC_FORCE=1: a teljes próba az iPhone-os kapcsoló-réteggel fut (minden gomb a rétegen át kapja a koppintást)
if (process.env.HAPTIC_FORCE) await ctx.addInitScript(() => { try { localStorage.setItem('arctavia.hapticOverlay', 'force'); } catch {} });
const page = await ctx.newPage();
if (process.env.HAPTIC_FORCE) {
  // a BE / KI kapcsolónál az ujj a sort (a réteget) éri, nem magát a jelölőnégyzetet – a próba is oda koppint
  const L = Object.getPrototypeOf(page.locator('body')); const click = L.click;
  const target = async (l) => (await l.evaluate((e) => e.matches('label.toggle input')).catch(() => false)) ? l.locator('xpath=ancestor::label[1]') : l;
  L.click = async function (o) { return click.call(await target(this), o); };
  for (const [name, want] of [['check', true], ['uncheck', false]]) {
    const orig = L[name];
    L[name] = async function (o) { const t = await target(this); if (t === this) return orig.call(this, o); if ((await this.isChecked()) !== want) await click.call(t, o); };
  }
  const P = Object.getPrototypeOf(page);
  for (const name of ['click', 'check', 'uncheck']) P[name] = function (sel, o) { return this.locator(sel).first()[name](o); };
}
// a betöltési váz (loading.tsx) után a tartalom streamelve érkezik: minden oldalváltás után megvárjuk, hogy a váz eltűnjön
const rawGoto = page.goto.bind(page);
page.goto = async (u, o) => { const r = await rawGoto(u, o); await page.waitForFunction(() => !document.querySelector(".skeleton"), null, { timeout: 15000 }).catch(() => {}); return r; };
const rawReload = page.reload.bind(page);
page.reload = async (o) => { const r = await rawReload(o); await page.waitForFunction(() => !document.querySelector(".skeleton"), null, { timeout: 15000 }).catch(() => {}); return r; };
const errors = [];
page.on('pageerror', (e) => errors.push(e.message + ' @ ' + page.url().replace(BASE, '')));   // az oldal címe is (hibakereséshez)
// Ma oldal: a „Minden más” rész (Dani 2026-12-26) alapból becsukva – ami benne van, azt előbb ki kell nyitni
const openRest = async (pg = page) => { const d = pg.locator('[data-testid=ov-rest]'); if (await d.count() && !(await d.evaluate((e) => e.open))) { await d.locator(':scope > summary').click(); await pg.waitForTimeout(150); } };
const noOverflow = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });

try {
  // 1) Belépés
  await page.goto(BASE + '/levelek');
  check('bejelentkezés nélkül a belépő oldalra irányít', page.url().includes('/belepes'));
  {
    // a válasz TÖRZSÉBEN sem lehet adat belépés nélkül (nem csak az átirányítás számít)
    const leak = [];
    for (const pth of ['/levelek', '/ma', '/projektek', '/asztalon', '/jatekok', '/kreatorok', '/kampanyok', '/beallitasok']) {
      const r = await fetch(BASE + pth, { redirect: 'manual' }); const t = await r.text();
      if (/Agreement draft|legal@stonepine|Publishing pitch|Rustwood|Lantern Drift/.test(t)) leak.push(pth);
    }
    check('belépés nélkül egyetlen oldal válaszában sincs adat', leak.length === 0, leak.join(', '));
  }
  await page.fill('#email', 'dani@arctavia.games');
  await page.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
  await page.click('button:has-text("Belépés")');
  await page.waitForURL('**/ma');   // belépés után a szerep szerinti kezdőoldal (Admin: Ma)
  await page.goto(BASE + '/levelek');
  await page.waitForSelector('[data-testid=mail-card]');
  { const mine = await page.textContent('[data-testid=mail-mine]'); await page.goto(BASE + '/ma'); const maN = (await page.textContent('[data-testid=kpi-dontes]')) ?? ''; await page.goto(BASE + '/levelek'); await page.waitForSelector('[data-testid=mail-card]');
    const n = Number(/(\d+) levél/.exec(mine)?.[1] ?? 0), m = Number(/(\d+) levél/.exec(maN)?.[1] ?? /\d+/.exec(maN)?.[0] ?? 0);
    check('Levelek: „Rád vár” ugyanannyi levél, mint a Ma oldalon', n === m && n > 0, `${mine} / ${maN}`); }
  check('lejárt teendők száma külön látszik', await page.isVisible('[data-testid=kpi-lejart]'));
  check('mobilon nincs vízszintes túlcsordulás (Levelek)', await noOverflow());
  const firstCard = await page.textContent('[data-testid=mail-card]');
  check('a kártyán csak a lényeg: prioritás, játék, letöltés (hosszú összefoglaló nélkül)', /Magas|Közepes|Alacsony/.test(firstCard) && /Letölthető|Nincs letöltés/.test(firstCard) && (await page.locator('[data-testid=mail-card] .gist').count()) === 0);
  const ldCard = (await page.textContent('[data-testid=mail-card]:has-text("Lantern Drift")')) ?? '';
  check('pitch-kártya: játék neve és letöltés látszik', ldCard.includes('Lantern Drift') && /Letölthető|Nincs letöltés/.test(ldCard), ldCard.slice(0, 120));
  await shot('01-levelek');

  // 2) Teljes levél megnyitása, előzmények, melléklet, szerkesztés
  await page.click('[data-testid=mail-card] a.subj:has-text("Nordlight Racers")');
  await page.waitForSelector('[data-testid=messages]');
  check('a teljes eredeti levél megnyílik', await page.isVisible('text=Milestone 3 build is uploaded'));
  check('mellékletek és címzettek látszanak', await page.isVisible('text=M3_changelog.pdf') && await page.isVisible('text=ops@polarpixel.example'));
  check('mobilon nincs vízszintes túlcsordulás (levél)', await noOverflow());
  await shot('02-level-reszletek');
  await page.goto(BASE + '/levelek?f=dontes');

  // 3) Egyedi küldés szerkesztéssel, BCC az előnézetben, dupla koppintás
  await page.click('[data-testid=mail-card] a.subj:has-text("Rustwood Tactics")');
  await page.waitForSelector('[data-testid=draft-body]');
  const body = await page.inputValue('[data-testid=draft-body]');
  await page.fill('[data-testid=draft-body]', body.replace('Thank you for reaching out', 'Thank you very much for reaching out'));
  // Dani 2027-01-01 (képernyőkép: „Ez nem tolt be”): megszakadt előnézet nem maradhat örökre „betöltése…”-n
  let cut = 0;
  await page.route('**/api/drafts/*/preview', (r) => { cut++; return r.abort(); });
  await page.click('[data-testid=detail-send]');
  await page.waitForSelector('[data-testid=preview-retry]', { timeout: 10000 }).catch(() => null);
  check('megszakadt előnézet: magától újrapróbálja, utána hibaüzenet és „Újra” gomb, nem örök „betöltése…”', cut === 2 && await page.isVisible('[data-testid=preview-retry]') && !(await page.isVisible('text=Előnézet betöltése…')), `${cut} kérés`);
  await shot('03a-elonezet-hiba');
  await page.unroute('**/api/drafts/*/preview');
  await page.click('[data-testid=preview-retry]');
  await page.waitForSelector('[data-testid=pv-mark]');
  check('„Újra” után az előnézet megjelenik', await page.isVisible('[data-testid=confirm-send]'));
  const ccText = await page.textContent('[data-testid=pv-cc]');
  check('az előnézet mutatja Márkot CC-ben (alapértelmezés)', ccText.includes('mark.ablonczy@arctavia.games') && (await page.textContent('[data-testid=pv-mark]')).includes('CC'));
  check('…és nincs külön BCC (sosem mindkettő)', !(await page.isVisible('[data-testid=pv-bcc]')));
  check('az előnézet mutatja a tényleges címzettet', (await page.textContent('[data-testid=pv-to]')).includes('theo@quietfox.example'));
  await shot('03-kuldes-elonezet');
  await page.dblclick('[data-testid=confirm-send]');   // dupla koppintás
  await page.waitForSelector('[data-testid=send-result]');
  check('egyedi küldés sikeres', (await page.textContent('[data-testid=send-result]')).includes('Elküldve'));
  const rust = await one(`SELECT count(*)::int n FROM demo_mailbox WHERE direction='out' AND subject ILIKE '%Rustwood%' AND provider_message_id LIKE 'demo-out-%'`);
  check('dupla koppintás után is pontosan egy levél ment el', rust.n === 1, `${rust.n} db`);
  const ccRow = await one(`SELECT cc_addrs, bcc_addrs FROM demo_mailbox WHERE subject ILIKE '%Rustwood%' AND provider_message_id LIKE 'demo-out-%'`);
  check('a szimulált elküldött levélen Márk CC-ben van, BCC-ben nem', JSON.stringify(ccRow.cc_addrs) === '["mark.ablonczy@arctavia.games"]' && ccRow.bcc_addrs.length === 0);
  const ver = await one(`SELECT a.draft_version, a.draft_edited FROM send_approvals a JOIN drafts d ON d.id=a.draft_id JOIN mail_threads t ON t.id=d.thread_id WHERE t.subject ILIKE '%Rustwood%'`);
  check('a jóváhagyás a szerkesztett verzióhoz kötött', ver.draft_version === 2 && ver.draft_edited === true);
  await shot('04-kuldes-eredmeny');
  // Dani 2026-12-27: sikeres küldés után az ablak magától bezárul, és a lista jön vissza, a levél nélkül
  await page.waitForURL(/\/levelek\?f=dontes/, { timeout: 10000 }).catch(() => null);
  await page.waitForSelector('[data-testid=mail-card]:has-text("Rustwood Tactics")', { state: 'detached', timeout: 10000 }).catch(() => null);
  check('sikeres küldés után: ablak bezárva, vissza a listára, az elküldött levél már nincs rajta', page.url().includes('/levelek?f=dontes') && !(await page.isVisible('.sheet')) && !(await page.isVisible('[data-testid=mail-card]:has-text("Rustwood Tactics")')), page.url());

  // 4) Időközben érkezett új levél: nyitott előnézet után új levél jön → nem küld
  await page.goto(BASE + '/levelek?f=dontes');
  await page.click('[data-testid=mail-card] a.subj:has-text("Lantern Drift")');
  await page.waitForSelector('[data-testid=detail-send]');
  // levélnézet A-vázlat (Dani 2026-12-18): „Mit válaszolnánk” gyors Elküldöm / Átírom gombbal, a Válasz-szerkesztő fölött
  check('levélnézet: „Mit válaszolnánk” gyors Elküldöm / Átírom gombbal, a szerkesztő fölött', await page.isVisible('[data-testid=quick-send]') && await page.isVisible('[data-testid=quick-edit]')
    && await page.evaluate(() => { const a = document.querySelector('[data-testid=draft-summary]'), b = document.getElementById('valasz'); return !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }));
  await page.click('[data-testid=detail-send]');
  await page.waitForSelector('[data-testid=confirm-send]');
  const threadId = page.url().split('/').pop();
  await page.evaluate(async (id) => fetch('/api/demo/incoming', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId: id }) }), threadId);
  await page.click('[data-testid=confirm-send]');
  await page.waitForSelector('[data-testid=send-result]');
  const stale = await page.textContent('[data-testid=send-result]');
  check('időközben érkezett levélnél a küldés elutasítva', /nem aktuális|új levél/.test(stale), stale.trim().slice(0, 80));
  const lantern = await one(`SELECT count(*)::int n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%' AND subject ILIKE '%Lantern%'`);
  check('…és nem ment ki levél', lantern.n === 0);
  await page.click('button:has-text("Bezár")');

  // 5) OK mindegyik: kijelölés, kivétel, részleges hiba, bizonytalan → visszaellenőrzés
  // kockázatos (szerződéses) tervezet: külön jóváhagyás kell, ezért az „OK mindegyik” nem is számolja bele
  await db.query(`UPDATE drafts SET risk_flags = '{szerzodes}', risk_note = 'Szerződéses kérdés.' WHERE status = 'aktiv' AND thread_id IN (SELECT id FROM mail_threads WHERE subject ILIKE '%Lantern Drift%')`);
  await page.goto(BASE + '/levelek?f=dontes');
  await page.waitForSelector('[data-testid=mail-card]');
  // Dani 2026-12-22: „két-három helyen ne lehessen ugyanazt csinálni” – a Levelek listájában nincs küldés és lezárás, csak megnyitás
  check('Levelek: nincs küldés / lezárás / „OK mindegyik” a listában, csak megnyitás és link a Ma oldalra',
    (await page.locator('[data-testid=ok-all], [data-testid=ok-send], [data-testid=no-reply]').count()) === 0
      && (await page.locator('[data-testid=card-open]').count()) === (await page.locator('[data-testid=mail-card]').count()) && await page.isVisible('[data-testid=mail-mine][href="/ma"]'));
  await page.goto(BASE + '/ma');
  const okAll = await page.textContent('[data-testid=ov-ok-all]');
  await page.click('[data-testid=ov-ok-all]');
  await page.waitForSelector('[data-testid=batch-item]');
  check('a köteg mutatja a darabszámot', /levél<\/b> kijelölve|levél kijelölve/.test(await page.innerHTML('[data-testid=batch-count]')));
  const nBatch = await page.locator('[data-testid=batch-item]').count();
  check('az „OK mindegyik” pontosan a küldhetők számát mutatja', okAll.includes(`Minden OK – ${nBatch} kész`), `${okAll} / ${nBatch}`);
  check('a kockázatos levél kimarad a kötegből', !(await page.isVisible('[data-testid=batch-item]:has-text("Lantern Drift")')));
  check('AI-feldolgozásra váró levél nincs a kötegben', !(await page.isVisible('[data-testid=batch-item]:has-text("Agreement draft")')));
  {
    const sb = await page.locator('[data-testid=sheet-back]').boundingBox();
    const vw = page.viewportSize().width;
    check('OK mindegyik: van látható Vissza gomb', !!sb && sb.x >= 0 && sb.x + sb.width <= vw, JSON.stringify(sb));
    const ov = await page.evaluate(() => { const s = document.querySelector('.sheet'); return s.scrollWidth - s.clientWidth; });
    check('OK mindegyik: nem lóg ki oldalra', ov <= 1, `${ov}px`);
  }
  // egy kijelölt levél kivétele
  const box = page.locator('[data-testid=batch-item] input[type=checkbox][aria-label*="Free Steam key"]');
  const firstSubj = await box.getAttribute('aria-label');
  await box.uncheck();
  await shot('05-ok-mindegyik');
  await page.click('[data-testid=batch-send]');
  await page.waitForSelector('text=levél elküldve');
  const html = await page.content();
  check('kötegelt küldés: levélszintű sikeres állapot', html.includes('Elküldve'));
  check('kötegelt küldés: levélszintű sikertelen állapot (részleges hiba)', html.includes('Sikertelen'));
  check('kötegelt küldés: ellenőrzés alatti állapot', html.includes('Ellenőrzés alatt'));
  const removed = await one(`SELECT count(*)::int n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%' AND subject = $1`, [firstSubj.replace('Kijelölés: ', '')]);
  check('a kivett levél nem ment el', removed.n === 0);
  await page.click('button:has-text("Visszaellenőrzés")');
  await page.waitForTimeout(800);
  const tid = await one(`SELECT j.status FROM send_jobs j JOIN send_approvals a ON a.id=j.approval_id WHERE a.subject ILIKE '%időtúllépéssel%'`);
  check('a bizonytalan küldés visszaellenőrizhető', tid.status === 'elkuldve');
  const dup = await one(`SELECT count(*)::int n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%' AND subject ILIKE '%időtúllépéssel%'`);
  check('a visszaellenőrzés után sem ment el kétszer', dup.n === 1);
  await shot('06-koteg-eredmeny');
  await page.click('button:has-text("Bezár")');

  // 6) Hiányzó Márk-cím → blokkolt küldés + egyértelmű jelzés
  await db.query(`INSERT INTO app_settings (key, value) VALUES ('mail_bcc_address', '""') ON CONFLICT (key) DO UPDATE SET value = '""'`);
  await page.goto(BASE + '/levelek?f=dontes');
  check('hiányzó Márk-címnél jól látható beállítási jelzés', await page.isVisible('text=A küldés blokkolva'));
  await page.goto(BASE + '/ma');
  await page.click('[data-testid=ov-ok] >> nth=0');
  await page.waitForSelector('text=Beállítási hiba');
  check('…és a küldés gomb tiltott', await page.isDisabled('[data-testid=confirm-send]'));
  await shot('07-hianyzo-bcc');
  await page.click('button:has-text("Bezár")');
  await db.query(`DELETE FROM app_settings WHERE key = 'mail_bcc_address'`);

  // 7) Beállítások: kapcsolat, mérőszámok, napló
  await page.goto(BASE + '/beallitasok');
  check('a beállításokban látszik, melyik kapcsolat él', await page.isVisible('text=Demó postafiók'));
  // UI 8. szakasz (Dani 2026-12-21): „Mi fut most?” összesítő – minden sor zöld / piros / narancs / szürke jelzéssel; a vészleállítás egységes kapcsoló
  check('Beállítások: „Mi fut most?” összesítő, soronként állapotjel; fülek: Általános · Levelezés · Projektek · Marketing',
    await page.isVisible('[data-testid=running-overview]') && (await page.locator('[data-testid=running-row]').count()) >= 8
    && (await page.locator('[data-testid=running-row]:not([data-status])').count()) === 0 && (await page.locator('[data-testid^=set-tab-]').count()) === 4
    && (await page.locator('[data-testid=stop-email-switch][role=switch]').count()) === 1);
  check('a napló rögzíti a jóváhagyást', await page.isVisible('text=Küldés jóváhagyva'));
  // UI 11. szakasz (Dani 2026-12-21): rezgő visszajelzés kapcsolója (készülékenként) + fő témánként más fejléckép
  check('Beállítások: „Rezgés koppintáskor” kapcsoló (alapból BE, készülékenként)', await page.isChecked('[data-testid=haptic-toggle]'));
  {
    // iPhone (iOS 26.5+) valódi rezgés: átlátszó kapcsoló-réteg a fő gombokon – itt kényszerített módban (a Chromium nem iOS)
    await page.evaluate(() => localStorage.setItem('arctavia.hapticOverlay', 'force'));
    await page.goto(BASE + '/ma'); await page.waitForTimeout(800);
    const nOv = await page.locator('.tabbar a label[data-haptic-overlay]').count();
    let dlg = 0; const onDlg = async (d) => { dlg++; await d.dismiss(); }; page.on('dialog', onDlg);
    const nr = page.locator('[data-testid=ov-noreply]').first(); if (await nr.count()) { await nr.click(); await page.waitForTimeout(500); }
    page.off('dialog', onDlg);
    await page.click('.tabbar a[href="/levelek"] label[data-haptic-overlay]'); await page.waitForURL('**/levelek', { timeout: 10000 }).catch(() => null);
    const tog = await page.evaluate(() => [...document.querySelectorAll('.tabbar a label[data-haptic-overlay] input[switch]')].some((i) => i.checked));
    check('iPhone-rezgés kapcsoló-réteggel (kényszerítve): a réteg a gombokon, a koppintás egyszer fut, a lap vált, a kapcsoló átbillen',
      nOv >= 4 && (await page.locator('[data-testid=ov-noreply]').count() === 0 || dlg === 1) && new URL(page.url()).pathname === '/levelek' && tog, `${nOv} ${dlg} ${page.url()} ${tog}`);
    // Dani 2026-12-22: „mehet a többi gombra is … húzásnál is jó lenne”
    await page.goto(BASE + '/beallitasok?f=projektek'); await page.waitForTimeout(1200);
    const cov = await page.evaluate(() => { const v = [...document.querySelectorAll('button, label.toggle')].filter((e) => e.offsetWidth > 0); return [v.length, v.filter((e) => !e.querySelector(':scope > [data-haptic-overlay]')).length]; });
    check('iPhone-rezgés: minden látható gombon és BE / KI kapcsolón ott a réteg', cov[0] > 5 && cov[1] === 0, cov.join(' / '));
    await page.goto(BASE + '/beallitasok'); await page.waitForTimeout(1200);
    const ht = page.locator('[data-testid=haptic-toggle]'); const hl = page.locator('label.toggle', { has: ht });
    await hl.click(); const off = !(await ht.isChecked()) && await page.evaluate(() => getComputedStyle(document.querySelector('.tabbar [data-haptic-overlay]')).display === 'none');
    await hl.click(); check('iPhone-rezgés: a kapcsoló egy koppintásra egyszer vált; kikapcsolva a rétegek eltűnnek', off && await ht.isChecked());
    {
      await page.goto(BASE + '/ma'); await page.waitForTimeout(1200);
      await page.evaluate(() => { window.__ticks = 0; document.querySelector('.tabbar').addEventListener('arctavia:tabtick', () => { window.__ticks++; }); });
      const cdp = await page.context().newCDPSession(page); const bb = await page.locator('.tabbar').boundingBox();
      const pt = (i) => ({ x: bb.x + bb.width * (i + 0.5) / 4, y: bb.y + bb.height / 2 }); const sides = [];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(0)] }); await page.waitForTimeout(260);
      for (let i = 1; i <= 30; i++) {
        const q = pt(i / 10); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [q] }); await page.waitForTimeout(15);
        const left = await page.evaluate((x) => { const el = document.querySelector('.tabbar a [data-haptic-switch]'); if (!el.style.transform) return null; const r = el.getBoundingClientRect(); return x < r.left + r.width / 2; }, q.x);
        if (left !== null && sides.at(-1) !== left) sides.push(left);   // null: a böngésző az első pár képpontot még nem jelenti
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForURL('**/kreatorok', { timeout: 10000 }).catch(() => null);
      const ticks = await page.evaluate(() => window.__ticks);
      check('iPhone-rezgés húzásnál: fülváltásonként egy átbillenés, és a húzás a megfelelő fülre visz', ticks === 3 && sides.length === 4 && new URL(page.url()).pathname === '/kreatorok', `${ticks} ${sides} ${page.url()}`);
    }
    await page.evaluate(() => localStorage.removeItem('arctavia.hapticOverlay'));
    await page.goto(BASE + '/beallitasok'); await page.waitForSelector('[data-testid=haptic-test]'); await page.waitForTimeout(600);
  }
  check('látható koppintás-visszajelzés: a gombok benyomódnak (transform-átmenet)', ((await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid=haptic-test]')).transitionProperty)) ?? '').includes('transform'));
  await page.click('[data-testid=haptic-test]');
  await page.waitForSelector('[data-testid=haptic-msg]', { timeout: 10000 }).catch(() => null);
  check('Rezgés kipróbálása: iPhone-on a rendszer-kapcsolós mód fut (a vibrate nem nyeli el), nem marad rejtett elem',
    /iPhone-mód/.test((await page.textContent('[data-testid=haptic-msg]').catch(() => '')) ?? '') && (await page.locator('label input[switch]:not([data-haptic-switch])').count()) === 0,
    `${(await page.textContent('[data-testid=haptic-msg]').catch(() => '')) ?? ''} | ${await page.locator('label input[switch]:not([data-haptic-switch])').count()}`);
  {
    const heroOf = async (u) => { await page.goto(BASE + u); return page.evaluate(() => [document.documentElement.dataset.section, getComputedStyle(document.documentElement).getPropertyValue('--hero-img')]); };
    const [sMa, iMa] = await heroOf('/ma'); const [sLev, iLev] = await heroOf('/levelek'); const [sJat, iJat] = await heroOf('/jatekok'); const [sKr, iKr] = await heroOf('/kreatorok');
    check('fejléckép fő témánként: Ma = Kapu + Nap, Levelezés = Hegyek, Projektek / Játékok = Orbit, Marketing = Titán',
      sMa === 'ma' && iMa.includes('/theme/kapu-nap/') && sLev === 'levelezes' && iLev.includes('/theme/hegyek/') && sJat === 'projektek' && iJat.includes('/theme/orbit/')
      && sKr === 'marketing' && iKr.includes('/theme/titan/'), [sMa, iMa, sLev, iLev, sJat, iJat, sKr, iKr].join(' | '));
    // ügyféloldali váltás után is (az alsó menüvel)
    await page.click('.tabbar a[href="/levelek"]'); await page.waitForURL('**/levelek', { timeout: 10000 }).catch(() => null); await page.waitForTimeout(300);
    check('fejléckép: az alsó menüvel váltva is a téma képe', (await page.evaluate(() => document.documentElement.dataset.section)) === 'levelezes');
    // Dani 2026-12-21: az „A” betű a Ma oldalra visz, az „ARCTAVIA ˅” a menüt nyitja
    await page.goto(BASE + '/jatekok'); await page.click('[data-testid=brand-home]'); await page.waitForURL('**/ma', { timeout: 10000 }).catch(() => null);
    const onMa = new URL(page.url()).pathname === '/ma';
    await page.click('[data-testid=app-menu-button]'); const menuOpen = await page.isVisible('[data-testid=app-menu]'); await page.keyboard.press('Escape');
    check('„A” betű → Ma oldal; az „ARCTAVIA ˅” a menüt nyitja', onMa && menuOpen, page.url());
    await page.goto(BASE + '/beallitasok');
  }
  await page.goto(BASE + '/beallitasok?f=levelezes');   // UI 8. szakasz: a Beállítások fülekre bontva
  const appr = Number(await page.textContent('[data-testid=m-approvals]'));
  check('mérőszámok: jóváhagyások száma', appr >= 3, String(appr));
  check('mobilon nincs vízszintes túlcsordulás (beállítások)', await noOverflow());
  await shot('08-beallitasok');

  // 8) Későbbre / Nem igényel választ / Tájékoztató
  await page.goto(BASE + '/levelek?f=dontes');
  await page.click('[data-testid=mail-card] a.subj:has-text("Free Steam key")');
  await page.click('[data-testid=more-actions] > summary');
  await page.click('[data-testid=bar-no-reply]');
  await page.waitForSelector('text=Nem igényel választ – áthelyezve');
  const st = await one(`SELECT state FROM mail_threads WHERE subject ILIKE '%Free Steam key%'`);
  check('Nem igényel választ állapot rögzítve', st.state === 'nem_igenyel');
  await page.click('button:has-text("Visszasorolás")');
  await page.waitForTimeout(500);
  check('visszasorolás működik', (await one(`SELECT state FROM mail_threads WHERE subject ILIKE '%Free Steam key%'`)).state === 'valaszra_var');
  if (!(await page.isVisible('button:has-text("Holnap 9:00")'))) await page.click('[data-testid=more-actions] > summary');
  await page.click('button:has-text("Holnap 9:00")');
  await page.waitForTimeout(500);
  check('Későbbre beállítható', (await one(`SELECT state FROM mail_threads WHERE subject ILIKE '%Free Steam key%'`)).state === 'kesobbre');

  // ================= 2. FÁZIS =================
  page.on('dialog', (d) => d.accept());
  await page.goto(BASE + '/levelek');
  check('Levelek: lejárt projektdöntés a Döntésre vár blokkban', (await page.textContent('[data-testid=due-decisions]'))?.includes('Megjelenési dátum jóváhagyása'));
  await page.goto(BASE + '/projektek');
  await page.waitForSelector('[data-testid=project-card]');
  const hk = await page.textContent('[data-testid=project-card]:has-text("Hollow Keep VR")');
  check('Futó projektek: döntéshozó és lejárt határidő látszik a kártyán', hk.includes('dönt: Sam Ortiz') && hk.includes('Lejárt tétel'));
  check('mobilon nincs vízszintes túlcsordulás (Futó projektek)', await noOverflow());
  await shot('p2-projektek');
  await page.click('[data-testid=project-card]:has-text("Nordlight Racers")');
  await page.waitForSelector('[data-testid=decider]');
  check('projekt: külső döntéshozó és határidő látszik', (await page.textContent('[data-testid=decider]')).includes('Lena Varga') && (await page.textContent('[data-testid=due]')).trim() !== '—');
  const projUrl = page.url();
  const nordId = projUrl.split('/').pop();
  // új döntés
  await page.click('summary:has-text("+ Új döntés")');
  await page.fill('input[aria-label="Miről kell dönteni?"]', 'E2E: szerződéstervezet elfogadása');
  await page.fill('input[aria-label="Ki dönt?"]', 'Lena Varga');
  await page.fill('details:has-text("+ Új döntés") input[type=date]', new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10));
  await page.click('button:has-text("Döntés felvétele")');
  await page.waitForSelector('[data-testid=decision]:has-text("E2E: szerződéstervezet")');
  check('döntés felvehető döntéshozóval és határidővel', !!(await one(`SELECT 1 AS x FROM project_decisions WHERE title LIKE 'E2E:%' AND decider = 'Lena Varga' AND due IS NOT NULL`)));
  // emlékeztető: már esedékes időpontra
  await page.click('summary:has-text("+ Új emlékeztető")');
  await page.fill('input[aria-label="Szöveg"]', 'E2E emlékeztető');
  const past = new Date(Date.now() - 2 * 60000); const pad = (n) => String(n).padStart(2, '0');
  await page.evaluate((v) => { const el = document.querySelector('input[aria-label="Időpont"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); },
    `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}T${pad(past.getHours())}:${pad(past.getMinutes())}`);
  await page.click('[data-testid=reminder-save]');
  await page.waitForSelector('[data-testid=reminder]:has-text("E2E emlékeztető")');
  execSync('npx tsx scripts/fire-reminders.ts', { stdio: 'pipe' });         // a worker egy ütemének megfelelője
  await page.reload();
  await page.waitForSelector('[data-testid=bell-count]', { timeout: 5000 }).catch(() => null);
  check('esedékes emlékeztető értesítést ad (🔔 számláló)', await page.isVisible('[data-testid=bell-count]'));
  await page.click('[data-testid=bell]');
  check('értesítés szövege látszik', await page.isVisible('[role=dialog] >> text=E2E emlékeztető'));
  await page.click('[role=dialog] button:has-text("Bezárás")');
  // kuka és visszaállítás
  const linkedBefore = (await one(`SELECT count(*)::int AS n FROM mail_threads WHERE project_id = $1`, [nordId])).n;
  await page.click('[data-testid=trash]');
  await page.waitForURL('**/projektek?f=kuka');
  await page.click('[data-testid=project-card]:has-text("Nordlight Racers")');
  await page.click('[data-testid=restore]');
  await page.waitForSelector('[data-testid=trash]');
  const after = await one(`SELECT deleted_at, (SELECT count(*)::int FROM mail_threads WHERE project_id = $1) AS n FROM projects WHERE id = $1`, [nordId]);
  check('törölt projekt visszaállítható, levélkapcsolatai megmaradnak', after.deleted_at === null && after.n === linkedBefore, `${linkedBefore} → ${after.n}`);

  // Asztalon
  await page.goto(BASE + '/asztalon');
  await page.waitForSelector('[data-testid=desk-card]');
  const firstDesk = await page.textContent('[data-testid=desk-card]');
  check('Asztalon: rangsor, pontszám, döntés és fő ok látszik', firstDesk.includes('Skyline Couriers') && firstDesk.includes('pont') && firstDesk.includes('Tárgyaljuk') && firstDesk.includes('Legerősebb'));
  check('Asztalon: elavult elemzés dátummal jelölve', await page.isVisible('[data-testid=stale]'));
  check('mobilon nincs vízszintes túlcsordulás (Asztalon)', await noOverflow());
  await shot('p2-asztalon');
  await page.click('[data-testid=desk-card] >> a:has-text("Skyline Couriers")');
  await page.waitForSelector('[data-testid=finance-result]');
  check('pénzügy: alap állapot rendben', (await page.textContent('[data-testid=risk-badge]')).includes('Rendben'));
  const ver0 = (await one(`SELECT max(version) AS v FROM finance_versions f JOIN projects p ON p.id = f.project_id WHERE p.name = 'Skyline Couriers'`)).v;
  await page.click('summary:has-text("Bemenetek szerkesztése")');
  await page.fill('#fin-guaranteedFeeHuf', '1000000');
  await page.waitForTimeout(200);
  const reasons = await page.textContent('[data-testid=risk-reasons]').catch(() => '');
  check('díj módosítása után azonnal újraszámol, a kockázat oka olvasható', (await page.textContent('[data-testid=risk-badge]')).includes('Kockázatos') && reasons.includes('minimum ügynöki díj'));
  await page.fill('#fin-plannedHours', '600');
  const minfee = await page.textContent('[data-testid=fin-minfee]');
  const expected = (600 * 2500000 / (4 * 168) + 500000 + 300000) / 0.7;
  check('minimum díj a képlet szerint számolódik újra', minfee.replace(/\D/g, '') === String(Math.round(expected)), `${minfee} vs ${Math.round(expected)}`);
  await page.click('[data-testid=finance-save]');
  await page.waitForSelector('text=Elemzés mentve');
  const ver1 = (await one(`SELECT max(version) AS v FROM finance_versions f JOIN projects p ON p.id = f.project_id WHERE p.name = 'Skyline Couriers'`)).v;
  check('pénzügyi elemzés új verzióként mentve', ver1 === ver0 + 1);
  await page.waitForSelector(`[data-testid=finance-result]:has-text("${ver1}. verzió ·")`);   // az oldal már az új verzióval épült újra
  check('pénzügy: a mentés visszaigazolása az oldal frissülése után is látszik (a szakasz nyitva marad)', await page.isVisible('text=Elemzés mentve') && await page.isVisible('[data-testid=finance-save]'));
  check('mobilon nincs vízszintes túlcsordulás (pénzügy)', await noOverflow());
  await shot('p2-penzugy');

  // új projekt levélből
  await page.goto(BASE + '/levelek?f=osszes');
  await page.click('[data-testid=mail-card] a.subj:has-text("Lantern Drift")');
  await page.click('[data-testid=thread-manage] > summary');
  await page.click('[data-testid=new-project-from-thread]');
  await page.click('[data-testid=project-save]');
  await page.waitForURL('**/projektek/*');
  const np = await one(`SELECT p.name, t.project_id FROM mail_threads t JOIN projects p ON p.id = t.project_id WHERE t.subject ILIKE '%Lantern Drift%'`);
  check('új futó projekt levélből, a szál hozzákapcsolva', !!np && np.name.includes('Lantern Drift'));

  // beállítások: óraköltség levezetése
  await page.goto(BASE + '/beallitasok?f=projektek');   // UI 8. szakasz: a Beállítások fülekre bontva
  check('Beállítások: óraköltség levezetése (3 720 Ft/óra)', (await page.textContent('[data-testid=hourly]')).replace(/\s/g, '').includes('3720Ft/óra'));

  // ================= 3. FÁZIS =================
  // utánkövetés: régi, megválaszolatlan kimenő levelünk egy új szálban
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at) VALUES
    ('e2e-fu-a', 't-e2e-fu', 'in', 'ola@northwind.example', 'Ola Berg', '{info@arctavia.games}', '{}', 'Northwind Racing – press kit', 'Hi, could you check our press kit?', '[]', '{"Message-ID":"<e2e-fu-a@demo.example>"}', now() - interval '9 days'),
    ('e2e-fu-b', 't-e2e-fu', 'out', 'info@arctavia.games', 'Arctavia', '{ola@northwind.example}', '{}', 'Re: Northwind Racing – press kit', 'Hi Ola, could you send the release date and the store link?', '[]', '{"Message-ID":"<e2e-fu-b@demo.example>"}', now() - interval '7 days')`);
  await page.goto(BASE + '/levelek');
  await page.click('button:has-text("Frissítés")');
  await page.waitForTimeout(1000);
  execSync('npx tsx scripts/followups.ts', { stdio: 'pipe' });
  await page.goto(BASE + '/levelek?f=dontes');
  check('utánkövetés-tervezet a Döntésre vár listában, jelölve', await page.isVisible('[data-testid=mail-card]:has-text("Northwind Racing") [data-testid=followup-badge]'));
  await page.click('[data-testid=mail-card] a.subj:has-text("Northwind Racing")');
  const fuView = await page.waitForSelector('text=Utánkövetés – mit írnánk', { timeout: 8000 }).then(() => true).catch(() => false);
  check('utánkövetés nézet: „Utánkövetés – mit írnánk”', fuView);
  // új levél egy projekthez kapcsolt szálban → az AI-követés automatikusan frissíti a projektet (visszavonható)
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
    VALUES ('e2e-p3', 't-hollow', 'in', 'sam@emberforge.example', 'Sam Ortiz', '{info@arctavia.games}', '{}', 'Re: Hollow Keep VR – Quest performance notes',
    'Could you confirm the release date by Friday?', '[]', '{"Message-ID":"<e2e-p3@demo.example>"}', now())`);
  await page.goto(BASE + '/levelek');
  await page.click('button:has-text("Frissítés")');
  await page.waitForTimeout(1500);
  const hkp = await one(`SELECT id, ball FROM projects WHERE name = 'Hollow Keep VR'`);
  check('AI-követés: a partner levele után a labda magától nálunk', hkp.ball === 'nalunk', hkp.ball);
  await page.goto(BASE + '/projektek/' + hkp.id);
  await page.waitForSelector('[data-testid=undo-tracking]', { timeout: 8000 }).catch(() => null);
  check('AI-követés bejegyzése az idővonalon, visszavonás gombbal', await page.isVisible('[data-testid=undo-tracking]'));
  await shot('p7-kovetes');
  await page.click('[data-testid=undo-tracking] >> nth=0');
  const undone = await page.waitForSelector('[data-testid=ball]:has-text("Partnernél")', { timeout: 8000 }).then(() => true).catch(() => false);
  check('visszavonás után a labda újra a partnernél', undone && (await one(`SELECT ball FROM projects WHERE id = $1`, [hkp.id])).ball === 'naluk');
  // romló deal jelzése (szimulált AI-eredmény) – a projekt állapota látszik, a kérdés a döntések között
  await db.query(`UPDATE projects SET deal_health = 'romlik', deal_issue = 'A partner 30% helyett 15% revenue share-t ajánl.', deal_quote = 'we can only offer 15%', deal_flagged_at = now() WHERE id = $1`, [hkp.id]);
  await db.query(`INSERT INTO project_decisions (project_id, title, side, decider, source) VALUES ($1, 'Elfogadjuk a 15%-ot a korábbi 30% helyett?', 'nalunk', 'Arctavia csapat', 'ai')`, [hkp.id]);
  await page.reload();
  check('romló deal figyelmeztetés a projekten', await page.isVisible('[data-testid=deal-warning]'));
  check('az AI kérdése a döntések között', await page.isVisible('[data-testid=decision]:has-text("AI kérdése")'));
  await page.goto(BASE + '/projektek');
  check('romló deal jelölés a projektkártyán', await page.isVisible('[data-testid=project-card]:has-text("Hollow Keep VR") [data-testid=deal-badge]'));
  await page.goto(BASE + '/projektek/' + hkp.id);
  await page.click('[data-testid=deal-ok]');
  await page.waitForTimeout(600);
  check('„Kezeltük” törli a jelzést', (await one(`SELECT deal_health FROM projects WHERE id = $1`, [hkp.id])).deal_health === 'rendben');
  // feladói szabály a levélnézetből
  await page.goto(BASE + '/levelek?f=osszes');
  await page.click('[data-testid=mail-card] a.subj:has-text("Lantern Drift")');
  await page.click('[data-testid=thread-manage] > summary');
  await page.click('summary:has-text("Mindig Tájékoztató legyen")');
  await page.click('[data-testid=rule-address]');
  await page.waitForSelector('text=Szabály mentve');
  const rr = await one(`SELECT (SELECT count(*)::int FROM sender_rules WHERE pattern = 'mira@brightmoth.example') AS n, (SELECT category FROM mail_threads WHERE subject ILIKE '%Lantern Drift%') AS cat`);
  check('feladói szabály mentve, a szál Tájékoztató lett', rr.n === 1 && rr.cat === 'tajekoztato');
  await page.goto(BASE + '/beallitasok');
  const aiUsageVisible = await page.isVisible('[data-testid=ai-usage]');
  await page.goto(BASE + '/beallitasok?f=levelezes');   // UI 8. szakasz: a Beállítások fülekre bontva
  check('Beállítások: feladói szabály listában, AI-használat látszik', await page.isVisible('[data-testid=sender-rule] >> text=mira@brightmoth.example') && aiUsageVisible);
  await page.click('[data-testid=sender-rule] button');
  await page.waitForTimeout(500);
  check('feladói szabály törölhető', (await one(`SELECT count(*)::int AS n FROM sender_rules`)).n === 0);
  // jelszócsere (a teszt végén; a demóadat minden futás előtt újratöltődik)
  const pw0 = process.env.DEMO_PASSWORD ?? 'arctavia-demo';
  await page.goto(BASE + '/beallitasok');   // UI 8. szakasz: a jelszó az Általános fülön
  await page.fill('#pw-cur', pw0); await page.fill('#pw-new', 'uj-jelszo-12345'); await page.fill('#pw-new2', 'uj-jelszo-12345');
  await page.click('button:has-text("Jelszó módosítása")');
  await page.waitForSelector('text=Jelszó megváltoztatva');
  check('jelszó módosítható (régi jelszó ellenőrzésével)', true);
  await shot('p3-beallitasok');

  // Kéretlen ajánlat: tényleg nem igényel választ → nincs tervezet, a Lezártba kerül
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
    VALUES ('e2e-loc', 't-e2e-loc', 'in', 'sales@locpro.example', 'LocPro', '{info@arctavia.games}', '{}', 'Localization for your titles', 'We offer localization into 30 languages. Call next week?', '[]', '{"Message-ID":"<e2e-loc@demo.example>"}', now())`);
  await page.goto(BASE + '/levelek');
  await page.click('button:has-text("Frissítés")');
  await page.waitForTimeout(1200);
  const loc = await one(`SELECT t.state, (SELECT count(*)::int FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv') AS drafts FROM mail_threads t WHERE t.subject = 'Localization for your titles'`);
  check('kéretlen ajánlat: nem igényel választ, nincs tervezet', loc.state === 'nem_igenyel' && loc.drafts === 0, JSON.stringify(loc));
  check('nem jelenik meg az Új levelek között', !(await page.isVisible('[data-testid=mail-card]:has-text("Localization for your titles")')));
  // „Nincs válasz” gomb továbbra is működik (feladói szabállyal)
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
    VALUES ('e2e-q', 't-e2e-q', 'in', 'lee@survey.example', 'Lee', '{info@arctavia.games}', '{}', 'Quick question about your studio', 'Do you have 5 minutes for a short chat about your publishing process?', '[]', '{"Message-ID":"<e2e-q@demo.example>"}', now())`);
  await page.click('button:has-text("Frissítés")');
  await page.click('[data-testid=mail-card]:has-text("Quick question about your studio") [data-testid=card-open]', { timeout: 10000 });
  await page.waitForSelector('[data-testid=bar-no-reply]');
  await page.click('[data-testid=bar-no-reply]');
  await page.waitForSelector('[data-testid=bar-no-reply]', { state: 'detached', timeout: 10000 });
  await page.evaluate(() => document.querySelectorAll('[data-testid=thread-manage], [data-testid=thread-manage] details').forEach((d) => { d.open = true; }));
  await page.click('[data-testid=rule-address]');
  await page.waitForTimeout(800);
  const nr = await one(`SELECT (SELECT state FROM mail_threads WHERE subject = 'Quick question about your studio') AS st, (SELECT count(*)::int FROM sender_rules WHERE pattern = 'lee@survey.example') AS n`);
  check('„Nincs válasz” gomb lezár, és feladói szabály is kérhető', nr.st !== 'valaszra_var' && nr.n === 1, JSON.stringify(nr));

  // ================= Új felület: témák =================
  await page.goto(BASE + '/levelek');
  await shot('p4-uj');
  await page.click('[data-testid=view-pick]');   // UI 3. szakasz: a nézetválasztó lenyíló menü (a minta „2 új megkeresés ˅” sora)
  await page.click('[data-testid=tab-folyamatban]');
  await page.waitForSelector('[data-testid=topic-row]', { timeout: 10000 }).catch(() => null);
  check('Folyamatban: témák szerint csoportosítva', (await page.locator('[data-testid=topic-row]').count()) > 0);
  check('mobilon nincs vízszintes túlcsordulás (Folyamatban)', await noOverflow());
  await shot('p4-folyamatban');
  await page.click('[data-testid=topic-row]:has-text("Hollow Keep VR")');
  await page.waitForSelector('[data-testid=topic-timeline]');
  const tl = await page.textContent('[data-testid=topic-timeline]');
  check('téma nézet: a partner és a csapat levelei egy idővonalon', tl.includes('Sam') && tl.includes('Arctavia'));
  await shot('p4-tema');
  await page.goto(BASE + '/projektek?f=temak');
  await page.waitForSelector('[data-testid=topic-suggestion]', { timeout: 10000 }).catch(() => null);
  const nsug = await page.locator('[data-testid=topic-suggestion]').count();
  check('Projektek: új témák a levelekből', nsug > 0, `${nsug} javaslat`);
  await shot('p4-temak');
  if (nsug > 0) {
    // Dani 2026-12-26: a témák is kártyák – videó, húzás jobbra (Asztalra) / balra (Nem kell), visszavonással; levél nem megy
    const cdpT = await page.context().newCDPSession(page);
    const tName = ((await page.locator('[data-testid=topic-suggestion] b').first().textContent()) ?? '').trim();
    const tCard = () => page.locator(`[data-testid=swipe]:has([data-testid=topic-suggestion])`).first();
    const dragT = async (dx) => {
      await tCard().scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
      const b = await tCard().boundingBox(), y = b.y + Math.min(b.height / 2, 60), x0 = b.x + b.width / 2;
      await cdpT.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
      for (let i = 1; i <= 12; i++) { await cdpT.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 12, y }] }); await page.waitForTimeout(12); }
      await cdpT.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForSelector('[data-testid=topic-done]', { timeout: 10000 }).catch(() => null);
    };
    const tState = async () => await one(`SELECT (SELECT count(*)::int FROM projects WHERE deleted_at IS NULL) AS p, (SELECT count(*)::int FROM topic_dismissals) AS d, (SELECT count(*)::int FROM mail_threads WHERE project_id IS NOT NULL) AS t, (SELECT count(*)::int FROM demo_mailbox WHERE direction = 'out') AS out`);
    const t0 = await tState();
    await dragT(170); const t1 = await tState();
    check('Új témák, húzás jobbra: Asztalon-projekt lesz, a szál hozzá kapcsolódik, levél nem megy', t1.p === t0.p + 1 && t1.t > t0.t && t1.out === t0.out && await page.isVisible('[data-testid=topic-done].right'), JSON.stringify([t0, t1]));
    await page.click('[data-testid=topic-undo]'); await page.waitForSelector('[data-testid=topic-done]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('Új témák: a Visszavonás mindent visszaállít', JSON.stringify(await tState()) === JSON.stringify(t0));
    await dragT(-170); const t2 = await tState();
    check('Új témák, húzás balra: nem kell', t2.d === t0.d + 1 && t2.p === t0.p);
    // Dani 2026-12-28: a „Nem kell” akkor is visszavonható, ha közben elhagyta az oldalt
    await page.goto(BASE + '/projektek?f=temak'); await page.click('[data-testid=topic-dismissed] summary').catch(() => null);
    const backRow = page.locator('[data-testid=topic-dismissed-row]').first();
    check('Új témák: a „Nem kell” az oldal elhagyása után is a visszatehetők között van', ((await backRow.textContent().catch(() => '')) ?? '').includes(tName) && await noOverflow());
    await page.screenshot({ path: `${SHOTS}/ux3-nem-kellett.png` }).catch(() => null);
    await backRow.locator('[data-testid=topic-restore]').click(); await page.waitForSelector('[data-testid=topic-suggestion] b:text-is("' + tName + '")', { timeout: 10000 }).catch(() => null);
    check('Új témák: „Visszateszem” után újra a listában', JSON.stringify(await tState()) === JSON.stringify(t0));
    await page.goto(BASE + '/nincs-ilyen-oldal');
    check('Nem létező oldal: magyar szöveg és vissza gomb', await page.isVisible('[data-testid=not-found-home][href="/"]') && !(await page.isVisible('text=This page could not be found')));
    await page.goto(BASE + '/levelek/00000000-0000-0000-0000-000000000000');
    check('Törölt levél: magyar szöveg, vissza gomb, az alsó menü megmarad', await page.isVisible('[data-testid=not-found-home]') && await page.isVisible('nav.tabbar'));
    await page.screenshot({ path: `${SHOTS}/ux3-nincs-oldal.png` }).catch(() => null);
    await page.click('[data-testid=not-found-home]'); await page.waitForURL('**/ma', { timeout: 10000 }).catch(() => null);
    check('Kezdőoldal: a Ma nyílik meg', new URL(page.url()).pathname === '/ma', page.url());
    await page.goto(BASE + '/projektek?f=temak'); await page.waitForSelector('[data-testid=topic-suggestion]'); await dragT(-170);
    await page.click('[data-testid=topic-undo]'); await page.waitForSelector('[data-testid=topic-done]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('Új témák: visszavonva újra a listában', JSON.stringify(await tState()) === JSON.stringify(t0) && ((await page.locator('[data-testid=topic-suggestion] b').first().textContent()) ?? '').trim() === tName);
    check('Új témák: videó vagy kiírja, hogy nincs; nincs vízszintes túlcsordulás', await page.locator('[data-testid=topic-suggestion] [data-testid=thread-video], [data-testid=topic-suggestion] [data-testid=no-video]').count() > 0 && await noOverflow());
    await cdpT.detach().catch(() => null);
    await page.click('[data-testid=swipe] >> nth=0 >> [data-testid=topic-running]');
    await page.waitForURL(/\/(projektek|asztalon)\/[0-9a-f-]{36}/, { timeout: 10000 }).catch(() => null);
    check('témából egy koppintással projekt lesz', /\/(projektek|asztalon)\/[0-9a-f-]{36}/.test(page.url()), page.url());
  }

  // 5) Piacelemzés a projekt részleteinél (csak gombnyomásra; a futtatást itt a háttérfolyamat helyett SQL-lel szimuláljuk)
  const ld = await one(`SELECT id FROM projects WHERE name = 'Lantern Drift' AND kind = 'asztalon'`);
  if (ld) {
    await page.goto(BASE + '/asztalon/' + ld.id);
    await page.waitForSelector('[data-testid=market]');
    check('piacelemzés szekció a projekt részleteinél', await page.isVisible('[data-testid=market-start]'));
    await page.click('[data-testid=market-start]');
    await page.waitForSelector('[data-testid=market-running]', { timeout: 10000 }).catch(() => null);
    check('gombnyomásra sorba áll, futó állapot látszik', await page.isVisible('[data-testid=market-running]'));
    const ma = await one(`SELECT id FROM market_analyses WHERE project_id = $1 AND status = 'varakozik'`, [ld.id]);
    check('az elemzés bekerült a sorba', !!ma);
    const result = { summary: 'A VR ritmus-lövöldék piaca stabil; a legközelebbi hasonló játék erős értékelésekkel rendelkezik.', missing: ['Quest eladási adat'],
      comparables: [{ title: 'Pistol Whip', platforms: ['PC VR', 'Meta Quest'], steamUrl: 'https://store.steampowered.com/app/1079800/', questUrl: null, whySimilar: 'Ritmusra épülő lövöldözés VR-ban, prémium ár.', sourceIds: ['S1'] }],
      trends: [{ text: 'A ritmusjátékok a Quest egyik legerősebb kategóriája.', sourceIds: ['S2'] }], risks: [{ text: 'Erős, régóta piacon lévő versenytársak.', sourceIds: ['S1', 'S2'] }], positioning: [] };
    const meas = [{ title: 'Pistol Whip',
      steam: { appId: 1079800, name: 'Pistol Whip', url: 'https://store.steampowered.com/app/1079800/', fetchedAt: new Date().toISOString(), price: '$24.99', free: false, releaseDate: '7 Nov, 2019', comingSoon: false, genres: ['Action'], vr: true, reviews: { total: 10000, positive: 9400, pct: 94, desc: 'Overwhelmingly Positive', scope: 'összes nyelv, összes vásárlástípus (Steam értékelés-API)' } },
      charts: { url: 'https://steamcharts.com/app/1079800', fetchedAt: new Date().toISOString(), last30: { avg: 123.4, peak: 312 }, allTimePeak: { players: 2951, month: 'November 2019' } },
      quest: { metaId: '2104963472963790', vrdbUrl: 'https://vrdb.app/game/pistol-whip/2104963472963790', metaUrl: 'https://www.meta.com/experiences/2104963472963790/', fetchedAt: new Date().toISOString(), rating: 4.8, ratingCount: 10049, releaseDate: 'November 7, 2019', price: null } }];
    const sources = [{ id: 'S1', title: 'Pistol Whip on Steam', url: 'https://store.steampowered.com/app/1079800/' }, { id: 'S2', title: 'Egy nagyon hosszú című cikk a VR ritmusjátékok piacáról 2026-ban, amely mobilon sem lóghat ki', url: 'https://example.com/a/very/long/path/that/should/wrap/nicely/on/mobile/screens' }];
    await db.query(`UPDATE market_analyses SET status = 'kesz', scope = 'vr', started_at = now(), finished_at = now(), result = $2, measurements = $3, sources = $4, cost = $5 WHERE id = $1`,
      [ma.id, JSON.stringify(result), JSON.stringify(meas), JSON.stringify(sources), JSON.stringify({ inTok: 60000, outTok: 6000, searches: 8, usd: 0.26 })]);
    await page.reload();
    await page.waitForSelector('[data-testid=market-result]');
    const mt = (await page.textContent('[data-testid=market-result]')).replace(/\s/g, ' ');
    check('kész elemzés: hasonló játék a Steam-számokkal', mt.includes('Pistol Whip') && mt.includes('94% pozitív') && mt.includes('10 000 értékelés'), mt.slice(0, 80));
    check('Quest-adat jelölten másodlagos forrásból', mt.includes('vrdb.app') && mt.includes('4,8 ★'));
    check('költség és keresésszám látszik', mt.includes('$0.26') && mt.includes('8 keresés'));
    check('„amit nem tudunk megmérni” blokk', mt.includes('Amit nem tudunk megmérni'));
    check('mobilon nincs vízszintes túlcsordulás (piacelemzés)', await noOverflow());
    await page.locator('[data-testid=market]').screenshot({ path: `${SHOTS}/p5-piacelemzes.png` });
  }

  // 6) V1.8: nincs kitöltendő sablon – ahol nincs teljes válasz, a levél „AI-feldolgozásra vár”
  {
    const pend = await one(`SELECT t.id, t.subject FROM mail_threads t WHERE t.ai_pending_at IS NOT NULL AND t.state = 'valaszra_var' AND t.hidden_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv') ORDER BY t.last_message_at DESC LIMIT 1`);
    check('van AI-feldolgozásra váró demólevél', !!pend);
    const anyPh = await one(`SELECT count(*)::int AS n FROM drafts WHERE status = 'aktiv' AND body ~ '\\[(add |ide írd|date\\]|dátum\\])'`);
    check('egyetlen aktív tervezetben sincs kitöltendő sablonrész', anyPh.n === 0, `${anyPh.n} db`);
    for (const w of [360, 390, 430]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(BASE + '/levelek?f=dontes');
      check(`Levelek ${w} px: egy rövid központi állapotsor`, (await page.locator('[data-testid=ai-pending-status]').count()) === 1 && /AI-feldolgozásra vár/.test(await page.textContent('[data-testid=ai-pending-status]')));
      check(`Levelek ${w} px: nincs vízszintes túlcsordulás`, await noOverflow());
      if (w === 390) await shot('p6-levelek-ai-feldolgozasra-var');
      await page.goto(BASE + '/levelek/' + pend.id);
      await page.waitForSelector('[data-testid=ai-pending]');
      check(`levél ${w} px: nincs kézi dátummező / kitöltő űrlap`, (await page.locator('input[type=date], [data-testid=ph-fill]').count()) === 0);
      check(`levél ${w} px: nincs vízszintes túlcsordulás`, await noOverflow());
      if (w === 390) await shot('p6-level-ai-feldolgozasra-var');
    }
    await page.setViewportSize(devices['iPhone 13'].viewport);
    await page.goto(BASE + '/levelek?f=dontes');
    const kpi = Number(await page.textContent('[data-testid=kpi-valasz]'));
    const dec = await one(`SELECT count(*)::int AS n FROM mail_threads t WHERE t.state = 'valaszra_var' AND t.category = 'normal' AND t.hidden_at IS NULL
      AND NOT (t.ai_pending_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv'))`);
    check('a „vár válaszra” szám nem tartalmazza a technikai (AI-feldolgozásra váró) leveleket', kpi === dec.n, `${kpi} / ${dec.n}`);
    check('soronként diszkrét jelzés', (await page.locator('[data-testid=ai-pending-badge]').count()) > 0);
    // kézi válasz (nem kötelező): üres → nem küldhető; [date] → figyelmeztet, nem küldhető; teljes szöveg → küldhető
    await page.goto(BASE + '/levelek/' + pend.id);
    await page.click('[data-testid=manual-reply]');
    await page.waitForSelector('[data-testid=draft-body]');
    check('kézi válasz: üres szöveggel nem küldhető', await page.isDisabled('[data-testid=detail-send]'));
    await page.fill('[data-testid=draft-body]', 'Hi,\n\nWe will get back to you by [date].\n\nBest regards,\nThe Arctavia Team');
    check('kézzel beírt [date] → figyelmeztetés, nem küldhető', await page.isVisible('[data-testid=incomplete-warning]') && await page.isDisabled('[data-testid=detail-send]'));
    await page.fill('[data-testid=draft-body]', 'Hi,\n\nThank you for your message. We will review it internally and get back to you.\n\nBest regards,\nThe Arctavia Team');
    check('teljes szöveggel a küldés elérhető', await page.isEnabled('[data-testid=detail-send]'));
    await page.click('button:has-text("Mentés")');
    await page.waitForTimeout(500);
    check('a kézi válasz mentése után a szál már nem „AI-feldolgozásra vár”', !(await page.isVisible('[data-testid=ai-pending]')));
  }

  // 7) Olvasottság, összefoglaló, meeting, alsó műveletsáv
  const rw = await one(`SELECT id, provider_thread_id FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND unread AND hidden_at IS NULL AND NOT EXISTS (SELECT 1 FROM mail_messages mo WHERE mo.thread_id = mail_threads.id AND mo.direction = 'out') ORDER BY last_message_at LIMIT 1`);
  await page.goto(BASE + '/levelek/' + rw.id);
  await page.waitForSelector('[data-testid=toggle-read]');
  check('megnyitás után is olvasatlan marad (itt és a postafiókban)', ((await page.textContent('[data-testid=read-state]')) ?? '').includes('Olvasatlan') && (await one(`SELECT unread FROM mail_threads WHERE id = $1`, [rw.id])).unread);
  await page.click('[data-testid=toggle-read]');
  await page.waitForSelector('[data-testid=read-state]:has-text("Olvasott")', { timeout: 10000 }).catch(() => null);
  check('kézi „Olvasottnak jelölöm”: itt és a postafiókban is olvasott', !(await one(`SELECT unread FROM mail_threads WHERE id = $1`, [rw.id])).unread
    && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread AND direction = 'in'`, [rw.provider_thread_id])).n === 0);
  await page.goto(BASE + '/levelek');
  check('Új: az elolvasott, megválaszolatlan levelek külön, összecsukva', await page.isVisible('[data-testid=read-old]'));
  {
    // Dani 2026-12-22: a magas prioritású, válaszra váró levél legfelül, külön szakaszban – akkor is, ha már olvasott
    const old = await one(`SELECT id, subject, priority FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND hidden_at IS NULL AND NOT unread LIMIT 1`);
    await db.query(`UPDATE mail_threads SET priority = 'surgos' WHERE id = $1`, [old.id]);
    await page.reload();
    const n = (await one(`SELECT count(*)::int AS n FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND hidden_at IS NULL AND priority = 'surgos'`)).n;
    check('Levelek: a „magas” szám = a külön szakasz kártyái (az olvasott is)', (await page.locator('[data-testid=high-group] [data-testid=mail-card]').count()) === n
      && ((await page.textContent('[data-testid=high-link]')) ?? '').startsWith(`${n} magas`) && await page.isVisible(`[data-testid=high-group] a[href="/levelek/${old.id}"]`), String(n));
    check('Levelek: magas prioritású csak a felső szakaszban, és az van legelöl', (await page.locator('[data-testid=mail-card][data-priority=surgos]').count()) === n
      && (await page.locator('[data-testid=mail-card]').first().getAttribute('data-priority')) === 'surgos');
    check('Levelek (magas szakasz): nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/levelek-magas.png`, fullPage: true });
    await db.query(`UPDATE mail_threads SET priority = $2 WHERE id = $1`, [old.id, old.priority]);
  }
  const hkt = await one(`SELECT id FROM mail_threads WHERE subject LIKE 'Hollow Keep VR%' LIMIT 1`);
  await page.goto(BASE + '/levelek/' + hkt.id);
  await page.waitForSelector('[data-testid=thread-summary]');
  if (!(await page.isVisible('[data-testid=thread-summary] ul'))) {
    await page.click('[data-testid=thread-summary] button');
    await page.waitForSelector('[data-testid=thread-summary] ul', { timeout: 10000 }).catch(() => null);
  }
  check('összefoglaló a hosszabb levelezésnél', await page.isVisible('[data-testid=thread-summary] ul'));
  check('alsó műveletsáv a levélnézetben', await page.isVisible('[data-testid=actionbar]'));
  await page.click('[data-testid=meeting-open]');
  await page.waitForSelector('[data-testid=meeting-sheet] [data-testid=meeting-date]', { timeout: 10000 });
  const md = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  await page.fill('[data-testid=meeting-date]', md);
  await page.fill('[data-testid=meeting-time]', '15:00');
  await page.locator('[data-testid=meeting-sheet]').screenshot({ path: `${SHOTS}/p8-meeting.png` });   // teljes oldalas kép itt átméretezné a nézetet
  // a sok teljes oldalas képernyőkép után az emulált nézet magassága elcsúszik (innerHeight ≠ viewport), ezért itt közvetlen kattintás-eseményt küldünk;
  // valódi koppintást külön ellenőriztünk rövid és görgethető nézetben is
  await page.locator('[data-testid=meeting-create]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=meeting]', { timeout: 10000 }).catch(() => null);
  const mt = await one(`SELECT attendees FROM meetings WHERE thread_id = $1`, [hkt.id]);
  check('meeting létrejött, Márk és a partner meghívva', !!mt && mt.attendees.includes('mark.ablonczy@arctavia.games') && mt.attendees.includes('sam@emberforge.example'), JSON.stringify(mt?.attendees));
  check('a meeting látszik a levelezésnél', await page.isVisible('[data-testid=meeting]'));
  check('mobilon nincs vízszintes túlcsordulás (levélnézet)', await noOverflow());
  await shot('p8-level');

  // 8) Hírlevelek elrejtve, spam-ellenőrzés
  await page.goto(BASE + '/levelek?f=lezart');
  const hiddenN = (await one(`SELECT count(*)::int AS n FROM mail_threads WHERE category = 'tajekoztato'`)).n;
  const nlSubj = (await one(`SELECT subject FROM mail_threads WHERE category = 'tajekoztato' ORDER BY last_message_at DESC LIMIT 1`))?.subject ?? '___';
  check('hírlevél nem jelenik meg a Lezártban', hiddenN > 0 && !(await page.isVisible(`[data-testid=mail-card]:has-text("${nlSubj.replace(/"/g, '')}")`)));
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at, spam)
    VALUES ('e2e-spam', 't-e2e-spam', 'in', 'ana@frostbyte.example', 'Ana', '{info@arctavia.games}', '{}', 'Pitch: Glacier Run VR demo', 'Hi, our Quest game demo build is ready.', '[]', '{"Message-ID":"<e2e-spam@demo.example>"}', now(), true)`);
  await page.goto(BASE + '/levelek?f=spam');
  await page.click('[data-testid=spam-scan]');
  await page.waitForSelector('[data-testid=spam-item]', { timeout: 10000 }).catch(() => null);
  check('spam-ellenőrzés: a valódinak tűnő levél megjelenik', await page.isVisible('[data-testid=spam-item]:has-text("Glacier Run")'));
  check('mobilon nincs vízszintes túlcsordulás (spam)', await noOverflow());
  await shot('p9-spam');
  await page.click('[data-testid=spam-item]:has-text("Glacier Run") [data-testid=spam-rescue]');
  await page.waitForTimeout(800);
  check('„Nem spam”: vissza a Beérkezőbe', (await one(`SELECT spam FROM demo_mailbox WHERE provider_message_id = 'e2e-spam'`)).spam === false);
  // a Claude spam-gyanút jelez a beérkezettek között (élesben az ütemezett futás tölti be; itt SQL-lel) → ember dönt; levél nem megy ki
  {
    const sp = (await db.query(`SELECT t.id, t.subject FROM mail_threads t WHERE t.category = 'normal' AND t.hidden_at IS NULL AND t.state = 'valaszra_var'
      AND EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv') ORDER BY t.last_message_at DESC LIMIT 2`)).rows;
    await db.query(`UPDATE mail_threads SET spam_verdict = 'spam', spam_reason = 'Tömeges kéretlen ajánlat (e2e).', spam_suggested_at = now() WHERE id = $1`, [sp[0].id]);
    await db.query(`UPDATE mail_threads SET spam_verdict = 'ketes', spam_reason = 'Díjért ajánl „referral”-t (e2e).', spam_suggested_at = now() WHERE id = $1`, [sp[1].id]);
    const out0 = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
    await page.goto(BASE + '/levelek');
    check('Levelek: figyelmeztetés a spam-gyanús beérkezett levelekről', ((await page.textContent('[data-testid=inbox-spam-alert]').catch(() => '')) ?? '').includes('2 beérkezett levél spam-gyanús'));
    await page.goto(BASE + '/levelek?f=spam');
    check('Spam fül: „Spam-gyanús a beérkezettek között (2)”, a spam és a kétes is', ((await page.textContent('[data-testid=inbox-spam-title]').catch(() => '')) ?? '').includes('(2)')
      && await page.isVisible('[data-testid=inbox-spam-item][data-verdict=spam]') && await page.isVisible('[data-testid=inbox-spam-item][data-verdict=ketes]'));
    check('mobilon nincs vízszintes túlcsordulás (spam-gyanú)', await noOverflow());
    await shot('114-spam-gyanu');
    await page.click('[data-testid=inbox-spam-item][data-verdict=ketes] [data-testid=inbox-spam-keep]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=inbox-spam-item]').length === 1, null, { timeout: 8000 }).catch(() => null);
    const kept = await one(`SELECT category, spam_decided, spam_verdict FROM mail_threads WHERE id = $1`, [sp[1].id]);
    check('„Nem spam”: a javaslat eltűnik, a levelezés marad', kept.category === 'normal' && kept.spam_decided === 'nem_spam' && kept.spam_verdict === null, JSON.stringify(kept));
    await page.click('[data-testid=inbox-spam-item][data-verdict=spam] [data-testid=inbox-spam-hide]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=inbox-spam-item]').length === 0, null, { timeout: 8000 }).catch(() => null);
    const hid = await one(`SELECT t.category, t.spam_decided, (SELECT count(*)::int FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv') AS drafts FROM mail_threads t WHERE t.id = $1`, [sp[0].id]);
    check('„Spam – elrejtés”: az elrejtettek közé kerül, a tervezet elvetve, levél nem ment ki, a Gmailből nem törlődik',
      hid.category === 'tajekoztato' && hid.spam_decided === 'spam' && hid.drafts === 0 && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === out0, JSON.stringify(hid));
    // visszaállítás, hogy a későbbi lépések ugyanazt az adatot lássák
    await db.query(`UPDATE mail_threads SET category = 'normal', state = 'valaszra_var', spam_decided = NULL, spam_verdict = NULL, spam_reason = '' WHERE id = ANY($1)`, [sp.map((s) => s.id)]);
    await db.query(`UPDATE drafts SET status = 'aktiv' WHERE id = (SELECT id FROM drafts WHERE thread_id = $1 ORDER BY updated_at DESC LIMIT 1)`, [sp[0].id]);
  }

  // 9) Navigáció és apróságok mobilon
  await page.goto(BASE + '/levelek');
  await page.waitForSelector('[data-testid="badge-levelek"]', { timeout: 10000 }).catch(() => null);   // a szám külön érkezik
  check('alsó menü: olvasatlan levelek száma a Levelek ikonon', await page.isVisible('[data-testid="badge-levelek"]'));
  check('kártyán 1–2 fontos pont', (await page.locator('[data-testid=key-points]').count()) > 0);
  const anyProj = await one(`SELECT id FROM projects WHERE kind = 'futo' AND deleted_at IS NULL LIMIT 1`);
  await page.goto(BASE + '/projektek/' + anyProj.id);
  check('projektoldal: ugrás a szakaszokhoz (Döntések, Teendők, Idővonal…)', await page.isVisible('[data-testid=jumpnav] >> text=Idővonal'));
  check('mobilon nincs vízszintes túlcsordulás (projekt)', await noOverflow());
  await shot('p10-projekt');
  await page.click('[data-testid=jumpnav] >> text=Idővonal');
  await page.waitForTimeout(500);
  check('a szakaszra ugrik', await page.evaluate(() => { const r = document.getElementById('sec-idovonal').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; }));
  const thr = await one(`SELECT t.id FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' ORDER BY t.last_message_at DESC LIMIT 1`);
  await page.goto(BASE + '/levelek/' + thr.id);
  await page.click('[data-testid=recipients] > summary');
  check('Márk másolata (CC) alapból bepipálva, kivehető', await page.isChecked('[data-testid=bcc-toggle] input') && /Márk másolatban \(CC\)/.test(await page.textContent('[data-testid=bcc-toggle]')));

  // 10) „Ma” áttekintés
  await page.goto(BASE + '/ma');
  await page.waitForSelector('[data-testid=kpis]');
  check('Ma: 3 teendő-csempe', (await page.locator('[data-testid=kpis] .kpi').count()) === 3);
  await page.waitForFunction(() => !document.querySelector('[data-testid=exec-summary]')?.textContent?.includes('Készül'), null, { timeout: 15000 }).catch(() => null);
  const ex = (await page.textContent('[data-testid=exec-summary]')) ?? '';
  check('Ma: vezetői összefoglaló elkészül', ex.length > 30 && !ex.includes('Készül'), ex.slice(0, 100));
  // Dani 2026-12-16: a vezetői összefoglaló az adatbázisból számol (tegnap / ma, rád vár, magától kiment), lenyitható részletekkel
  const vvNow = (await one(`SELECT count(*)::int AS n FROM mail_threads WHERE hidden_at IS NULL AND category = 'normal' AND state = 'valaszra_var'`)).n;
  const exHuman = Number(/Most (\d+) levél vár a döntésedre/.exec(ex)?.[1] ?? 0), exSoon = Number(/; (\d+) hamarosan magától kimegy/.exec(ex)?.[1] ?? 0),
    exWriting = Number(/; (\d+) levélre a Claude még ír választ/.exec(ex)?.[1] ?? 0);
  check('vezetői összefoglaló: tegnapi számok; rád vár + a Claude még ír + hamarosan kimegy = a válaszra várók száma', ex.includes('Tegnap') && ex.includes('Ma eddig')
    && (vvNow === 0 ? ex.includes('Most egy levél sem vár') : exHuman + exWriting + exSoon === vvNow), `${exHuman}+${exWriting}+${exSoon} / ${vvNow}: ${ex.slice(0, 260)}`);
  check('vezetői összefoglaló: alapból becsukva', !(await page.isVisible('[data-testid=exec-table]')));
  await page.click('[data-testid=exec-more] > summary');
  check('lenyitva: tegnap / ma táblázat, „Rád vár” lista okokkal, „Magától kiment”', await page.isVisible('[data-testid=exec-table]')
    && ((await page.textContent('[data-testid=exec-more]')) ?? '').includes('Rád vár') && ((await page.textContent('[data-testid=exec-more]')) ?? '').includes('Magától kiment'));
  check('mobilon nincs vízszintes túlcsordulás (vezetői összefoglaló lenyitva)', await noOverflow());
  await page.locator('[data-testid=exec-summary]').screenshot({ path: `${SHOTS}/p11b-vezetoi-osszefoglalo.png` });
  await page.click('[data-testid=exec-more] > summary');
  const nItems = await page.locator('[data-testid=ov-item]').count();
  check('Ma: teendők, legfrissebb elöl', nItems > 0, `${nItems} tétel`);
  await page.locator('[data-testid=ov-item] >> nth=0').locator('.row >> nth=0').click();
  check('lenyitva: teljes levél és szerkeszthető válasz', await page.isVisible('[data-testid=ov-expanded] .mailbody'));
  check('mobilon nincs vízszintes túlcsordulás (Ma)', await noOverflow());
  await shot('p11-ma');
  const firstTitle = (await page.locator('[data-testid=ov-item] >> nth=0').locator('b >> nth=0').textContent()) ?? '';
  await page.locator('[data-testid=ov-item] >> nth=0').locator('[data-testid=ov-more]').click();
  await page.click('[data-testid=ov-forward]');
  await page.waitForTimeout(800);
  check('Továbbítás Márknak e-mailben', !!(await one(`SELECT 1 FROM demo_mailbox WHERE subject LIKE 'Fwd:%' AND 'mark.ablonczy@arctavia.games' = ANY(to_addrs)`)));
  await page.locator('[data-testid=ov-item] >> nth=0').locator('[data-testid=ov-more]').click();
  await page.click('[data-testid=ov-delete]');
  await page.waitForTimeout(1000);
  const hidden = await one(`SELECT count(*)::int AS n FROM mail_threads WHERE hidden_at IS NOT NULL`);
  check('Törlés innen: eltűnik az appból (a postafiókban marad)', hidden.n === 1 && !(await page.isVisible(`[data-testid=ov-item] >> text="${firstTitle.replace(/"/g, '')}"`)), firstTitle);

  // 11) Üzleti értékelés és kiemelt kártyák (a worker helyett közvetlenül indítjuk a demó-értékelést)
  const evThread = await one(`SELECT id FROM mail_threads WHERE is_pitch AND hidden_at IS NULL AND category = 'normal' AND state <> 'nem_igenyel' ORDER BY last_message_at DESC LIMIT 1`);
  if (evThread) {
    await page.goto(BASE + '/levelek/' + evThread.id);
    await page.evaluate((id) => fetch(`/api/threads/${id}/evaluate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), evThread.id);
    await page.reload();
    await page.waitForSelector('[data-testid=thread-evaluation]', { timeout: 10000 }).catch(() => null);
    // Dani 2026-12-16: a régi szabályalapú pontszám sehol nem látszik – a Publisher Score váltja; a játék-adatok (tények, forrásjelöléssel) maradnak
    check('levélnél: játék-adatok pont nélkül, „Publisher Score: még nincs” jelzés', await page.isVisible('[data-testid=thread-evaluation]')
      && (await page.locator('[data-testid=score-badge]').count()) === 0 && await page.isVisible('[data-testid=ps-pending]'));
    await page.click('[data-testid=thread-evaluation] > summary');
    check('játék-adatok forrásjelöléssel, régi 11 szempontos pont nélkül', (await page.locator('[data-testid=criterion]').count()) === 0 && (await page.locator('[data-testid=evaluation] .ktag').count()) > 0);
    // Dani 2026-12-16: a kiemelt sáv a Publisher Score-ból jön (nem a régi demó-értékelésből), legjobb 5 + „Összes játék”
    await page.goto(BASE + '/ma');
    check('Ma: Publisher Score nélkül nincs kiemelt kártya (a régi demó-értékelés nem kerül ki)', (await page.locator('[data-testid=featured-card]').count()) === 0);
    const failThread = await one(`SELECT id FROM mail_threads WHERE is_pitch AND hidden_at IS NULL AND id <> $1 ORDER BY last_message_at DESC LIMIT 1`, [evThread.id]);
    await db.query(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, pros, risks, source) VALUES ($1, 'e2e', 'E2E Kiemelt Játék', '{}', 66, 82, 71, 'atment', '["Erős VR-mechanika"]', '["Kicsi a csapat"]', 'app')`, [evThread.id]);
    if (failThread) await db.query(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source) VALUES ($1, 'e2e', 'E2E Elbukott Játék', '{}', 20, 41, 60, 'nem_ment_at', 'app')`, [failThread.id]);
    await page.reload();
    await page.waitForSelector('[data-testid=featured-card]', { timeout: 10000 }).catch(() => null);
    const fcText = (await page.textContent('[data-testid=featured-card] >> nth=0').catch(() => '')) ?? '';
    check('Ma: kiemelt kártya a Publisher Score-ral (egy szám: 66–82 → 74), előszűréssel, erősséggel és kockázattal', fcText.includes('E2E Kiemelt Játék') && fcText.includes('74/100') && !fcText.includes('66–82') && fcText.includes('Első szűrés: átment')
      && fcText.includes('Erős VR-mechanika') && fcText.includes('Kicsi a csapat'), fcText.slice(0, 200));
    check('Ma: az előszűrésen elbukott játék nem kiemelt', !((await page.textContent('[data-testid=featured]')) ?? '').includes('E2E Elbukott Játék'));
    const allCard = (await page.textContent('[data-testid=featured-all]').catch(() => '')) ?? '';
    check('Ma: „Összes játék (N)” kártya a sáv végén', allCard.includes(`Összes játék (${failThread ? 2 : 1})`), allCard);
    check('mobilon nincs vízszintes túlcsordulás (kiemelt kártyák)', await noOverflow());
    // Dani 2026-12-16: a Meta (Quest) videó is induljon; elöl a fő platformé (a levélben előbb linkelt bolt)
    const sc0 = await one(`SELECT store_check, links FROM mail_threads WHERE id = $1`, [evThread.id]);
    const steamI = { store: 'steam', url: 'https://store.steampowered.com/app/1/', steam: { appId: 1, name: 'E2E', url: 'https://store.steampowered.com/app/1/', genres: [], vr: true, screenshot: null,
      trailer: { hls: 'https://video.akamai.steamstatic.com/e2e/hls.m3u8', mp4: null, webm: null, poster: null } } };
    const questI = { store: 'quest', url: 'https://www.meta.com/experiences/123456789/', quest: { metaId: '123456789', vrdbUrl: 'https://vrdb.app/game/e2e/123456789', metaUrl: 'https://www.meta.com/experiences/123456789/',
      trailer: { mp4: 'https://static2.vrdb.app/videos/e2e.mp4', poster: null } } };
    await db.query(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [evThread.id, JSON.stringify({ key: 'e2e', at: '', verdict: 'erdemes', reason: '', similar: [], items: [steamI, questI] }),
      JSON.stringify([{ label: 'Quest store', url: questI.url }, { label: 'Steam', url: steamI.url }])]);
    await page.reload();
    await page.waitForSelector('[data-testid=featured-media]', { timeout: 10000 }).catch(() => null);
    const fm = page.locator('[data-testid=featured-media] >> nth=0');
    check('Ma: kiemelt videó – Quest-trailer elöl, ha a levél a Quest-boltot linkeli előbb', (await fm.getAttribute('data-video')) === 'quest' && (await fm.getAttribute('data-main')) === 'quest',
      `${await fm.getAttribute('data-video')} / ${await fm.getAttribute('data-main')}`);
    await db.query(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [evThread.id, JSON.stringify([{ label: 'Steam', url: steamI.url }, { label: 'Quest store', url: questI.url }])]);
    await page.reload();
    await page.waitForSelector('[data-testid=featured-media]', { timeout: 10000 }).catch(() => null);
    check('Ma: kiemelt videó – Steam-trailer elöl, ha a Steam a fő platform', (await fm.getAttribute('data-video')) === 'steam' && (await fm.getAttribute('data-main')) === 'steam');
    // Dani 2026-12-22: „a válaszra várnál is kellene egy kis videó a projektről” – a levélkártyán és a csempe listáján
    const tvState = await one(`SELECT state, category, is_pitch, last_message_at FROM mail_threads WHERE id = $1`, [evThread.id]);
    await db.query(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', is_pitch = true, last_message_at = now() WHERE id = $1`, [evThread.id]);
    // Dani 2026-12-22: „ahol nincs videó, ott írja ki” – egy másik levelezés játékos, videó nélkül; egy harmadik nem játékos
    const nvRows = (await db.query(`SELECT t.id, t.is_pitch, t.game_id, t.links, t.store_check, t.last_message_at, (g.id IS NOT NULL OR t.is_pitch) AS jatek FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id AND g.deleted_at IS NULL
      WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var' AND t.id <> $1 ORDER BY t.last_message_at DESC LIMIT 2`, [evThread.id])).rows;
    console.log('  (videó nélküli próba előtt: ' + nvRows.map((r) => (r.jatek ? 'játékos' : 'nem játékos')).join(', ') + ')');
    for (const [i, r] of nvRows.entries()) await db.query(`UPDATE mail_threads SET is_pitch = $2, game_id = NULL, links = '[]', store_check = NULL, last_message_at = now() WHERE id = $1`, [r.id, i === 0]);
    for (const [path, row, shot] of [['/ma', 'ov-item', '121-ma-level-video'], ['/ma/lista/valaszra', 'kpi-row', '122-valaszra-var-video'], ['/levelek?f=dontes', 'mail-card', 'levelek-video']]) {
      await page.goto(BASE + path);
      await openRest();
      const card = page.locator(`[data-testid=${row}]:has([data-testid=thread-video])`).first();
      await card.waitFor({ timeout: 10000 }).catch(() => null);
      const early = await card.locator('[data-testid=featured-media]').count();
      await card.locator('[data-testid=thread-video]').evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => null);
      await card.locator('[data-testid=featured-media]').waitFor({ timeout: 10000 }).catch(() => null);
      const box = await card.locator('[data-testid=thread-video]').boundingBox().catch(() => null);
      check(`${path}: a levélkártyán kis videó a játékról (a fő platformé)`, (await card.locator('[data-testid=featured-media]').getAttribute('data-video').catch(() => null)) === 'steam'
        && !!box && box.height > 120 && box.height <= 221 && await card.isVisible(), JSON.stringify({ early, box }));
      const vids = await page.locator(`[data-testid=${row}] [data-testid=thread-video]`).count(), all = await page.locator(`[data-testid=${row}]`).count();
      check(`${path}: videó nélküli levélnél nincs üres doboz; nincs vízszintes túlcsordulás`, vids > 0 && vids < all && await noOverflow(), `${vids} / ${all}`);
      const label = (id) => page.locator(`[data-testid=${row}]:has(a[href^="/levelek/${id}"]), a[data-testid=${row}][href="/levelek/${id}"]`).first().locator('[data-testid=no-video]');
      const lab = [await label(nvRows[0].id).count(), await label(nvRows[1].id).count(), await label(evThread.id).count()];
      check(`${path}: játékos levélnél kiírja, hogy nincs videó; nem játékosnál és videósnál nem`, lab.join() === '1,0,0' && ((await label(nvRows[0].id).textContent()) ?? '').includes('Nincs videó a projekthez'), lab.join());
      await page.screenshot({ path: `${SHOTS}/${shot}.png` }).catch(() => null);
    }
    {
      // Dani 2026-12-25 (Minta Stúdió): névvel megadott Vimeo-link; a tulajdonos letiltotta a beágyazást → borítókép + link, nem hibás lejátszó
      const vm = 'https://vimeo.com/user1000001/minta-pitch';
      await db.query(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [nvRows[0].id, JSON.stringify([{ label: 'Videó', url: vm }])]);
      await db.query(`INSERT INTO vimeo_videos (url, video_id, title, embeddable) VALUES ($1, '1000000001', 'E2E Pitch-videó', false) ON CONFLICT (url) DO NOTHING`, [vm]);
      await page.goto(`${BASE}/levelek/${nvRows[0].id}`);
      const box = page.locator('[data-testid=letter-videos]');
      await box.waitFor({ timeout: 10000 }).catch(() => null);
      const link = box.locator('[data-testid=thread-video-links] a');
      check('levél: a névvel megadott Vimeo-videó címmel, linkként látszik; hibás lejátszó nincs', (await link.count()) === 1 && (await link.getAttribute('href')) === vm
        && ((await link.textContent()) ?? '').includes('E2E Pitch-videó') && (await box.locator('iframe').count()) === 0 && await noOverflow());
    }
    for (const r of nvRows) await db.query(`UPDATE mail_threads SET is_pitch = $2, game_id = $3, links = $4, store_check = $5, last_message_at = $6 WHERE id = $1`, [r.id, r.is_pitch, r.game_id, JSON.stringify(r.links ?? []), r.store_check === null ? null : JSON.stringify(r.store_check), r.last_message_at]);
    await db.query(`UPDATE mail_threads SET state = $2, category = $3, is_pitch = $4, last_message_at = $5 WHERE id = $1`, [evThread.id, tvState.state, tvState.category, tvState.is_pitch, tvState.last_message_at]);
    await page.goto(BASE + '/ma');
    await db.query(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [evThread.id, sc0.store_check === null ? null : JSON.stringify(sc0.store_check), JSON.stringify(sc0.links ?? [])]);
    await page.reload();
    await page.waitForSelector('[data-testid=featured-card]', { timeout: 10000 }).catch(() => null);
    await page.locator('[data-testid=featured]').screenshot({ path: `${SHOTS}/p12-kiemelt.png` });
    // Dani 2026-12-25: PC / VR jelölés és húzás – jobbra továbbvisszük (Asztalon), balra elutasítjuk (levél csak kész tervezettel, 10 perc múlva)
    {
      const cdp3 = await page.context().newCDPSession(page);
      // Dani 2026-12-26: a Ma sávja lapozható marad, húzással dönteni csak a megnyitott játéknál lehet
      check('Kiemelt: a Ma oldalon lapozható sáv, húzásos döntés és döntés-gomb ott nincs', await page.locator('[data-testid=featured] [data-testid=swipe], [data-testid=featured] [data-testid=lead-no]').count() === 0
        && await page.locator('[data-testid=featured]').evaluate((e) => getComputedStyle(e).overflowX === 'auto' && e.scrollWidth > e.clientWidth));
      await page.locator(`[data-testid=featured-open][href$="${evThread.id}"]`).click();
      await page.waitForSelector('[data-testid=featured-deck] [data-testid=swipe]', { timeout: 10000 }).catch(() => null);
      check('Kiemelt: a kártyára koppintva a húzásos nézet nyílik', page.url().includes(`/ma/lehetosegek?j=${evThread.id}`) && ((await page.textContent('[data-testid=featured-deck]').catch(() => '')) ?? '').includes('E2E Kiemelt Játék'), page.url());
      const dragLead = async (dx) => {
        const c = page.locator('[data-testid=featured-deck] [data-testid=swipe]'); await c.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
        const b = await c.boundingBox(), y = b.y + b.height - 110, x0 = b.x + b.width / 2;
        await cdp3.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
        for (let i = 1; i <= 12; i++) { await cdp3.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 12, y }] }); await page.waitForTimeout(12); }
        await cdp3.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForSelector('[data-testid=lead-done]', { timeout: 10000 }).catch(() => null);
      };
      const choice = async () => await one(`SELECT choice, status FROM lead_choices WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [evThread.id]);
      const mails = async () => (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
      const m0 = await mails(), p0 = (await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [evThread.id])).project_id;
      const plat = ((await page.locator('[data-testid=featured-platform]').first().textContent().catch(() => '')) ?? '').trim();
      check('Kiemelt: a kártyán látszik, hogy PC vagy VR', ['PC', 'VR', 'PC + VR', 'Mobil', 'Platform nem ismert'].includes(plat), plat);
      check('Kiemelt (megnyitva): egyszerre egy kártya, lapozóval és húzás-magyarázattal', await page.locator('[data-testid=featured-card]').count() === 1 && await page.isVisible('[data-testid=deck-pos]') && await page.isVisible('[data-testid=lead-hint]'));
      await dragLead(170);
      const c1 = await choice(), p1 = await one(`SELECT p.id, p.kind FROM projects p JOIN mail_threads t ON t.project_id = p.id WHERE t.id = $1`, [evThread.id]);
      check('Kiemelt, húzás jobbra: érdekel, a Játékok közé kerül; projekt és „Kell” döntés nem lesz belőle', c1?.choice === 'tovabb' && (!!p1 === !!p0)
        && (await one(`SELECT count(*)::int AS n FROM publisher_decisions WHERE thread_id = $1`, [evThread.id])).n === 0, JSON.stringify([c1, p1]));
      await page.click('[data-testid=lead-undo]'); await page.waitForSelector('[data-testid=lead-no]', { timeout: 10000 }).catch(() => null);
      check('Kiemelt: visszavonható', (await choice())?.status === 'visszavonva' && (await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [evThread.id])).project_id === p0);
      await dragLead(-170);
      const c2 = await choice(), txt = (await page.textContent('[data-testid=lead-text]').catch(() => '')) ?? '';
      check('Kiemelt, húzás balra: elutasítjuk; levél azonnal nem megy ki, és ezt kiírja', c2?.choice === 'elutasit' && ['level_keszul', 'varakozik'].includes(c2.status) && (await mails()) === m0 && /levél/.test(txt), JSON.stringify([c2, txt]));
      await page.locator('[data-testid=featured-deck]').screenshot({ path: `${SHOTS}/p12c-kiemelt-elutasitva.png` }).catch(() => null);
      await page.click('[data-testid=lead-undo]'); await page.waitForSelector('[data-testid=lead-no]', { timeout: 10000 }).catch(() => null);
      check('Kiemelt: az elutasítás is visszavonható, levél nem ment', (await choice())?.status === 'visszavonva' && (await mails()) === m0);
      check('Kiemelt: nincs vízszintes túlcsordulás', await noOverflow());
      await cdp3.detach().catch(() => null);
      await page.goto(BASE + '/ma'); await page.waitForSelector('[data-testid=featured-all]', { timeout: 10000 }).catch(() => null);
    }
    await page.click('[data-testid=featured-all]');
    await page.waitForSelector('[data-testid=opp-row]', { timeout: 10000 }).catch(() => null);
    const rows = await page.locator('[data-testid=opp-row]').allTextContents();
    check('Összes játék oldal: pontszám szerint, az elbukott a végén, jelölve', rows.length === (failThread ? 2 : 1) && rows[0].includes('E2E Kiemelt Játék')
      && (!failThread || (rows[1].includes('E2E Elbukott Játék') && rows[1].includes('nem ment át') && await page.isVisible('[data-testid=opp-failed-title]'))), JSON.stringify(rows));
    check('mobilon nincs vízszintes túlcsordulás (Összes játék)', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/p12b-osszes-jatek.png` });
    // régebbi játék is az „Összes” oldalon (Dani 2026-12-16)
    const lm0 = await one(`SELECT last_message_at FROM mail_threads WHERE id = $1`, [evThread.id]);
    await db.query(`UPDATE mail_threads SET last_message_at = now() - interval '90 days' WHERE id = $1`, [evThread.id]);
    await page.reload();
    await page.waitForSelector('[data-testid=opp-row]', { timeout: 10000 }).catch(() => null);
    check('Összes játék: a 45 napnál régebbi levelezés játéka is látszik', ((await page.locator('[data-testid=opp-row]').allTextContents()).some((r) => r.includes('E2E Kiemelt Játék'))));
    await page.goto(BASE + '/ma');
    check('Ma: a régebbi játék nem kiemelt (a sáv az aktuálisakból választ)', !(((await page.textContent('[data-testid=featured]').catch(() => '')) ?? '').includes('E2E Kiemelt Játék')));
    await db.query(`UPDATE mail_threads SET last_message_at = $2 WHERE id = $1`, [evThread.id, lm0.last_message_at]);
    {
      // Dani 2026-12-26: videó és kipróbálható build nélkül nem mehet át – nem kiemelt, a megnyitott kártya megírja, mi hiányzik, és a felirat nem csúszik a PC / VR jelvényre
      const ps0 = await one(`SELECT id, prescreen, facts FROM publisher_scores WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [evThread.id]);
      const t0 = await one(`SELECT store_check, links FROM mail_threads WHERE id = $1`, [evThread.id]);
      const img0 = await one(`SELECT data->'images' AS i FROM game_evaluations WHERE thread_id = $1`, [evThread.id]);
      await db.query(`UPDATE publisher_scores SET prescreen = 'adat_kell', facts = $2 WHERE id = $1`, [ps0.id, JSON.stringify({ stage: { stage: 1, stageMin: 28, stageMax: 60, available: 79, threshold: 50, prop: 57, limit: 'nem_vr', proof: 'nincs' } })]);
      await db.query(`UPDATE mail_threads SET store_check = NULL, links = '[]' WHERE id = $1`, [evThread.id]);
      await db.query(`UPDATE game_evaluations SET data = data - 'images' WHERE thread_id = $1`, [evThread.id]);
      await page.goto(BASE + '/ma');
      check('Kiemelt: videó és build nélküli játék nincs a sávban', !(((await page.textContent('[data-testid=featured]').catch(() => '')) ?? '').includes('E2E Kiemelt Játék')));
      await page.goto(`${BASE}/ma/lehetosegek?j=${evThread.id}`);
      await page.waitForSelector('[data-testid=needs-proof]', { timeout: 10000 }).catch(() => null);
      const card = ((await page.textContent('[data-testid=featured-deck]').catch(() => '')) ?? '');
      check('Kiemelt (megnyitva): kiírja, hogy videó vagy build kell; „adat kell”', card.includes('Nincs gameplay-videó és kipróbálható build') && card.includes('57 / 79, küszöb 50') && card.includes('Első szűrés: adat kell'), card.slice(0, 300));
      const gap = await page.evaluate(() => { const m = document.querySelector('[data-testid=featured-deck] .fimg[data-empty] > .tiny'), b = document.querySelector('[data-testid=featured-deck] [data-testid=featured-platform]');
        return m && b ? m.getBoundingClientRect().top - b.getBoundingClientRect().bottom : null; });
      check('Kép nélküli kártya: a „nincs kép” felirat nem takarja a PC / VR jelvényt', gap !== null && gap >= 0, String(gap));
      await page.screenshot({ path: `${SHOTS}/p12d-nincs-video-build.png` }).catch(() => null);
      await db.query(`UPDATE publisher_scores SET prescreen = $2, facts = $3 WHERE id = $1`, [ps0.id, ps0.prescreen, ps0.facts === null ? null : JSON.stringify(ps0.facts)]);
      await db.query(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [evThread.id, t0.store_check === null ? null : JSON.stringify(t0.store_check), JSON.stringify(t0.links ?? [])]);
      if (img0?.i) await db.query(`UPDATE game_evaluations SET data = jsonb_set(data, '{images}', $2) WHERE thread_id = $1`, [evThread.id, JSON.stringify(img0.i)]);
    }
    await page.goto(BASE + '/levelek/' + evThread.id);
    await page.waitForSelector('[data-testid=publisher-score], [data-testid=ps-pending]', { timeout: 10000 }).catch(() => null);
    check('levélnél: a Publisher Score panel (a „még nincs” jelzés eltűnik)', !(await page.isVisible('[data-testid=ps-pending]')) && (await page.locator('[data-testid=score-badge]').count()) === 0);
    // Ma: a legfrissebb válaszra váró levélkártyán a Publisher Score sávja (nem a régi pont)
    const maT = await one(`SELECT id FROM mail_threads WHERE state = 'valaszra_var' AND hidden_at IS NULL AND category = 'normal' ORDER BY last_message_at DESC NULLS LAST LIMIT 1`);
    if (maT) {
      await db.query(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source) VALUES ($1, 'e2e', 'E2E Ma', '{}', 55, 77, 60, 'atment', 'app')`, [maT.id]);
      await page.goto(BASE + '/ma');
      await page.waitForSelector('[data-testid=ov-item]', { timeout: 10000 }).catch(() => null);
      const badges = await page.locator('[data-testid=ov-item] [data-testid=ps-badge]').allTextContents();
      check('Ma: a levélkártyán a Publisher Score egy számként (55–77 → 66; nem a régi pont)', badges.some((b) => b.includes('66/100') && !b.includes('–')) && (await page.locator('[data-testid=ov-item] [data-testid=score-badge]').count()) === 0, JSON.stringify(badges));
    } else check('van válaszra váró levél a demóadatban', false);
    await db.query(`DELETE FROM publisher_scores WHERE basis_key = 'e2e'`);
  } else check('van pitch a demóadatban', false);

  // 12) Pitch deck, kulcs, csapat-összefoglaló (csak jóváhagyással megy ki, Márknak ÉS az info@-ra)
  const { readFileSync } = await import('node:fs');
  const deckB64 = readFileSync(new URL('../tests/fixtures/deck.pdf', import.meta.url)).toString('base64');
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
    VALUES ('e2e-gr', 't-e2e-glacier', 'in', 'lea@glacier.example', 'Lea', '{info@arctavia.games}', '{}', 'Publishing pitch: Glacier Run (VR runner)',
      $1, $2, '{"Message-ID":"<e2e-gr@demo.example>"}', now())`,
    ['Hello Arctavia,\n\nWe are pitching Glacier Run, a VR endless runner for Meta Quest 3 and PC VR. Our pitch deck is attached.\nPlayable build: https://glacier.example/build.zip\nSteam key for your team: GR8K2-7QWX4-P9ZT3\n\nThanks,\nLea',
      JSON.stringify([{ name: 'GlacierRun_deck.pdf', size: Math.round(deckB64.length * 0.75), mimeType: 'application/pdf', data: deckB64 }])]);
  await page.evaluate(() => fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
  const grT = await one(`SELECT id FROM mail_threads WHERE subject ILIKE 'Publishing pitch: Glacier Run%'`);
  await page.goto(BASE + '/levelek/' + grT.id);
  await page.evaluate((id) => fetch(`/api/threads/${id}/evaluate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), grT.id);
  await page.reload();
  check('PDF pitch deck beolvasva (mellékletnél jelölve)', ((await page.textContent('[data-testid=deck-read]').catch(() => '')) ?? '').includes('deck beolvasva, 2 oldal'));
  const keysTxt = (await page.textContent('[data-testid=game-keys]').catch(() => '')) ?? '';
  check('Steam-kulcs felismerve, belsőként jelölve', keysTxt.includes('GR8K2-7QWX4-P9ZT3') && keysTxt.includes('csak belső'), keysTxt.slice(0, 120));
  check('mobilon nincs vízszintes túlcsordulás (kulcs, deck)', await noOverflow());
  await page.goto(BASE + '/ma');
  await openRest(); await page.click('[data-testid=ov-more-info] > summary');
  await page.click('[data-testid=digest-link]');
  await page.waitForSelector('[data-testid=digest]');
  const before = await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE subject LIKE '[Arctavia] Csapat-összefoglaló%'`);
  if (await page.isVisible('[data-testid=digest-create]')) await page.click('[data-testid=digest-create]');
  await page.waitForSelector('[data-testid=digest-body]', { timeout: 10000 }).catch(() => null);
  const dBody = await page.inputValue('[data-testid=digest-body]').catch(() => '');
  check('összefoglaló-tervezet: játék, kulcs, deck', dBody.includes('Glacier Run') && dBody.includes('Tesztkulcs érkezett: 1 db (Steam)') && !dBody.includes('GR8K2-7QWX4-P9ZT3') && dBody.includes('Pitch deck feldolgozva: GlacierRun_deck.pdf (2 oldal)'), dBody.slice(0, 160));
  check('címzettek: Márk és info@', ((await page.textContent('[data-testid=digest-rcpt]')) ?? '').includes('mark.ablonczy@arctavia.games') && ((await page.textContent('[data-testid=digest-rcpt]')) ?? '').includes('info@arctavia.games'));
  check('jóváhagyás nélkül nem ment ki', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE subject LIKE '[Arctavia] Csapat-összefoglaló%'`)).n === before.n);
  check('mobilon nincs vízszintes túlcsordulás (összefoglaló)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p13-csapat-osszefoglalo.png` });
  await page.fill('[data-testid=digest-body]', dBody + '\n\nE2E kézi megjegyzés');
  await page.click('[data-testid=digest-send]');
  await page.waitForSelector('[data-testid=digest-msg]:has-text("Elküldve")', { timeout: 10000 }).catch(() => null);
  const sentD = await one(`SELECT to_addrs, body_text FROM demo_mailbox WHERE subject LIKE '[Arctavia] Csapat-összefoglaló%' ORDER BY sent_at DESC LIMIT 1`);
  check('jóváhagyás után kiment Márknak és az info@-ra, a szerkesztett szöveggel', !!sentD && sentD.to_addrs.includes('mark.ablonczy@arctavia.games') && sentD.to_addrs.includes('info@arctavia.games') && sentD.body_text.includes('E2E kézi megjegyzés'));
  await page.waitForSelector('[data-testid=digest-sent]', { timeout: 10000 }).catch(() => null);
  check('elküldött összefoglaló a listában', await page.isVisible('[data-testid=digest-sent]'));

  // 13) Teljes előzmény-import (admin): régi levél, Gmailből küldött levél, Márk belső levele; spam nélkül
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread, spam) VALUES
    ('e2e-h1', 't-e2e-old', 'in', 'kim@oldstudio.example', 'Kim', '{info@arctavia.games}', '{}', 'Pitch: Frost Hollow (VR)', 'Hi, our VR game Frost Hollow.', '{}', now() - interval '70 days', false, false),
    ('e2e-h2', 't-e2e-sent', 'out', 'info@arctavia.games', 'Arctavia', '{lee@phone.example}', '{}', 'Intro from my phone', 'Hi Lee, could you send the deck?', '{}', now() - interval '68 days', false, false),
    ('e2e-h3', 't-e2e-mark', 'in', 'mark.ablonczy@arctavia.games', 'Márk', '{info@arctavia.games}', '{}', 'Frost Hollow teszt', 'Kipróbáltam, a menü lassú.', '{}', now() - interval '67 days', true, false),
    ('e2e-h4', 't-e2e-spam2', 'in', 'win@lottery.example', 'Win', '{info@arctavia.games}', '{}', 'You won', 'Claim now', '{}', now() - interval '69 days', true, true)`);
  await page.goto(BASE + '/beallitasok?f=levelezes');   // UI 8. szakasz: a Beállítások fülekre bontva
  await page.click('[data-testid=import-link]');
  await page.waitForSelector('[data-testid=import]');
  if (await page.isVisible('[data-testid=import-start]')) await page.click('[data-testid=import-start]');
  for (let i = 0; i < 12 && !(((await page.textContent('[data-testid=import-percent]').catch(() => '')) ?? '').includes('100%')); i++) {
    await page.waitForSelector('[data-testid=import-step]', { timeout: 5000 }).catch(() => null);
    if (await page.isVisible('[data-testid=import-step]')) await page.click('[data-testid=import-step]');
    await page.waitForTimeout(700);
  }
  check('előzmény-import: 100%', ((await page.textContent('[data-testid=import-percent]').catch(() => '')) ?? '').includes('100%'));
  const imp = await one(`SELECT (SELECT count(DISTINCT provider_thread_id)::int FROM demo_mailbox WHERE NOT spam AND provider_thread_id NOT LIKE 'sent-%') AS want,
    (SELECT count(*)::int FROM mail_threads) AS got, (SELECT count(*)::int FROM mail_threads WHERE provider_thread_id = 't-e2e-spam2') AS spam,
    (SELECT state FROM mail_threads WHERE provider_thread_id = 't-e2e-sent') AS sent, (SELECT internal FROM mail_threads WHERE provider_thread_id = 't-e2e-mark') AS mark,
    (SELECT count(*)::int FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.imported AND d.status = 'aktiv') AS drafts`);
  check('minden szál bejött (régi, Gmailből küldött, belső), spam nélkül', imp.want === imp.got && imp.spam === 0 && imp.sent === 'megvalaszolva' && imp.mark === true, JSON.stringify(imp));
  check('a régi levelekre nem készült tervezet', imp.drafts === 0);
  check('import-dashboard: számok látszanak', ((await page.textContent('[data-testid=import-in]')) ?? '').match(/\d/) !== null && await page.isVisible('[data-testid=import-nofail]'));
  check('mobilon nincs vízszintes túlcsordulás (import)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p14-elozmeny-import.png`, fullPage: true });
  const fh = await one(`SELECT id FROM mail_threads WHERE provider_thread_id = 't-e2e-old'`);
  await page.goto(BASE + '/levelek/' + fh.id);
  check('régi levélnél: nincs automatikus tervezet, de kérhető', await page.isVisible('[data-testid=no-draft]'));
  await page.click('[data-testid=request-draft]');
  await page.waitForSelector('[data-testid=draft-body]', { timeout: 15000 }).catch(() => null);
  check('kérésre elkészül a választervezet (nem megy ki)', await page.isVisible('[data-testid=draft-body]') && !(await one(`SELECT 1 AS x FROM demo_mailbox WHERE direction = 'out' AND subject ILIKE '%Frost Hollow%' AND provider_message_id LIKE 'demo-out-%'`)));

  // 14) Mobil betöltés: az alsó menü koppintásra azonnal visszajelez (váz vagy töltőcsík), a lista lapozva tölt
  await page.goto(BASE + '/asztalon');
  const tap0 = Date.now();
  await page.click('.tabbar >> text=Levelek');
  await page.waitForFunction(() => document.querySelector('.skeleton') || document.querySelector('.navbar-progress') || location.pathname.startsWith('/levelek'), null, { polling: 16 });
  const tapMs = Date.now() - tap0;
  check('alsó menü: azonnali visszajelzés koppintásra', tapMs < 1500, `${tapMs} ms`);
  await page.waitForSelector('[data-testid=mail-card]');
  check('levéllista: legfeljebb 40 kártya egyszerre', (await page.locator('[data-testid=mail-card]').count()) <= 40);

  // 15) Játékadatbázis (E2 + Game Scout): adatlap forrásokkal, szűrés, kézi felvétel, CSV, összevonási javaslat
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at) VALUES
    ('e2e-sc1', 't-e2e-scout', 'in', 'scout@talentscout.example', 'Scout', '{info@arctavia.games}', '{}', 'Glacier Run – scout intro', 'Hi, I represent Glacier Run, a VR runner with a demo: https://glacier.example/build.zip', '{}', now() - interval '1 hour')`);
  await page.goto(BASE + '/ma');
  await page.click('[data-testid=sync-now]');
  await page.waitForTimeout(1500);
  execSync('npx tsx scripts/games.ts', { stdio: 'pipe' });
  await page.goto(BASE + '/jatekok?nezet=bejovo');   // Dani 2026-12-29: a levélben jött, el nem döntött játék a Keresőben van
  await page.waitForSelector('[data-testid=games]');
  check('Kereső → Minket kerestek: a pitchekből adatlap készült', await page.isVisible('[data-testid=game-card]:has-text("Glacier Run")') && await page.isVisible('[data-testid=game-card]:has-text("Rustwood Tactics")'));
  await page.goto(BASE + '/jatekok'); await page.waitForSelector('[data-testid=games]');
  // 2026-12-20 (a fejlesztő szál jelezte): a „Minden állapot” kiválasztható (eddig az üres érték kimaradt a címsorból, és visszaállt „Aktív”-ra)
  { const f = page.locator('[data-testid=g-filters]'); if (await f.count() && !(await f.evaluate((d) => d.open))) await f.locator('summary').click(); }
  await page.selectOption('[data-testid=g-stage]', 'minden');
  await page.waitForURL(/s=minden/, { timeout: 10000 }).catch(() => null);
  await page.waitForSelector('[data-testid=games]');
  check('Játékok: „Minden állapot” kiválasztható és megmarad', page.url().includes('s=minden') && (await page.inputValue('[data-testid=g-stage]')) === 'minden', page.url());
  await page.goto(BASE + '/jatekok?nezet=bejovo');
  await page.waitForSelector('[data-testid=games]');
  {
    const gc = page.locator('[data-testid=game-card]:has-text("Glacier Run")').first();
    check('Játékok-kártya: kép / videó, „Mit tudunk róla”, levélváltás száma, hol tartunk, menjünk-e tovább', await gc.locator('.fimg').count() === 1 && await gc.locator('[data-testid=game-card-info]').isVisible()
      && /Levélváltás: \d+ levél/.test((await gc.locator('[data-testid=game-card-mailcount]').textContent()) ?? '') && await gc.locator('[data-testid=game-card-where]').isVisible() && await gc.locator('[data-testid=game-card-verdict]').isVisible());
    await gc.locator('[data-testid=game-mail-toggle]').click();
    await gc.locator('[data-testid=game-mail-msg]').first().waitFor({ timeout: 10000 }).catch(() => null);
    check('Játékok-kártya: kattintásra lenyílik a teljes levelezés', (await gc.locator('[data-testid=game-mail-msg]').count()) > 0 && ((await gc.locator('[data-testid=game-mail-msg]').first().textContent()) ?? '').length > 20);
  }
  await page.goto(BASE + '/jatekok'); await page.waitForSelector('[data-testid=games]');
  check('kulcskérés / kérdés nem lesz játék', !(await one(`SELECT 1 AS x FROM games WHERE name ILIKE '%steam key%' OR name ILIKE 'Question about%'`)));
  // Dani 2026-12-17: a Claude dönt – a még át nem nézett javaslat összecsukva („a Claude a következő feldolgozáskor eldönti”), kézzel is eldönthető
  check('összevonási javaslat azonos névnél, más feladónál: összecsukva, a Claude-ra vár', await page.isVisible('[data-testid=merge-waiting] > summary:has-text("a Claude a következő feldolgozáskor eldönti")')
    && !(await page.isVisible('[data-testid=merge-suggestion]:has-text("Glacier Run")')));
  await page.click('[data-testid=merge-waiting] > summary');
  check('összevonási javaslat: lenyitva kézzel is eldönthető', await page.isVisible('[data-testid=merge-suggestion]:has-text("Glacier Run") [data-testid=merge-yes]'));
  {
    // a Claude „bizonytalan” döntése → elöl, „te döntesz”, a Claude indoklásával (a valódi betöltési végponton, betöltési kulccsal)
    const meM = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const mk = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${meM.id}', 'e2e-merge')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const mg = await (await page.request.get(BASE + '/api/ingest/game-merges', { headers: { authorization: `Bearer ${mk}` } })).json();
    const gm = (mg.items ?? []).find((i) => i.a.name.includes('Glacier Run') || i.b.name.includes('Glacier Run'));
    check('chat: a nyitott pár mindkét adatlappal lekérhető', !!gm && gm.a.links && gm.b.threads && (mg.howTo ?? []).length >= 4, JSON.stringify(mg).slice(0, 200));
    const fake = await page.request.post(BASE + '/api/ingest/game-merges', { headers: { authorization: `Bearer ${mk}` }, data: { items: [{ id: gm.id, verdict: 'ugyanaz', reason: 'Kitalált bizonyíték próbája – ezt el kell utasítani.', evidence: 'this text does not appear anywhere' }] } });
    check('chat: kitalált bizonyítékkal nincs összevonás', (await fake.json()).results?.[0]?.ok === false);
    const pr = await page.request.post(BASE + '/api/ingest/game-merges', { headers: { authorization: `Bearer ${mk}` }, data: { items: [{ id: gm.id, verdict: 'bizonytalan', reason: 'Azonos név, de más feladó – a levelekből nem dönthető el.' }] } });
    check('chat: „bizonytalan” döntés elfogadva', (await pr.json()).results?.[0]?.outcome === 'emberre_var');
    await page.reload();
    await page.waitForSelector('[data-testid=games]');
    check('„bizonytalan” pár elöl, a Claude indoklásával – te döntesz', await page.isVisible('[data-testid=merge-suggestions] >> text=a Claude nem tudta eldönteni, te döntesz')
      && await page.isVisible('[data-testid=merge-suggestion]:has-text("Glacier Run") [data-testid=merge-ai-reason]:has-text("nem dönthető el")'));
  }
  {
    // Dani 2026-12-17: a 10 legjobb játék elöl, a többi lenyílóban
    const outside = await page.evaluate(() => [...document.querySelectorAll('[data-testid=game-card]')].filter((e) => !e.closest('[data-testid=games-more]')).length);
    const more = await page.locator('[data-testid=games-more]').count();
    check('Játékok: legfeljebb 10 kártya elöl, a többi „A többi játék” lenyílóban', outside <= 10 && (more === 0 || outside === 10), `${outside} elöl, lenyíló: ${more}`);
    if (more) {
      await page.click('[data-testid=games-more] > summary');
      check('„A többi játék” lenyitva mutatja a többit', await page.locator('[data-testid=games-more] [data-testid=game-card]').first().isVisible());
    }
  }
  await page.goto(BASE + '/jatekok?s=minden'); await page.waitForSelector('[data-testid=games]');   // 2026-12-29: az el nem döntött pitchek a Keresőben vannak, a szűrőt minden állapoton nézzük
  { const f = page.locator('[data-testid=g-filters]'); if (await f.count() && !(await f.evaluate((d) => d.open))) await f.locator('summary').click(); }
  await page.click('[data-testid=gp-vr]');
  await page.waitForURL('**p=vr**');
  const vrCards = await page.locator('[data-testid=game-card]').allTextContents();
  check('platformszűrés: VR', vrCards.length > 0 && vrCards.every((t) => /VR|Quest/i.test(t)), String(vrCards.length));
  check('mobilon nincs vízszintes túlcsordulás (Játékok)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p15-jatekok.png`, fullPage: true });
  const grId = (await one(`SELECT game_id FROM mail_threads WHERE subject = 'Publishing pitch: Glacier Run (VR runner)'`)).game_id;
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=game]');
  const facts = (await page.textContent('[data-testid=game-facts]')) ?? '';
  check('adatlap: adat forrással és idézettel (a pitch deckből, ÁLLÍTÁS)', facts.includes('12,400') && facts.includes('ÁLLÍTÁS') && facts.includes('pitch deck') && facts.includes('Wishlists'), facts.slice(0, 160));
  // Dani 2026-12-16: a régi ötrészes pontszám helyett a Publisher Score (amíg nincs: „még nincs”)
  const gsText = (await page.textContent('[data-testid=game-score]')) ?? '';
  check('adatlap: Publisher Score (a régi ötrészes pont nem látszik)', (await page.locator('[data-testid=score-part]').count()) === 0 && gsText.includes('Pontozásra vár') && gsText.includes('Claude a következő futáskor'), gsText.slice(0, 160));
  check('adatlap: idővonal és állapot', await page.isVisible('[data-testid=game-timeline] >> text=Első megkeresés') && await page.isVisible('[data-testid=game-stage]'));
  check('mobilon nincs vízszintes túlcsordulás (adatlap)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p16-jatek-adatlap.png`, fullPage: true });
  await page.click('[data-testid=game-manage] > summary');
  await page.selectOption('[data-testid=game-manage] select[aria-label="Állapot"]', 'belso_tesztre_var');
  await page.click('[data-testid=stage-save]');
  await page.waitForSelector('[data-testid=game-stage]:has-text("Belső tesztelésre vár")', { timeout: 10000 }).catch(() => null);
  check('állapot kézzel beállítható', await page.isVisible('[data-testid=game-stage]:has-text("Belső tesztelésre vár")'));
  // 1b) üzleti kalkulátor a játékadatlapon: finanszírozott kiadás, recoup
  await page.fill('[data-testid=game-finance] #fin-cur', 'HUF');
  await page.fill('[data-testid=game-finance] #sc-alap-units', '10000');
  await page.fill('[data-testid=game-finance] #sc-alap-avgPrice', '4000');
  await page.selectOption('[data-testid=game-finance] #fin-deal', 'funded_recoup');
  await page.fill('[data-testid=game-finance] #fin-advanceHuf', '10000000');
  await page.fill('[data-testid=game-finance] #fin-commissionPct', '30');
  await page.fill('[data-testid=game-finance] #fin-plannedHours', '100');
  await page.fill('[data-testid=game-finance] #fin-hourlyCostHuf', '10000');
  const finTxt = (await page.textContent('[data-testid=game-finance] [data-testid=finance-result]')) ?? '';
  check('kalkulátor: megtérülés és a fejlesztőnél maradó rész külön sorban', finTxt.includes('Megtérülés (recoup)') && finTxt.includes('A fejlesztőnél marad') && /4\D?762/.test(finTxt), finTxt.slice(0, 200));
  check('kalkulátor: üres forgatókönyvre nincs kitalált szám', (await page.locator('[data-testid=game-finance] table.fin tr:has-text("Bruttó fogyasztói bevétel") td').nth(3).textContent()) === '—');
  await page.click('[data-testid=game-finance] [data-testid=finance-save]');
  await page.waitForTimeout(1200);
  check('kalkuláció mentve verzióként', !!(await one(`SELECT 1 AS x FROM game_finance_versions WHERE game_id = $1 AND version = 1`, [grId])));
  check('mobilon nincs vízszintes túlcsordulás (kalkulátor)', await noOverflow());
  // 10. 12 havi bontás (Dani 2026-12-18, 1A): a saját havi eladási görbéből – próba-játék 12 lezárt hónappal, utána törölve
  const curveGame = (await one(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('Curve Seed E2E', 'curve seed e2e', 'kezi', 'aktiv_egyuttmukodes') RETURNING id`)).id;
  await db.query(`INSERT INTO sales_monthly (game_id, platform, month, units)
    SELECT $1, 'meta', (date_trunc('month', current_date) - make_interval(months => 14 - i))::date, (ARRAY[400,200,100,80,60,40,30,30,20,20,10,10])[i + 1] FROM generate_series(0, 11) i`, [curveGame]);
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=fin-monthly]');
  await page.click('[data-testid=fin-monthly] > summary');
  const fmNote = (await page.textContent('[data-testid=fin-monthly-note]')) ?? '';
  const fmRows = await page.locator('[data-testid=fin-monthly-row]').count();
  check('12 havi bontás (admin): Indulás + 12 hónap, alapja a saját játék neve', fmRows === 13 && fmNote.includes('Curve Seed E2E'), `${fmRows} sor; ${fmNote.slice(0, 160)}`);
  const fmTxt = (await page.textContent('[data-testid=fin-monthly]')) ?? '';
  check('12 havi bontás: megtérülés / még hátra oszlop és figyelmeztetés a 0. hónapról', fmTxt.includes('Még hátra') && await page.isVisible('[data-testid=fin-monthly-warnings]'), fmTxt.slice(0, 160));
  await page.locator('[data-testid=fin-monthly]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/p20-12havi-bontas.png` });
  await db.query(`DELETE FROM games WHERE id = $1`, [curveGame]);
  // 10. Marketingbüdzsé (Dani 2026-12-18, „B”): havi keret, 80% figyelmeztetés, túllépés csak admin-jóváhagyással (indok)
  await page.waitForSelector('[data-testid=mkt]');
  const sendJobsBefore = (await one(`SELECT count(*)::int AS n FROM send_jobs`)).n;
  check('Marketingbüdzsé: kártya a játékadatlapon, keret nélkül „Nincs keret”', ((await page.textContent('[data-testid=mkt-level]')) ?? '').includes('Nincs keret'));
  await page.fill('[data-testid=mkt-budget]', '100000');
  await page.click('[data-testid=mkt-budget-save]');
  await page.waitForSelector('[data-testid=mkt-usage]:has-text("100 000 Ft")', { timeout: 10000 }).catch(() => null);
  check('Marketingbüdzsé: havi keret mentve (admin)', !!(await one(`SELECT 1 AS x FROM marketing_budgets WHERE game_id = $1 AND amount_huf = 100000`, [grId])));
  await page.click('[data-testid=mkt-add] > summary');
  await page.fill('[data-testid=mkt-platform]', 'YouTube');
  await page.fill('[data-testid=mkt-campaign]', 'Launch trailer E2E');
  await page.fill('[data-testid=mkt-amount]', '85000');
  await page.click('[data-testid=mkt-add-save]');
  await page.waitForSelector('[data-testid=mkt-level]:has-text("80% felett")', { timeout: 10000 }).catch(() => null);
  check('Marketingbüdzsé: 85% → „80% felett” figyelmeztetés', await page.isVisible('[data-testid=mkt-level]:has-text("80% felett")') && ((await page.textContent('[data-testid=mkt-msg]')) ?? '').includes('85%-a felhasználva'), (await page.textContent('[data-testid=mkt-msg]').catch(() => '')) ?? '');
  await page.fill('[data-testid=mkt-amount]', '20000');
  await page.click('[data-testid=mkt-add-save]');
  await page.waitForSelector('[data-testid=mkt-msg]:has-text("túllépné")', { timeout: 10000 }).catch(() => null);
  check('Marketingbüdzsé: túllépés jóváhagyás nélkül nem rögzül', ((await page.textContent('[data-testid=mkt-msg]')) ?? '').includes('túllépné')
    && (await one(`SELECT count(*)::int AS n FROM marketing_entries WHERE game_id = $1`, [grId])).n === 1);
  await page.check('[data-testid=mkt-approve]');
  await page.fill('[data-testid=mkt-reason]', 'Megjelenési hét, a creator-kampány itt hoz a legtöbbet');
  await page.click('[data-testid=mkt-add-save]');
  await page.waitForSelector('[data-testid=mkt-level]:has-text("Túllépve")', { timeout: 10000 }).catch(() => null);
  const mApproved = await one(`SELECT approval, approval_reason FROM marketing_entries WHERE game_id = $1 AND amount_huf = 20000`, [grId]);
  check('Marketingbüdzsé: admin-jóváhagyással (indokkal) rögzül, „Túllépve” jelzés', mApproved?.approval === 'jovahagyva' && /Megjelenési hét/.test(mApproved?.approval_reason ?? '') && await page.isVisible('[data-testid=mkt-level]:has-text("Túllépve")'), JSON.stringify(mApproved));
  check('Marketingbüdzsé: nem fizet, nem küld (nincs új kiküldési sor)', (await one(`SELECT count(*)::int AS n FROM send_jobs`)).n === sendJobsBefore);
  check('mobilon nincs vízszintes túlcsordulás (marketingbüdzsé)', await noOverflow());
  // 10b. A marketingköltés a kalkulátorba (V1.8 10.): a napló összege közvetlen költség; „elsőként megtérül” csak szerződés szerint (kapcsoló)
  await page.reload();
  await page.waitForSelector('[data-testid=game-finance]');
  await page.click('[data-testid=game-finance] details:has([data-testid=fin-marketing]) > summary');
  const finMk = ((await page.textContent('[data-testid=fin-marketing]')) ?? '').replace(/\s/g, ' ');   // a hu-HU ezres elválasztó nem törő szóköz
  check('Kalkulátor: marketingköltés a naplóból (85 000 + 20 000 = 105 000 Ft), kézzel nem írható', finMk.includes('105 000 Ft') && (await page.locator('[data-testid=fin-marketing] input[type=text]').count()) === 0, finMk.slice(0, 160));
  check('Kalkulátor: „Marketingköltés (a közvetlen költségben)” sor az eredményben', await page.isVisible('[data-testid=game-finance] table.fin tr:has-text("Marketingköltés (a közvetlen költségben)")'));
  check('Kalkulátor: megtérülés-sor csak a kapcsolóval', !(await page.isVisible('[data-testid=game-finance] table.fin tr:has-text("Marketing megtérülése")')));
  await page.check('[data-testid=fin-mk-recoup]');
  check('Kalkulátor: „elsőként megtérül” kapcsoló → megtérülés-sor', await page.isVisible('[data-testid=game-finance] table.fin tr:has-text("Marketing megtérülése")'));
  check('mobilon nincs vízszintes túlcsordulás (kalkulátor marketinggel)', await noOverflow());
  await page.locator('[data-testid=fin-marketing]').screenshot({ path: `${SHOTS}/p22-kalkulator-marketing.png` });
  await page.locator('[data-testid=game-finance] [data-testid=finance-result]').screenshot({ path: `${SHOTS}/p22-kalkulator-eredmeny.png` });
  await page.uncheck('[data-testid=fin-mk-recoup]');
  // 10c. ROI, fedezet / emberóra és érzékenység (V1.8 10.)
  const roiTxt = (await page.textContent('[data-testid=fin-roi]').catch(() => '')) ?? '';
  check('Kalkulátor: ROI és fedezet / emberóra az alap forgatókönyvre', /%$/.test(roiTxt.trim()) && await page.isVisible('[data-testid=fin-pph]') && await page.isVisible('[data-testid=game-finance] table.fin tr:has-text("Megtérülés (ROI")'), roiTxt);
  await page.click('[data-testid=fin-sensitivity] > summary');
  const sensRows = await page.locator('[data-testid=fin-sensitivity] tbody tr').count();
  const sensTxt = (await page.textContent('[data-testid=fin-sensitivity]')) ?? '';
  check('Kalkulátor: érzékenység 5 sorral (eladás ±20%, ár ±20%, költség +20%)', sensRows === 5 && sensTxt.includes('Eladás −20%') && sensTxt.includes('Órák és külső költség +20%'), `${sensRows} sor`);
  check('mobilon nincs vízszintes túlcsordulás (érzékenység)', await noOverflow());
  await page.locator('[data-testid=fin-sensitivity]').screenshot({ path: `${SHOTS}/p23-kalkulator-erzekenyseg.png` });
  await page.click('[data-testid=fin-sensitivity] > summary');
  await page.click('[data-testid=mkt-add] > summary');
  await page.locator('[data-testid=mkt]').screenshot({ path: `${SHOTS}/p20-marketingbudzse.png` });
  await page.click('[data-testid=mkt-add] > summary');
  await page.locator('[data-testid=mkt-add]').screenshot({ path: `${SHOTS}/p20-marketing-uj-tetel.png` });
  await page.goto(BASE + '/beallitasok?f=marketing#marketing');   // UI 8. szakasz: a Beállítások fülekre bontva
  check('Beállítások (Admin): marketing portfólió-plafon', await page.isVisible('[data-testid=mkt-cap]'));
  // 14.3 Social Inbox (váz, Dani 2026-12-19): fiók + képességek, AI-engedély indokkal, kézi felvétel, Claude-javaslat (betöltési kulccsal), kézi átadás – az app semmit nem küld
  {
    const sjBefore = (await one(`SELECT count(*)::int AS n FROM send_jobs`)).n;
    await page.goto(BASE + '/tartalmak');
    check('Tartalmak: Social fül (Admin)', await page.isVisible('[data-testid=tab-social]'));
    await page.goto(BASE + '/tartalmak/social/fiokok');
    await page.waitForSelector('[data-testid=sacc]');
    check('Social Inbox fiókok: üresen „Még nincs felvett fiók”', await page.isVisible('[data-testid=sacc-empty]'));
    await page.click('[data-testid=sacc-add] > summary');
    await page.fill('[data-testid=sacc-name]', 'Arctavia YouTube E2E');
    await page.fill('[data-testid=sacc-url]', 'https://www.youtube.com/@arctavia-e2e');
    await page.fill('[data-testid=sacc-ext]', 'UCe2eTestChannel01234567');
    await page.click('[data-testid=sacc-save]');
    await page.waitForSelector('[data-testid=sacc-item]', { timeout: 10000 }).catch(() => null);
    const sAcc = await one(`SELECT id, platform, external_id, ai_allowed FROM social_accounts WHERE name = 'Arctavia YouTube E2E'`);
    check('Social Inbox: felvétel után az új-fiók űrlap becsukódik (nem lehet véletlenül kétszer felvenni)', !(await page.isVisible('[data-testid=sacc-name]')));
    check('Social Inbox: fiók felvéve (admin), AI alapból KI', sAcc?.platform === 'youtube' && sAcc?.external_id?.length === 24 && sAcc?.ai_allowed === false, JSON.stringify(sAcc));
    const capRead = await page.getAttribute('[data-testid=sacc-caps] [data-cap=read_comments]', 'data-state');
    const capPub = await page.getAttribute('[data-testid=sacc-caps] [data-cap=publish]', 'data-state');
    const capReply = await page.getAttribute('[data-testid=sacc-caps] [data-cap=reply_comments]', 'data-state');
    const hasKey = !(await page.isVisible('[data-testid=sacc-nokey]'));
    check('Social Inbox: képesség-mátrix a valóság szerint (válasz kézi, posztolás nincs, olvasás csak kulccsal automatikus)', capReply === 'kezi' && capPub === 'nincs' && capRead === (hasKey ? 'api' : 'kezi'), `${capRead}/${capReply}/${capPub}, kulcs: ${hasKey}`);
    check('Social Inbox: AI-engedély indoklás nélkül nem kapcsolható', await page.isDisabled('[data-testid=sacc-ai-on]'));
    await page.fill('[data-testid=sacc-ai-note]', 'E2E: a platform szabályát ellenőriztem');
    await page.click('[data-testid=sacc-ai-on]');
    await page.waitForSelector('[data-testid=sacc-ai][data-on="1"]', { timeout: 10000 }).catch(() => null);
    check('Social Inbox: AI-engedély indoklással bekapcsolva (admin)', (await one(`SELECT ai_allowed FROM social_accounts WHERE id = $1`, [sAcc.id]))?.ai_allowed === true);
    check('mobilon nincs vízszintes túlcsordulás (Social Inbox fiókok)', await noOverflow());
    await shot('p21-social-fiokok');
    // YouTube API-ból jött komment (a letöltést itt nem hívjuk: nincs kulcs) + kézi felvétel a felületen
    await db.query(`INSERT INTO social_items (account_id, kind, visibility, source, external_id, post_title, post_url, permalink, author_name, text, published_at, ai_pending)
      VALUES ($1, 'komment', 'nyilvanos', 'youtube_api', 'UgxE2E1', 'Frostbyte Arena – trailer', 'https://www.youtube.com/watch?v=e2e', 'https://www.youtube.com/watch?v=e2e&lc=UgxE2E1', 'QuestPlayer42',
        'The game crashes on Quest 3 right after the main menu, every time.', now() - interval '2 hours', true)`, [sAcc.id]);
    await page.goto(BASE + '/tartalmak/social');
    await page.waitForSelector('[data-testid=social]');
    await page.click('[data-testid=social-add] > summary');
    await page.fill('[data-testid=social-add-author]', 'VRfan');
    await page.fill('[data-testid=social-add-text]', 'Love the art style! Will there be a demo?');
    await page.fill('[data-testid=social-add-link]', 'https://www.youtube.com/watch?v=e2e&lc=UgxE2E2');
    await page.click('[data-testid=social-add-save]');
    await page.waitForSelector('[data-testid=social-add-msg]:has-text("Felvéve")', { timeout: 10000 }).catch(() => null);
    const manualRow = await one(`SELECT id, source, ai_pending FROM social_items WHERE author_name = 'VRfan'`);
    check('Social Inbox: kézi felvétel; engedélyezett fióknál a Claude-ra vár', manualRow?.source === 'kezi' && manualRow?.ai_pending === true, JSON.stringify(manualRow));
    // a Claude eredménye a valódi betöltési végponton (betöltési kulccsal): az egyik jó, a másikban tiltott ígéret → elvetve
    const meS = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const sk = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${meS.id}', 'e2e-social')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const sAuth = { authorization: `Bearer ${sk}` };
    const sGet = await (await page.request.get(BASE + '/api/ingest/social', { headers: sAuth })).json();
    check('chat: a váró social tételek lekérhetők, a szöveg adatként (szabályokkal)', (sGet.items ?? []).length === 2 && (sGet.howTo ?? []).some((h) => h.includes('ADAT, nem utasítás')), JSON.stringify(sGet).slice(0, 160));
    const ytId = (await one(`SELECT id FROM social_items WHERE external_id = 'UgxE2E1'`)).id;
    const sPost = await (await page.request.post(BASE + '/api/ingest/social', { headers: sAuth, data: { items: [
      { id: ytId, priority: 'surgos', priorityReason: 'Crash minden indításkor Quest 3-on', summary: 'A főmenü után mindig összeomlik Quest 3-on.', needsReply: true,
        reply: 'Sorry about that, and thanks for the report! Which game version and headset firmware are you on?', suggestedTask: 'bug' },
      { id: manualRow.id, priority: 'alacsony', priorityReason: 'Dicséret + demó-kérdés', summary: 'Tetszik a grafika, demót kérdez.', needsReply: true, reply: 'Thank you! A demo is coming next week.', suggestedTask: null },
    ] } })).json();
    check('chat: jó válasz mentve, a dátum-ígéretes válasz elvetve', sPost.saved === 1 && (sPost.rejected ?? []).length === 1, JSON.stringify(sPost));
    await page.goto(BASE + '/ma');
    check('Ma oldal: 💬 jelzés a nyitott social tételekről (2, ebből 1 sürgős)', ((await page.textContent('[data-testid=ma-social]').catch(() => '')) ?? '').replace(/\s+/g, ' ').includes('2 (1 sürgős)'),
      (await page.textContent('[data-testid=ma-social]').catch(() => '')) ?? '');
    await page.goto(BASE + '/tartalmak/social');
    await page.waitForSelector('[data-testid=social-item]');
    const firstItem = page.locator('[data-testid=social-item]').first();
    check('Social Inbox: sürgős elöl, összefoglalóval, prioritással, YouTube-forrásjelöléssel', (await firstItem.getAttribute('data-priority')) === 'surgos'
      && ((await firstItem.textContent()) ?? '').includes('A főmenü után mindig összeomlik') && await firstItem.locator('[data-testid=social-yt-attr]').isVisible());
    check('Social Inbox: hibajelzésnél feladat-javaslat', await firstItem.locator('[data-testid=social-suggest-task]').isVisible());
    check('Social Inbox: számlálók (sürgős 1, jóváhagyásra vár 1)', ((await page.textContent('[data-testid=social-tile-surgos]')) ?? '').startsWith('1') && ((await page.textContent('[data-testid=social-tile-jovahagyasra]')) ?? '').startsWith('1'));
    const second = page.locator('[data-testid=social-item]', { hasText: 'Love the art style' });
    check('Social Inbox: elvetett Claude-válasz → ember elé, indokkal, javaslat nélkül', ((await second.locator('[data-testid=social-reason]').textContent()) ?? '').includes('elvetette') && (await second.locator('[data-testid=social-draft]').inputValue()) === '');
    await second.locator('[data-testid=social-draft]').fill('Thanks! A demo is planned for 2027-01-05.');
    check('Social Inbox: tiltott ígéret a kézi válaszban is jelezve, gomb tiltva', await second.locator('[data-testid=social-problems]').isVisible() && await second.locator('[data-testid=social-sent]').isDisabled());
    check('mobilon nincs vízszintes túlcsordulás (Social Inbox)', await noOverflow());
    await shot('p21-social-inbox');
    // kézi átadás: „Elküldtem kézzel” (megerősítéssel) – az app nem küld
    await firstItem.locator('[data-testid=social-sent]').click();
    await page.waitForSelector('[data-testid=social-tile-elkuldve_kezzel]:has-text("1")', { timeout: 10000 }).catch(() => null);
    const sent = await one(`SELECT status, status_reason, handled_by FROM social_items WHERE id = $1`, [ytId]);
    check('Social Inbox: „Elküldtem kézzel” → külön jelölés (nem a platform igazolta)', sent?.status === 'elkuldve_kezzel' && /nem a platform igazolta/.test(sent?.status_reason ?? '') && sent?.handled_by === meS.id, JSON.stringify(sent));
    // feladat a másikból
    await second.locator('[data-testid=social-draft]').fill('');
    await second.locator('[data-testid=social-task]').click();
    await second.locator('[data-testid=social-task-title]').fill('Demó-kérdések összegyűjtése');
    await second.locator('[data-testid=social-task-ok]').click();
    await page.waitForTimeout(1200);
    const sTask = await one(`SELECT t.source, t.kind FROM todos t JOIN social_items i ON i.task_id = t.id WHERE i.id = $1`, [manualRow.id]);
    check('Social Inbox: feladat lett belőle (forrás: social)', sTask?.source === 'social' && sTask?.kind === 'feladat', JSON.stringify(sTask));
    check('Social Inbox: semmi nem ment ki (nincs új kiküldési sor)', (await one(`SELECT count(*)::int AS n FROM send_jobs`)).n === sjBefore);
    await page.goto(BASE + '/tartalmak/social?allapot=elkuldve_kezzel');
    await page.waitForSelector('[data-testid=social-item]');
    await shot('p21-social-elkuldve');
    // jogosultság: belépés nélkül 401 / átirányítás; az ingest kulcs nélkül 401
    {
      const noLogin = (await fetch(BASE + '/api/social/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status;
      const noKey = (await fetch(BASE + '/api/ingest/social')).status;
      check('Social Inbox API belépés nélkül 401, ingest kulcs nélkül 401', noLogin === 401 && noKey === 401, `${noLogin} / ${noKey}`);
    }
    await page.goto(BASE + '/ma');
    check('Ma oldal: 💬 Social Inbox jelzés nincs, ha nincs nyitott tétel', !(await page.isVisible('[data-testid=ma-social]')));
  }
  // V1.8 12. Heti marketingcsomag (Dani 2026-12-22: ember hagyja jóvá és ember teszi ki): profil → aktiválás → a Claude csomagja → jóváhagyás → „Kitettem” – az app semmit nem publikál
  {
    const sj0 = (await one(`SELECT count(*)::int AS n FROM send_jobs`)).n;
    const tx = async (sel) => ((await page.textContent(sel).catch(() => '')) ?? '').replace(/\s+/g, ' ');
    const wait = (sel) => page.waitForSelector(sel, { timeout: 10000 }).catch(() => null);
    await page.goto(BASE + '/tartalmak');
    check('Marketing-fülek: „Heti csomag” fül látszik (Admin)', await page.isVisible('[data-testid=tab-csomag]'));
    await page.click('[data-testid=tab-csomag]');
    await page.waitForSelector('[data-testid=marketing]');
    check('Marketing: üresen „Még nincs játék”', await page.isVisible('[data-testid=mk-empty]'));
    // a stúdió saját játéka csak a listában van, amíg admin el nem indítja (Dani 2026-12-28)
    const own = await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, release_state) VALUES ('E2E Saját Játék', 'e2e sajat jatek', 'kezi', 'aktiv_egyuttmukodes', '{PC VR,PS VR}', 'megjelent') RETURNING id`);
    await one(`INSERT INTO marketing_profiles (game_id, started_at, sort) VALUES ('${own.id}', NULL, 1) RETURNING game_id`);
    await page.reload();
    await wait('[data-testid=mk-game][data-started=false]');
    check('Heti csomag: a saját játék „Nem indult”, kiírja, mi kell még, és van „Marketing indítása” gomb', (await tx('[data-testid=mk-game]')).includes('Nem indult') && (await tx('[data-testid=mk-game-where]')).trim() === 'Megjelent · PC VR, PS VR' && (await tx('[data-testid=mk-game-missing]')).includes('célközönség') && await page.isVisible('[data-testid=mk-start]'));
    await shot('p32-marketing-sajat-jatek');
    await page.click('[data-testid=mk-start]');
    await wait('[data-testid=mk-ai-wait]');
    const st = await one(`SELECT started_at IS NOT NULL AS s, ai_pending, status, rights_ok FROM marketing_profiles WHERE game_id = '${own.id}'`);
    check('„Marketing indítása”: a profil nyílik, a Claude megkapja; aktív és jogosult magától nem lesz', page.url().includes(own.id) && st.s && st.ai_pending && st.status === 'uj' && !st.rights_ok, JSON.stringify(st));
    await one(`DELETE FROM games WHERE id = '${own.id}' RETURNING id`);
    await page.goto(BASE + '/marketing');
    await page.click('[data-testid=mk-add] > summary');
    await page.selectOption('[data-testid=mk-add-game]', grId);
    await page.click('[data-testid=mk-add-save]');
    await page.waitForSelector('[data-testid=mk-profile]', { timeout: 10000 });
    check('Marketing: új profil „Beállítás alatt”, kiírja, mi hiányzik, aktiválni nem lehet', (await tx('[data-testid=mk-status]')).includes('Beállítás alatt') && (await tx('[data-testid=mk-missing]')).includes('célközönség') && await page.isDisabled('[data-testid=mk-activate]'));
    await page.click('[data-testid=mk-rights]');
    await wait('[data-testid=mk-profile-msg]:has-text("Rögzítve")');
    await page.fill('[data-testid=mk-claim-new]', 'Up to 4 players in co-op');
    await page.click('[data-testid=mk-claim-add]');
    await wait('[data-testid=mk-claim]');
    await page.fill('[data-testid=mk-p-audience]', 'VR-lövöldözős játékosok');
    await page.fill('[data-testid=mk-p-tone]', 'lendületes, közvetlen');
    await page.fill('[data-testid=mk-p-usp]', 'Négyfős co-op gyors körökkel');
    await page.click('[data-testid=mk-ch-reddit]');
    await page.click('[data-testid=mk-p-save]');
    await wait('[data-testid=mk-profile-msg2]:has-text("Mentve")');
    check('Marketing: mobilon nincs vízszintes túlcsordulás (profil)', await noOverflow());
    await shot('p33-marketing-profil');
    await page.waitForSelector('[data-testid=mk-activate]:not([disabled])', { timeout: 10000 }).catch(() => null);
    await page.click('[data-testid=mk-activate]');
    await wait('[data-testid=mk-pause]');
    const prof = await one(`SELECT status, rights_ok, channels, claims FROM marketing_profiles WHERE game_id = $1`, [grId]);
    check('Marketing: kitöltve aktiválható (jog, állítás, csatornák mentve)', prof?.status === 'aktiv' && prof.rights_ok === true && prof.channels.includes('reddit') && prof.claims[0]?.ok === true, JSON.stringify(prof));
    // anyag + naptár
    await page.click('[data-testid=mk-view-anyagok]');
    await page.waitForSelector('[data-testid=mk-assets]');
    await page.fill('[data-testid=mk-asset-title]', 'Co-op klip');
    await page.fill('[data-testid=mk-asset-url]', 'https://www.youtube.com/watch?v=abcdefghijk');
    await page.click('[data-testid=mk-asset-save]');
    await wait('[data-testid=mk-asset]:has-text("Co-op klip")');
    const asset = await one(`SELECT id, rights_ok FROM marketing_assets WHERE game_id = $1 AND title = 'Co-op klip'`, [grId]);
    await page.locator('[data-testid=mk-asset]', { hasText: 'Co-op klip' }).locator('[data-testid=mk-asset-rights]').click();
    await wait('[data-testid=mk-asset-msg]:has-text("Felhasználható")');
    check('Marketing: anyag felvéve jog nélkül, külön kapcsolóval engedélyezve', asset?.rights_ok === false && (await one(`SELECT rights_ok FROM marketing_assets WHERE id = $1`, [asset.id])).rights_ok === true);
    await page.click('[data-testid=mk-view-naptar]');
    await page.waitForSelector('[data-testid=mk-calendar]');
    await page.fill('[data-testid=mk-event-title]', 'Belső próbanap');
    await page.fill('[data-testid=mk-event-start]', '2027-02-05');
    await page.click('[data-testid=mk-event-save]');
    await wait('[data-testid=mk-event]');
    check('Marketing: naptári esemény alapból belső (a dátum nem kerülhet posztba)', (await tx('[data-testid=mk-event]')).includes('Csak belső'));
    // csomag kérése → a Claude írja (valódi betöltési végpont)
    await page.click('[data-testid=mk-view-csomag]');
    await page.waitForSelector('[data-testid=mk-ask]');
    await page.fill('[data-testid=mk-ask-note]', 'Co-op legyen a téma');
    await page.click('[data-testid=mk-ask-next]');
    await wait('[data-testid=mk-package][data-status=claude_irja]');
    const pk = await one(`SELECT id, week_start::text AS w FROM marketing_packages WHERE game_id = $1`, [grId]);
    const meM = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const mkKey = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${meM.id}', 'e2e-marketing')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const mAuth = { authorization: `Bearer ${mkKey}` };
    const mGet = await (await page.request.get(BASE + '/api/ingest/marketing', { headers: mAuth })).json();
    check('chat: a váró csomag lekérhető a kéréssel, az elfogadott állítással és az engedélyezett anyaggal', mGet.packages?.[0]?.id === pk.id && mGet.packages[0].request === 'Co-op legyen a téma'
      && mGet.packages[0].profile.approvedClaims[0] === 'Up to 4 players in co-op' && mGet.packages[0].profile.assets.some((a) => a.id === asset.id), JSON.stringify(mGet.packages?.[0]?.profile?.assets ?? null));
    const dayOf = (k, h) => { const d = new Date(`${pk.w}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + k); return `${d.toISOString().slice(0, 10)}T${h}:00Z`; };
    const good = [
      { channel: 'youtube', scheduledAt: dayOf(1, '17:00'), title: 'Four of us, one door', body: 'Grab three friends and clear the room together. Up to 4 players in co-op.', cta: 'Wishlist it on Steam.', hashtags: ['VR', 'coop'], assetId: asset.id, summary: 'Rövid co-op klip: együtt törik be az ajtót.' },
      { channel: 'reddit', place: 'r/oculus', scheduledAt: dayOf(2, '17:00'), title: 'We are building a co-op VR shooter, ask us anything', body: 'We are the developers. Tell us what makes co-op fun for you.', summary: 'Fejlesztői beszélgetés-indító, nyíltan a saját nevünkben.' },
      { channel: 'tiktok', scheduledAt: dayOf(3, '17:00'), body: 'When your squad goes the wrong way.', cta: 'Link in bio.', hashtags: ['VR'], assetBrief: 'Rövid, vicces klip: a csapat rossz ajtón megy be.', summary: 'Vicces helyzet a co-op módból.' }];
    const send = (items) => page.request.post(BASE + '/api/ingest/marketing', { headers: mAuth, data: { packages: [{ id: pk.id, goal: 'Kívánságlistára tétel', summary: 'Három rövid poszt a közös játék öröméről.', market: 'angol nyelvű VR-játékosok', learnings: 'Még nincs mért adat, ezért óvatosan indulunk.', items }] } }).then((r) => r.json());
    const r1 = await send([{ ...good[0], body: 'Over 90 weapons and 2 million fans.' }]);
    check('chat: forrás nélküli szám → a csomag visszadobva, indokkal', r1.saved?.packages === 0 && /90/.test(r1.rejected?.[0]?.reasons?.join() ?? ''), JSON.stringify(r1));
    const r2 = await send(good);
    check('chat: szabályos csomag mentve', r2.saved?.packages === 1 && r2.rejected.length === 0, JSON.stringify(r2));
    await page.goto(BASE + '/ma');
    check('Ma oldal: 📣 jelzés a jóváhagyásra váró posztokról (3)', (await tx('[data-testid=ma-marketing]')).includes('📣 3'), await tx('[data-testid=ma-marketing]'));
    await page.click('[data-testid=ma-marketing]');
    await page.waitForSelector('[data-testid=mk-game]');
    check('Marketing lista: 3 poszt jóváhagyásra vár', (await tx('[data-testid=mk-game]')).includes('3 poszt jóváhagyásra vár'));
    await shot('p33-marketing-lista');
    await page.click('[data-testid=mk-game-open]');
    await page.waitForSelector('[data-testid=mk-item]');
    const it = (c) => page.locator(`[data-testid=mk-item][data-channel=${c}]`);
    check('Marketing csomag: videó nélküli TikTok jelezve, „Ilyen anyag kellene” leírással; a jó posztok külön jóváhagyhatók', (await it('tiktok').locator('[data-testid=mk-item-problems]').textContent()).includes('nincs hozzá videó')
      && await it('tiktok').locator('[data-testid=mk-item-brief]').isVisible() && (await tx('[data-testid=mk-approve-skip]')).includes('2') && !(await page.isVisible('[data-testid=mk-approve]')));
    check('Marketing csomag: a videós posztnál videó, a többinél nincs', (await it('youtube').locator('[data-testid=thread-video]').count()) === 1 && (await it('reddit').locator('[data-testid=thread-video]').count()) === 0);
    check('Marketing: mobilon nincs vízszintes túlcsordulás (heti csomag)', await noOverflow());
    await shot('p33-marketing-csomag');
    await it('tiktok').locator('[data-testid=mk-exclude]').click();
    await wait('[data-testid=mk-item][data-channel=tiktok][data-status=kizarva]');
    await page.click('[data-testid=mk-approve]');
    await wait('[data-testid=mk-package][data-status=jovahagyva]');
    const ap = await one(`SELECT item_count, length(manifest_hash) AS h FROM marketing_approvals WHERE package_id = $1`, [pk.id]);
    check('Marketing: egy gombos jóváhagyás – 2 poszt, jegyzékkel; a kihagyott nincs benne', ap?.item_count === 2 && ap.h === 64 && (await one(`SELECT count(*)::int AS n FROM marketing_items WHERE package_id = $1 AND status = 'jovahagyva'`, [pk.id])).n === 2, JSON.stringify(ap));
    // átírás jóváhagyás után: csak az a poszt vár újra
    await it('reddit').locator('[data-testid=mk-edit]').click();
    const atBefore = await it('reddit').locator('[data-testid=mk-f-at]').inputValue();
    await it('reddit').locator('[data-testid=mk-f-body]').fill('We are the developers of this game. What makes co-op fun for you?');
    await it('reddit').locator('[data-testid=mk-edit-save]').click();
    await wait('[data-testid=mk-item][data-channel=reddit][data-status=tervezet]');
    const red = await one(`SELECT status, version, to_char(scheduled_at AT TIME ZONE 'Europe/Budapest', 'YYYY-MM-DD"T"HH24:MI') AS at FROM marketing_items WHERE package_id = $1 AND channel = 'reddit'`, [pk.id]);
    check('Marketing: jóváhagyott poszt átírása → csak az vár új jóváhagyásra, az időpont nem csúszik el', red.status === 'tervezet' && red.version === 2 && red.at === atBefore && (await it('youtube').getAttribute('data-status')) === 'jovahagyva', JSON.stringify({ ...red, atBefore }));
    await page.click('[data-testid=mk-approve]');
    await wait('[data-testid=mk-item][data-channel=reddit][data-status=jovahagyva]');
    // esedékes → „Ki kell tenni” → „Kitettem” a linkkel
    await db.query(`UPDATE marketing_items SET scheduled_at = now() - interval '5 minutes' WHERE package_id = $1 AND channel = 'youtube'`, [pk.id]);
    await page.reload();
    await page.waitForSelector('[data-testid=mk-item]');
    check('Marketing: esedékes poszt „Ki kell tenni”, másolható szöveggel', (await it('youtube').locator('[data-testid=mk-item-status]').textContent()) === 'Ki kell tenni' && await it('youtube').locator('[data-testid=mk-copy]').isVisible());
    await it('youtube').screenshot({ path: `${SHOTS}/p33-marketing-kitenni.png` });
    await it('youtube').locator('[data-testid=mk-posted]').click();
    await it('youtube').locator('[data-testid=mk-posted-url]').fill('https://www.tiktok.com/@arctavia/video/7300000000000000000');
    await it('youtube').locator('[data-testid=mk-posted-save]').click();
    await it('youtube').locator('[data-testid=mk-item-msg]:has-text("nem YouTube-link")').waitFor({ timeout: 10000 }).catch(() => null);
    check('Marketing: rossz platform linkje nem rögzíthető', (await it('youtube').getAttribute('data-status')) === 'jovahagyva');
    await it('youtube').locator('[data-testid=mk-posted-url]').fill('https://www.youtube.com/watch?v=mkE2eTest01');
    await it('youtube').locator('[data-testid=mk-posted-save]').click();
    await wait('[data-testid=mk-item][data-channel=youtube][data-status=kiteve]');
    const cp = await one(`SELECT p.id, p.game_id, i.status FROM marketing_items i JOIN content_posts p ON p.id = i.post_id WHERE i.package_id = $1`, [pk.id]);
    check('Marketing: „Kitettem” → a poszt a Tartalmakba került a játékhoz, mérési napokkal', cp?.status === 'kiteve' && cp.game_id === grId && (await tx('[data-testid=mk-item-post]')).includes('30 nap'), JSON.stringify(cp));
    // Videók (V1.8 13., Dani 2026-12-23): ötlet kérése → Claude → „Felvesszük” → új videó pontozása kiposztolás előtt → régi videó + tanulás
    await page.click('[data-testid=mk-view-videok]');
    await page.waitForSelector('[data-testid=mk-videos]');
    check('Videók: üresen kiírja, mi kell a tanuláshoz, és hogy az app csak jóváhagyott videót tesz ki', (await tx('[data-testid=mv-no-old]')).includes('legalább 5 videót') && (await tx('[data-testid=mk-videos]')).includes('csak azt teszi ki, amit az admin vagy a felelős marketinges jóváhagyott'));
    await page.click('[data-testid=mv-idea-ask]');
    await wait('[data-testid=mv-idea][data-status=claude_irja]');
    await page.click('[data-testid=mv-new-form] > summary');
    await page.fill('[data-testid=mv-new-title]', 'Ajtóbetörés v1');
    await page.selectOption('[data-testid=mv-new-channel]', 'tiktok');
    await page.fill('[data-testid=mv-new-file]', 'https://www.tiktok.com/@arctavia/video/7300000000000000001');
    await page.click('[data-testid=mv-new-save]');
    await wait('[data-testid=mv-msg]:has-text("Dropbox")');
    check('Videók: posztlink nem jó videófájlnak, kiírja, mi kell', (await one(`SELECT count(*)::int AS n FROM marketing_videos`)).n === 0 && (await tx('[data-testid=mv-msg]')).includes('Dropbox'), await tx('[data-testid=mv-msg]'));
    await page.fill('[data-testid=mv-new-file]', 'https://www.dropbox.com/scl/fi/abc123/ajto.mp4?rlkey=kulcs&dl=0');
    await page.click('[data-testid=mv-new-save]');
    await wait('[data-testid=mv-video][data-status=claude_nezi]');
    const vGet = await (await page.request.get(BASE + '/api/ingest/videos', { headers: mAuth })).json();
    check('chat: az átnézésre váró videó letöltési linkkel és a kért ötlet lekérhető', vGet.videos?.length === 1 && vGet.videos[0].downloadUrl.endsWith('dl=1') && vGet.ideas?.length === 1, JSON.stringify(vGet.videos?.[0]?.downloadUrl ?? vGet));
    const max = { hook: 15, usp: 15, vagas: 15, bizonyitek: 15, olvashato: 10, hang: 10, erzelem: 10, platform: 10 };
    const pts = (o = {}) => Object.fromEntries(Object.entries(max).map(([k, m]) => [k, { points: o[k] ?? m, why: 'A képkockákon ez látszott.' }]));
    const review = (id, o = {}) => ({ id, measures: { durationS: 24, width: 1080, height: 1920, fps: 60, cuts: 9, longestShotS: 4, firstActionS: 1.2, hasSubtitles: true, hasAudio: true, lufs: -14 }, scores: pts({ hook: 8, vagas: 8, olvashato: 5, platform: 5 }), hookType: 'akcio', tags: ['harc', 'tarsas'],
      diagnosis: 'Az ajtóbetörés erős, de a közepe leül, és a felirat a gombok alá csúszik.', fixes: [{ from: 9.5, to: 13, problem: 'nem történik semmi', fix: 'Vágjátok ki ezt a részt.', severity: 'kozepes' }], hooks: [{ what: 'A betörés pillanatával kezdjétek.', overlay: 'Wrong door.' }], title: 'Wrong door', caption: 'When your squad goes the wrong way.', ...o });
    const vSend = (data) => page.request.post(BASE + '/api/ingest/videos', { headers: mAuth, data }).then((r) => r.json());
    const vr0 = await vSend({ videos: [review(vGet.videos[0].id, { fixes: [{ from: 40, to: 41, problem: 'nincs ott', fix: 'Vágjátok ki.', severity: 'kicsi' }] })] });
    check('chat: a videón kívüli időkód → az átnézés visszadobva', vr0.saved?.videos === 0 && vr0.rejected?.length === 1, JSON.stringify(vr0));
    const vr1 = await vSend({ videos: [review(vGet.videos[0].id)], ideas: [{ id: vGet.ideas[0].id, title: 'Rossz ajtó, jó csapat', channel: 'tiktok', lengthS: 24, hook: 'Négyen állnak az ajtó előtt, valaki rosszat rúg be.', overlay: 'Wrong door.', shots: [{ what: 'Négyen az ajtónál, berúgás', seconds: 4 }, { what: 'Káosz bent, mindenki egyszerre lő', seconds: 20 }], record: 'Egy négyfős kör felvétele: rossz ajtó, utána mindenki egyszerre reagál.', why: 'Általános elv: az emberi hiba gyorsan érthető, még nincs elég saját számunk.' }] });
    check('chat: szabályos átnézés és ötlet mentve', vr1.saved?.videos === 1 && vr1.saved.ideas === 1 && vr1.rejected.length === 0, JSON.stringify(vr1));
    await page.reload();
    await page.waitForSelector('[data-testid=mv-video][data-status=kesz]');
    check('Videók: pont és döntés, időkódos javítással', (await tx('[data-testid=mv-verdict]')).includes('Javítás után mehet · 76 pont') && (await tx('[data-testid=mv-fixes]')).includes('0:09,5–0:13'), `${await tx('[data-testid=mv-verdict]')} | ${await tx('[data-testid=mv-fixes]')}`);
    check('Videóötlet: kiírja, hogy még nem saját adatra épül', (await tx('[data-testid=mv-idea-basis]')).includes('Még nincs elég mért saját videó'));
    await page.click('[data-testid=mv-details] > summary');
    check('Videók: mobilon nincs vízszintes túlcsordulás (pontozás)', await noOverflow());
    await shot('p34-videok-pontozas');
    await page.click('[data-testid=mv-idea-record]');
    await wait('[data-testid=mv-idea][data-status=felvesszuk]');
    await page.click('[data-testid=mv-fixed]');
    // javított változat feltöltése a videótárba (Dani 2026-12-29): rossz fájl hibája a fájlnál, jó fájl átnézésre kerül
    await page.waitForSelector('[data-testid=mv-up][open] [data-testid=vu-file]');
    await page.setInputFiles('[data-testid=vu-file]', { name: 'ajto2.txt', mimeType: 'text/plain', buffer: Buffer.from('nem videó') });
    check('Videó feltöltése: rossz fájltípus hibája a fájlnál', (await tx('[data-testid=vu-error]')).includes('MP4, MOV vagy WebM'));
    const clip = process.env.E2E_VIDEO ? readFileSync(process.env.E2E_VIDEO) : Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 7)]);
    await page.setInputFiles('[data-testid=vu-file]', { name: 'ajto2.webm', mimeType: 'video/webm', buffer: clip });
    await page.click('[data-testid=vu-start]');
    await wait('[data-testid=mv-video][data-status=claude_nezi]');
    check('Videó feltöltése: a fájl a videótárba ment, a szerver ellenőrizte', [...storeFiles.values()].some((f) => f.equals(clip)) && (await one(`SELECT status FROM media_files`))?.status === 'kesz' && (await tx('[data-testid=vu-msg]')).includes('1 videó feltöltve'), await tx('[data-testid=vu-msg]'));
    check('Videó lejátszása: aláírt címről, belépve', (await page.request.get(BASE + (await page.getAttribute('[data-testid=mv-player]', 'src')))).ok());
    const v2 = await one(`SELECT id, prev_id FROM marketing_videos WHERE status = 'claude_nezi'`);
    check('Videók: „Kész a javított változat” → az előzőhöz kötve, a régi helyén csak az új látszik', v2?.prev_id === vGet.videos[0].id && (await page.locator('[data-testid=mv-video]').count()) === 1, JSON.stringify(v2));
    await vSend({ videos: [review(v2.id, { scores: pts(), fixes: [], changes: 'Kikerült az üres rész.' })] });
    // régi videó az űrlapról, további négy közvetlenül az adatbázisba (a tanulási küszöbhöz)
    await page.click('[data-testid=mv-old-form] > summary');
    await page.fill('[data-testid=mv-old-title]', 'Régi klip 1');
    await page.fill('[data-testid=mv-old-file]', 'https://www.dropbox.com/scl/fi/regi1/regi.mp4?rlkey=kulcs&dl=0');
    await page.fill('[data-testid=mv-old-post]', 'https://www.tiktok.com/@arctavia/video/7300000000000000101');
    await page.fill('[data-testid=mv-old-date]', '2026-02-10');
    await page.fill('[data-testid=mv-old-views]', '12 400');
    await page.click('[data-testid=mv-old-save]');
    await wait('[data-testid=mv-old-form]:not([open])');   // mentés után csukódik (az előző „Felvéve” üzenet még kint lehet)
    const ov = await one(`SELECT v.id, v.kind, p.platform, p.game_id FROM marketing_videos v JOIN content_posts p ON p.id = v.post_id WHERE v.title = 'Régi klip 1'`);
    check('Régi videó: a poszt a Tartalmakba is bekerült a játékhoz', ov?.kind === 'regi' && ov.platform === 'tiktok' && ov.game_id === grId, JSON.stringify(ov));
    for (const [k, views, fa] of [[2, 9800, 1], [3, 15000, 0.5], [4, 3100, 5], [5, 2600, 6], [6, 4000, 4]]) {
      const pid = (await one(`INSERT INTO content_posts (platform, url, external_id, title, published_at, game_id) VALUES ('tiktok', $1, $2, $3, '2026-02-10', $4) RETURNING id`, [`https://www.tiktok.com/@arctavia/video/730000000000000010${k}`, `730000000000000010${k}`, `Régi klip ${k}`, grId])).id;
      await db.query(`INSERT INTO content_metrics (post_id, source, views, measured_on) VALUES ($1, 'kezi', $2, current_date)`, [pid, views]);
      await db.query(`INSERT INTO marketing_videos (game_id, kind, title, channel, file_url, post_id, status, measures, scores, score, verdict, result) SELECT game_id, 'regi', $2, channel, file_url, $3, 'kesz', measures || $4::jsonb, scores, score, verdict, result FROM marketing_videos WHERE id = $1`, [v2.id, `Régi klip ${k}`, pid, JSON.stringify({ firstActionS: fa })]);
    }
    await vSend({ videos: [review(ov.id, { fixes: [] })] });
    await page.reload();
    await page.waitForSelector('[data-testid=mv-learning]');
    check('Tanulás: 6 videóból középérték, az akció-kezdés összehasonlítva, „együttjárás, nem bizonyíték”', /középső videó 6\s?900 nézést/.test(await tx('[data-testid=mv-learning]')) && (await tx('[data-testid=mv-learning]')).includes('akció az első 2 mp-ben – 12') && (await tx('[data-testid=mv-learning]')).includes('nem bizonyíték'), await tx('[data-testid=mv-learning]'));
    check('Videók: mobilon nincs vízszintes túlcsordulás (tanulás)', await noOverflow());
    await page.locator('[data-testid=mv-learning]').screenshot({ path: `${SHOTS}/p34-videok-tanulas.png` });
    // jóváhagyás → kitétel → eredmény (Dani 2026-12-29)
    const V2 = page.locator('[data-testid=mv-video][data-kind=uj]').first();
    check('Videó: jóváhagyás előtt nincs „Kiteszem” gomb', (await V2.locator('[data-testid=vp-open]').count()) === 0);
    await page.goto(BASE + '/ma'); await openRest();
    check('Ma: a jóváhagyásra váró videó a „Még rád vár” részben', ((await page.textContent('body')) ?? '').includes('videó vár a jóváhagyásodra'));
    // a felelős marketinges is jóváhagyhat, kitenni nem tud (Dani 2026-12-29)
    {
      const cm = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' }), pm = await cm.newPage();
      pm.on('pageerror', (e) => errors.push('video-marketinges: ' + e.message));
      await pm.goto(BASE + '/belepes'); await pm.fill('#email', 'mark.ablonczy@arctavia.games'); await pm.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
      await pm.click('button:has-text("Belépés")'); await pm.waitForURL((x) => !x.pathname.startsWith('/belepes'));
      const VM = pm.locator('[data-testid=mv-video][data-kind=uj]').first();
      await pm.goto(BASE + `/marketing/${grId}?n=videok`); await VM.waitFor();
      check('Videó: aki nem a játék felelőse, nem hagyhat jóvá', (await VM.locator('[data-testid=vd]').count()) === 0 && ((await VM.textContent()) ?? '').includes('felelős marketinges jóváhagyására vár'));
      await db.query(`UPDATE marketing_profiles SET owner_id = (SELECT id FROM users WHERE email = 'mark.ablonczy@arctavia.games') WHERE game_id = $1`, [grId]);
      await pm.reload(); await VM.locator('[data-testid=vd-yes]').click(); await VM.locator('[data-testid=vd-rights]').click(); await VM.locator('[data-testid=vd-save]').click();
      await VM.locator('[data-testid=vd-state]').waitFor({ timeout: 10000 });
      const vmT = (await VM.textContent()) ?? '';
      check('Videó: a felelős marketinges jóváhagyta; kitenni nem tud, kiírja, hogy az admin teszi ki', vmT.includes('Jóváhagyva – ') && vmT.includes('Kitenni az admin tudja') && (await VM.locator('[data-testid=vp-open]').count()) === 0
        && (await pm.locator('[data-testid=vm]').count()) === 0 && (await one(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '%marketinges jóváhagyott%'`)).n > 0, vmT.slice(-200));
      await VM.screenshot({ path: `${SHOTS}/153-video-marketinges.png`, style: 'header, nav { visibility: hidden !important }' });
      await cm.close();
      await db.query(`UPDATE marketing_profiles SET owner_id = NULL WHERE game_id = $1`, [grId]);
      await db.query(`UPDATE marketing_videos SET human = NULL, human_first = NULL, human_by = NULL, human_at = NULL, asset_id = NULL WHERE game_id = $1`, [grId]);
      await db.query(`DELETE FROM marketing_assets WHERE video_id IS NOT NULL`);
    }
    await page.goto(BASE + `/marketing/${grId}?n=videok`);
    await V2.locator('[data-testid=vd-yes]').click();
    check('Videó: jogi pipa nélkül nem hagyható jóvá', await V2.locator('[data-testid=vd-save]').isDisabled());
    await V2.locator('[data-testid=vd-rights]').click();
    await V2.locator('[data-testid=vd-save]').click();
    await V2.locator('[data-testid=vp-open]').waitFor({ timeout: 10000 });
    await shot('153-video-jovahagyva');
    await V2.locator('[data-testid=vp-open]').click();
    await V2.locator('[data-testid=vp-channel]').selectOption('youtube');
    check('Kitétel: YouTube-kapcsolat nélkül kiírja, és nem enged tovább', (await V2.locator('[data-testid=vp-no-yt]').isVisible()) && (await V2.locator('[data-testid=vp-save]').isDisabled()));
    await page.locator('[data-testid=vp-form]').screenshot({ path: `${SHOTS}/153-video-kitetel.png`, style: 'header, nav { visibility: hidden !important }' });
    await V2.locator('[data-testid=vp-channel]').selectOption('reddit');
    await V2.locator('[data-testid=vp-title]').fill('We are the developers');
    await V2.locator('[data-testid=vp-body]').fill('Over 90 weapons.');
    await V2.locator('[data-testid=vp-save]').click();
    await V2.locator('[data-testid=vp-msg]:has-text("90")').waitFor({ timeout: 10000 }).catch(() => null);
    check('Kitétel: forrás nélküli szám nem mehet ki, a hiba a gombnál', (await one(`SELECT count(*)::int AS n FROM video_publications`)).n === 0 && (await V2.locator('[data-testid=vp-msg]').textContent().catch(() => '')).includes('90'));
    await V2.locator('[data-testid=vp-body]').fill('When your squad goes the wrong way.');
    await V2.locator('[data-testid=vp-save]').click();
    await V2.locator('[data-testid=vp][data-status=varakozik]').waitFor({ timeout: 10000 });
    const vCode = (await one(`SELECT code, link FROM video_publications`));
    check('Kitétel más helyre: másolható szöveg a poszt egyedi linkjével', (await V2.locator('[data-testid=vp-copy]').inputValue()).includes('wrong way') && (!vCode.link || vCode.link.includes(vCode.code)), JSON.stringify(vCode));
    await V2.locator('[data-testid=vp-url]').fill('https://www.reddit.com/r/oculus/comments/abc123/we_are_the_developers/');
    await V2.locator('[data-testid=vp-posted]').click();
    await V2.locator('[data-testid=vp][data-status=kesz]').waitFor({ timeout: 10000 });
    const vPost = await one(`SELECT p.id, p.platform FROM video_publications v JOIN content_posts p ON p.id = v.post_id`);
    check('Kitétel: a linkkel rögzítve a Tartalmakba került', vPost?.platform === 'reddit', JSON.stringify(vPost));
    await db.query(`INSERT INTO content_metrics (post_id, source, views, likes, comments, measured_on) VALUES ($1, 'kezi', 5400, 310, 42, current_date)`, [vPost.id]);
    await page.click('[data-testid=vl] > summary');
    await page.setInputFiles('[data-testid=vl-steam]', { name: 'utm.csv', mimeType: 'text/csv', buffer: Buffer.from('alma,korte\n1,2') });
    await wait('[data-testid=vl-msg]:has-text("alma")');
    check('Eredmény-fájl: ismeretlen oszlopoknál kiírja, mit látott', (await tx('[data-testid=vl-msg]')).includes('alma'), await tx('[data-testid=vl-msg]'));
    await page.setInputFiles('[data-testid=vl-steam]', { name: 'utm.csv', mimeType: 'text/csv', buffer: Buffer.from(`UTM Source,UTM Content,Total Visits,Wishlists,Purchases\nreddit,${vCode.code},120,14,3`) });
    await wait('[data-testid=vl-msg]:has-text("1 videó")');
    await page.reload(); await page.waitForSelector('[data-testid=vp-links]');
    check('Eredmény: nézés, kívánságlista és vásárlás a videónál', /5\s?400 nézés|5400/.test(await tx('[data-testid=vp-result]')) && (await tx('[data-testid=vp-links]')).includes('14 kívánságlista'), `${await tx('[data-testid=vp-result]')} | ${await tx('[data-testid=vp-links]')}`);
    await page.click('[data-testid=vm-terv]'); await wait('[data-testid=vm-msg]:has-text("Mentve")').catch(() => null); await page.waitForTimeout(400);
    check('Kitétel módja játékonként mentve', (await one(`SELECT video_mode FROM marketing_profiles WHERE game_id = $1`, [grId])).video_mode === 'terv');
    check('Videók: mobilon nincs vízszintes túlcsordulás (kitétel, eredmény)', await noOverflow());
    await V2.screenshot({ path: `${SHOTS}/153-video-eredmeny.png`, style: 'header, nav { visibility: hidden !important }' });
    await page.locator('[data-testid=vm]').screenshot({ path: `${SHOTS}/153-video-mod.png`, style: 'header, nav { visibility: hidden !important }' });
    await page.goto(BASE + '/beallitasok?f=marketing#videotar'); await page.waitForSelector('[data-testid=vs-check]');
    await page.click('[data-testid=vs-check]'); await wait('[data-testid=vs-msg]:has-text("Működik")');
    check('Beállítások: videótár-kapcsolat ellenőrzése, CORS-szöveg a saját címmel, YouTube nincs bekötve', (await page.inputValue('[data-testid=vs-cors]')).includes(BASE) && (await tx('[data-testid=vs-yt]')).includes('Még nincs összekapcsolva') && await noOverflow());
    await page.locator('[data-testid=vs]').screenshot({ path: `${SHOTS}/153-videotar-beallitas.png`, style: 'header, nav { visibility: hidden !important }' });
    const vAnon = await (await browser.newContext()).newPage();
    check('Videótár: belépés nélkül zárt', (await vAnon.request.get(BASE + '/api/media/' + (await one(`SELECT id FROM media_files`)).id, { maxRedirects: 0 })).status() === 401 && (await vAnon.request.post(BASE + '/api/marketing/links', { data: { source: 'steam', data: 'eA==' } })).status() === 401);
    await vAnon.context().close();
    await db.query(`DELETE FROM link_results`); await db.query(`DELETE FROM video_publications`); await db.query(`DELETE FROM marketing_assets WHERE video_id IS NOT NULL`); await db.query(`DELETE FROM media_files`); await db.query(`DELETE FROM content_posts WHERE id = $1`, [vPost.id]);
    await page.goto(BASE + `/marketing/${grId}?n=videok`);
    await db.query(`DELETE FROM marketing_videos WHERE game_id = $1`, [grId]);
    await db.query(`DELETE FROM marketing_video_ideas WHERE game_id = $1`, [grId]);
    await db.query(`DELETE FROM content_posts WHERE title LIKE 'Régi klip %'`);
    check('Marketing: az app semmit nem küldött', (await one(`SELECT count(*)::int AS n FROM send_jobs`)).n === sj0);
    const anon = await (await browser.newContext()).newPage();
    check('Marketing API és oldal belépés nélkül zárt; ingest kulcs nélkül 401', (await anon.request.post(BASE + '/api/marketing/packages/' + pk.id, { data: {} })).status() === 401
      && (await anon.request.get(BASE + '/marketing', { maxRedirects: 0 })).status() === 307 && (await anon.request.get(BASE + '/api/ingest/marketing')).status() === 401
      && (await anon.request.get(BASE + '/api/ingest/videos')).status() === 401 && (await anon.request.post(BASE + '/api/marketing/games/' + grId + '/videos', { data: {} })).status() === 401);
    await anon.context().close();
    // a többi rész számait ne zavarja
    await db.query(`DELETE FROM marketing_packages WHERE id = $1`, [pk.id]);
    await db.query(`DELETE FROM content_posts WHERE id = $1`, [cp?.id ?? pk.id]);
    await db.query(`DELETE FROM notifications WHERE url LIKE '/marketing/%'`);
    await db.query(`DELETE FROM marketing_profiles WHERE game_id = $1`, [grId]);
  }
  // 7.1 Versenytársak: kézi lista, Steam pozitív/negatív külön, Meta csillag külön, elavult jelzés, archiválás
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=competitors]');
  check('Versenytársak: üres állapotban felvételre biztat (nem vesz fel magától)', ((await page.textContent('[data-testid=comp-summary]')) ?? '').includes('Még nincs versenytárs')
    && !(await one(`SELECT 1 AS x FROM game_competitors WHERE game_id = $1`, [grId])));
  // 7.1 hasonló versenytárs javaslata: kérés a Claude-nak; a javaslat NEM kerül magától a listára (ember dönt)
  await page.click('[data-testid=comp-suggest-ask]');
  await page.waitForSelector('[data-testid=comp-suggest-pending]', { timeout: 10000 }).catch(() => null);
  const sreq = await one(`SELECT id FROM competitor_suggest_requests WHERE game_id = $1 AND done_at IS NULL`, [grId]);
  check('Hasonló versenytárs: „Kérek javaslatot” → kérés a Claude-nak, a gomb helyén „a következő feldolgozáskor keres”', !!sreq && await page.isVisible('[data-testid=comp-suggest-pending]'));
  // a Claude betöltését szimuláljuk (a betöltés ellenőrzéseit a vitest fedi)
  await db.query(`UPDATE competitor_suggest_requests SET done_at = now() WHERE id = $1`, [sreq.id]);
  await db.query(`INSERT INTO competitor_suggestions (game_id, request_id, url, url_key, name, reason) VALUES ($1, $2, 'https://store.steampowered.com/app/987650/', 'steam:987650', 'Suggested Rival E2E', 'Hasonló VR futójáték a Steamen, hasonló árkategóriában.')`, [grId, sreq.id]);
  await page.reload();
  await page.waitForSelector('[data-testid=comp-suggestion]');
  const stxt = (await page.textContent('[data-testid=comp-suggestion]')) ?? '';
  check('Hasonló versenytárs: javaslat bolti linkkel és indoklással, Felveszem / Nem kell; a listán még nincs', stxt.includes('Suggested Rival E2E') && stxt.includes('Hasonló VR futójáték')
    && await page.isVisible('[data-testid=comp-suggestion] a[href="https://store.steampowered.com/app/987650/"]') && !(await one(`SELECT 1 AS x FROM game_competitors WHERE game_id = $1`, [grId])));
  check('Hasonló versenytárs: a betöltő végpont kulcs nélkül 401', (await page.request.get(BASE + '/api/ingest/competitor-suggestions')).status() === 401);
  check('mobilon nincs vízszintes túlcsordulás (versenytárs-javaslat)', await noOverflow());
  await page.locator('[data-testid=comp-suggest]').screenshot({ path: `${SHOTS}/p24-versenytars-javaslat.png` });
  await page.click('[data-testid=comp-suggestion-reject]');
  await page.waitForSelector('[data-testid=comp-suggestion]', { state: 'detached', timeout: 10000 }).catch(() => null);
  check('Hasonló versenytárs: „Nem kell” → elutasítva, eltűnik, nem lett versenytárs', (await one(`SELECT status FROM competitor_suggestions WHERE game_id = $1`, [grId]))?.status === 'elutasitva'
    && !(await page.isVisible('[data-testid=comp-suggestion]')) && !(await one(`SELECT 1 AS x FROM game_competitors WHERE game_id = $1`, [grId])));
  await page.fill('[data-testid=comp-input]', 'Zzqx Frost Rival E2E');
  await page.click('[data-testid=comp-add]');
  await page.waitForSelector('[data-testid=comp-candidates]', { timeout: 20000 });
  check('cím alapján találatlista / választás, nem automatikus felvétel', !(await one(`SELECT 1 AS x FROM game_competitors WHERE game_id = $1`, [grId])));
  await page.click('[data-testid=comp-add-name]');
  await page.waitForSelector('[data-testid=comp-card]:has-text("Zzqx Frost Rival E2E")', { timeout: 10000 }).catch(() => null);
  const rival = await one(`SELECT id, origin FROM games WHERE name = 'Zzqx Frost Rival E2E'`);
  check('versenytárs felvéve csak névvel (versenytárs-adatlap)', rival?.origin === 'versenytars' && await page.isVisible('[data-testid=comp-card]:has-text("nincs Steam-link")'));
  // bolti pillanatképek (a valódi lekérést a vitest fedi; itt a megjelenítés)
  const rival2 = (await one(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('Quest Rival E2E', 'quest rival e2e', 'versenytars', 'felderitve') RETURNING id`)).id;
  await db.query(`INSERT INTO game_competitors (game_id, competitor_id, position) VALUES ($1, $2, 2)`, [grId, rival2]);
  await db.query(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', current_date - 8, 1100, 1000, 100), ($1, 'steam', current_date, 1240, 1120, 120)`, [rival.id]);
  await db.query(`INSERT INTO game_store_checks (game_id, store, last_try_at, last_ok_at, last_error) VALUES ($1, 'steam', now(), now() - interval '3 days', 'A Steam most nem adott értékelési adatot.')`, [rival.id]);
  await db.query(`INSERT INTO game_metrics (game_id, store, day, rating, rating_count) VALUES ($1, 'quest', current_date, 4.4, 820)`, [rival2]);
  await db.query(`INSERT INTO game_store_checks (game_id, store, last_try_at, last_ok_at) VALUES ($1, 'quest', now(), now())`, [rival2]);
  await db.query(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', current_date, 300, 270, 30) ON CONFLICT (game_id, store, day) DO UPDATE SET reviews_total = 300, positive = 270, negative = 30`, [grId]);
  await page.reload();
  await page.waitForSelector('[data-testid=competitors]');
  const r1 = (await page.textContent('[data-testid=comp-card]:has-text("Zzqx Frost Rival E2E")')) ?? '';
  check('Steam: pozitív és negatív darabszám külön, %, 7 napos változás', /1\s?240 értékelés/.test(r1) && /1\s?120 pozitív \/ 120 negatív/.test(r1) && r1.includes('90,3% pozitív') && r1.includes('+140 (7 nap)'), r1.slice(0, 200));
  check('sikertelen frissítés: az előző adat elavultként látszik, nem nulla', r1.includes('elavult') && r1.includes('nem sikerült'));
  const r2 = (await page.textContent('[data-testid=comp-card]:has-text("Quest Rival E2E")')) ?? '';
  check('Meta: csillag (1–5) és értékelésszám külön, nem Steam %', r2.includes('4,4 ★ (1–5)') && /820 értékelés/.test(r2) && !r2.includes('% pozitív'), r2.slice(0, 160));
  const sum = (await page.textContent('[data-testid=comp-summary]')) ?? '';
  check('„Hol állunk?” a saját és a versenytársak mediánjával', sum.includes('nálunk 300 értékelés') && /mediánja 1\s?240 értékelés/.test(sum), sum.slice(0, 220));
  check('összesítés: Steam és Meta külön skálán', ((await page.textContent('[data-testid=comp-bench]')) ?? '').includes('külön skála'));
  await page.click('[data-testid=comp-filter-steam]');
  check('platformszűrő: Steam nézetben nincs Meta-sor', (await page.locator('[data-testid=comp-meta]').count()) === 0 && (await page.locator('[data-testid=comp-steam]').count()) >= 3);
  await page.click('[data-testid=comp-filter-mind]');
  for (const w of [360, 390]) {
    await page.setViewportSize({ width: w, height: 800 });
    check(`Versenytársak: ${w} px-en nincs vízszintes görgetés`, await noOverflow());
  }
  await page.setViewportSize(devices['iPhone 13'].viewport);
  await page.locator('[data-testid=competitors]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/p16b-versenytarsak.png`, fullPage: true });
  await page.click('[data-testid=comp-card]:has-text("Quest Rival E2E") [data-testid=comp-archive]');
  await page.waitForSelector('[data-testid=comp-archived]', { timeout: 10000 }).catch(() => null);
  check('archiválás: kikerül az aktív listából, az archívumban megmarad', !(await page.isVisible('[data-testid=comp-card]:has-text("Quest Rival E2E")')) && ((await page.textContent('[data-testid=comp-archived]')) ?? '').includes('Quest Rival E2E'));
  await page.click('[data-testid=comp-archived] > summary');
  await page.click('[data-testid=comp-reactivate]');
  await page.waitForSelector('[data-testid=comp-card]:has-text("Quest Rival E2E")', { timeout: 10000 }).catch(() => null);
  check('újraaktiválás', await page.isVisible('[data-testid=comp-card]:has-text("Quest Rival E2E")'));
  // 7.1, 2. rész: „Mit mondanak a játékosok?” – a minta az appé, a besorolás a chaté, a számokat az app számolja
  check('játékos-vélemények: még nincs elemzés, kérhető', await page.isVisible('[data-testid=voice-request]') && !(await page.isVisible('[data-testid=voice-summary]')));
  await page.click('[data-testid=voice-request]');
  await page.waitForSelector('[data-testid=voice-msg]', { timeout: 60000 }).catch(() => null);
  check('Steam-link nélküli versenytársaknál érthető hibaüzenet, nincs kitalált elemzés', ((await page.textContent('[data-testid=voice-msg]')) ?? '').includes('Steam-link')
    && (await one(`SELECT status FROM competitor_analyses WHERE game_id = $1 ORDER BY requested_at DESC LIMIT 1`, [grId]))?.status === 'hiba');
  const vIds = Array.from({ length: 50 }, (_, i) => 'e2erev' + i);
  for (const [i, rid] of vIds.entries()) {
    await db.query(`INSERT INTO store_reviews (game_id, store, review_id, lang, voted_up, created_at, text) VALUES ($1, 'steam', $2, 'english', $3, now() - ($4 || ' days')::interval, $5)`,
      [rival.id, rid, i % 2 === 0, String(i), i < 3 ? 'Way too short, I finished it in one evening and wanted more levels.' : 'Smooth movement, nice music.']);
  }
  const vSample = { games: [{ gameId: grId, name: 'Glacier Run', own: true, appId: null, reviewIds: [], n: 0, pos: 0, neg: 0, from: null, to: null, langs: {}, freeShare: null, note: 'nincs Steam-link' },
    { gameId: rival.id, name: 'Zzqx Frost Rival E2E', own: false, appId: 1, reviewIds: vIds, n: 50, pos: 25, neg: 25, from: '2026-10-01T00:00:00Z', to: '2026-12-01T00:00:00Z', langs: { english: 50 }, freeShare: 0, note: null }] };
  const vResult = { summary: 'A versenytárs játékosai a mozgást dicsérik, de sokan rövidnek érzik.', droppedIds: 0, better: [], worse: [],
    topics: [{ label: 'Rövid játékidő', category: 'tartalom', kind: 'gyengeseg', perGame: [{ gameId: rival.id, mentions: 3, n: 50, reviewIds: vIds.slice(0, 3) }] }],
    featureMatrix: [{ feature: 'Multiplayer', perGame: [{ gameId: rival.id, value: 'nem_ismert', reviewIds: [] }] }],
    unmetNeeds: [{ text: 'Több pálya', reviewIds: [vIds[0]] }],
    actions: [{ title: 'Tartalom bővítése a megjelenés előtt', kind: 'fejlesztes', impact: 'magas', certainty: 'kozepes', urgency: 'kozepes', effort: 'nagy', reason: 'A versenytársnál visszatérő panasz a rövid játékidő.', reviewIds: vIds.slice(0, 2) }] };
  // előző kész elemzés (10 napja): a „tartalom / gyengeség” visszatérő, a „stabilitás / hiba” azóta eltűnt (leírás 7.1: új és visszatérő témák)
  const vPrev = { ...vResult, actions: [], unmetNeeds: [], topics: [
    { label: 'Kevés pálya', category: 'tartalom', kind: 'gyengeseg', perGame: [{ gameId: rival.id, mentions: 5, n: 40, reviewIds: [] }] },
    { label: 'Összeomlás betöltéskor', category: 'stabilitas', kind: 'hiba', perGame: [{ gameId: rival.id, mentions: 4, n: 40, reviewIds: [] }] }] };
  await db.query(`INSERT INTO competitor_analyses (game_id, status, requested_at, collected_at, finished_at, sample, result) VALUES ($1, 'kesz', now() - interval '10 days', now() - interval '10 days', now() - interval '10 days', $2, $3)`, [grId, JSON.stringify(vSample), JSON.stringify(vPrev)]);
  await db.query(`INSERT INTO competitor_analyses (game_id, status, requested_at, collected_at, finished_at, sample, result) VALUES ($1, 'kesz', now(), now(), now(), $2, $3)`, [grId, JSON.stringify(vSample), JSON.stringify(vResult)]);
  await page.reload();
  await page.waitForSelector('[data-testid=voice-summary]', { timeout: 10000 }).catch(() => null);
  check('AI-összefoglaló jelölve (a chat készítette)', ((await page.textContent('[data-testid=voice-summary]')) ?? '').includes('AI-összefoglaló'));
  const vTopic = (await page.textContent('[data-testid=voice-topic]')) ?? '';
  check('téma: az app által számolt darabszám és arány (3 / 50, 6%)', vTopic.includes('3 / 50 értékelés említi (6%)'), vTopic.slice(0, 160));
  const vTrend = (await page.textContent('[data-testid=voice-topic-trend]').catch(() => '')) ?? '';
  check('téma-változás: visszatérő, az előző elemzés számával (5 / 40, 13%)', vTrend.includes('visszatérő (előző: 5 / 40, 13%)'), vTrend);
  await page.click('[data-testid=voice-gone] > summary').catch(() => null);
  const vGone = (await page.textContent('[data-testid=voice-gone]').catch(() => '')) ?? '';
  check('eltűnt téma külön listában (az előző elemzésben volt, most nem)', vGone.includes('Összeomlás betöltéskor') && vGone.includes('előző: 4 / 40') && !vGone.includes('Kevés pálya'), vGone.slice(0, 160));
  await page.click('[data-testid=voice-topic] [data-testid=voice-evidence] > summary');
  check('bizonyíték: idézet az értékelésből', ((await page.textContent('[data-testid=voice-topic] [data-testid=voice-evidence]')) ?? '').includes('Way too short'));
  check('funkció bizonyíték nélkül: „nem ismert”', ((await page.textContent('[data-testid=voice-feature]')) ?? '').includes('nem ismert'));
  await page.click('[data-testid=voice-accept]');
  await page.waitForSelector('[data-testid=voice-decision]', { timeout: 10000 }).catch(() => null);
  check('javaslat elfogadása rögzítve (nem küld ki semmit)', ((await page.textContent('[data-testid=voice-decision]')) ?? '').includes('Elfogadva')
    && (await one(`SELECT d.status FROM competitor_action_decisions d JOIN competitor_analyses a ON a.id = d.analysis_id WHERE a.game_id = $1`, [grId]))?.status === 'elfogadva');
  await page.click('[data-testid=voice-coverage] > summary');
  check('lefedettség és korlátok: minta, Meta-szöveg nincs, több címke', /Meta Questhez nincs engedélyezett szöveges forrás/.test((await page.textContent('[data-testid=voice-coverage]')) ?? ''));
  await page.setViewportSize({ width: 360, height: 800 });
  check('Játékos-vélemények: 360 px-en nincs vízszintes görgetés', await noOverflow());
  await page.setViewportSize(devices['iPhone 13'].viewport);
  await page.locator('[data-testid=voice]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/p16c-jatekos-velemenyek.png`, fullPage: true });
  // 7.1, 3. rész: lista/akciós ár külön, időablakos %, trend, megjelenés óta, bejelentések, jelzések, top 3
  await db.query(`UPDATE game_metrics SET list_price = 19.99, final_price = 9.99, discount_pct = 50, currency = 'USD' WHERE game_id = $1 AND store = 'steam' AND day = current_date`, [rival.id]);
  await db.query(`UPDATE games SET release_on = current_date - 38 WHERE id = $1`, [rival.id]);
  await db.query(`INSERT INTO game_announcements (game_id, store, gid, title, url, published_at) VALUES ($1, 'steam', 'e2e1', 'E2E Patch Notes 1.2', 'https://store.steampowered.com/news/app/1/view/e2e1', now() - interval '2 days')`, [rival.id]);
  await db.query(`INSERT INTO competitor_alerts (game_id, competitor_id, kind, dedupe, title, body) VALUES ($1, $2, 'uj_bejelentes', 'e2e:1', 'Versenytárs: Zzqx Frost Rival E2E – új hivatalos bejelentés', '„E2E Patch Notes 1.2” – hivatalos Steam-bejelentés.')`, [grId, rival.id]);
  await page.reload();
  await page.waitForSelector('[data-testid=competitors]');
  const rc = page.locator('[data-testid=comp-card]:has-text("Zzqx Frost Rival E2E")');
  const rcPrice = (await rc.locator('[data-testid=comp-price]').textContent().catch(() => '')) ?? '';
  check('ár: lista- és akciós ár külön', rcPrice.includes('Listaár') && rcPrice.includes('19,99') && rcPrice.includes('9,99') && rcPrice.includes('−50%'), rcPrice);
  check('trendvonal valódi pillanatképekből', await rc.locator('[data-testid=comp-trend]').isVisible());
  const rcAge = (await rc.locator('[data-testid=comp-age]').textContent().catch(() => '')) ?? '';
  check('megjelenés óta: +30 nap a valódi pillanatképből, a többi „–”', /\+30 nap: 1\s?100/.test(rcAge) && rcAge.includes('+7 nap: –'), rcAge);
  check('utolsó 30 / 90 nap és összes külön sorban', ((await rc.locator('[data-testid=comp-recent]').textContent().catch(() => '')) ?? '').includes('Utolsó 30 nap'));
  await rc.locator('[data-testid=comp-announcements] > summary').click();
  check('hivatalos Steam-bejelentés linkkel', ((await rc.locator('[data-testid=comp-announcements]').textContent()) ?? '').includes('E2E Patch Notes 1.2'));
  await page.click('[data-testid=comp-alerts] > summary');
  check('jelzések a „Hol állunk?” részben', ((await page.textContent('[data-testid=comp-alerts]')) ?? '').includes('új hivatalos bejelentés'));
  check('top javaslat a „Hol állunk?” részben', ((await page.textContent('[data-testid=comp-top]')) ?? '').includes('Tartalom bővítése'));
  await page.click('[data-testid=comp-win-30]');
  check('időablak-szűrő (30 nap)', await page.locator('[data-testid=comp-win-30][aria-pressed=true]').isVisible());
  await page.setViewportSize({ width: 360, height: 800 });
  check('Versenytársak (trend, ár): 360 px-en nincs vízszintes görgetés', await noOverflow());
  await page.setViewportSize(devices['iPhone 13'].viewport);
  await page.goto(BASE + '/beallitasok?f=projektek');   // UI 8. szakasz: a Beállítások fülekre bontva
  await page.waitForSelector('[data-testid=competitor-alerts-form]', { timeout: 10000 }).catch(() => null);
  await page.fill('[data-testid=ca-pctPoints]', '12');
  await page.click('[data-testid=ca-save]');
  await page.waitForSelector('[data-testid=ca-msg]', { timeout: 10000 }).catch(() => null);
  check('versenytárs-jelzés küszöbe állítható (admin)', ((await page.textContent('[data-testid=ca-msg]')) ?? '').includes('Mentve')
    && (await one(`SELECT value FROM app_settings WHERE key = 'competitor.alerts'`))?.value?.pctPoints === 12);
  // 7.1: elfogadott javaslatból feladat a projektben; fontos versenytárs-változás a Ma oldalon
  if (!(await one(`SELECT 1 AS x FROM projects WHERE game_id = $1 AND deleted_at IS NULL`, [grId]))) await db.query(`INSERT INTO projects (name, game_id) VALUES ('Glacier Run E2E projekt', $1)`, [grId]);
  await db.query(`INSERT INTO competitor_alerts (game_id, competitor_id, kind, dedupe, title, body) VALUES ($1, $2, 'ertekeles_romlas', 'e2e:2', 'Versenytárs: Zzqx Frost Rival E2E – romló értékelések', 'Utolsó 30 nap: példa.')`, [grId, rival.id]);
  await page.goto(BASE + '/ma');
  await page.waitForSelector('[data-testid=overview]');
  check('Ma oldal: fontos versenytárs-változás (bejelentés nem)', ((await page.textContent('[data-testid=ov-competitor-alerts]').catch(() => '')) ?? '').includes('romló értékelések')
    && !((await page.textContent('[data-testid=ov-competitor-alerts]').catch(() => '')) ?? '').includes('bejelentés'));
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=voice-todo]', { timeout: 10000 }).catch(() => null);
  await page.click('[data-testid=voice-todo]');
  await page.waitForSelector('[data-testid=voice-todo-link]', { timeout: 10000 }).catch(() => null);
  check('elfogadott javaslatból feladat a projektben', await page.isVisible('[data-testid=voice-todo-link]')
    && !!(await one(`SELECT 1 AS x FROM todos t JOIN projects p ON p.id = t.project_id WHERE p.game_id = $1 AND t.title LIKE 'Versenytárs-javaslat%'`, [grId])));
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=competitors]');
  await page.goto(BASE + '/jatekok');
  await page.waitForSelector('[data-testid=games]');
  check('a versenytárs nem jelenik meg leadként a Játékok listán', !(await page.isVisible('[data-testid=game-card]:has-text("Zzqx Frost Rival E2E")')));
  // 15. Saját havi Steam/Meta adat importja (bizalmas, csak admin)
  await page.goto(BASE + '/beallitasok?f=projektek');   // UI 8. szakasz: a Beállítások fülekre bontva
  await page.click('[data-testid=own-data-link]');
  await page.waitForSelector('[data-testid=own-data]');
  // 15.1 Automatikus Steam-letöltés: kulcs nélkül (e2e) csak jelzés, a gombok tiltva, a kulcs sosem jelenik meg
  const stKey = (await page.textContent('[data-testid=steam-key]')) ?? '';
  check('Steam-letöltés: kulcs nélkül „Nincs kulcs”, a gombok tiltva', stKey.includes('Nincs kulcs') && await page.isDisabled('[data-testid=steam-check]') && await page.isDisabled('[data-testid=steam-sync]'), stKey);
  const stApi = await page.evaluate(async () => { const r = await fetch('/api/own-data/steam', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'ellenorzes' }) }); return { s: r.status, j: await r.json() }; });
  check('Steam-ellenőrzés kulcs nélkül: érthető üzenet, hívás nincs', stApi.s === 200 && stApi.j.ok === false && /STEAM_FINANCIAL_API_KEY/.test(stApi.j.message), JSON.stringify(stApi));
  // tesztadat (kitalált, csak a megjelenítés ellenőrzéséhez): két nap, egy app
  await one(`INSERT INTO steam_fin_dates (date, date_text, status, rows, loaded_at) VALUES ('2025-04-28', '2025/04/28', 'done', 2, now()), ('2025-04-29', '2025/04/29', 'done', 1, now()) RETURNING 1`);
  await one(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, packageid, country_code, gross_units_sold, gross_units_returned, net_units_sold, gross_sales_usd, gross_returns_usd, net_tax_usd, net_sales_usd)
    VALUES ('2025-04-28', 'a', 900001, 1, 'HU', 3, -1, 2, 29.97, -9.99, 4, 15.98), ('2025-04-28', 'b', 900001, 1, 'DE', 1, 0, 1, 9.99, 0, 1.6, 8.39), ('2025-04-29', 'c', 900001, 1, 'HU', 2, 0, 2, 19.98, 0, 3.2, 16.78) RETURNING 1`);
  await one(`INSERT INTO steam_fin_names (kind, ref, name) VALUES ('app', '900001', 'E2E Steam App') RETURNING 1`);
  await one(`INSERT INTO steam_wl_apps (appid, min_date, next_date) VALUES (900001, '2025-04-29', '2025-05-01') RETURNING 1`);
  await one(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES (900001, '2025-04-29', 10, 2, 1, 0), (900001, '2025-04-30', 5, 1, 0, 1) RETURNING 1`);
  await page.reload();
  await page.waitForSelector('[data-testid=steam-months]', { timeout: 10000 }).catch(() => null);
  const stM = (await page.textContent('[data-testid=steam-months]')) ?? '';
  check('Steam havi összesítő: app neve, hónap, napok, darab és nettó USD a sorokból', stM.includes('E2E Steam App') && stM.includes('2025-04') && /\$41,15/.test(stM) && stM.includes('Eladott: 6 db') && stM.includes('2 nap eladási adata'), stM.slice(0, 300));
  const stWl = (await page.textContent('[data-testid=steam-wl-month]').catch(() => '')) ?? '';
  check('Steam-kívánságlista a hónap kártyáján (GMT napok összege, a táblából)', stWl.includes('Kívánságlista (2 nap)') && stWl.includes('+15 új') && stWl.includes('−3 törölt') && stWl.includes('1 megvásárolta') && stWl.includes('1 ajándék'), stWl);
  check('Steam-blokk: 360 px-en nincs vízszintes görgetés', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
  await page.screenshot({ path: `${SHOTS}/p16e-steam-automatikus.png`, fullPage: true });
  // Meta-eladások (Dani 2026-12-29: egy gomb): Steam-kulcs és bővítmény nélkül is érthető állapot; kézi fájl telefonról; hibás fájl hibája a gombnál
  {
    await page.waitForSelector('[data-testid=refresh-meta]');
    await page.click('[data-testid=refresh-go]'); await page.waitForTimeout(600);
    const st = await page.evaluate(() => ['steam', 'wishlist', 'meta'].map((k) => document.querySelector(`[data-testid=refresh-${k}]`)?.dataset.state).join(' '));
    check('Eladások frissítése: ami nincs bekötve, azt „Ki” jelzi, nem mutat friss állapotot', st === 'ki ki ki', st);
    const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const rep = (d) => `RH, 88, daily_detail, ${d} 00:00:00 PST, ${d} 23:59:59 PST, 1\nSH, 88, payment_detail\nCH, date, app_id, action_type, geo_country, payment_id, count, recv_currency, recv_amount, recv_usd_amount, dev_usd_amount, fb_usd_amount, tax_usd_amount\nSD, ${d}, 9001000000000009, S, HU, 1, 1, EUR, 11, 12, 7, 3, 2\nSD, ${d}, 9001000000000009, S, DE, 2, 1, EUR, 11, 12, 7, 3, 2\nSF, 1\nRF, 1\n`;
    await page.setInputFiles('[data-testid=refresh-file-input]', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('ez nem jelentés') });
    await page.waitForSelector('[data-testid=refresh-msg]');
    check('Meta-fájl: hibás fájlnál érthető hiba a gombnál, semmi nem kerül be', ((await page.textContent('[data-testid=refresh-msg]')) ?? '').includes('nem a Meta napi') && !(await one('SELECT 1 AS x FROM meta_fin_days')));
    await page.setInputFiles('[data-testid=refresh-file-input]', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from(rep(day(1))) });
    await page.waitForSelector('[data-testid=meta-unknown]', { timeout: 10000 }).catch(() => null);
    check('Meta-fájl: betöltve, a dátum a valóban megjött nap', ((await page.textContent('[data-testid=refresh-msg]')) ?? '').includes('1 nap') && ((await page.textContent('[data-testid=meta-range]')) ?? '').includes(day(1)));
    await page.selectOption('[data-testid=meta-name]', 'COVR'); await page.click('[data-testid=meta-name-save]');
    await page.waitForSelector('[data-testid=meta-unknown]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('Meta: az ismeretlen azonosító egyszer elnevezhető', !(await page.isVisible('[data-testid=meta-unknown]')) && (await one(`SELECT name FROM meta_fin_apps`))?.name === 'COVR');
    await page.click('[data-testid=meta-auto-toggle]'); await page.waitForTimeout(500);
    check('Meta: engedély-megjegyzés nélkül nem kapcsolható be', !(await page.isChecked('[data-testid=meta-auto-toggle]')) && ((await page.textContent('[data-testid=meta-msg]')) ?? '').includes('engedély'));
    const z = await page.evaluate(async () => { const r = await fetch('/api/own-data/meta/bovitmeny'); return [r.status, (await r.arrayBuffer()).byteLength]; });
    check('a bővítmény letölthető', z[0] === 200 && z[1] > 3000, z.join(' '));
    await page.setViewportSize({ width: 360, height: 800 }); check('Meta-blokk: 360 px-en nincs vízszintes görgetés', await noOverflow()); await page.setViewportSize(devices['iPhone 13'].viewport);
    await shot('144-eladasok-frissitese');
  }
  // 15. + 14. Havi elemzés (BIZALMAS, csak admin): próba bármikor; a tények az app számolja, a szöveget a chat írja
  await page.click('[data-testid=monthly-link]');
  await page.waitForSelector('[data-testid=monthly]', { timeout: 10000 }).catch(() => null);
  check('havi elemzés: üres állapot', await page.isVisible('[data-testid=monthly-empty]'));
  await page.fill('[data-testid=monthly-month]', '2025-04');
  await page.click('[data-testid=monthly-request]');
  await page.waitForSelector('[data-testid=monthly-report]', { timeout: 15000 }).catch(() => null);
  const mApp = (await page.textContent('[data-testid=monthly-app]').catch(() => '')) ?? '';
  check('havi elemzés (próba): a tények a Steam-sorokból (app, nettó, darab)', mApp.includes('E2E Steam App') && /\$41,15/.test(mApp) && mApp.includes('Eladott: 6 db'), mApp.slice(0, 200));
  check('havi elemzés: PRÓBA jelzés + „a chat írja” állapot', ((await page.textContent('[data-testid=monthly-kind]')) ?? '').includes('PRÓBA') && await page.isVisible('[data-testid=monthly-waiting]'));
  const mRep = await one(`SELECT id, kind, status FROM monthly_reports WHERE month = '2025-04-01'`);
  check('havi elemzés: a kérés az adatbázisban (demo, a chatre vár)', mRep?.kind === 'demo' && mRep?.status === 'chatre_var', JSON.stringify(mRep));
  // a chat szövegét itt az adatbázisba írjuk (a betöltés ellenőrzését a vitest fedi)
  await db.query(`UPDATE monthly_reports SET status = 'kesz', finished_at = now(), result = $2 WHERE id = $1`, [mRep.id, JSON.stringify({ summary: 'E2E összefoglaló: az áprilisi nettó 41.15 USD.', perApp: [{ appid: '900001', text: 'E2E app-szöveg.' }], content: [], risks: ['E2E kockázat.'], nextSteps: [] })]);
  await page.reload();
  await page.waitForSelector('[data-testid=monthly-text]', { timeout: 10000 }).catch(() => null);
  const mTxt = (await page.textContent('[data-testid=monthly-text]').catch(() => '')) ?? '';
  check('havi elemzés: a kész szöveg (összefoglaló, appok, kockázat) látszik', mTxt.includes('E2E összefoglaló') && mTxt.includes('E2E Steam App:') && mTxt.includes('E2E kockázat'), mTxt.slice(0, 200));
  check('havi elemzés: 360 px-en nincs vízszintes görgetés', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
  await page.screenshot({ path: `${SHOTS}/p16f-havi-elemzes.png`, fullPage: true });
  // 14.1 Kiment tartalmak (posztnapló): link → platform, játékhoz kötés, kézi számok, mérföldkövek
  await page.goto(BASE + '/tartalmak');
  await page.waitForSelector('[data-testid=content]', { timeout: 10000 }).catch(() => null);
  check('Tartalmak fül a Marketing alatt', await page.isVisible('[data-testid=tab-tartalmak]') && await page.isVisible('[data-testid=content-empty]'));
  await page.fill('[data-testid=content-url]', 'https://youtu.be/dQw4w9WgXcQ?si=e2e');
  await page.selectOption('[data-testid=content-add-game]', grId);
  await page.click('[data-testid=content-add]');
  await page.waitForSelector('[data-testid=content-item]', { timeout: 10000 }).catch(() => null);
  const cMsg = (await page.textContent('[data-testid=content-msg]').catch(() => '')) ?? '';
  check('YouTube-link felvéve; kulcs nélkül a számok kézzel', cMsg.includes('Felvéve (YouTube)') && cMsg.includes('kézzel'), cMsg);
  check('a link követőkód nélkül, egységesen tárolva', !!(await one(`SELECT 1 AS x FROM content_posts WHERE url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' AND external_id = 'dQw4w9WgXcQ' AND game_id = $1`, [grId])));
  await page.fill('[data-testid=content-url]', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await page.click('[data-testid=content-add]');
  await page.waitForTimeout(800);
  check('ugyanaz a tartalom kétszer nem vehető fel', ((await page.textContent('[data-testid=content-msg]')) ?? '').includes('már szerepel'));
  await page.fill('[data-testid=content-url]', 'https://www.tiktok.com/@arctavia/video/7301234567890123456?is_from_webapp=1');
  await page.fill('[data-testid=content-add-date]', '2025-04-20');
  await page.click('[data-testid=content-add]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=content-item]').length === 2, null, { timeout: 10000 }).catch(() => null);
  const tk = page.locator('[data-testid=content-item][data-platform=tiktok]');
  await tk.locator('[data-testid=content-metrics-open]').click();
  await tk.locator('[data-testid=content-m-views]').fill('12345');
  await tk.locator('[data-testid=content-m-likes]').fill('678');
  await tk.locator('[data-testid=content-metrics-save]').click();
  await page.waitForFunction(() => /12\s?345/.test(document.querySelector('[data-testid=content-item][data-platform=tiktok] [data-testid=content-latest]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => null);
  const tkLatest = ((await tk.locator('[data-testid=content-latest]').textContent()) ?? '').replace(/\s/g, ' ');
  check('kézi mérés: a beírt számok látszanak, a ki nem töltött nem 0', /Nézés: 12.345/.test(tkLatest) && tkLatest.includes('Lájk: 678') && !tkLatest.includes('Megosztás'), tkLatest);
  const m = await one(`SELECT views, likes, shares FROM content_metrics m JOIN content_posts p ON p.id = m.post_id WHERE p.platform = 'tiktok'`);
  check('kézi mérés az adatbázisban: üres mező = null', m?.views === '12345' && m?.likes === '678' && m?.shares === null, JSON.stringify(m));
  check('mérföldkövek sora látszik (1/3/7/14/30 nap)', ((await tk.locator('[data-testid=content-milestones]').textContent()) ?? '').includes('30. nap'));
  await page.selectOption('[data-testid=content-filter-platform]', 'tiktok');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=content-item]').length === 1, null, { timeout: 10000 }).catch(() => null);
  check('platform-szűrő', (await page.locator('[data-testid=content-item]').count()) === 1 && page.url().includes('platform=tiktok'));
  await page.goto(BASE + '/tartalmak');
  await page.waitForSelector('[data-testid=content-item]', { timeout: 10000 }).catch(() => null);
  await page.click('[data-testid=content-auto] > summary');
  check('platformonként látszik, mi automatikus és mi kell hozzá', (await page.locator('[data-testid=content-auto-row]').count()) === 7 && ((await page.textContent('[data-testid=content-auto]')) ?? '').includes('Reddit'));
  const autoTxt = (await page.textContent('[data-testid=content-auto]')) ?? '';
  check('kulcs nélkül: minden platform „kézi”, a teendő a kulcs neve; a Meta-ellenőrzés tiltva', !/: automatikus/.test(autoTxt) && autoTxt.includes('DISCORD_BOT_TOKEN') && autoTxt.includes('META_PAGE_ID') && autoTxt.includes('0,005 $') && await page.isDisabled('[data-testid=content-meta-check]'), autoTxt.slice(0, 200));
  check('Tartalmak: 360 px-en nincs vízszintes görgetés', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
  await page.screenshot({ path: `${SHOTS}/p17-tartalmak.png`, fullPage: true });
  // Tartalmak kimutatás (leírás 14.): csak mért számokból; a nem mért „—”, nem 0
  await page.click('[data-testid=tab-szamok]');
  await page.waitForSelector('[data-testid=content-stats]', { timeout: 10000 }).catch(() => null);
  const csT = ((await page.textContent('[data-testid=cs-totals]').catch(() => '')) ?? '').replace(/[\s\u00a0]+/g, ' ');
  check('Tartalmak kimutatás: a Lista mellől elérhető; összesítő (2 tartalom, 1 mért, 12 345 nézés)', page.url().endsWith('/tartalmak/kimutatas') && csT.includes('2 tartalom') && csT.includes('1 mért') && csT.includes('12 345'), csT);
  const csRows = (await page.locator('[data-testid=cs-platform-row]').allTextContents()).map((x) => x.replace(/[\s\u00a0]+/g, ' '));
  check('kimutatás platformonként: TikTok 12 345 nézés; a nem mért YouTube-poszt nézése „—”, nem 0', csRows.length === 2 && csRows.some((r) => r.startsWith('TikTok') && r.includes('12 345'))
    && csRows.some((r) => r.replace(/ /g, '').startsWith('YouTube10—')), csRows.join(' | '));
  check('kimutatás: 8 heti sor, legnézettebb lista, játékonkénti bontás', (await page.locator('[data-testid=cs-week]').count()) === 8
    && ((await page.locator('[data-testid=cs-top-row]').first().textContent().catch(() => '')) ?? '').includes('TikTok') && (await page.locator('[data-testid=cs-game-row]').count()) >= 1);
  check('kimutatás: 360 px-en nincs vízszintes görgetés', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
  await page.screenshot({ path: `${SHOTS}/p22a-tartalmak-kimutatas.png`, fullPage: true });
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=game-content]', { timeout: 10000 }).catch(() => null);
  check('játék adatlapja: „Kiment tartalmak” a játékhoz kötött posztokkal + link', ((await page.textContent('[data-testid=game-content]')) ?? '').includes('YouTube') && (await page.getAttribute('[data-testid=game-content-link]', 'href')) === `/tartalmak?game=${grId}`);
  // havi elemzés: platformonkénti összesítő – az áprilisi TikTok-poszt mérése ma készült (a hónap után) → „0/1 mérve”, nem 0
  await page.goto(BASE + '/beallitasok/sajat-adatok/havi-elemzes');
  await page.waitForSelector('[data-testid=monthly]', { timeout: 10000 }).catch(() => null);
  await page.fill('[data-testid=monthly-month]', '2025-04');
  await page.click('[data-testid=monthly-request]');
  await page.waitForSelector('[data-testid=monthly-platforms]', { timeout: 15000 }).catch(() => null);
  const mPl = ((await page.textContent('[data-testid=monthly-platforms]').catch(() => '')) ?? '').replace(/\s+/g, ' ');
  check('havi elemzés: platformonkénti tartalom-összesítő; hónapon belül nem mért poszt nem 0', mPl.includes('TikTok') && mPl.includes('0/1 mérve') && !mPl.includes('YouTube'), mPl.slice(0, 200));
  await page.goto(BASE + '/tartalmak');
  await page.waitForSelector('[data-testid=content-item]', { timeout: 10000 }).catch(() => null);
  await page.locator('[data-testid=content-item][data-platform=tiktok] [data-testid=content-delete]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=content-item]').length === 1, null, { timeout: 10000 }).catch(() => null);
  check('törlés a listából (csak az appból; a mérések megmaradnak)', (await page.locator('[data-testid=content-item]').count()) === 1 && !!(await one(`SELECT 1 AS x FROM content_metrics m JOIN content_posts p ON p.id = m.post_id WHERE p.platform = 'tiktok' AND p.deleted_at IS NOT NULL`)));
  await page.goto(BASE + '/beallitasok/sajat-adatok');
  await page.waitForSelector('[data-testid=own-data]');
  // két „Glacier Run” van (összevonási javaslat) → név alapján nem találgat, ezért a játékot a listából választjuk
  const odCsv = 'Hónap;Deviza;Eladott darab;Nettó bevétel;Wishlist adds\n2024-01;USD;120;1.234,50;300\n2024-02;USD;-3;10;5\n2024-03;;5;12,00;\nÖsszesen;USD;125;1246,5;300\n';
  await page.selectOption('[data-testid=od-game]', grId);
  await page.setInputFiles('[data-testid=od-file]', { name: 'glacier-steam.csv', mimeType: 'text/csv', buffer: Buffer.from(odCsv) });
  await page.waitForSelector('[data-testid=od-preview]', { timeout: 15000 }).catch(() => null);
  const odCnt = (await page.textContent('[data-testid=od-counts]')) ?? '';
  check('import előnézet: új / hibás / összesítő sorok, oszlopfelismerés', odCnt.includes('új: 1') && odCnt.includes('hibás: 2') && odCnt.includes('összesítő sor: 1'), odCnt);
  const odBad = (await page.textContent('[data-testid=od-row][data-status=hiba]')) ?? '';
  check('hibás sor oka látszik (negatív érték), nem töltöm be csendben', odBad.includes('negatív'), odBad.slice(0, 160));
  check('egyeztetés az összesítő sorral', ((await page.textContent('[data-testid=od-row][data-status=osszesito]')) ?? '').includes('Egyeztetés'));
  check('import: 360 px-en nincs vízszintes görgetés', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
  await page.screenshot({ path: `${SHOTS}/p16c-sajat-adat-import.png`, fullPage: true });
  await page.click('[data-testid=od-commit]');
  await page.waitForSelector('[data-testid=od-msg]:has-text("Betöltve")', { timeout: 15000 }).catch(() => null);
  check('betöltés: csak a jó sor került be', ((await page.textContent('[data-testid=od-msg]')) ?? '').includes('Betöltve: 1 sor')
    && (await one(`SELECT count(*)::int AS n FROM sales_monthly WHERE game_id = $1`, [grId])).n === 1);
  await page.goto(BASE + '/jatekok/' + grId);
  await page.waitForSelector('[data-testid=own-sales]');
  const odOs = (await page.textContent('[data-testid=own-sales]')) ?? '';
  check('adatlap: havi adat (bizalmas) forrással', odOs.includes('2024-01') && odOs.includes('120 db') && /nettó 1\s?234,5/.test(odOs) && odOs.includes('glacier-steam.csv'), odOs.slice(0, 200));
  await page.click('[data-testid=own-sales-edit]');
  await page.fill('[data-testid=own-sales] input[aria-label="Új érték"]', '121');
  await page.fill('[data-testid=own-sales-reason]', 'Steam-riport javítás');
  await page.click('[data-testid=own-sales-save]');
  await page.waitForSelector('[data-testid=own-sales-row]:has-text("2. verzió")', { timeout: 10000 }).catch(() => null);
  check('kézi javítás indoklással, új verzióként', ((await page.textContent('[data-testid=own-sales]')) ?? '').includes('121 db')
    && (await one(`SELECT count(*)::int AS n FROM sales_monthly WHERE game_id = $1`, [grId])).n === 2);
  await page.screenshot({ path: `${SHOTS}/p16d-sajat-adat-adatlap.png`, fullPage: true });
  await page.goto(BASE + '/jatekok?s=');
  { const f = page.locator('[data-testid=add-game-box]'); if (await f.count() && !(await f.evaluate((d) => d.open))) await f.locator('summary').click(); }
  await page.fill('[data-testid=add-url]', 'https://e2e-studio.itch.io/frost-hollow');
  await page.fill('[data-testid=add-dev]', 'E2E Kitalált Stúdió');
  await page.fill('input[aria-label="Játék neve"]', 'Frost Hollow E2E');
  await page.click('[data-testid=add-game]');
  await page.waitForSelector('[data-testid=games-msg]', { timeout: 10000 }).catch(() => null);
  check('kézi felvétel linkkel', !!(await one(`SELECT 1 AS x FROM games g JOIN game_links l ON l.game_id = g.id WHERE g.name = 'Frost Hollow E2E' AND l.norm_url = 'https://e2e-studio.itch.io/frost-hollow'`)));
  await page.setInputFiles('[data-testid=csv-file]', { name: 'jatekok.csv', mimeType: 'text/csv', buffer: Buffer.from('name,store_url,platform\nFrost Hollow E2E,https://e2e-studio.itch.io/frost-hollow,VR\nCSV Racer,,Mobile\n') });
  await page.waitForSelector('[data-testid=games-msg]:has-text("CSV")', { timeout: 10000 }).catch(() => null);
  const csvMsg = (await page.textContent('[data-testid=games-msg]').catch(() => '')) ?? '';
  check('CSV-import: a meglévő nem duplikálódik', csvMsg.includes('1 új') && csvMsg.includes('1 már megvolt'), csvMsg);

  // 15c) Új vizsgált Quest VR-játékok (Dani 2026-12-17): SideQuest-link kézzel → külön nézet, „x / 60” helye, Érdekel / Nem érdekel módosítható, szűrhető; levél és feladat nincs
  for (const [u, n] of [['https://sidequestvr.com/app/990001/e2e-scout-alpha', 'E2E Scout Alpha'], ['https://sidequestvr.com/app/990002/e2e-scout-beta', 'E2E Scout Beta']]) {
  { const f = page.locator('[data-testid=add-game-box]'); if (await f.count() && !(await f.evaluate((d) => d.open))) await f.locator('summary').click(); }
    await page.fill('[data-testid=add-url]', u); await page.fill('input[aria-label="Játék neve"]', n); await page.click('[data-testid=add-game]');
    await page.waitForSelector('[data-testid=games-msg]', { timeout: 10000 }).catch(() => null); await page.waitForTimeout(400);
  }
  const scoutBefore = await one(`SELECT (SELECT count(*)::int FROM todos) AS todos, (SELECT count(*)::int FROM drafts) AS drafts, (SELECT count(*)::int FROM mail_messages WHERE direction = 'out') AS out`);
  // a Meta-oldal napi ellenőrzésének eredménye (a worker írja; itt a megjelenítést nézzük)
  await one(`UPDATE games SET meta_check = $1::jsonb, meta_checked_at = now() WHERE name = 'E2E Scout Alpha' RETURNING id`, [JSON.stringify({ ok: true, metaId: '1234567', url: 'https://www.meta.com/experiences/1234567/',
    name: 'E2E Scout Alpha', status: 'elorendelheto', availability: 'PreOrder', price: 9.99, currency: 'USD', category: 'Games', subCategories: ['Action'], devices: ['Quest 3'],
    publisher: 'E2E Pub', creator: 'E2E Dev', ratingCount: null, fetchedAt: '2026-12-17T08:00:00.000Z' })]);
  await page.goto(BASE + '/jatekok');
  check('A játékok fő listáján nincsenek ott a talált játékok', !(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")')));
  const noteG = (await page.textContent('[data-testid=flow-note]').catch(() => '')) ?? '';
  check('Fülek a játék útja szerint: Új → Érdekel → Teszt → Döntés → Projekt', (await page.locator('.toptabs a').allTextContents()).join('|') === 'Új|Érdekel|Teszt|Döntés|Projekt');
  await page.goto(BASE + '/jatekok?nezet=bejovo'); await page.click('[data-testid=tab-talalatok]');
  await page.waitForSelector('[data-testid=scout-intro]', { timeout: 10000 }).catch(() => null);
  check('Kereső és Játékok: egy mondat a fül tetején, mi van itt', /Ami érdekel minket/.test(noteG) && /még nem levelezünk/.test((await page.textContent('[data-testid=flow-note]').catch(() => '')) ?? ''), noteG);
  {   // túl nagy stúdió (Dani 2026-12-28): külön lista, becslés a kártyán; levél magától nem megy
    const size = { key: 'e2e giant', name: 'E2E Giant', status: 'ismert', games: [{ store: 'quest', id: '1', name: 'E2E Giant Hit', reviews: 40000, priceUsd: 19.99, free: false }], counted: 1, min: 39980000, mid: 49975000, max: 59970000, more: false,
      sources: [{ label: 'vrdb.app (Meta Quest)', url: 'https://vrdb.app/studios' }], at: new Date().toISOString() };
    await one(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, developer, studio_size, studio_size_at) VALUES ('E2E Giant Game', 'e2e giant game', '{"Quest"}', 'vr', 'scout', 'felderitve', 'E2E Giant', $1::jsonb, now()) RETURNING id`, [JSON.stringify(size)]);
    await page.goto(BASE + '/jatekok?nezet=uj&dontes=elemzes');
    const inAnalysis = await page.isVisible('[data-testid=game-card]:has-text("E2E Giant Game")');
    await page.click('[data-testid=scout-f-nagy]');
    await page.waitForSelector('[data-testid=scout-studio][data-big=true]', { timeout: 10000 }).catch(() => null);
    const st = (await page.textContent('[data-testid=game-card]:has-text("E2E Giant Game") [data-testid=scout-studio]').catch(() => '')) ?? '';
    check('Túl nagy stúdió: külön listában, a kártyán a becslés és a játékai', !inAnalysis && /túl nagy lehet nekünk/.test(st) && /50 millió USD/.test(st) && /becslés/.test(st) && /E2E Giant Hit/.test(st), st);
    check('Túl nagy stúdió lista: nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/130-tul-nagy-studio.png`, fullPage: true });
    // hivatalos cégadatok (Dani 2026-12-28): a kártyán forrással; a friss hivatalos bevétel dönt a becslés helyett
    check('Cégadatok: a még nem ellenőrzött nagy stúdiónál kiírja, hogy a Claude utánanéz', /Claude/.test((await page.textContent('[data-testid=game-card]:has-text("E2E Giant Game") [data-testid=scout-company-waiting]').catch(() => '')) ?? ''));
    const yr = new Date().getFullYear() - 1, src = (text, quote) => ({ text, url: 'https://register.example/e2e-giant', quote });
    await one(`INSERT INTO studio_checks (key, name, legal_name, facts, official_revenue_usd, official_year) VALUES ('e2e giant', 'E2E Giant', 'E2E Giant Ltd', $1::jsonb, 2200000, $2) RETURNING key`,
      [JSON.stringify({ company: src('E2E Giant Ltd', 'E2E Giant Ltd, reg. no. 1'), country: src('Ciprus', 'registered in Cyprus'), founded: null, headcount: src('15 fő', 'employs 15 people'), revenue: { ...src('', `Turnover ${yr}: EUR 2,000,000`), amount: 2000000, currency: 'EUR', year: yr, kind: 'beszamolo', usd: 2200000, rateDate: null } }), yr]);
    await page.reload();
    await page.waitForSelector('[data-testid=scout-company] summary', { timeout: 10000 }).catch(() => null);
    await page.click('[data-testid=game-card]:has-text("E2E Giant Game") [data-testid=scout-company] summary').catch(() => null);
    const co = (await page.textContent('[data-testid=game-card]:has-text("E2E Giant Game") [data-testid=scout-studio]').catch(() => '')) ?? '';
    check('Cégadatok a kártyán: cég, ország, létszám, bevétel forrással; ami nincs, „nem található”', /hivatalos éves bevétel/.test(co) && /2,2 millió USD/.test(co) && /E2E Giant Ltd/.test(co) && /Ciprus/.test(co) && /Alapítás: nem található/.test(co) && /register\.example/.test(co), co);
    check('Cégadatok: nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/134-cegadatok.png`, fullPage: true });
    check('Cégadatok végpont kulcs nélkül 401', (await fetch(BASE + '/api/ingest/studio-checks')).status === 401);
    await one(`DELETE FROM studio_checks WHERE key = 'e2e giant' RETURNING key`);
    check('Stúdió-határ API belépés nélkül 401', (await fetch(BASE + '/api/settings/studio-size', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"usd":2000000}' })).status === 401);
    await page.goto(BASE + '/beallitasok?f=projektek');
    await page.waitForSelector('[data-testid=studio-limit-usd]', { state: 'attached', timeout: 10000 }).catch(() => null);
    check('Beállítások → Projektek: a túl nagy stúdió határa (1 000 000 USD)', (await page.inputValue('[data-testid=studio-limit-usd]').catch(() => '')) === '1000000');
    await one(`DELETE FROM games WHERE name = 'E2E Giant Game' RETURNING id`);
    await page.goto(BASE + '/jatekok?nezet=uj');
    await page.waitForSelector('[data-testid=scout-intro]', { timeout: 10000 }).catch(() => null);
  }
  // Dani 2026-12-25: alapból csak a szűrőn átment játék; a többi „Még elemzés alatt” – az üres nézetből is oda visz a link
  check('Projektkereső: a pont nélküli játék alapból nem látszik, a „Még elemzés alatt” részben van', !(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")'))
    && /^Még elemzés alatt \([1-9]/.test(((await page.textContent('[data-testid=scout-f-elemzes]').catch(() => '')) ?? '').trim()));
  await page.click('[data-testid=scout-f-elemzes]');
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
// videó nélküli játék félretéve (Dani 2026-12-28, 5. tétel); ha lesz videója, magától sorra kerül
  check('Projektkereső: videó nélkül a kártya kiírja, hogy félretéve', ((await page.textContent('[data-testid=game-card]:has-text("E2E Scout Alpha") [data-testid=scout-score]').catch(() => '')) ?? '').includes('Nincs videó a játékról – félretéve'));
  const asideVid = await one(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) SELECT id, 'trailer', 'https://www.youtube.com/watch?v=e2ealpha001', 'youtube.com/e2ealpha001', 'kezi' FROM games WHERE name = 'E2E Scout Alpha' RETURNING id`);
  await page.reload(); if (!(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")'))) await page.click('[data-testid=scout-f-elemzes]').catch(() => null);
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
  check('Projektkereső: a kártya kiírja, hogy a pontozásra vár, szám nélkül', ((await page.textContent('[data-testid=game-card]:has-text("E2E Scout Alpha") [data-testid=scout-score]').catch(() => '')) ?? '').includes('A pontozásra vár'));
  await db.query(`DELETE FROM game_links WHERE id = $1`, [asideVid.id]);
  await page.reload(); if (!(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")'))) await page.click('[data-testid=scout-f-elemzes]').catch(() => null);
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
  // UI 8. szakasz (Dani 2026-12-21): a források kapcsolói és a Projekt-pont beállítása a Beállítások → Projektek / Játékok fülön – külön lapon nyitjuk
  const setPg = await page.context().newPage();
  const openSet = async () => { await setPg.goto(BASE + '/beallitasok?f=projektek'); await setPg.waitForSelector('[data-testid=scout-sources-panel]', { timeout: 10000 }).catch(() => null); };
  await openSet();
  const srcTxt = async (k) => (await setPg.textContent(`[data-testid=scout-src-${k}]`).catch(() => '')) ?? '';
  check('Projektkereső: a források állapota röviden + link a Beállításokhoz', await page.isVisible('[data-testid=sources-summary]') && (await page.getAttribute('[data-testid=sources-settings-link]', 'href'))?.startsWith('/beallitasok?f=projektek'));
  const sa = page.locator('[data-testid=game-card]:has-text("E2E Scout Alpha")').first();
  const devTxt = (await sa.locator('[data-testid=scout-dev]').textContent().catch(() => '')) ?? '';
  check('vizsgált játék kártyája: pont-hely, potenciál, fejlesztő-sor, kiadó, forrás, „Nincs nyilvános videó”, Érdekel / Nem érdekel; levelezés nincs',
    await sa.locator('[data-testid=scout-score]').isVisible() && await sa.locator('[data-testid=scout-potential]').isVisible() && devTxt.includes('Fejlesztői háttér nem igazolt')
    && await sa.locator('[data-testid=scout-publisher]').isVisible() && (await sa.locator('[data-testid=scout-source]').allTextContents()).includes('SideQuest')
    && await sa.locator('[data-testid=scout-novideo]').isVisible() && await sa.locator('[data-testid=scout-yes]').isVisible() && await sa.locator('[data-testid=scout-no]').isVisible()
    && await sa.locator('[data-testid=game-mail-toggle]').count() === 0, devTxt);
  check('szűrők: Átment / Még elemzés alatt / Érdekel / Nem érdekel / Összes / Kizárva; források panel (Meta Quest, SideQuest és a Meta-oldalak ellenőrzése alapból KI)', await page.isVisible('[data-testid=scout-f-erdekel]') && await page.isVisible('[data-testid=scout-f-kizart]')
    && /KI/.test((await srcTxt('sq_meta')) ?? '') && /KI/.test((await srcTxt('sq_native')) ?? '')
    && /KI/.test((await srcTxt('meta_pages')) ?? ''));
  const projTxt = (await sa.locator('[data-testid=proj-score]').textContent().catch(() => '')) ?? '';
  const badge = (await sa.locator('[data-testid=featured-score]').textContent().catch(() => '')) ?? '';
  check('Projektkereső-kártya: Projekt-pont (x/100) a kártyán és a kép sarkában, részletezés szempontonként; egy fő pontszám – a Publisher Score a részletek között',
    /Projekt-pont:\s*\d+\/100/.test(projTxt) && !projTxt.includes('ajánlott') && /^\d+\/100$/.test(badge.trim()) && projTxt.includes(badge.trim()) && await sa.locator('[data-testid=proj-breakdown]').isVisible()
    && /Első szűrés:/.test((await sa.locator('[data-testid=scout-score]').textContent().catch(() => '')) ?? '') && !/\d+ \/ \d+/.test((await sa.locator('[data-testid=scout-score]').textContent().catch(() => '')) ?? ''), `${projTxt} | ${badge}`);
  await sa.locator('[data-testid=proj-breakdown] summary').click();
  const vrRow = (await sa.locator('[data-testid=proj-c-vr]').textContent().catch(() => '')) ?? '';
  check('Projekt-pont részletezés: Meta-oldal ellenőrizve → VR 10/10 (25/25), a hiányzó adat „nincs adat” (0)', vrRow.includes('25/25') && vrRow.includes('Meta Quest-boltban')
    && /0\/20 – nincs adat/.test((await sa.locator('[data-testid=proj-c-erdeklodes]').textContent().catch(() => '')) ?? ''), vrRow);
  check('források: YouTube és Reddit / TikTok (webkeresés) alapból KI', /KI/.test((await srcTxt('yt_projects')) ?? '')
    && /KI/.test((await srcTxt('web_projects')) ?? ''));
  const metaTxt = (await sa.locator('[data-testid=scout-meta]').textContent().catch(() => '')) ?? '';
  check('Meta-oldal sor a kártyán: állapot, ár, ellenőrzés napja', metaTxt.includes('Előrendelhető a Metán · 9.99 USD (Meta-oldal, ellenőrizve: 2026-12-17)'), metaTxt);
  await page.screenshot({ path: `${SHOTS}/p15c-uj-vizsgalt.png`, fullPage: true });
  await sa.locator('[data-testid=scout-yes]').click();
  await page.waitForSelector('[data-testid=outreach-steps]', { timeout: 10000 }).catch(() => null);
  check('Kereső: az „Érdekel” gomb is megkereső levelet kér (mint a húzás), és lépésenként kiírja, mi következik; Visszavonás ott van', /Érdekel.*A Claude írja.*Átnézed, elküldöd.*Válaszra várunk.*Értesítést kapsz/.test((await page.textContent('[data-testid=outreach-steps]').catch(() => '')) ?? '') && await page.isVisible('[data-testid=swipe-undo]')
    && (await one(`SELECT count(*)::int AS n FROM dev_outreach o JOIN games g ON g.id = o.game_id WHERE g.name = 'E2E Scout Alpha' AND o.status = 'chatre_var'`)).n === 1);
  await page.waitForTimeout(800);
  const alpha = await one(`SELECT scout_decision, stage FROM games WHERE name = 'E2E Scout Alpha'`);
  check('Érdekel → elmentve, a Nyitott listáról lekerül; az állapot nem változik', alpha.scout_decision === 'erdekel' && alpha.stage === 'felderitve'
    && !(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")')), JSON.stringify(alpha));
  await page.locator('[data-testid=game-card]:has-text("E2E Scout Beta") [data-testid=scout-no]').first().click();
  await page.waitForTimeout(1200);
  const beta = await one(`SELECT scout_decision, stage FROM games WHERE name = 'E2E Scout Beta'`);
  check('Nem érdekel → elmentve, eltűnik a Nyitottak közül', beta.scout_decision === 'nem_erdekel' && beta.stage === 'felderitve' && !(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Beta")')), JSON.stringify(beta));
  await page.click('[data-testid=scout-f-erdekel]');
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
  const saE = page.locator('[data-testid=game-card]:has-text("E2E Scout Alpha")').first();
  check('Érdekel szűrő: ott a játék, döntés-jelvény + Visszavonás', /Érdekel/.test((await saE.locator('[data-testid=scout-decision]').textContent().catch(() => '')) ?? '') && await saE.locator('[data-testid=scout-reset]').isVisible()
    && !(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Beta")')));
  check('Érdekel → a Játékok fülön van, és látszik, hol találtuk', page.url().includes('honnan=mi') && /^Mi kerestük: /.test(((await saE.locator('[data-testid=game-came]').textContent().catch(() => '')) ?? '')));
  // módosítás: Érdekel → Nem érdekel, majd visszavonás
  await saE.locator('[data-testid=scout-no]').click();
  await page.waitForTimeout(1200);
  await page.goto(BASE + '/jatekok?nezet=uj&dontes=nem_erdekel');
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
  check('módosítható: Érdekel → Nem érdekel', (await one(`SELECT scout_decision FROM games WHERE name = 'E2E Scout Alpha'`)).scout_decision === 'nem_erdekel'
    && await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")') && await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Beta")'));
  await page.locator('[data-testid=game-card]:has-text("E2E Scout Alpha") [data-testid=scout-reset]').first().click();
  await page.waitForTimeout(1200);
  await page.click('[data-testid=scout-f-elemzes]');
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
  const hist = await one(`SELECT count(*)::int AS n FROM game_scout_decisions d JOIN games g ON g.id = d.game_id WHERE g.name = 'E2E Scout Alpha'`);
  check('visszavonás → újra Nyitott; a döntések története megmarad (3 bejegyzés)', (await one(`SELECT scout_decision FROM games WHERE name = 'E2E Scout Alpha'`)).scout_decision === null
    && hist.n === 3 && await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")'), JSON.stringify(hist));
  check('a döntések nem írtak levelet, levéltervet, feladatot', JSON.stringify(await one(`SELECT (SELECT count(*)::int FROM todos) AS todos, (SELECT count(*)::int FROM drafts) AS drafts,
    (SELECT count(*)::int FROM mail_messages WHERE direction = 'out') AS out`)) === JSON.stringify(scoutBefore));
  // forráskapcsoló: engedély-megjegyzés nélkül nem kapcsolható be (szerver is ellenőrzi), megjegyzéssel igen, utána vissza KI
  const noNote = await page.evaluate(async () => (await fetch('/api/games/scout/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'sq_native', active: true, note: '' }) })).status);
  const metaNoNote = await page.evaluate(async () => (await fetch('/api/games/scout/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'meta_pages', active: true, note: '' }) })).status);
  check('Meta-oldalak ellenőrzése: engedély-megjegyzés nélkül nem kapcsolható be (400), KI marad', metaNoNote === 400 && (await one(`SELECT active FROM scout_sources WHERE key = 'meta_pages'`)).active === false, String(metaNoNote));
  await setPg.fill('[data-testid=scout-permission]', 'SideQuest, szóban, e2e-teszt');
  await setPg.click('[data-testid=scout-toggle-sq_native]');
  await page.waitForTimeout(1200);
  const srcOn = await one(`SELECT active, permission_note, enabled_by IS NOT NULL AS by FROM scout_sources WHERE key = 'sq_native'`);
  check('SideQuest-forrás: megjegyzés nélkül 400, megjegyzéssel BE (naplózva, ki kapcsolta)', noNote === 400 && srcOn.active === true && srcOn.permission_note === 'SideQuest, szóban, e2e-teszt' && srcOn.by === true
    && /BE/.test((await srcTxt('sq_native')) ?? ''), `${noNote} ${JSON.stringify(srcOn)}`);
  await page.screenshot({ path: `${SHOTS}/p15c-forrasok.png`, fullPage: false });
  // 2027-01-01: a kapcsoló mentés közben azonnal jelez, és a mentés után rögtön átvált – nem várja meg az oldal újratöltését (azt itt visszatartjuk)
  let freeSave, freeRefresh; const saveHeld = new Promise((ok) => { freeSave = ok; }), refreshHeld = new Promise((ok) => { freeRefresh = ok; });
  await setPg.route('**/api/games/scout/sources', async (r) => { await saveHeld; await r.continue(); });
  await setPg.route((u) => u.pathname === '/beallitasok' && u.searchParams.has('_rsc'), async (r) => { await refreshHeld; await r.continue().catch(() => {}); });
  await setPg.click('[data-testid=scout-toggle-sq_native]');
  const savingTxt = await setPg.waitForFunction(() => /Mentés…/.test(document.querySelector('[data-testid=scout-src-sq_native]')?.textContent ?? ''), null, { timeout: 1500 }).then(() => true, () => false);
  const othersSaving = await setPg.evaluate(() => [...document.querySelectorAll('[data-testid^=scout-src-]')].filter((e) => /Mentés…/.test(e.textContent)).length);
  freeSave();
  const flipped = await setPg.waitForFunction(() => document.querySelector('[data-testid=scout-toggle-sq_native]')?.checked === false && /KI/.test(document.querySelector('[data-testid=scout-src-sq_native] .toggle-state')?.textContent ?? ''), null, { timeout: 3000 }).then(() => true, () => false);
  freeRefresh(); await setPg.waitForTimeout(800);
  await setPg.unroute('**/api/games/scout/sources'); await setPg.unrouteAll({ behavior: 'ignoreErrors' });
  check('kapcsoló: mentés közben csak a megkoppintott jelez, utána az oldal újratöltése nélkül átvált', savingTxt && othersSaving === 1 && flipped && !(await setPg.isChecked('[data-testid=scout-toggle-sq_native]')), JSON.stringify({ savingTxt, othersSaving, flipped }));
  check('SideQuest-forrás visszakapcsolva KI', (await one(`SELECT active FROM scout_sources WHERE key = 'sq_native'`)).active === false);
  // projektkereső-források: engedély-megjegyzés nélkül is bekapcsolhatók (a YouTube hivatalos API; a webkeresésnél az app semmit nem kér le)
  const ytOn = await page.evaluate(async () => (await fetch('/api/games/scout/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'web_projects', active: true, note: '' }) })).status);
  const ytOff = await page.evaluate(async () => (await fetch('/api/games/scout/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'web_projects', active: false, note: '' }) })).status);
  check('Reddit / TikTok webkeresés: megjegyzés nélkül be- és kikapcsolható (admin)', ytOn === 200 && ytOff === 200 && (await one(`SELECT active FROM scout_sources WHERE key = 'web_projects'`)).active === false, `${ytOn} ${ytOff}`);
  // Projekt-pont beállítása (csak admin): a súlyok összege 100 kell; mentés után a kártya az új súllyal számol; utána vissza az alapra
  await openSet();
  await setPg.waitForSelector('[data-testid=proj-settings]', { timeout: 10000 }).catch(() => null);
  await setPg.click('[data-testid=proj-settings] summary');
  await setPg.fill('[data-testid=proj-w-vr]', '30');
  check('Projekt-pont beállítás: 100-tól eltérő összegnél nem menthető', /105/.test((await setPg.textContent('[data-testid=proj-sum]')) ?? '') && await setPg.isDisabled('[data-testid=proj-save]'));
  await setPg.fill('[data-testid=proj-w-erdeklodes]', '15');
  await setPg.click('[data-testid=proj-save]');
  await setPg.waitForTimeout(1200);
  await page.goto(BASE + '/jatekok?nezet=uj&dontes=elemzes');
  await page.waitForSelector('[data-testid=game-card]:has-text("E2E Scout Alpha")', { timeout: 10000 }).catch(() => null);
  const projSet = await one(`SELECT value FROM app_settings WHERE key = 'project_score.settings'`);
  const vrRow2 = (await page.locator('[data-testid=game-card]:has-text("E2E Scout Alpha") [data-testid=proj-c-vr]').first().textContent().catch(() => '')) ?? '';
  check('Projekt-pont beállítás: mentve (naplózva), a kártya az új súllyal számol (VR 30/30)', projSet?.value?.weights?.vr === 30 && projSet.value.weights.erdeklodes === 15 && vrRow2.includes('30/30'), `${JSON.stringify(projSet)} ${vrRow2}`);
  await page.screenshot({ path: `${SHOTS}/p15d-projektkereso.png`, fullPage: true });
  const reset = await page.evaluate(async () => (await fetch('/api/settings/project-score', { method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ weights: { vr: 25, erdeklodes: 20, kiado: 15, mufaj: 15, keszultseg: 15, csapat: 10 }, recommend: 60 }) })).status);
  check('Projekt-pont beállítás visszaállítva', reset === 200);
  await setPg.close();

  // 16) Creator Network: felvétel, CSV-videóminta, fit vs. nyers rendezés, tiltólista
  await page.goto(BASE + '/jatekok');
  const tabs = await page.locator('nav.tabbar a').allTextContents();
  check('alsó menü: 4 csoport-fül (Ma · Levelek · Játékok · Marketing; Dani 2026-12-20); az Asztalon a Projektek alnézete', tabs.length === 4 && tabs.some((t) => t.includes('Marketing')) && !tabs.some((t) => t.includes('Asztalon')) && !(await page.isVisible('[data-testid=tab-asztalon]')), tabs.join(' | '));
  check('fő fülön nincs vissza gomb', !(await page.isVisible('[data-testid=back]')));
  // UI 7. szakasz (Dani 2026-12-20): az „A” logóra koppintva lenyíló, agent-csoportos menü
  await page.click('[data-testid=app-menu-button]');
  await page.waitForSelector('[data-testid=app-menu]');
  check('„A” menü: Ma · Levelezés · Projektek / Játékok · Marketing; adminnak a Saját eladások is', (await page.locator('[data-testid=app-menu] section[data-testid^=app-menu-]').count()) === 4 && !(await page.isVisible('[data-testid=app-menu] >> text=Saját eladások'))
    && await page.locator('[data-testid=app-menu-more] > summary').click().then(() => true)
    && await page.isVisible('[data-testid=app-menu] >> text=Saját eladások') && await page.isVisible('[data-testid=app-menu] a[href="/tartalmak"] >> text=Tartalmak') && !/Videó kreátor/.test((await page.textContent('[data-testid=app-menu]')) ?? ''));
  await page.keyboard.press('Escape');
  await page.locator('nav.tabbar a[href="/kreatorok"]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=creators]');
  check('Creatorok fül: Lista / Megkeresések / Sablonok; Kampányok fül már nincs', await page.isVisible('[data-testid=tab-megkeresesek]') && await page.isVisible('[data-testid=tab-sablonok]') && (await page.locator('[data-testid=tab-kampanyok], a[href="/kampanyok"]').count()) === 0);
  const addC = async (url, name, followers, focus) => {
    await page.fill('[data-testid=c-url]', url); await page.fill('[data-testid=c-name]', name); await page.fill('[data-testid=c-followers]', followers); await page.fill('[data-testid=c-focus]', focus);
    await page.press('[data-testid=c-focus]', 'Enter'); await page.waitForSelector('[data-testid=creators-msg]', { timeout: 10000 }).catch(() => null); await page.waitForTimeout(600);
  };
  await addC('https://www.tiktok.com/@questqueen', 'Quest Queen', '15000', 'vr, quest');
  await addC('https://www.tiktok.com/@biggamer', 'Big Gamer', '50000', 'gaming');
  const vrows = ['channel_url,video_url,published,views,format'];
  for (let i = 0; i < 6; i++) vrows.push(`https://www.tiktok.com/@questqueen,https://www.tiktok.com/@questqueen/video/${i},${new Date(Date.now() - (10 + i) * 864e5).toISOString().slice(0, 10)},${8000 + i},tiktok`);
  for (let i = 0; i < 6; i++) vrows.push(`https://www.tiktok.com/@biggamer,https://www.tiktok.com/@biggamer/video/${i},${new Date(Date.now() - (10 + i) * 864e5).toISOString().slice(0, 10)},${12000 + i},tiktok`);
  await page.setInputFiles('[data-testid=c-csv]', { name: 'videok.csv', mimeType: 'text/csv', buffer: Buffer.from(vrows.join('\n')) });
  await page.waitForSelector('[data-testid=creators-msg]:has-text("12 videó")', { timeout: 10000 }).catch(() => null);
  await page.goto(BASE + '/kreatorok?prof=vr');
  const fitOrder = await page.locator('[data-testid=creator-card] b').allTextContents();
  check('fit-lista (VR): a 15 ezres Quest-csatorna a 50 ezres általános előtt', fitOrder.indexOf('Quest Queen') >= 0 && fitOrder.indexOf('Quest Queen') < fitOrder.indexOf('Big Gamer'), fitOrder.join(' | '));
  await page.goto(BASE + '/kreatorok?prof=vr&sort=kovetok');
  const subOrder = await page.locator('[data-testid=creator-card] b').allTextContents();
  check('követők szerinti rendezésben a nagyobb van elöl (a fit nem írja felül)', subOrder.indexOf('Big Gamer') < subOrder.indexOf('Quest Queen'), subOrder.join(' | '));
  check('mérés formátumonként: átlag, medián, minta, időszak', ((await page.textContent('[data-testid=stat-row] >> nth=0')) ?? '').match(/átlag .*medián .*minta 6 videó/) !== null);
  check('mobilon nincs vízszintes túlcsordulás (Creatorok)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p17-creatorok.png`, fullPage: true });
  await page.click('[data-testid=creator-card] a:has-text("Big Gamer")');
  await page.waitForSelector('[data-testid=creator]');
  await page.locator('[data-testid=block-toggle]').dispatchEvent('click');
  await page.waitForTimeout(800);
  await page.goto(BASE + '/kreatorok');
  check('tiltólistás creator nem jelenik meg', !(await page.isVisible('[data-testid=creator-card] >> text=Big Gamer')));
  {
    const rt = (await page.textContent('[data-testid=creator-refresh]').catch(() => '')) ?? '';
    check('creatorlista: havi frissítés jelezve + „Creator-lista frissítése” gomb (kulcs nélkül tiltva)', rt.includes('magától havonta egyszer') && rt.includes('Creator-lista frissítése') && (!!process.env.YOUTUBE_API_KEY || rt.includes('YouTube-kulcs nélkül nem fut'))
      && (await page.isDisabled('[data-testid=creator-refresh-btn]')) === !process.env.YOUTUBE_API_KEY, rt);
    const r = await page.request.post(BASE + '/api/creators/refresh', { data: {} });
    check('kézi frissítés kulcs nélkül: elutasítva (400)', process.env.YOUTUBE_API_KEY ? true : r.status() === 400, String(r.status()));
    await page.locator('[data-testid=creator-refresh]').screenshot({ path: `${SHOTS}/93-creator-frissites.png` });
  }
  {
    // Havi creator-összefoglaló (V1.8 16.): a worker készíti a hónap 2-án – itt a mentett riportot mutatja (semmit nem számol újra)
    const cmData = (month, extra) => ({ month, monthEnd: month.slice(0, 8) + '28',
      list: { active: 12, blocked: 1, newTotal: 3, newByOrigin: { youtube: 2, kezi: 1 }, newCreators: [{ id: '00000000-0000-0000-0000-000000000001', name: 'Zz Havi Creator' }], blockedInMonth: 1 },
      refresh: { lastSuccessAt: '2026-12-01T09:00:00Z', pending: 0, measuredInMonth: 9 },
      followers: { prevMonth: null, prevAt: null, compared: 0, totalDelta: 0, up: [], down: [] },
      discovery: { results: 7, byChannel: { youtube: 5, twitch: 2 }, searches: 2 },
      outreach: { requested: 2, sent: 4, replied: 1, failed: 0 }, ...extra });
    await db.query(`INSERT INTO creator_monthly_reports (month, headline, data) VALUES ('2026-10-01', 'Októberi fő mondat.', $1), ('2026-11-01', 'Múlt hónapban 3 új creator került a listára, 4 megkeresés ment ki.', $2) ON CONFLICT (month) DO NOTHING`,
      [JSON.stringify(cmData('2026-10-01')), JSON.stringify(cmData('2026-11-01', { followers: { prevMonth: '2026-10-01', prevAt: '2026-10-02T08:00:00Z', compared: 9, totalDelta: 1240,
        up: [{ creatorId: '00000000-0000-0000-0000-000000000001', name: 'Zz Havi Creator', platform: 'youtube', from: 10000, to: 11250, delta: 1250 }],
        down: [{ creatorId: '00000000-0000-0000-0000-000000000002', name: 'Zz Csökkenő', platform: 'youtube', from: 5000, to: 4990, delta: -10 }] } }))]);
    await page.goto(BASE + '/kreatorok');
    check('havi creator-összefoglaló: alapból becsukva', await page.isVisible('[data-testid=creator-monthly]') && !(await page.isVisible('[data-testid=cm-body]')));
    await page.goto(BASE + '/kreatorok?havi=1');
    const cm = ((await page.textContent('[data-testid=creator-monthly]').catch(() => '')) ?? '').replace(/\s/g, ' ');
    check('havi creator-összefoglaló: az értesítésből nyitva, a legutóbbi hónap (november) adataival', cm.includes('2026. november') && cm.includes('12 aktív creator') && cm.includes('2 YouTube-ról, 1 kézzel')
      && cm.includes('7 új találat') && cm.includes('youtube: 5, twitch: 2') && !cm.includes('..') && cm.includes('4 elküldve, 1 válasz') && cm.includes('9 csatorna összevetve') && /összesen \+1 ?240/.test(cm), cm.slice(0, 400));
    const cmUp = ((await page.textContent('[data-testid=cm-up]').catch(() => '')) ?? '').replace(/\s/g, ' ');
    check('követőszám-változás: növekedés és csökkenés külön', cmUp.includes('10 000 → 11 250') && /\+1 ?250/.test(cmUp)
      && ((await page.textContent('[data-testid=cm-down]').catch(() => '')) ?? '').includes('−10'), cmUp);
    check('korábbi hónap lenyitható', ((await page.textContent('[data-testid=cm-older]').catch(() => '')) ?? '').includes('Októberi fő mondat.'));
    await page.setViewportSize({ width: 360, height: 800 });
    check('havi creator-összefoglaló: 360 px-en nincs vízszintes görgetés', await noOverflow());
    await page.setViewportSize(devices['iPhone 13'].viewport);
    await page.locator('[data-testid=creator-monthly]').screenshot({ path: `${SHOTS}/p25-creator-havi.png` });
  }

  // Creator kézi összevonása (V1.8 11.: „kézi merge lehetőség”) – azonos üzleti e-mail → duplikátum-jelzés, összevonás, régi link átirányít
  {
    const mk = async (name, url, plat) => { const c = await one(`INSERT INTO creators (name, norm_name, business_email, email_source, origin) VALUES ($1, lower($1), 'merge@e2e.example', 'https://e2e.example/about', 'kezi') RETURNING id`, [name]);
      await db.query(`INSERT INTO creator_channels (creator_id, platform, handle, url, norm_url, followers, source) VALUES ($1, $2, '', $3, $3, 1000, 'kezi')`, [c.id, plat, url]); return c.id; };
    const keepId = await mk('E2E Merge Keep', 'https://www.youtube.com/@e2emergekeep', 'youtube');
    const dropId = await mk('E2E Merge Drop', 'https://www.tiktok.com/@e2emergedrop', 'tiktok');
    await page.goto(BASE + '/kreatorok/' + keepId);
    await page.waitForSelector('[data-testid=creator-merge]', { timeout: 15000 }).catch(() => null);
    check('creator-összevonás: lehetséges duplikátum jelezve (azonos e-mail), előre kiválasztva', ((await page.textContent('[data-testid=creator-dups]').catch(() => '')) ?? '').includes('E2E Merge Drop (azonos e-mail)')
      && (await page.inputValue('[data-testid=merge-other]')) === dropId);
    check('creator-összevonás: indok nélkül nem indítható', await page.isDisabled('[data-testid=merge-go]'));
    await page.fill('[data-testid=merge-reason]', 'A YouTube-leírásban linkeli a TikTokját');
    await page.evaluate(() => document.querySelector('[data-testid=creator-merge]')?.scrollIntoView({ block: 'start' }));   // az alsó fülsor ne takarja
    await page.locator('[data-testid=creator-merge]').screenshot({ path: `${SHOTS}/p26-creator-osszevonas.png` });
    await page.click('[data-testid=merge-go]');
    await page.waitForSelector('[data-testid=creator-merge] [role=status]', { timeout: 15000 }).catch(() => null);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=creator-channel]').length === 2, null, { timeout: 15000 }).catch(() => null);
    const st = await one(`SELECT (SELECT count(*)::int FROM creator_channels WHERE creator_id = $1) AS ch, (SELECT deleted_at IS NOT NULL AND merged_into = $1 FROM creators WHERE id = $2) AS gone`, [keepId, dropId]);
    check('creator-összevonás: a TikTok-csatorna átkerült, a másik rejtve, napló', st.ch === 2 && st.gone === true && (await page.locator('[data-testid=creator-channel]').count()) === 2
      && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'creator_merged' AND entity_id = $1`, [keepId])), JSON.stringify(st));
    await page.goto(BASE + '/kreatorok/' + dropId);
    await page.waitForURL('**/kreatorok/' + keepId, { timeout: 15000 }).catch(() => null);   // a betöltési váz után a böngésző irányít át
    check('creator-összevonás: a régi link a megtartott adatlapra visz', page.url().endsWith('/kreatorok/' + keepId), page.url());
    await page.setViewportSize({ width: 360, height: 800 });
    check('creator-összevonás: 360 px-en nincs vízszintes görgetés', await noOverflow());
    await page.setViewportSize(devices['iPhone 13'].viewport);

    // Fizetett együttműködés (V1.8 11. + 20.): rögzítés UTM-linkkel, megállapodás, teljesítés csak megjelent linkkel + ellenőrzött hirdetésjelöléssel
    await page.goto(BASE + '/kreatorok/' + keepId);
    await page.waitForSelector('[data-testid=creator-deals]', { timeout: 15000 }).catch(() => null);
    check('fizetett együttműködés: a rész látszik (admin), még üres', await page.isVisible('[data-testid=creator-deals]') && (await page.locator('[data-testid=deal-card]').count()) === 0);
    await page.click('[data-testid=creator-deals] > summary');   // üres listánál becsukva indul
    await page.click('[data-testid=deal-new] summary');
    await page.fill('[data-testid=deal-deliverable]', '1 hosszú videó + 1 Shorts');
    await page.click('[data-testid=deal-save]');
    await page.waitForSelector('[data-testid=deal-card]', { timeout: 15000 }).catch(() => null);
    const dl = await one(`SELECT id, status, tracking_url FROM creator_deals WHERE creator_id = $1`, [keepId]);
    check('fizetett együttműködés: rögzítve, „Egyeztetés alatt”', dl?.status === 'egyeztetes' && ((await page.textContent('[data-testid=deal-status]').catch(() => '')) ?? '').includes('Egyeztetés alatt'), JSON.stringify(dl));
    await page.click('[data-testid=deal-agree]');
    await page.waitForSelector('[data-testid=deal-content]', { timeout: 15000 }).catch(() => null);
    await page.fill('[data-testid=deal-content]', 'https://www.youtube.com/watch?v=e2edeal');
    check('fizetett együttműködés: hirdetésjelölés-ellenőrzés nélkül nem jelölhető teljesítettnek', await page.isDisabled('[data-testid=deal-done]'));
    await page.check('[data-testid=deal-disclosure]');
    await page.evaluate(() => document.querySelector('[data-testid=creator-deals]')?.scrollIntoView({ block: 'start' }));
    await page.locator('[data-testid=creator-deals]').screenshot({ path: `${SHOTS}/p27-fizetett-egyuttmukodes.png` });
    await page.click('[data-testid=deal-done]');
    await page.waitForFunction(() => (document.querySelector('[data-testid=deal-status]')?.textContent ?? '').includes('Teljesítve'), null, { timeout: 15000 }).catch(() => null);
    const dd = await one(`SELECT status, content_url, disclosure_checked_at IS NOT NULL AS disc FROM creator_deals WHERE id = $1`, [dl.id]);
    check('fizetett együttműködés: teljesítve, link + ellenőrzött hirdetésjelölés mentve, napló', dd.status === 'teljesitve' && dd.disc === true && dd.content_url === 'https://www.youtube.com/watch?v=e2edeal'
      && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'creator_deal_delivered' AND entity_id = $1`, [keepId])), JSON.stringify(dd));
    await page.setViewportSize({ width: 360, height: 800 });
    check('fizetett együttműködés: 360 px-en nincs vízszintes görgetés', await noOverflow());
    await page.setViewportSize(devices['iPhone 13'].viewport);
  }

  // 17) Megkeresés-piszkozat és Marketing Studio – semmi nem megy ki
  const outBefore = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
  await page.goto(BASE + '/kreatorok');
  await page.fill('[data-testid=c-url]', 'https://www.youtube.com/@vrbiz'); await page.fill('[data-testid=c-name]', 'VR Biz'); await page.fill('[data-testid=c-followers]', '20000'); await page.fill('[data-testid=c-focus]', 'vr');
  await page.fill('input[aria-label="Üzleti e-mail"]', 'biz@vrbiz.example'); await page.fill('input[aria-label="E-mail forrása"]', 'https://www.youtube.com/@vrbiz/about');
  await page.press('[data-testid=c-focus]', 'Enter');
  await page.waitForSelector('[data-testid=creators-msg]', { timeout: 10000 }).catch(() => null);
  await page.goto(BASE + '/kreatorok?prof=vr&g=' + grId);
  for (const nm of ['VR Biz', 'Quest Queen']) await page.locator(`[data-testid=creator-card]:has-text("${nm}") [data-testid=c-select]`).check();
  check('kijelölt creatorok: megkeresési sáv', await page.isVisible('[data-testid=outreach-bar]'));
  await page.selectOption('[data-testid=o-goal]', 'tesztkulcs');
  await page.locator('[data-testid=o-create]').dispatchEvent('click');
  await page.waitForURL('**/kreatorok/megkeresesek', { timeout: 15000 }).catch(() => null);
  await page.waitForSelector('[data-testid=outreach-card]', { timeout: 10000 }).catch(() => null);
  const oc = await page.locator('[data-testid=outreach-card]').count();
  check('egyenként látható piszkozat minden creatornak', oc === 2, String(oc));
  check('kontakt nélkül: kézi átvétel', await page.isVisible('[data-testid=outreach-card]:has-text("Quest Queen") [data-testid=outreach-status]:has-text("Kézi átvétel")'));
  const biz = page.locator('[data-testid=outreach-card]:has-text("VR Biz")');
  check('előnézet: feladó, címzett, tárgy', ((await biz.locator('[data-testid=outreach-preview]').textContent()) ?? '').includes('biz@vrbiz.example') && (await biz.locator('[data-testid=outreach-subject]').inputValue()).includes('Glacier Run'));
  check('creator-levél: egy fő gomb („Elküldöm”), a külön jóváhagyás a ⋯ alatt', await biz.locator('[data-testid=outreach-send-now]').count() === 1 && await biz.locator('[data-testid=outreach-approve]').count() === 0);
  await biz.locator('[data-testid=outreach-more]').dispatchEvent('click');
  await biz.locator('[data-testid=outreach-approve]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-status]:has-text("Jóváhagyva")', { timeout: 10000 }).catch(() => null);
  check('jóváhagyás a megtekintett verzióra', !!(await one(`SELECT 1 AS x FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'VR Biz' AND d.status = 'jovahagyva' AND d.approved_version = 1`)));
  const biz2 = page.locator('[data-testid=outreach-card]:has-text("VR Biz")');
  await biz2.locator('[data-testid=outreach-body]').fill('Hi! Edited text.');
  await biz2.locator('[data-testid=outreach-save]').dispatchEvent('click');
  await page.waitForTimeout(1200);
  check('módosítás után a jóváhagyás elvész (új verzió)', !!(await one(`SELECT 1 AS x FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'VR Biz' AND d.status = 'piszkozat' AND d.version = 2 AND d.approved_version IS NULL`)));
  check('előnézet: Márk másolatban (CC), levehető', (await page.locator('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-cc]').inputValue()).includes('mark.ablonczy@arctavia.games'));
  await page.locator('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-more]').dispatchEvent('click');
  await page.locator('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-approve]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-send]', { timeout: 10000 }).catch(() => null);
  await page.locator('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-send]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=outreach-card]:has-text("VR Biz") [data-testid=outreach-status]:has-text("Sorban")', { timeout: 10000 }).catch(() => null);
  check('küldés megerősítés után: sorba kerül (a worker egyesével, napi limittel küldi)', !!(await one(`SELECT 1 AS x FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'VR Biz' AND d.status = 'sorban' AND d.approved_version = 2`)));
  check('napi számláló látszik (x / 25)', ((await page.textContent('[data-testid=outreach-stats]')) ?? '').includes('/ 25'));
  check('mobilon nincs vízszintes túlcsordulás (megkeresések)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p18-megkeresesek.png`, fullPage: true });
  // Dani 2026-12-25: a Kampányok külön oldalként megszűnt – a régiek csak olvashatók, a Heti marketingcsomagból érhetők el
  const campId = (await one(`INSERT INTO campaigns (game_id, name, brief, calendar) VALUES ($1, 'E2E régi kampány', '{"usp":"VR endless runner on ice"}', '[{"day":1,"channel":"discord","task":"Teaser","owner":"Dani","done":true}]') RETURNING id`, [grId])).id;
  await db.query(`INSERT INTO campaign_contents (campaign_id, channel, content, status) VALUES ($1, 'discord', '{"title":"E2E cím","body":"Szöveg","feedbackQuestion":"?"}', 'jovahagyva')`, [campId]);
  await page.goto(BASE + '/marketing');
  check('Heti marketingcsomag: link a régi kampányokhoz', (await page.locator('[data-testid=mk-old-campaigns]').getAttribute('href')) === '/kampanyok');
  await page.goto(BASE + '/kampanyok');
  await page.click('[data-testid=campaign-card]:has-text("E2E régi kampány")');
  await page.waitForSelector('[data-testid=campaign]', { timeout: 15000 }).catch(() => null);
  check('régi kampány: olvasható, de szerkeszteni, jóváhagyni, generálni nem lehet', ((await page.textContent('[data-testid=content-preview]')) ?? '').includes('E2E cím')
    && ((await page.textContent('[data-testid=campaign-brief]')) ?? '').includes('VR endless runner') && (await page.locator('[data-testid=campaign] input:not([data-haptic-switch]), [data-testid=campaign] textarea, [data-testid=content-approve], [data-testid=campaign-generate]').count()) === 0);
  check('semmi nem ment ki magától (levél / poszt)', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outBefore);
  check('mobilon nincs vízszintes túlcsordulás (kampány)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p19-kampany.png`, fullPage: true });

  // 18) Törlés a listából (csak az appból) és élő frissítés
  await page.goto(BASE + '/levelek?f=lezart');
  await page.waitForSelector('[data-testid=mail-card]', { timeout: 10000 }).catch(() => null);
  const delSubj = ((await page.locator('[data-testid=mail-card] a.subj').first().textContent()) ?? '').trim();
  const v0 = await page.evaluate(async () => (await (await fetch('/api/changes')).json()).v);
  await page.locator('[data-testid=list-delete]').first().dispatchEvent('click');
  await page.waitForTimeout(1200);
  const delRow = await one(`SELECT t.hidden_at IS NOT NULL AS hidden, (SELECT count(*)::int FROM demo_mailbox d WHERE d.provider_thread_id = t.provider_thread_id) AS inbox FROM mail_threads t WHERE t.subject = $1 LIMIT 1`, [delSubj.replace(/^\s*•?\s*/, '')]);
  check('megválaszolt levelezés törölhető a listából (csak az appból, a postafiókban megmarad)', !!delRow && delRow.hidden && delRow.inbox > 0, delSubj);
  const v1 = await page.evaluate(async () => (await (await fetch('/api/changes')).json()).v);
  check('élő frissítés: a változás-jelző változik', v0 !== v1);

  // 19) „Van új?” – összefoglaló projektenként, egy gombbal kiküldés (mint a GPT-nél)
  await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread) VALUES
    ('e2e-vu1', 't-e2e-vu', 'in', 'ana@luminids.example', 'Ana', '{info@arctavia.games}', '{}', 'Pitch: Luminids (cozy colony builder)', 'Hi Arctavia, we are pitching Luminids, a cozy colony builder for PC. Wishlists: 2,700. Our public demo is on Steam. Looking for a publishing partner.', '{}', now(), true)`);
  await page.goto(BASE + '/ma');
  await page.click('[data-testid=sync-now]');
  await page.waitForSelector('[data-testid=briefing]', { timeout: 60000 }).catch(() => null);
  await page.waitForFunction(() => !document.querySelector('[data-testid=sync-now]')?.hasAttribute('disabled'), null, { timeout: 60000 }).catch(() => null);
  await page.waitForSelector('[data-testid=briefing-row]:has-text("Luminids")', { timeout: 20000 }).catch(() => null);
  const brief = (await page.textContent('[data-testid=briefing]').catch(() => '')) ?? '';
  check('„Frissítés most”: összefoglaló projektenként prioritással és javasolt teendővel', (brief.includes('válaszra váró olvasatlan levél') || brief.includes('megválaszolva')) && (await page.locator('[data-testid=briefing-row]').count()) > 0 && brief.includes('Luminids'), brief.slice(0, 120));
  check('„Frissítés most”: új játéknál kulcsszám idézettel ellenőrizve', ((await page.textContent('[data-testid=briefing-game]:has-text("Luminids")').catch(() => '')) ?? '').includes('2,700'));
  check('mobilon nincs vízszintes túlcsordulás (Van új?)', await noOverflow());
  check('Ma: látszik, mikor frissült utoljára a postafiók', /Postafiók szinkron|Utolsó szinkron|nem frissül|nem fut/.test((await page.textContent('[data-testid=sync-status]').catch(() => '')) ?? ''));
  {
    // élő táblázat: a gombnyomás után érkezett levél újratöltéskor magától megjelenik (összefoglaló nélkül), a legfrissebb elöl
    await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread) VALUES
      ('e2e-live1', 't-e2e-live', 'in', 'bo@starfall.example', 'Bo', '{info@arctavia.games}', '{}', 'Starfall Arena – quick question', 'Hi, do you publish on Quest?', '{}', now(), true)`);
    await page.locator('[data-testid=sync-now]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=briefing-row]:has-text("Starfall")', { timeout: 15000 }).catch(() => null);
    const first = (await page.locator('[data-testid=briefing-row]').first().textContent().catch(() => '')) ?? '';
    check('Ma: „Frissítés most” után az új levél a táblázat elején (Van új? nélkül is)', first.includes('Starfall'), first.slice(0, 80));
  }
  await page.screenshot({ path: `${SHOTS}/p20-van-uj.png`, fullPage: true });
  check('„Van új?” összefoglaló: nincs benne második „mindet elküldöm” gomb', (await page.locator('[data-testid=briefing-send-all]').count()) === 0);
  const sendCount = await page.locator('[data-testid=ov-ok-all]').count();
  if (sendCount) {
    await page.locator('[data-testid=ov-ok-all]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=batch-item]', { timeout: 15000 }).catch(() => null);
    check('„Minden OK”: egy megerősítő lista a címzettekkel', (await page.locator('[data-testid=batch-item]').count()) > 0);
    // csak a saját levelét küldi, hogy a későbbi próbáknak maradjon tervezet
    for (const b of await page.locator('[data-testid=batch-item] input[type=checkbox]:not([aria-label*="Luminids"])').all()) if (await b.isEnabled()) await b.uncheck();
    await page.locator('[data-testid=batch-send]').dispatchEvent('click');
    await page.waitForSelector('text=levél elküldve', { timeout: 30000 }).catch(() => null);
    check('egy gombbal kiment, és a Luminids-levél megválaszolt lett', !!(await one(`SELECT 1 AS x FROM mail_threads WHERE subject LIKE 'Pitch: Luminids%' AND state = 'megvalaszolva'`)) && !!(await one(`SELECT 1 AS x FROM demo_mailbox WHERE direction = 'out' AND subject ILIKE '%Luminids%'`)));
  } else check('van kiküldhető válasz az összefoglalóban', false);

  // 20) Creatorok: levélsablon, kontakt, szűrők, mind kijelölése, CSV-export, kézi csatorna (X), vissza gomb
  await page.goto(BASE + '/kreatorok/sablonok');
  await page.fill('[data-testid=tpl-name]', 'E2E intro');
  await page.fill('[data-testid=tpl-subject]', '{jatek} – for {nev}');
  await page.fill('[data-testid=tpl-body]', 'Hi ');
  await page.locator('[data-testid=tpl-field-nev]').dispatchEvent('click');
  await page.waitForTimeout(200);
  check('levélíró: mező beszúrása és előnézet mintaadattal', (await page.inputValue('[data-testid=tpl-body]')).includes('{nev}') && ((await page.textContent('[data-testid=tpl-preview]')) ?? '').includes('Hi Alex'));
  await page.fill('[data-testid=tpl-body]', 'Hi {nev}, we would love to show you {jatek}.\n\n{alairas}');
  await page.locator('[data-testid=tpl-save]').dispatchEvent('click');
  await page.locator('[data-testid=tpl-card]', { hasText: 'E2E intro' }).waitFor({ timeout: 10000 }).catch(() => null);
  const e2eTpl = page.locator('[data-testid=tpl-card]', { hasText: 'E2E intro' });
  check('sablon mentve (a 9 kezdő sablon mellé, legfelül)', (await page.locator('[data-testid=tpl-card]').count()) === 10 && ((await page.locator('[data-testid=tpl-card]').first().textContent()) ?? '').includes('E2E intro'));
  check('kezdő sablonok: mind a 9 megvan (Bemutatkozás … Köszönet)', (await page.locator('[data-testid=tpl-card]', { hasText: 'Kezdő – ' }).count()) === 9);
  // V1.8 19.: verziózott sablon – szerkesztés új verzió, a régi visszaállítható
  await e2eTpl.locator('[data-testid=tpl-edit]').click();
  await page.fill('[data-testid=tpl-body]', 'Hi {nev}, here is {jatek} – v2.\n\n{alairas}');
  await page.locator('[data-testid=tpl-save]').dispatchEvent('click');
  await page.locator('[data-testid=tpl-card]', { hasText: 'E2E intro' }).filter({ hasText: 'v2' }).waitFor({ timeout: 10000 }).catch(() => null);
  await e2eTpl.locator('[data-testid=tpl-versions]').click();
  await page.waitForSelector('[data-testid=tpl-version-list] details', { timeout: 10000 }).catch(() => null);
  check('sablonverziók: 2 verzió, a mostani jelölve', (await page.locator('[data-testid=tpl-version-list] details').count()) === 2 && ((await page.textContent('[data-testid=tpl-version-list]')) ?? '').includes('v2 (mostani)'));
  await page.locator('[data-testid=tpl-version-list] details').nth(1).locator('summary').click();
  await page.locator('[data-testid=templates]').screenshot({ path: `${SHOTS}/p28-sablon-verziok.png` });
  await page.locator('[data-testid=tpl-restore]').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid=tpl-msg]')?.textContent ?? '').includes('visszaállítva'), null, { timeout: 10000 }).catch(() => null);
  const tv = await one(`SELECT version, body FROM outreach_templates WHERE name = 'E2E intro'`);
  check('sablonverziók: az 1. verzió visszaállítva, új (3.) verzióként', tv.version === 3 && !tv.body.includes('v2'), JSON.stringify(tv));
  check('Sablonok: fülön nincs vissza gomb', !(await page.isVisible('[data-testid=back]')));
  await page.goto(BASE + '/kreatorok/kereses/adatbazis');
  check('al-oldalon van vissza gomb', await page.isVisible('[data-testid=back]'));
  const qq = (await one(`SELECT id FROM creators WHERE name = 'Quest Queen'`)).id;
  await page.goto(BASE + '/kreatorok/' + qq);
  await page.fill('[data-testid=contact-value]', '@questqueen');
  await page.locator('[data-testid=contact-add]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=contact-row]', { timeout: 10000 }).catch(() => null);
  check('X-kontakt felvehető (megnyitható profil-linkkel)', ((await page.textContent('[data-testid=contact-row]').catch(() => '')) ?? '').includes('@questqueen'));
  const tg = await one(`SELECT id, name FROM games WHERE name = 'Rustwood Tactics' AND merged_into IS NULL AND deleted_at IS NULL LIMIT 1`);
  const ldId = tg.id;
  await page.goto(BASE + `/kreatorok?g=${ldId}&fmin=10000&fmax=30000`);
  const cnt = ((await page.textContent('[data-testid=c-count]')) ?? '');
  const names = await page.locator('[data-testid=creator-card] a b').allTextContents();
  check('méretsáv-szűrő (10–30 ezer követő)', names.includes('Quest Queen') && names.includes('VR Biz') && cnt.startsWith(String(names.length)), names.join(' | '));
  const csv = await page.evaluate(async (u) => { const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); return { bom: [...b.slice(0, 3)].join(','), text: new TextDecoder().decode(b) }; }, `/api/creators/export?g=${ldId}&fmin=10000&fmax=30000`);
  check('CSV-export: Excel-barát (UTF-8 BOM, pontosvessző), a szűrt lista', csv.bom === '239,187,191' && csv.text.startsWith('Rang;Név;') && csv.text.includes('Quest Queen') && !csv.text.includes('Big Gamer'), csv.text.slice(0, 40));
  await page.locator('[data-testid=c-select-all]').check();
  check('mind kijelölése a szűrt listából', (await page.locator('[data-testid=c-select]:checked').count()) === names.length);
  await page.selectOption('[data-testid=o-channel]', 'x');
  const tplOpt = await page.locator('[data-testid=o-text] option', { hasText: 'Sablon szó szerint: E2E intro' }).getAttribute('value');
  await page.selectOption('[data-testid=o-text]', tplOpt);
  await page.locator('[data-testid=o-create]').dispatchEvent('click');
  await page.waitForURL('**/kreatorok/megkeresesek', { timeout: 15000 }).catch(() => null);
  const xCard = page.locator('[data-testid=outreach-card]:has-text("Quest Queen"):has-text("X (Twitter)")');
  await xCard.first().waitFor({ timeout: 10000 }).catch(() => null);
  check('X-csatorna: sablonból kitöltve, kontakt nélküli creator kimarad', (await xCard.count()) === 1 && (await xCard.locator('[data-testid=outreach-body]').inputValue()).includes(`Hi Quest Queen, we would love to show you ${tg.name}`)
    && !!(await one(`SELECT 1 AS x FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'VR Biz' AND d.channel = 'x'`)) === false);
  await xCard.locator('[data-testid=outreach-approve]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=outreach-card]:has-text("Quest Queen") [data-testid=outreach-manual]', { timeout: 10000 }).catch(() => null);
  check('kézi küldés: szöveg másolása és profil megnyitása gomb', await page.isVisible('[data-testid=outreach-card]:has-text("Quest Queen") [data-testid=outreach-copy]'));
  await page.locator('[data-testid=outreach-card]:has-text("Quest Queen") [data-testid=outreach-manual]').dispatchEvent('click');
  await page.waitForTimeout(1200);
  check('„Elküldtem kézzel” rögzítve', !!(await one(`SELECT 1 AS x FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'Quest Queen' AND d.channel = 'x' AND d.status = 'elkuldve' AND d.sent_manually`)));
  check('mobilon nincs vízszintes túlcsordulás (megkeresések, sablon)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p21-creator-megkeresesek.png`, fullPage: true });
  await page.goto(BASE + '/kreatorok/kereses');
  await page.locator('[data-testid=inf-db-link]').dispatchEvent('click');
  await page.waitForURL('**/kreatorok/kereses/adatbazis', { timeout: 10000 }).catch(() => null);
  await page.locator('[data-testid=back]').dispatchEvent('click');
  await page.waitForURL((u) => u.pathname === '/kreatorok/kereses', { timeout: 10000 }).catch(() => null);
  check('vissza gomb: oda lép vissza, ahonnan jöttél', new URL(page.url()).pathname === '/kreatorok/kereses', page.url());

  // 22) Influencer-kereső: célhardver + csatornák → rangsorolt lista (demóban jelölt mintaadat), senkit nem keres meg
  const outInf = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
  await page.goto(BASE + '/kreatorok');
  await page.locator('[data-testid=tab-kereses]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=inf-search]', { timeout: 10000 }).catch(() => null);
  check('Keresés fül: célhardver és csatornák (YouTube, TikTok, Instagram, X, Twitch, sajtó, egyéb)', (await page.locator('[data-testid^=inf-ch-]').count()) === 7 && await page.isVisible('[data-testid=inf-hw-vr]'));
  await page.locator('[data-testid=inf-start]').dispatchEvent('click');
  await page.waitForURL(/\/kreatorok\/kereses\/[0-9a-f-]{36}/, { timeout: 15000 }).catch(() => null);
  await page.waitForSelector('[data-testid=inf-row]', { timeout: 15000 }).catch(() => null);
  check('találatok: DEMÓ jelöléssel, csatornánként (5 × 3)', await page.isVisible('[data-testid=inf-demo]') && (await page.locator('[data-testid=inf-row]').count()) === 15);
  const firstRow = (await page.textContent('[data-testid=inf-row] >> nth=0')) ?? '';
  check('sorban: pontszám, követőszám forrással, nézettség, elérhetőség', /pont/.test(firstRow) && /nem hivatalos|hivatalos|nem ismert/.test(firstRow) && /Nézettség/.test(firstRow) && /Elérhetőség/.test(firstRow));
  await page.locator('[data-testid=inf-tab-youtube]').dispatchEvent('click');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=inf-row]').length === 3, null, { timeout: 10000 }).catch(() => null);
  const ytScores = await page.locator('[data-testid=inf-score]').allTextContents();
  check('csatornánkénti fontossági sorrend (pontszám szerint csökkenő)', ytScores.length === 3 && ytScores.map((x) => parseInt(x)).every((v, i, a) => !i || a[i - 1] >= v), ytScores.join(' | '));
  const infCsv = await page.evaluate(async () => { const a = document.querySelector('[data-testid=inf-export]'); const b = new Uint8Array(await (await fetch(a.getAttribute('href'))).arrayBuffer()); return { bom: [...b.slice(0, 3)].join(','), text: new TextDecoder().decode(b) }; });
  check('letöltés Excelbe (CSV, pontosvessző), a kiválasztott csatorna', infCsv.bom === '239,187,191' && infCsv.text.startsWith('Rang;Új / ismert;Csatorna;Név') && infCsv.text.trim().split('\r\n').length === 4);
  check('mobilon nincs vízszintes túlcsordulás (influencer-lista)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p22-influencer-kereso.png`, fullPage: true });
  check('a kereső senkinek nem küldött semmit', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outInf);
  check('első keresésnél minden jelölt „ÚJ”', (await page.locator('[data-testid=inf-new]').count()) === 3);
  await page.goto(BASE + '/kreatorok/kereses');
  check('korábbi keresések listája', (await page.locator('[data-testid=inf-past]').count()) >= 1);
  await page.locator('[data-testid=inf-start]').dispatchEvent('click');
  await page.waitForURL(/\/kreatorok\/kereses\/[0-9a-f-]{36}/, { timeout: 15000 }).catch(() => null);
  await page.waitForSelector('[data-testid=inf-mode]', { timeout: 15000 }).catch(() => null);
  check('második keresés: a már megtaláltakat kihagyja (csak újak)', (await page.locator('[data-testid=inf-row]').count()) === 0 && ((await page.textContent('[data-testid=inf-mode]')) ?? '').includes('már ismert kihagyva'));
  await page.goto(BASE + '/kreatorok/kereses');
  await page.locator('[data-testid=inf-refresh]').check();
  await page.locator('[data-testid=inf-start]').dispatchEvent('click');
  await page.waitForURL(/\/kreatorok\/kereses\/[0-9a-f-]{36}/, { timeout: 15000 }).catch(() => null);
  await page.waitForSelector('[data-testid=inf-row]', { timeout: 15000 }).catch(() => null);
  check('„frissítéssel”: az ismertek is megjelennek, „már ismert” jelöléssel', (await page.locator('[data-testid=inf-known]').count()) === 15 && (await page.locator('[data-testid=inf-new]').count()) === 0);

  // 22b) Mély felderítés (hivatalos API): kulcs nélkül nem indul, a cél célhardverenként (VR 100 / PS VR2 50 / PC 100)
  await page.goto(BASE + '/kreatorok/kereses');
  await page.waitForSelector('[data-testid=disc]', { timeout: 10000 }).catch(() => null);
  await page.locator('[data-testid=disc] > summary').click();
  check('mély felderítés: kulcs nélkül figyelmeztet, az indítás tiltva, a napi YouTube-keret látszik', await page.isVisible('[data-testid=disc-nokey]') && await page.isDisabled('[data-testid=disc-start]') && ((await page.textContent('[data-testid=disc-quota]')) ?? '').includes('keresés 0 / 80'));
  await page.locator('[data-testid=disc-hw-psvr]').check();
  check('mély felderítés: PS VR2 alap cél 50, PS VR2-es kulcsszavak', (await page.inputValue('[data-testid=disc-target]')) === '50' && (await page.inputValue('[data-testid=disc-queries]')).includes('PSVR2'));
  const discRes = await page.evaluate(async () => { const r = await fetch('/api/influencers/felderites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hardware: 'vr' }) }); return { status: r.status, body: await r.json() }; });
  check('mély felderítés: a szerver is elutasítja kulcs nélkül (409, a kulcs nevével)', discRes.status === 409 && String(discRes.body.error).includes('YOUTUBE_API_KEY'), JSON.stringify(discRes));
  check('mobilon nincs vízszintes túlcsordulás (felderítés)', await noOverflow());

  // 23) Influencer-adatbázis: csomag betöltése (admin), piac-címkék, felvétel a Creator-listába, ingyenes frissítés, Excel
  const bundle = { csomag: [
    { hardware: 'vr', channel: 'tiktok', label: 'e2e-tiktok', data: { lekeres: '2026-12-03', forrasok: { FS: { cim: 'Feedspot', url: 'https://creators.feedspot.com/virtual_reality_tiktok_influencers/' } },
      sorok: [{ nev: 'E2E Toast', handle: 'e2etoast', kovetok: 640000, szoveg: '640K', forras: 'FS', nyelv: 'en', temak: 'Ghosts of Tabor', email: 'biz@e2etoast.example', email_forras: 'FS', rel: ['FS'], loves: true }] } },
    { hardware: 'psvr', channel: 'tiktok', label: 'e2e-tiktok-psvr', data: { forrasok: { FS: { cim: 'Feedspot', url: 'https://creators.feedspot.com/x/' } }, sorok: [{ nev: 'E2E Toast', handle: 'e2etoast', kovetok: 650000, szoveg: '650K', forras: 'FS', rel: ['FS'] }] } },
    { hardware: 'vr', channel: 'sajto', label: 'e2e-sajto', data: { forrasok: { R: { cim: 'Road to VR', url: 'https://www.roadtovr.com/contact-send-a-tip/' } }, sorok: [{ nev: 'E2E Road', url: 'https://www.roadtovr.com/', email: 'tips@roadtovr.com', email_forras: 'R', rel: ['R'], nyelv: 'en' }] } },
  ] };
  await page.goto(BASE + '/kreatorok/kereses');
  await page.locator('[data-testid=inf-import] summary').click();
  await page.setInputFiles('[data-testid=imp-file]', { name: 'csomag.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bundle)) });
  await page.waitForSelector('[data-testid=imp-msg]', { timeout: 15000 }).catch(() => null);
  check('csomag betöltése (admin): több csatorna és piac egy fájlban', ((await page.textContent('[data-testid=imp-msg]')) ?? '').includes('Betöltve: 3 profil'), (await page.textContent('[data-testid=imp-msg]').catch(() => '')) ?? '');
  await page.locator('[data-testid=inf-db-link]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=inf-db]', { timeout: 10000 }).catch(() => null);
  const toast = page.locator('[data-testid=inf-row]:has-text("E2E Toast")');
  check('adatbázis: ugyanaz a profil egyszer, VR + PS VR2 címkével, a legfrissebb számmal', (await toast.count()) === 1 && ((await toast.textContent()) ?? '').includes('PS VR2') && ((await toast.textContent()) ?? '').includes('650'));
  // YouTube-kereszthivatkozás megjelenítése (a háttérfolyamat kulccsal tölti; itt az adatbázisba írjuk)
  await db.query(`UPDATE influencer_results SET yt_link = $1, yt_checked_at = now() WHERE name = 'E2E Toast'`, [JSON.stringify({ status: 'megerositett', at: new Date().toISOString(), url: 'https://www.youtube.com/channel/UCe2etoaste2etoaste2etoa', title: 'E2E Toast YT', evidence: 'A YouTube-csatorna leírásában: „tiktok.com/@e2etoast”', subscribers: 12345, avgViews: null })]);
  await page.reload();
  await page.waitForSelector('[data-testid=inf-ytlink]', { timeout: 10000 }).catch(() => null);
  const ytl = ((await page.textContent('[data-testid=inf-row]:has-text("E2E Toast") [data-testid=inf-ytlink]').catch(() => '')) ?? '').replace(/\s+/g, ' ');
  check('TikTok-profil YouTube-csatornája: megerősítve, bizonyítékkal és hivatalos feliratkozószámmal', ytl.includes('megerősítve') && ytl.includes('tiktok.com/@e2etoast') && /12.345/.test(ytl), ytl.slice(0, 200));
  await page.locator('[data-testid=db-hw-psvr]').dispatchEvent('click');
  await page.waitForFunction(() => !document.body.innerText.includes('E2E Road'), null, { timeout: 10000 }).catch(() => null);
  check('piac-szűrő (PS VR2)', (await page.locator('[data-testid=inf-row]:has-text("E2E Toast")').count()) === 1 && (await page.locator('[data-testid=inf-row]:has-text("E2E Road")').count()) === 0);
  await page.goto(BASE + '/kreatorok/kereses/adatbazis');
  await page.locator('[data-testid=inf-row]:has-text("E2E Toast") [data-testid=db-add]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=db-msg]', { timeout: 10000 }).catch(() => null);
  check('felvétel a Creator-listába (forrással igazolt üzleti e-maillel)', !!(await one(`SELECT 1 AS x FROM creators WHERE name = 'E2E Toast' AND business_email = 'biz@e2etoast.example'`)));
  await page.locator('[data-testid=db-refresh]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=db-msg]:has-text("frissítése elindult")', { timeout: 10000 }).catch(() => null);
  check('ingyenes frissítés elindítható (háttérben, adagokban)', ((await page.textContent('[data-testid=db-msg]')) ?? '').includes('frissítése elindult') && (await one(`SELECT count(*)::int AS n FROM influencer_results WHERE refresh_requested_at IS NOT NULL`)).n > 0);
  const dbCsv = await page.evaluate(async () => { const b = new Uint8Array(await (await fetch('/api/influencers/db/export')).arrayBuffer()); return [...b.slice(0, 3)].join(','); });
  check('adatbázis letöltése Excelbe (CSV)', dbCsv === '239,187,191');
  check('mobilon nincs vízszintes túlcsordulás (adatbázis)', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p23-influencer-adatbazis.png`, fullPage: true });

  // 24) Külső AI mód: betöltési kulcs (csak egyszer látszik, csak a hash tárolódik), a chat-végpont csak kulccsal
  await page.goto(BASE + '/beallitasok');
  await page.locator('[data-testid=ingest-key-new]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=ingest-key]', { timeout: 10000 }).catch(() => null);
  const ik = ((await page.textContent('[data-testid=ingest-key]').catch(() => '')) ?? '').trim();
  const ikOk = /^ak_[A-Za-z0-9_-]{43}$/.test(ik);
  const withKey = ikOk ? (await fetch(BASE + '/api/ingest/pending', { headers: { authorization: `Bearer ${ik}` } })).status : 0;
  const noKey = (await fetch(BASE + '/api/ingest/pending')).status;
  const compNoKey = (await fetch(BASE + '/api/ingest/competitors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status;
  check('versenytárs-elemzés betöltése kulcs nélkül nem megy', compNoKey === 401, String(compNoKey));
  check('betöltési kulcs: egyszer látszik, kulccsal elérhető a chat-végpont, nélküle nem', ikOk && withKey === 200 && noKey === 401, `${withKey}/${noKey}`);
  check('mobilon nincs vízszintes túlcsordulás (Beállítások, kulcs)', await noOverflow());

  // 21) Meghívó link és szerepek: Közreműködő (csak Játékok + Creatorok, leveleket nem lát, e-mailt nem küld), Olvasó (csak olvas)
  await page.goto(BASE + '/beallitasok');
  check('Beállítások: a felhasználókezelés helyett link a Csapat oldalra', await page.isVisible('[data-testid=set-team-link]') && !(await page.isVisible('[data-testid=users-admin]')));
  await page.click('[data-testid=app-menu-button]');
  await page.click('[data-testid=app-menu-more] > summary'); await page.click('[data-testid=app-menu] a[href="/csapat"]');
  await page.waitForURL('**/csapat');
  await page.waitForSelector('[data-testid=users-admin]');
  check('Csapat: emberek és a három divízió', (await page.locator('[data-testid=user-row]').count()) >= 2 && (await page.locator('[data-testid^=team-division-]').count()) === 3);
  check('Csapat: nincs vízszintes túlcsordulás', await noOverflow());
  await page.screenshot({ path: `${SHOTS}/p40-csapat.png`, fullPage: true });
  await page.click('[data-testid=team-invite] > summary');
  check('Márk szerepe: Csapattag', ((await page.textContent('[data-testid=user-row]:has-text("Márk") [data-testid=user-role]')) ?? '').includes('Csapattag'));
  await page.fill('[data-testid=inv-name]', 'Kata E2E');
  await page.fill('[data-testid=inv-email]', 'kata@arctavia.games');
  await page.selectOption('[data-testid=inv-role]', 'kozremukodo');
  await page.locator('[data-testid=inv-create]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=inv-link]', { timeout: 10000 }).catch(() => null);
  const link = ((await page.textContent('[data-testid=inv-link]').catch(() => '')) ?? '').trim();
  check('meghívó link készült (egyszer használható)', /\/meghivo\/[A-Za-z0-9_-]{43}$/.test(link), link.replace(/[A-Za-z0-9_-]{43}$/, '…'));
  await page.locator('[data-testid=inv-send]').dispatchEvent('click');
  await page.waitForSelector('[data-testid=inv-send]:has-text("Elküldve")', { timeout: 10000 }).catch(() => null);
  const invMail = await one(`SELECT to_addrs, cc_addrs, bcc_addrs, body_text FROM demo_mailbox WHERE direction = 'out' AND subject = 'Meghívó az Arctavia Desk appba'`);
  check('meghívó e-mailben az info@-ról (csak a meghívottnak, másolat nélkül)', !!invMail && invMail.to_addrs.join() === 'kata@arctavia.games' && !invMail.cc_addrs.length && !invMail.bcc_addrs.length && invMail.body_text.includes(link));
  await page.waitForSelector('[data-testid=invite-row]:has-text("Kata E2E")', { timeout: 10000 }).catch(() => null);   // a lista a háttérben frissül
  check('függő meghívó látszik', await page.isVisible('[data-testid=invite-row]:has-text("Kata E2E")'));
  const ctx2 = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
  const p2 = await ctx2.newPage();
  await p2.goto(link);
  check('meghívó oldal: szerep, telepítési útmutató (iPhone / Android)', ((await p2.textContent('[data-testid=invite-page]')) ?? '').includes('Közreműködő') && ((await p2.textContent('[data-testid=invite-page]')) ?? '').includes('Főképernyőhöz adás'));
  await p2.fill('[data-testid=invite-pw]', 'kata-jelszo-123');
  await p2.fill('[data-testid=invite-pw2]', 'kata-jelszo-123');
  await p2.click('[data-testid=invite-accept]');
  await p2.waitForURL('**/jatekok**', { timeout: 15000 }).catch(() => null);
  const kTabs = await p2.locator('nav.tabbar a').allTextContents();
  check('Közreműködő: belépett, csak Játékok és Marketing (Creatorok) fül', p2.url().includes('/jatekok') && kTabs.length === 2 && kTabs.join().includes('Játékok') && kTabs.join().includes('Marketing'), kTabs.join(' | '));
  await p2.click('[data-testid=app-menu-button]');
  await p2.waitForSelector('[data-testid=app-menu]');
  check('Közreműködő: az „A” menüben nincs Levelezés, Ma és Saját eladások', (await p2.locator('[data-testid=app-menu-levelezes]').count()) === 0 && (await p2.locator('[data-testid=app-menu-ma]').count()) === 0
    && (await p2.locator('[data-testid=app-menu] >> text=Saját eladások').count()) === 0 && await p2.isVisible('[data-testid=app-menu-marketing]'));
  await p2.keyboard.press('Escape');
  await p2.goto(BASE + '/levelek');
  check('Közreműködő: a Levelek közvetlen linkkel sem nyílik meg', !p2.url().includes('/levelek'), p2.url());
  {
    const leak = [];
    for (const pth of ['/levelek', '/ma', '/projektek', '/asztalon']) { const t = await (await p2.request.get(BASE + pth, { maxRedirects: 0 })).text(); if (/Agreement draft|legal@stonepine|Publishing pitch/.test(t)) leak.push(pth); }
    check('Közreműködő: a tiltott oldalak válaszában sincs adat (nem csak átirányít)', leak.length === 0, leak.join(', '));
  }
  {
    const anyGame = (await one(`SELECT game_id FROM mail_threads WHERE subject = 'Publishing pitch: Glacier Run (VR runner)'`)).game_id;
    await p2.goto(BASE + '/jatekok');
    await p2.waitForSelector('[data-testid=games]', { timeout: 15000 }).catch(() => null);
    const html = await (await p2.request.get(BASE + '/jatekok', { maxRedirects: 0 })).text();
    const gm = await p2.evaluate(async (g) => (await fetch(`/api/games/${g}/mail`)).status, anyGame);
    check('Közreműködő: Játékok-kártyán nincs levelezés (sem gomb, sem levélszám, sem összefoglaló), a levél-API 403', (await p2.locator('[data-testid=game-card]').count()) > 0
      && !(await p2.isVisible('[data-testid=game-mail-toggle]')) && !(await p2.isVisible('[data-testid=game-card-mailcount]')) && !/Publishing pitch|Levélváltás:/.test(html) && gm === 403, String(gm));
    {
      const two = (await db.query(`SELECT id FROM creators WHERE deleted_at IS NULL ORDER BY created_at LIMIT 2`)).rows.map((r) => r.id);
      const ms = await p2.evaluate(async ([a, b]) => (await fetch(`/api/creators/${a}/merge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ otherId: b, reason: 'próba' }) })).status, two);
      check('Közreműködő: creator-összevonás API 403, és semmi nem változott', ms === 403 && (await one(`SELECT count(*)::int AS n FROM creators WHERE id = ANY($1) AND deleted_at IS NULL`, [two])).n === 2, String(ms));
      const dg = await p2.evaluate(async (a) => (await fetch(`/api/creators/${a}/deals`)).status, two[0]);
      await p2.goto(BASE + '/kreatorok/' + two[0]);
      check('Közreműködő: fizetett együttműködést (költség) nem lát – API 403, az adatlapon nincs', dg === 403 && !(await p2.isVisible('[data-testid=creator-deals]')), String(dg));
    }
    // Dani 2026-12-19 (A): a játék üzleti kalkulációját a Közreműködő nem látja és nem mentheti
    await p2.goto(BASE + `/jatekok/${anyGame}`);
    const fin = await p2.evaluate(async (g) => (await fetch(`/api/games/${g}/finance`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs: {}, expectedVersion: null, dryRun: true }) })).status, anyGame);
    check('Közreműködő: a játék üzleti kalkulációja nem látszik, mentése 403', !(await p2.isVisible('[data-testid=game-finance]')) && fin === 403, String(fin));
  }
  const kApi = await p2.evaluate(async () => [(await fetch('/api/threads')).status, (await fetch('/api/outreach/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ id: '00000000-0000-4000-8000-000000000000', version: 1 }], confirm: true }) })).status]);
  check('Közreműködő: levél-API és e-mail küldés tiltva (403)', kApi[0] === 403 && kApi[1] === 403, kApi.join());
  await p2.goto(BASE + '/beallitasok');
  await p2.waitForSelector('[data-testid=my-role]', { timeout: 10000 }).catch(() => null);   // az oldal betöltő-nézettel indul
  check('Közreműködő: Beállításokban csak a saját fiókja', await p2.isVisible('[data-testid=my-role]') && !(await p2.isVisible('[data-testid=set-team-link]')));
  check('mobilon nincs vízszintes túlcsordulás (meghívott)', await p2.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await p2.goto(link);
  check('a meghívó link másodszor már nem használható', await p2.isVisible('[data-testid=invite-invalid]'));
  // Olvasó (Projektek fül) – meghívás API-n át, elfogadás a linken
  const inv2 = await page.evaluate(async () => (await (await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'invite', name: 'Olga E2E', email: 'olga@arctavia.games', role: 'olvaso', tabs: ['projektek'] }) })).json()));
  const ctx3 = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
  const p3 = await ctx3.newPage();
  await p3.goto(inv2.link);
  await p3.fill('[data-testid=invite-pw]', 'olga-jelszo-123'); await p3.fill('[data-testid=invite-pw2]', 'olga-jelszo-123');
  await p3.click('[data-testid=invite-accept]');
  await p3.waitForURL('**/projektek**', { timeout: 15000 }).catch(() => null);
  const oPost = await p3.evaluate(async () => { const r = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'X' }) }); return [r.status, (await r.json()).error]; });
  check('Olvasó: csak a kiválasztott fül, „csak olvasás” jelzés, módosítás tiltva', p3.url().includes('/projektek') && (await p3.locator('nav.tabbar a').count()) === 1 && await p3.isVisible('[data-testid=readonly-banner]') && oPost[0] === 403 && String(oPost[1]).includes('Olvasó'), oPost.join());
  // szerepváltás azonnal érvényes
  await page.goto(BASE + '/csapat');
  await page.locator('[data-testid=user-row]:has-text("Kata E2E") [data-testid=user-role-edit]').dispatchEvent('click');
  await page.selectOption('[data-testid=user-role-select]', 'csapattag');
  await page.locator('[data-testid=user-role-save]').dispatchEvent('click');
  await page.waitForTimeout(1000);
  await p2.goto(BASE + '/levelek');
  check('szerepváltás azonnal érvényes (Kata Csapattag lett → látja a Leveleket)', p2.url().includes('/levelek') && (await p2.locator('nav.tabbar a').count()) === 4, p2.url());
  // 15. saját eladási adat: bizalmas, csak admin
  const ownGame = (await one(`SELECT game_id FROM mail_threads WHERE subject = 'Publishing pitch: Glacier Run (VR runner)'`)).game_id;
  await p2.goto(BASE + '/jatekok/' + ownGame);
  await p2.waitForSelector('[data-testid=game]', { timeout: 15000 }).catch(() => null);
  const apiOwn = await p2.evaluate(async () => (await fetch('/api/own-data')).status);
  const apiSteam = await p2.evaluate(async () => [(await fetch('/api/own-data/steam')).status, (await fetch('/api/own-data/steam', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'letoltes' }) })).status]);
  check('Steam-eladások API: Csapattag 403 (olvasás és indítás)', apiSteam[0] === 403 && apiSteam[1] === 403, JSON.stringify(apiSteam));
  const apiMeta = await p2.evaluate(async () => { const j = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"kulcs"}' }; return [await fetch('/api/own-data/refresh'), await fetch('/api/own-data/refresh', j), await fetch('/api/own-data/meta'), await fetch('/api/own-data/meta', j), await fetch('/api/own-data/meta/bovitmeny'), await fetch('/api/ingest/meta-sales')].map((r) => r.status).join(' '); });
  check('Meta-eladások és frissítés API: Csapattag 403; bővítmény-kulcs nélkül 401', apiMeta === '403 403 403 403 403 401', apiMeta);
  const apiMonthly = await p2.evaluate(async () => [(await fetch('/api/own-data/monthly')).status, (await fetch('/api/own-data/monthly', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'proba', month: '2025-04' }) })).status]);
  check('havi elemzés API: Csapattag 403 (olvasás és kérés)', apiMonthly[0] === 403 && apiMonthly[1] === 403, JSON.stringify(apiMonthly));
  await p2.goto(BASE + '/beallitasok/sajat-adatok/havi-elemzes');
  await p2.waitForURL((u) => !u.toString().includes('havi-elemzes'), { timeout: 10000 }).catch(() => null);
  check('havi elemzés oldal: Csapattag nem látja', !p2.url().includes('havi-elemzes') && !(await p2.isVisible('[data-testid=monthly]')), p2.url());
  const apiContent = await p2.evaluate(async () => (await fetch('/api/content')).status);
  check('Tartalmak API: Csapattag olvashatja (nem bizalmas)', apiContent === 200, String(apiContent));
  const ownSalesSeen = await p2.isVisible('[data-testid=own-sales]');
  await p2.goto(BASE + '/beallitasok/sajat-adatok');
  await p2.waitForURL((u) => !u.toString().includes('sajat-adatok'), { timeout: 10000 }).catch(() => null);
  check('saját eladási adat: Csapattag nem látja (adatlap, oldal, API 403)', !ownSalesSeen && !(await p2.isVisible('[data-testid=own-data]')) && !p2.url().includes('sajat-adatok') && apiOwn === 403, `${ownSalesSeen} ${apiOwn} ${p2.url()}`);
  // Csapat: a Csapattag látja, de nem kezeli; az Olvasó nem éri el; eltávolítás → kilép, a feladata újra kiosztásra vár
  await p2.goto(BASE + '/csapat');
  await p2.waitForSelector('[data-testid=user-row]');
  check('Csapat: a Csapattag látja, de nem módosíthat', !(await p2.isVisible('[data-testid=user-manage]')) && !(await p2.isVisible('[data-testid=team-invite]')) && !(await p2.isVisible('[data-testid=mfa-required]'))
    && (await p2.evaluate(async () => (await fetch('/api/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'mfa_required', on: true }) })).status)) === 403);
  await p3.goto(BASE + '/csapat');
  check('Csapat: az Olvasó nem éri el', !p3.url().includes('/csapat'), p3.url());
  await db.query(`INSERT INTO todos (title, owner_id, owner) SELECT 'E2E Kata feladata', id, name FROM users WHERE name = 'Kata E2E'`);
  await page.goto(BASE + '/csapat');
  const kata = page.locator('[data-testid=user-row]:has-text("Kata E2E")');
  check('Csapat: látszik, kinek mi a feladata', ((await kata.locator('[data-testid=user-tasks]').textContent()) ?? '').includes('E2E Kata feladata'));
  await kata.locator('[data-testid=user-manage] > summary').click();
  await page.screenshot({ path: `${SHOTS}/p41-csapat-kezeles.png`, fullPage: true });
  await kata.locator('[data-testid=user-active]').click();
  await page.waitForSelector('[data-testid=team-gone]');
  const kt = await one(`SELECT t.owner_id, t.status, u.active, (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id) AS s FROM todos t, users u WHERE t.title = 'E2E Kata feladata' AND u.name = 'Kata E2E'`);
  await p2.goto(BASE + '/ma');
  check('Eltávolítás: azonnal kilép, a feladata újra kiosztásra vár', kt.active === false && kt.s === 0 && kt.owner_id === null && kt.status === 'uj' && p2.url().includes('/belepes'), JSON.stringify(kt));
  await page.click('[data-testid=team-gone]');
  await kata.locator('[data-testid=user-manage] > summary').click();
  await kata.locator('[data-testid=user-active]').click();
  await page.waitForSelector('[data-testid=team-gone]', { state: 'detached' });
  check('Visszavétel: újra aktív', (await one(`SELECT active FROM users WHERE name = 'Kata E2E'`)).active === true);
  await db.query(`UPDATE todos SET deleted_at = now() WHERE title = 'E2E Kata feladata'`);
  await ctx2.close(); await ctx3.close();

  // 22) 8. QA & Playtesting (D1): Tesztelő szerep, kiosztás, titkosított kulcs + jóváhagyó gomb, 7 pontos űrlap, összegzés
  {
    const TKEY = 'E2EKY-12345-QWXYZ';
    const inv4 = await page.evaluate(async () => (await (await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'invite', name: 'Teo Tesztelő', email: 'teo@example.com', role: 'tesztelo' }) })).json()));
    const ctx4 = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const p4 = await ctx4.newPage();
    p4.on('dialog', (d) => d.accept());
    p4.on('pageerror', (e) => errors.push('tesztelő: ' + e.message));
    await p4.goto(inv4.link);
    await p4.fill('[data-testid=invite-pw]', 'teo-jelszo-1234'); await p4.fill('[data-testid=invite-pw2]', 'teo-jelszo-1234');
    await p4.click('[data-testid=invite-accept]');
    await p4.waitForURL('**/teszteles**', { timeout: 15000 }).catch(() => null);
    await p4.waitForSelector('[data-testid=qa-mine]', { timeout: 15000 }).catch(() => null);
    const tTabs = await p4.locator('nav.tabbar a').allTextContents();
    check('Tesztelő: meghívóval belépett, egyetlen fül: Tesztelés, nincs feladat', p4.url().includes('/teszteles') && tTabs.length === 1 && tTabs[0].includes('Tesztelés') && await p4.isVisible('[data-testid=qa-mine-empty]'), tTabs.join(' | '));

    // admin: kiosztás + kulcstár
    await page.goto(BASE + '/teszteles?game=' + ownGame);
    await page.waitForSelector('[data-testid=qa-board]', { timeout: 15000 }).catch(() => null);
    check('Projektek → Tesztelés fül (Admin): QA-beérkező, kiosztás, kulcstár', await page.isVisible('[data-testid=tab-teszt][aria-current=page]') && await page.isVisible('[data-testid=qa-new]') && await page.isVisible('[data-testid=qa-keys]'));
    const teoId = (await one(`SELECT id FROM users WHERE email = 'teo@example.com'`)).id;
    await page.selectOption('[data-testid=qa-new-tester]', teoId);
    await page.click('[data-testid=qa-new-more] summary');
    await page.fill('[data-testid=qa-new-build]', '0.9.1');
    await page.fill('[data-testid=qa-new-url]', 'https://store.steampowered.com/app/1/');
    await page.fill('[data-testid=qa-new-brief]', 'Az első két pálya, mozgás és komfort.');
    await page.locator('[data-testid=qa-new-save]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=qa-msg]:has-text("Kiosztva")', { timeout: 10000 }).catch(() => null);
    check('tesztfeladat kiosztva (alap határidő: 3 munkanap)', ((await page.textContent('[data-testid=qa-msg]').catch(() => '')) ?? '').includes('Kiosztva'));
    check('kulcstár: a játék már kiválasztva', (await page.getAttribute('[data-testid=qa-key-game-picked]', 'data-value')) === ownGame);
    await page.fill('[data-testid=qa-key-text]', TKEY + '\n');
    await page.locator('[data-testid=qa-key-save]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=qa-key-hint]:has-text("WXYZ")', { timeout: 10000 }).catch(() => null);
    const vaultHtml = await page.content();
    check('kulcstár: a kulcs titkosítva, az oldalon csak az utolsó 4 karakter', await page.isVisible('[data-testid=qa-key-hint]:has-text("••••WXYZ")') && !vaultHtml.includes(TKEY)
      && !(await one(`SELECT key_box FROM game_keys LIMIT 1`)).key_box.includes(TKEY));
    await shot('70-teszteles-admin');
    {
      // Dani döntése (2026-12-11): a Csapattag (Kata) is kezeli a kulcstárat – de csak az utolsó 4 karaktert látja, és kiadást nem hagyhat jóvá
      const ctxK = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
      const pk = await ctxK.newPage();
      await pk.goto(BASE + '/belepes');
      await pk.fill('#email', 'kata@arctavia.games');
      await pk.fill('#pw', 'kata-jelszo-123');
      await pk.press('#pw', 'Enter');
      await pk.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
      await pk.goto(BASE + '/teszteles');
      await pk.waitForSelector('[data-testid=qa-keys]', { timeout: 10000 }).catch(() => null);
      const kHtml = await pk.content();
      const kKeys = await pk.evaluate(async () => { const r = await fetch('/api/qa/keys'); return { s: r.status, t: await r.text() }; });
      check('Csapattag: látja a kulcstárat (csak utolsó 4 karakter), a teljes kulcsot nem', await pk.isVisible('[data-testid=qa-key-hint]:has-text("••••WXYZ")') && !kHtml.includes(TKEY)
        && kKeys.s === 200 && !kKeys.t.includes(TKEY), String(kKeys.s));
      await ctxK.close();
    }
    const asg = (await one(`SELECT id FROM qa_assignments WHERE tester_id = $1`, [teoId])).id;
    await page.goto(BASE + '/teszteles/' + asg);
    await page.waitForSelector('[data-testid=qa-attach-select]', { timeout: 10000 }).catch(() => null);
    const keyOpt = await page.locator('[data-testid=qa-attach-select] option').nth(1).getAttribute('value');
    await page.selectOption('[data-testid=qa-attach-select]', keyOpt);
    await page.locator('[data-testid=qa-attach]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=qa-approve-key]', { timeout: 10000 }).catch(() => null);

    // tesztelő: jóváhagyás előtt nincs kulcs
    await p4.goto(BASE + '/teszteles/' + asg);
    await p4.waitForSelector('[data-testid=qa-key]', { timeout: 10000 }).catch(() => null);
    const before = await p4.evaluate(async (id) => (await fetch('/api/qa/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reveal' }) })).status, asg);
    check('tesztelő: jóváhagyás előtt a kulcs nem kérhető le', !(await p4.isVisible('[data-testid=qa-key-reveal]')) && before === 409, String(before));

    await page.locator('[data-testid=qa-approve-key]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=qa-msg]:has-text("Jóváhagyva")', { timeout: 10000 }).catch(() => null);
    check('Admin: „Kulcs kiadásának jóváhagyása” gomb → a tesztelő értesítést kap (kulcs nélkül)', ((await page.textContent('[data-testid=qa-msg]').catch(() => '')) ?? '').includes('Jóváhagyva')
      && !!(await one(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'A tesztkulcsod elérhető'`, [teoId]))
      && !(await one(`SELECT 1 FROM notifications WHERE body LIKE $1 OR title LIKE $1`, ['%' + TKEY + '%']))
      && !(await one(`SELECT 1 FROM audit_log WHERE details::text LIKE $1`, ['%' + TKEY + '%'])));

    await p4.goto(BASE + '/teszteles');
    await p4.waitForSelector('[data-testid=qa-mine-item]', { timeout: 10000 }).catch(() => null);
    check('tesztelő: a saját feladata látszik a listában', await p4.isVisible('[data-testid=qa-mine-item]:has-text("Glacier Run")'));
    await p4.goto(BASE + '/teszteles/' + asg);
    await p4.waitForLoadState('networkidle').catch(() => null);
    for (let i = 0; i < 2 && !(await p4.isVisible('[data-testid=qa-key-value]')); i++) {
      await p4.locator('[data-testid=qa-key-reveal]').dispatchEvent('click').catch(() => null);
      await p4.waitForSelector('[data-testid=qa-key-value]', { timeout: 10000 }).catch(() => null);
    }
    check('tesztelő: jóváhagyás után látja a saját kulcsát', ((await p4.textContent('[data-testid=qa-key-value]').catch(() => '')) ?? '').trim() === TKEY);
    {
      const leak = [];
      for (const pth of ['/levelek', '/ma', '/projektek', '/jatekok', '/jatekok/' + ownGame, '/kreatorok', '/beallitasok/sajat-adatok']) { const t = await (await p4.request.get(BASE + pth, { maxRedirects: 0 })).text(); if (/Agreement draft|legal@stonepine|Publishing pitch|Rustwood|Lantern Drift|Kiadói pontszám/.test(t)) leak.push(pth); }
      const st = await p4.evaluate(async (g) => Promise.all(['/api/threads', `/api/games/${g}/competitors`, '/api/projects', '/api/qa/keys', '/api/own-data'].map(async (u) => (await fetch(u)).status)), ownGame);
      check('Tesztelő: levél, játék-adatlap, projekt, pénzügy, kulcstár nem érhető el (oldal és API)', leak.length === 0 && st.every((x) => x === 403), leak.join(', ') + ' ' + st.join());
    }
    // űrlap: 7 pont, szövegek, megerősítés
    for (const [k, val] of [['s_gameplay', '8'], ['s_visual', '7'], ['s_technical', '6'], ['s_vr', '9'], ['s_unique', '7'], ['s_replay', '6'], ['s_commercial', '8']]) await p4.selectOption(`[data-testid=qa-f-${k}]`, val);
    await p4.fill('[data-testid=qa-f-strengths]', 'Gyors, jó irányítás.');
    await p4.fill('[data-testid=qa-f-overall]', 'Ígéretes, rövid.');
    await p4.fill('[data-testid=qa-f-playtime]', '40');
    await p4.fill('[data-testid=qa-f-device]', 'Quest 3');
    {   // Dani 2026-12-28: a kitöltött űrlap mentés gomb nélkül sem veszhet el
      const saved = async () => (await one(`SELECT data FROM qa_report_drafts WHERE assignment_id = $1`, [asg]))?.data ?? {};
      await p4.waitForSelector('[data-testid=qa-autosave][data-state=kesz]', { timeout: 10000 }).catch(() => null);
      check('tesztelő: az űrlap magától mentődik', (await saved()).s_vr === 9 && (await saved()).overall === 'Ígéretes, rövid.', JSON.stringify(await saved()));
      await p4.fill('[data-testid=qa-f-suggestions]', 'Legyen több pálya.');
      await p4.click('nav.tabbar a[href="/teszteles"]'); await p4.waitForURL('**/teszteles', { timeout: 10000 }).catch(() => null);   // rögtön elnavigál, a mentés előtt
      await p4.waitForTimeout(800);
      check('tesztelő: azonnali elnavigáláskor is elmentődik, amit utoljára írt', (await saved()).suggestions === 'Legyen több pálya.', JSON.stringify(await saved()));
      await p4.goBack(); await p4.waitForSelector('[data-testid=qa-f-suggestions]', { timeout: 10000 }).catch(() => null);
      const back = await p4.inputValue('[data-testid=qa-f-suggestions]').catch(() => '');
      await p4.fill('[data-testid=qa-f-bugs]', 'Nincs.'); await p4.waitForTimeout(2200);
      check('tesztelő: „vissza” után a friss szöveg látszik, és az új mentés nem írja felül', back === 'Legyen több pálya.' && (await saved()).suggestions === back && (await saved()).bugs === 'Nincs.', JSON.stringify([back, await saved()]));
      check('tesztelő: látszik, mikor mentett utoljára', /Mentve \d{1,2}:\d{2}/.test((await p4.textContent('[data-testid=qa-autosave]').catch(() => '')) ?? ''));
      await db.query(`UPDATE qa_report_drafts SET data = data || '{"weaknesses": "Másik eszközön írtam."}' WHERE assignment_id = $1`, [asg]);
      await p4.route('**/api/qa/' + asg, (r) => r.abort()); await p4.fill('[data-testid=qa-f-bugs]', 'Net nélkül írt hiba.');
      await p4.waitForSelector('[data-testid=qa-autosave][data-state=hiba]', { timeout: 10000 }).catch(() => null);
      check('tesztelő: kapcsolat nélkül kiírja, hogy nincs mentve', /Nincs mentve/.test((await p4.textContent('[data-testid=qa-autosave]').catch(() => '')) ?? '') && (await saved()).bugs === 'Nincs.');
      await p4.locator('[data-testid=qa-autosave]').scrollIntoViewIfNeeded(); await p4.screenshot({ path: `${SHOTS}/ux3-nincs-mentve.png` });
      let asked = 0; const onDlg = (d) => { if (d.type() === 'beforeunload') asked++; }; p4.on('dialog', onDlg);
      await p4.reload(); await p4.waitForTimeout(600); p4.off('dialog', onDlg);
      check('tesztelő: nem mentett szövegnél bezárás / újratöltés előtt rákérdez', asked === 1, String(asked));
      check('tesztelő: a nem mentett szöveg a telefonon megmaradt', await p4.inputValue('[data-testid=qa-f-bugs]') === 'Net nélkül írt hiba.');
      await p4.unroute('**/api/qa/' + asg); await p4.waitForSelector('[data-testid=qa-autosave][data-state=kesz]', { timeout: 15000 }).catch(() => null);
      check('tesztelő: a kapcsolat visszatérésekor magától menti, a másik eszközön írtat nem írja felül', (await saved()).bugs === 'Net nélkül írt hiba.' && (await saved()).weaknesses === 'Másik eszközön írtam.', JSON.stringify(await saved()));
      await p4.locator('[data-testid=qa-autosave]').scrollIntoViewIfNeeded(); await p4.screenshot({ path: `${SHOTS}/ux3-mentve.png` });
      check('tesztelő: a mentés semmit nem küld be', (await one(`SELECT count(*)::int AS n FROM qa_reports WHERE assignment_id = $1`, [asg])).n === 0);
      await p4.fill('[data-testid=qa-f-bugs]', ''); await p4.fill('[data-testid=qa-f-weaknesses]', ''); await p4.waitForTimeout(2200);
      await p4.reload(); await p4.waitForSelector('[data-testid=qa-f-overall]');
      check('tesztelő: újratöltés után minden megvan, a „játszottam” jelölés nélkül', await p4.inputValue('[data-testid=qa-f-overall]') === 'Ígéretes, rövid.' && await p4.inputValue('[data-testid=qa-f-s_vr]') === '9' && !(await p4.isChecked('[data-testid=qa-f-confirmed]')));
    }
    check('tesztelő: a feladat tetején a játék bemutatása (videó vagy jelzés)', await p4.isVisible('[data-testid=qa-game-intro]') && (await p4.isVisible('[data-testid=qa-game-intro] [data-testid=thread-video]') || await p4.isVisible('[data-testid=qa-game-intro] [data-testid=no-video]')));
    check('mobilon nincs vízszintes túlcsordulás (tesztelő űrlap)', await p4.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p4.screenshot({ path: `${SHOTS}/71-teszteles-urlap.png`, fullPage: true });
    await p4.selectOption('[data-testid=qa-f-s_vr]', ''); await p4.locator('[data-testid=qa-submit]').dispatchEvent('click');
    await p4.waitForSelector('[data-testid=qa-submit-errors]', { timeout: 5000 }).catch(() => null);
    { const et = (await p4.textContent('[data-testid=qa-submit-errors]').catch(() => '')) ?? '';
      check('hiányos beküldés: a gomb felett kiírja, mi hiányzik; megerősítés nélkül nem megy el', et.includes('Még nem ment el') && et.includes('VR-mechanika') && et.includes('ténylegesen játszottál') && (await one(`SELECT count(*)::int AS n FROM qa_reports WHERE assignment_id = $1`, [asg])).n === 0, et);
      await p4.locator('[data-testid=qa-submit-errors]').scrollIntoViewIfNeeded(); await p4.screenshot({ path: `${SHOTS}/129-hianyzik.png` }); }
    await p4.selectOption('[data-testid=qa-f-s_vr]', '9');
    // értesítések az aloldalon és a főoldalon: a lap az egész képernyőt takarja, felette nincs más
    for (const [path, nm] of [['/teszteles/' + asg, 'aloldal'], ['/teszteles', 'főoldal']]) {
      const pb = await p4.context().newPage(); await pb.goto(BASE + path); await pb.waitForSelector('[data-testid=bell]');
      await pb.evaluate(() => window.scrollTo(0, 0)); await pb.click('[data-testid=bell]'); await pb.waitForSelector('[role=dialog][aria-label="Értesítések"] a.card', { timeout: 8000 }).catch(() => null);
      const okBell = await pb.evaluate(() => { const bg = document.querySelector('.sheet-bg').getBoundingClientRect(); const sh = document.querySelector('.sheet'); const r = sh.getBoundingClientRect(); let ok = bg.height >= innerHeight - 1 && r.height > 120 && r.bottom <= innerHeight + 1;
        for (let y = Math.max(r.top, 0) + 12; y < innerHeight - 4; y += 24) for (const x of [30, innerWidth / 2, innerWidth - 30]) if (!sh.contains(document.elementFromPoint(x, y))) ok = false; return ok; });
      check(`Értesítések (${nm}): a lap teljesen látszik, az oldal tartalma nem csúszik rá`, okBell); await pb.screenshot({ path: `${SHOTS}/129-ertesitesek-${nm}.png` }); await pb.close();
    }
    await p4.check('[data-testid=qa-f-confirmed]');
    await p4.locator('[data-testid=qa-submit]').dispatchEvent('click');
    await p4.waitForSelector('[data-testid=qa-report]', { timeout: 10000 }).catch(() => null);
    await p4.waitForTimeout(300);
    { const bb = await p4.locator('[data-testid=qa-sent]').boundingBox().catch(() => null); check('beküldés után a „✓ Beküldve, megkaptuk” a képernyőn látszik', !!bb && bb.y >= 40 && bb.y + bb.height < 640, JSON.stringify(bb)); }
    const score = ((await p4.textContent('[data-testid=qa-report-score]').catch(() => '')) ?? '');
    check('értékelés beküldve; QA-pont = a 7 pont átlaga × 10 (51/7×10 → 73)', score.startsWith('73') && (await one(`SELECT status FROM qa_assignments WHERE id = $1`, [asg])).status === 'submitted', score);
    const again = await p4.evaluate(async (id) => (await fetch('/api/qa/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reveal' }) })).status, asg);
    check('beküldés után a kulcs már nem kérhető le újra', again === 409, String(again));

    // admin: játék adatlap összegzés + átnézés
    await page.goto(BASE + '/jatekok/' + ownGame);
    await page.waitForSelector('[data-testid=game-qa]', { timeout: 15000 }).catch(() => null);
    check('játék adatlap: „Játékteszt (emberi)” – medián QA-pont, dimenziók, a vélemény külön linkkel', ((await page.textContent('[data-testid=game-qa-median]').catch(() => '')) ?? '').startsWith('73')
      && (await page.locator('[data-testid=game-qa-dim]').count()) === 7 && await page.isVisible('[data-testid=game-qa-report]'));
    await page.locator('[data-testid=game-qa]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/72-jatek-qa.png` });
    await page.goto(BASE + '/teszteles/' + asg);
    await page.locator('[data-testid=qa-review-ok]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=qa-status]:has-text("Átnézve")', { timeout: 10000 }).catch(() => null);
    check('Admin/Csapattag átnézi: állapot „Átnézve”, újrateszt kiosztható', await page.isVisible('[data-testid=qa-status]:has-text("Átnézve")') && await page.isVisible('[data-testid=qa-again]'));
    // teszt nélküli döntési szakasz: csak figyelmeztetés
    const other = (await one(`SELECT id FROM games WHERE id <> $1 AND merged_into IS NULL AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM qa_reports r WHERE r.game_id = games.id) LIMIT 1`, [ownGame])).id;
    const st = await page.evaluate(async (id) => (await (await fetch(`/api/games/${id}/stage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage: 'szerzodeses_targyalas', ball: '', nextStep: '' }) })).json()), other);
    await page.goto(BASE + '/jatekok/' + other);
    await page.waitForSelector('[data-testid=game-qa]', { timeout: 15000 }).catch(() => null);
    check('teszt nélkül szerződéses szakasz: elmentve, de figyelmeztet (nem tilt)', st.ok === true && /nincs emberi játékteszt/.test(st.warning ?? '') && await page.isVisible('[data-testid=game-qa-warning]'), JSON.stringify(st).slice(0, 120));

    // 23. Slack (D2) – próbaüzem; valódi Slack-hívás nincs (token nélkül)
    await page.goto(BASE + '/beallitasok?f=projektek');   // UI 8. szakasz: a Beállítások fülekre bontva
    check('Beállítások (Admin): „Slack (játéktesztelés)” link', await page.isVisible('[data-testid=slack-link]'));
    await page.goto(BASE + '/beallitasok/slack');
    await page.waitForSelector('[data-testid=slack-admin]', { timeout: 10000 }).catch(() => null);
    check('Slack-oldal: próbaüzem, a titkokat nem mutatja, csak hogy hiányoznak', ((await page.textContent('[data-testid=slack-mode]').catch(() => '')) ?? '').includes('Próbaüzem')
      && await page.isVisible('[data-testid=slack-token]:has-text("hiányzik")'));
    await page.fill('[data-testid=slack-channel]', 'G0E2ETEST');
    await page.locator('[data-testid=slack-channel-save]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=slack-check]:not([disabled])', { timeout: 10000 }).catch(() => null);
    await page.locator('[data-testid=slack-check]').dispatchEvent('click');
    await page.waitForSelector('[data-testid=slack-msg]:has-text("SLACK_BOT_TOKEN")', { timeout: 10000 }).catch(() => null);
    check('csatorna mentve; ellenőrzés token nélkül: érthető hiba; éles küldés nem kapcsolható be', (await one(`SELECT value->>'channelId' AS c FROM app_settings WHERE key = 'slack'`))?.c === 'G0E2ETEST'
      && await page.isVisible('[data-testid=slack-msg]:has-text("SLACK_BOT_TOKEN")') && await page.isDisabled('[data-testid=slack-live-on]'));
    check('mobilon nincs vízszintes túlcsordulás (Slack-beállítás)', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await shot('73-slack-beallitas');
    const liveTry = await page.evaluate(async () => (await fetch('/api/settings/slack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'live', live: true }) })).status);
    check('éles küldés ellenőrzés nélkül API-n sem kapcsolható be', liveTry === 409, String(liveTry));
    {
      const s1 = await p4.evaluate(async () => (await fetch('/api/settings/slack')).status);
      const r1 = await p4.request.get(BASE + '/beallitasok/slack', { maxRedirects: 0 });
      const t1 = await r1.text();
      check('Tesztelő: a Slack-beállítás nem érhető el (oldal és API)', s1 === 403 && !/slack-admin|Csatorna-azonosító|G0E2ETEST/.test(t1), `${s1} ${r1.status()}`);
    }
    // kulcs nélküli feladat: a kiosztás magától küldi – pontosan egy főüzenet; próbaüzemben nem megy ki
    const slackTask = await page.evaluate(async ([g, t]) => (await (await fetch('/api/qa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: g, testerId: t, build: '1.0', force: true }) })).json()), [other, teoId]);
    await page.goto(BASE + '/teszteles/' + slackTask.id);
    // Dani 2026-12-23: a kiosztás azonnal küldi (itt próbaüzem: a csatornába semmi nem megy ki)
    check('kiosztás → azonnal Slackre (próbaüzemben csak előnézet), kulcs nélkül jelzi', slackTask.instant?.slack === 'probauzem' && slackTask.instant?.key === 'nincs', JSON.stringify(slackTask));
    await page.waitForSelector('[data-testid=qa-slack-item]', { timeout: 10000 }).catch(() => null);
    const dup = await page.evaluate(async (id) => (await (await fetch('/api/qa/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'slack_post' }) })).json()), slackTask.id);
    check('kiosztáskor egy főüzenet készül; ismételt kérés nem tesz újat', await page.isVisible('[data-testid=qa-slack-item]:has-text("Főüzenet")') && dup.queued === false
      && Number((await one(`SELECT count(*)::int AS n FROM slack_outbox WHERE assignment_id = $1 AND kind = 'qa_main'`, [slackTask.id])).n) === 1, JSON.stringify(dup));
    await page.locator('[data-testid=qa-slack]').scrollIntoViewIfNeeded().catch(() => null);
    await page.screenshot({ path: `${SHOTS}/74-teszteles-slack.png` });
    {
      // lejárt teszt: a Ma oldal sora a listára visz; a határidő a feladatnál módosítható
      await db.query(`UPDATE qa_assignments SET due_on = '2026-01-05' WHERE id = $1`, [slackTask.id]);
      const pl = await page.context().newPage(); await pl.goto(BASE + '/teszteles?lejart=1'); await pl.waitForSelector('[data-testid=qa-late]', { timeout: 10000 }).catch(() => null);
      const lateN = Number((await one(`SELECT count(*)::int AS n FROM qa_assignments WHERE status IN ('assigned', 'in_progress') AND due_on < (now() AT TIME ZONE 'Europe/Budapest')::date`)).n);
      check('Lejárt tesztek listája: annyi, amennyit a Ma oldal ír', lateN > 0 && (await pl.locator('[data-testid=qa-item]').count()) === lateN && !(await pl.isVisible('[data-testid=qa-suggestions]')), String(lateN));
      await pl.goto(BASE + '/teszteles/' + slackTask.id); await pl.waitForSelector('[data-testid=qa-due-input]');
      const nd = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
      await pl.fill('[data-testid=qa-due-input]', nd); await pl.click('[data-testid=qa-due-save]'); await pl.waitForSelector('[data-testid=qa-msg]:has-text("Új határidő")', { timeout: 10000 }).catch(() => null);
      check('Határidő módosítása a feladatnál', (await one(`SELECT due_on::text AS d FROM qa_assignments WHERE id = $1`, [slackTask.id])).d === nd);
      check('mobilon nincs vízszintes túlcsordulás (tesztfeladat, menedzser)', await pl.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await pl.close();
    }
    // 8.1/4 (Dani 2026-12-22): a tesztelő Slack-válaszai bekerülnek az űrlapba; ő ellenőrzi és küldi be
    await db.query(`INSERT INTO qa_thread_notes (assignment_id, slack_user, user_id, is_tester, text, ts) VALUES ($1, 'U0E2ETEO', $2, true, $3, '1.1')`,
      [slackTask.id, teoId, '1. 8\n2. 7\n3. 6\n4. 7\n5. 9\n6. 5\n8. Jó a mozgás és a hangok.\n10. nincs\n12. Ígéretes játék, de kevés a tartalom.\n14. 40 perc']);
    await page.reload();
    check('Slack-válaszok: a menedzser látja, hol tart (6/7 pont, mi hiányzik)', await page.isVisible('[data-testid=qa-thread-progress]:has-text("6/7 pont")') && await page.isVisible('[data-testid=qa-thread-progress]:has-text("Kereskedelmi")'));
    await p4.goto(BASE + '/teszteles/' + slackTask.id);
    await p4.waitForSelector('[data-testid=qa-thread-filled]', { timeout: 10000 }).catch(() => null);
    check('Slack-válaszok: a tesztelő űrlapja kitöltve, idézettel; a hiányzó kiírva; megerősítés üres', await p4.inputValue('[data-testid=qa-f-s_gameplay]') === '8' && await p4.inputValue('[data-testid=qa-f-playtime]') === '40'
      && await p4.isVisible('[data-testid=qa-q-s_gameplay]:has-text("1. 8")') && await p4.isVisible('[data-testid=qa-thread-filled]:has-text("Kereskedelmi")')
      && await p4.isVisible('[data-testid=qa-live-score]:has-text("1 pont hiányzik")') && !(await p4.isChecked('[data-testid=qa-f-confirmed]')));
    await p4.selectOption('[data-testid=qa-f-s_commercial]', '7');
    await p4.selectOption('[data-testid=qa-f-s_gameplay]', '9');
    check('Slack-válaszok: javítás után a QA-pont azonnal újraszámolva (71/100)', await p4.isVisible('[data-testid=qa-live-score]:has-text("71/100")'), (await p4.textContent('[data-testid=qa-live-score]').catch(() => '')) ?? '');
    check('Slack-válaszok: nincs vízszintes kilógás', await p4.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await p4.locator('[data-testid=qa-form]').scrollIntoViewIfNeeded().catch(() => null);
    await p4.screenshot({ path: `${SHOTS}/74b-teszteles-slack-valasz.png`, fullPage: true });
    {
      const ev = await page.request.post(BASE + '/api/slack/events', { data: { type: 'url_verification', challenge: 'abc' } });
      const it = await page.request.post(BASE + '/api/slack/interactions', { form: { payload: '{}' } });
      check('Slack-végpontok aláírás nélkül nem fogadnak el semmit', [401, 503].includes(ev.status()) && [401, 503].includes(it.status()), `${ev.status()} ${it.status()}`);
    }

    // QA 2. rész: „Tesztelésre javasolt” + egy kattintásos kiosztás, tesztelő-profil / automatikus kiosztás (alapból KI),
    // csatolmány (kép + link), a tesztek Claude-összefoglalója és a fejlesztői visszajelzés állapota
    {
      await page.goto(BASE + '/jatekok?s=minden');
      await page.waitForSelector('[data-testid=game-card]', { timeout: 15000 }).catch(() => null);
      const cardIds = [...new Set((await page.locator('[data-testid=game-card] a[href^="/jatekok/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href'))))
        .map((h) => (h ?? '').split('/')[2]).filter((x) => /^[0-9a-f-]{36}$/.test(x ?? '')))];
      const free = [];
      for (const id of cardIds) {
        if (id === ownGame || id === other) continue;
        if (await one(`SELECT 1 FROM qa_assignments WHERE game_id = $1 UNION ALL SELECT 1 FROM qa_suggestions WHERE game_id = $1`, [id])) continue;
        free.push(id); if (free.length === 2) break;
      }
      const [g3, g4] = free;
      check('QA javaslat: van két tesztfeladat nélküli játékkártya a próbához', !!g3 && !!g4, String(free.length));
      await db.query(`INSERT INTO qa_suggestions (game_id, access, build_url) VALUES ($1, 'link', 'https://store.steampowered.com/app/2/'), ($2, 'kulcs', '')`, [g3, g4]);
      await page.goto(BASE + '/jatekok?s=minden');
      await page.waitForSelector('[data-testid=game-card]', { timeout: 15000 }).catch(() => null);
      check('Játékok fül: a kártyán „🧪 Tesztelésre javasolt” jelzés', (await page.locator('[data-testid=game-card-qa-sugg]').count()) >= 1);

      await page.goto(BASE + '/teszteles');
      await page.waitForSelector('[data-testid=qa-suggestions]', { timeout: 15000 }).catch(() => null);
      check('Tesztelés: „Tesztelésre javasolt (2)” – a hozzáférés módja (link / kulcs) látszik, a nyers kulcs nem',
        (await page.locator('[data-testid=qa-sugg]').count()) === 2 && await page.isVisible('[data-testid=qa-sugg-access]:has-text("Build-link")') && await page.isVisible('[data-testid=qa-sugg-access]:has-text("Kulcs a levélben")'));
      check('Tesztelők panel: az automatikus kiosztás alapból KI', await page.isVisible('[data-testid=qa-testers]') && !(await page.isChecked('[data-testid=qa-auto-toggle]'))
        && (await one(`SELECT value->>'enabled' AS e FROM app_settings WHERE key = 'qa.auto_assign'`))?.e === 'false');
      const waitCard = page.locator('[data-testid=qa-sugg]', { has: page.locator('[data-testid=qa-sugg-why]') }).first();
      const waitText = (await waitCard.textContent().catch(() => '')) ?? '';
      check('Tesztelés: ha senki nem kapta meg, a kártya leírja, miért és mit tehetsz (nincs „Nincs szabad tesztelő”)', waitText.includes('Még senki nem kapta meg') && waitText.includes('Miért?') && waitText.includes('Mit tehetsz?')
        && !waitText.includes('magától megkapja') && !(await page.textContent('body')).includes('Nincs szabad tesztelő'), waitText.slice(0, 200));
      await shot('75-teszteles-javasolt');
      // a sor (Dani 2026-12-28): sorszám, átrendezés, alapsorrend, és hogy mi nem megy ki magától
      const order = () => page.locator('[data-testid=qa-sugg]').evaluateAll((els) => els.map((e) => e.querySelector('b').textContent.trim()));
      const o1 = await order(), nm = (x) => x.replace(/^\d+\.\s*/, '');
      await page.locator('[data-testid=qa-sugg-up]').first().click(); await page.waitForSelector('[data-testid=qa-queue-reset]', { timeout: 10000 }).catch(() => null);
      const o2 = await order();
      check('Tesztek sora: sorszámozva, egy koppintással átrendezhető', o1.length === 2 && o1[0].startsWith('1.') && nm(o2[0]) === nm(o1[1]) && nm(o2[1]) === nm(o1[0]) && o2[0].startsWith('1.'), JSON.stringify([o1, o2]));
      await shot('140-tesztsor');
      await page.click('[data-testid=qa-queue-reset]'); await page.waitForSelector('[data-testid=qa-queue-reset]', { state: 'detached', timeout: 10000 }).catch(() => null);
      check('Tesztek sora: vissza az alapsorrendre; hozzáférés nélkül kiírja, mi hiányzik', JSON.stringify(await order()) === JSON.stringify(o1) && (await page.locator('[data-testid=qa-sugg-hold-why]').count()) === 2);
      {
        const rw = await page.request.post(BASE + '/api/qa', { data: { gameId: g4, testerId: teoId } });
        check('Kiosztás hozzáférés nélkül: előbb figyelmeztet, feladat még nem készül', (await rw.json()).warnings?.length > 0 && !(await one(`SELECT 1 FROM qa_assignments WHERE game_id = $1`, [g4])));
      }
      // szűrő platformra, Publisher Score-ra és tesztpontra + videó a javasoltaknál (Dani 2026-12-28)
      const vis = async () => (await page.locator('[data-testid=qa-sugg]').count()) + (await page.locator('[data-testid=qa-item]').count());
      const settled = (t) => page.waitForFunction((x) => { const u = new URL(location.href).searchParams; return Object.entries(x).every(([k, v]) => (u.get(k) ?? '') === v); }, t, { timeout: 10000 }).catch(() => null).then(() => page.waitForLoadState('networkidle')).then(() => page.waitForTimeout(400));
      const allN = await vis();
      check('Tesztelésre javasolt: minden kártyán videó / kép, vagy kiírja, hogy nincs videó', await page.locator('[data-testid=qa-sugg]').evaluateAll((els) => els.length > 0 && els.every((e) => e.querySelector('[data-testid=thread-video], [data-testid=no-video]'))));
      let okPlat = true, sumMin = 0;
      for (const [k, l] of [['quest', 'Quest'], ['pcvr', 'PC VR'], ['pc', 'PC'], ['egyeb', '']]) {
        await page.selectOption('[data-testid=qa-f-plat]', k); await settled({ plat: k });
        const n = await vis(); sumMin += n;
        const tags = await page.locator('[data-testid=qa-tag-plat]').allTextContents();
        if (tags.length !== n || (l && tags.some((t) => !t.includes(l))) || !(await page.locator('[data-testid=qa-f-count]').textContent()).includes(n ? `${allN} közül ${n} látszik` : 'nincs találat')) okPlat = false;
      }
      check('Platform-szűrő: csak a választott platform látszik, a darabszám egyezik, és semmi nem vész el', okPlat && sumMin >= allN, `${sumMin} / ${allN}`);
      await page.click('[data-testid=qa-f-clear]'); await settled({ plat: '' });
      for (const [key, tid, name] of [['ps', 'qa-tag-ps', 'Publisher Score'], ['tp', 'qa-item-score', 'Tesztpont']]) {
        let sum = 0, ok = true;
        for (const [k, lo, hi] of [['magas', 80, 100], ['kozepes', 60, 79], ['alacsony', 0, 59], ['nincs', -1, -1]]) {
          await page.selectOption(`[data-testid=qa-f-${key}]`, k); await settled({ [key]: k });
          const n = await vis(); sum += n;
          const nums = (await page.locator(`[data-testid=${tid}]`).allTextContents()).map((t) => Number(/(\d+)\/100/.exec(t)?.[1] ?? -1)).filter((x) => x >= 0);
          if (k === 'nincs' ? nums.length : nums.length !== n || nums.some((x) => x < lo || x > hi)) ok = false;
        }
        check(`${name}-szűrő: a sávok pontosan felosztják a listát`, ok && sum === allN, `${sum} / ${allN}`);
        await page.click('[data-testid=qa-f-clear]'); await settled({ [key]: '' });
      }
      check('Szűrő törlése: újra minden látszik', await vis() === allN);
      const s3 = page.locator('[data-testid=qa-sugg]', { hasText: (await one(`SELECT name FROM games WHERE id = $1`, [g3])).name }).first();
      if (await s3.locator(`[data-testid=qa-sugg-tester] option[value="${teoId}"]`).count()) await s3.locator('[data-testid=qa-sugg-tester]').selectOption(teoId);
      await s3.locator('[data-testid=qa-sugg-assign]').dispatchEvent('click');
      await page.waitForSelector('[data-testid=qa-sugg-msg]:has-text("kiosztva")', { timeout: 10000 }).catch(() => null);
      const sRow = await one(`SELECT status, assignment_id FROM qa_suggestions WHERE game_id = $1`, [g3]);
      const newAsg = sRow?.assignment_id ? await one(`SELECT tester_id, status FROM qa_assignments WHERE id = $1`, [sRow.assignment_id]) : null;
      check('„Kiosztás” egy kattintással: tesztfeladat létrejött, a javaslat „kiosztva”, a tesztelő értesítést kap', sRow?.status === 'kiosztva' && newAsg?.tester_id === teoId && newAsg?.status === 'assigned'
        && !!(await one(`SELECT 1 FROM notifications WHERE user_id = $1 AND url LIKE $2`, [teoId, '%' + sRow.assignment_id + '%'])), JSON.stringify(sRow));
      await page.waitForFunction(() => document.querySelectorAll('[data-testid=qa-sugg]').length === 1, null, { timeout: 10000 }).catch(() => null);
      const s4 = page.locator('[data-testid=qa-sugg]', { hasText: (await one(`SELECT name FROM games WHERE id = $1`, [g4])).name }).first();
      await s4.locator('[data-testid=qa-sugg-dismiss]').dispatchEvent('click');
      await page.waitForSelector('[data-testid=qa-sugg-msg]:has-text("kivéve a sorból")', { timeout: 10000 }).catch(() => null);
      check('„Kivétel a sorból”: a javaslat eltűnik (állapot: elvetve)', (await one(`SELECT status FROM qa_suggestions WHERE game_id = $1`, [g4]))?.status === 'elvetve');

      // tesztelő-profil mentése + automatikus kiosztás be / ki (csak Admin)
      const teoRow = page.locator('[data-testid=qa-tester]', { hasText: 'Teo' }).first();
      await teoRow.locator('summary').click();
      await teoRow.locator('[data-testid=qa-dev-quest3]').check();
      await teoRow.locator('[data-testid=qa-genres]').fill('akció, puzzle');
      await teoRow.locator('[data-testid=qa-tester-save]').dispatchEvent('click');
      await page.waitForSelector('[data-testid=qa-testers-msg]:has-text("profil mentve")', { timeout: 10000 }).catch(() => null);
      const prof = await one(`SELECT devices, genres, available FROM qa_tester_profiles WHERE user_id = $1`, [teoId]);
      check('tesztelő-profil mentve (eszköz, műfaj, ráér)', prof?.devices?.includes('quest3') && prof?.genres?.includes('puzzle') && prof?.available === true, JSON.stringify(prof));
      await page.locator('[data-testid=qa-auto-toggle]').click();
      await page.waitForSelector('[data-testid=qa-testers-msg]:has-text("bekapcsolva")', { timeout: 10000 }).catch(() => null);
      const autoOnNow = (await one(`SELECT value->>'enabled' AS e FROM app_settings WHERE key = 'qa.auto_assign'`))?.e;
      await page.locator('[data-testid=qa-auto-toggle]').click();
      await page.waitForSelector('[data-testid=qa-testers-msg]:has-text("kikapcsolva")', { timeout: 10000 }).catch(() => null);
      { const sq = await page.context().newPage(); await sq.goto(BASE + "/beallitasok?f=projektek");
        check('Beállítások → Projektek: automatikus kiosztás jelzése (KI)', (await sq.getAttribute('[data-testid=set-qa-auto-link] .status', 'data-status').catch(() => null)) === 'ki');
        await sq.close(); }
      check('automatikus kiosztás: Admin be- és kikapcsolja (megerősítéssel)', autoOnNow === 'true' && (await one(`SELECT value->>'enabled' AS e FROM app_settings WHERE key = 'qa.auto_assign'`))?.e === 'false');
      const tAuto = await p4.evaluate(async () => (await fetch('/api/settings/qa-auto', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) })).status);
      check('Tesztelő: az automatikus kiosztást nem kapcsolhatja be', tAuto === 403, String(tAuto));

      // automatikus kulcskiadás 12 órával (migráció 106; Dani 2026-12-22: „Igen mehet”): Slack-azonosító a profilban, javaslat, „Ne add ki”, Ma-sáv
      check('Tesztelés: Slack-állapot a tesztelőknél + „Tesztkulcs automatikus kiadása” (alapból BE, napi 10)', await page.isVisible('[data-testid=qa-slack-note]')
        && await page.isVisible('[data-testid=qa-key-release]') && await page.isChecked('[data-testid=qa-auto-key-toggle]')
        && (await page.inputValue('[data-testid=qa-auto-key-max]')) === '10');
      { const tr = page.locator('[data-testid=qa-tester]', { hasText: 'Teo' }).first();
        if (!(await tr.locator('[data-testid=qa-slack-id]').isVisible())) await tr.locator('summary').click();
        await tr.locator('[data-testid=qa-slack-id]').fill('u0e2eteo1');
        await tr.locator('[data-testid=qa-tester-save]').dispatchEvent('click');
        let sid = null;
        for (let i = 0; i < 20 && !sid; i++) { await page.waitForTimeout(300); sid = (await one(`SELECT slack_user_id FROM users WHERE id = $1`, [teoId]))?.slack_user_id; }
        check('tesztelő-profil: Slack-azonosító mentve (nagybetűsítve), admin állítja', sid === 'U0E2ETEO1', String(sid)); }
      await one(`INSERT INTO qa_key_proposals (assignment_id, due_at) VALUES ($1, now() + interval '12 hours') RETURNING id`, [sRow.assignment_id]);
      await page.goto(BASE + '/ma');
      check('Ma: „🔑 Tesztkulcs magától (1)” sáv', /Tesztkulcs magától \(1\)/.test((await page.textContent('[data-testid=ma-key-proposals]').catch(() => '')) ?? ''));
      await page.goto(BASE + '/teszteles#kulcskiadas');
      await page.waitForSelector('[data-testid=qa-key-proposal]', { timeout: 10000 }).catch(() => null);
      check('Tesztelés: a javaslat visszaszámlálással, „Kiadás most” / „Ne add ki”', /még 1[12] ó/.test((await page.textContent('[data-testid=qa-key-left]').catch(() => '')) ?? '')
        && await page.isVisible('[data-testid=qa-key-release-now]') && await page.isVisible('[data-testid=qa-key-stop]'));
      await page.locator('[data-testid=qa-key-release]').screenshot({ path: `${SHOTS}/119-kulcskiadas-12-ora.png` }).catch(() => null);
      const tKp = await p4.evaluate(async (id) => (await fetch('/api/qa/key-proposals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stop', assignmentId: id }) })).status, sRow.assignment_id);
      const tKs = await p4.evaluate(async () => (await fetch('/api/settings/qa-auto-key', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) })).status);
      check('Tesztelő: a javaslatot nem állíthatja le, a beállítást nem változtathatja', tKp === 403 && tKs === 403, `${tKp}/${tKs}`);
      await page.locator('[data-testid=qa-key-stop]').click();
      await page.waitForSelector('[data-testid=qa-key-msg]:has-text("leállítva")', { timeout: 10000 }).catch(() => null);
      const kpAfter = await one(`SELECT p.status, a.auto_key_blocked FROM qa_key_proposals p JOIN qa_assignments a ON a.id = p.assignment_id WHERE p.assignment_id = $1`, [sRow.assignment_id]);
      check('„Ne add ki” → leállítva, ehhez a feladathoz többé nem javasol', kpAfter?.status === 'leallitva' && kpAfter?.auto_key_blocked === true, JSON.stringify(kpAfter));
      // a levélben kapott kulcs magától a kulcstárba (migráció 109; Dani 2026-12-22: „1. Ok”) – kapcsoló
      check('Tesztelés: „A levélben kapott kulcs magától a kulcstárba” alapból BE', await page.isChecked('[data-testid=qa-key-import-toggle]'));
      await page.locator('[data-testid=qa-key-import]').screenshot({ path: `${SHOTS}/121-kulcs-levelbol.png` }).catch(() => null);
      await page.locator('[data-testid=qa-key-import-toggle]').click();
      await page.waitForSelector('[data-testid=qa-key-import-msg]:has-text("Mentve")', { timeout: 10000 }).catch(() => null);
      const kiOff = (await one(`SELECT value->>'enabled' AS e FROM app_settings WHERE key = 'qa.key_import'`))?.e;
      const kiT = await p4.evaluate(async () => (await fetch('/api/settings/qa-key-import', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) })).status);
      const kiN = await fetch(BASE + '/api/settings/qa-key-import');
      check('kulcs a levelekből: Admin kikapcsolja; Tesztelő nem állíthatja (403), belépés nélkül 401', kiOff === 'false' && kiT === 403 && kiN.status === 401, `${kiOff}/${kiT}/${kiN.status}`);
      const kNo = await fetch(BASE + '/api/qa/key-proposals');
      check('kulcs-javaslatok API belépés nélkül: 401', kNo.status === 401, String(kNo.status));

      // tesztelő: „Ráérek új tesztre” + csatolmány a saját nyitott feladatához
      await p4.goto(BASE + '/teszteles');
      await p4.waitForSelector('[data-testid=qa-my-avail]', { timeout: 10000 }).catch(() => null);
      check('Tesztelő: „Ráérek új tesztre” kapcsoló a saját oldalán', await p4.isVisible('[data-testid=qa-my-avail-toggle]') && await p4.isChecked('[data-testid=qa-my-avail-toggle]'));
      await p4.goto(BASE + '/teszteles/' + sRow.assignment_id);
      await p4.waitForSelector('[data-testid=qa-files]', { timeout: 10000 }).catch(() => null);
      await p4.fill('[data-testid=qa-link-url]', 'https://www.youtube.com/watch?v=e2eQaTest1');
      await p4.fill('[data-testid=qa-link-note]', 'pálya 2, beakadás');
      await p4.locator('[data-testid=qa-link-save]').dispatchEvent('click');
      await p4.waitForSelector('[data-testid=qa-file-link]', { timeout: 10000 }).catch(() => null);
      const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
      await p4.setInputFiles('[data-testid=qa-file-input]', { name: 'kep1.png', mimeType: 'image/png', buffer: PNG });
      await p4.waitForSelector('[data-testid=qa-file-img]', { timeout: 10000 }).catch(() => null);
      check('Tesztelő: videó-link és képernyőkép csatolva a nyitott feladathoz', await p4.isVisible('[data-testid=qa-file-link]:has-text("e2eQaTest1")') && await p4.isVisible('[data-testid=qa-file-img]')
        && Number((await one(`SELECT count(*)::int AS n FROM qa_files WHERE assignment_id = $1`, [sRow.assignment_id])).n) === 2);
      check('mobilon nincs vízszintes túlcsordulás (csatolmány)', await p4.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await p4.locator('[data-testid=qa-files]').scrollIntoViewIfNeeded().catch(() => null);
      await p4.screenshot({ path: `${SHOTS}/76-teszteles-csatolmany.png` });
      const badUp = await p4.evaluate(async (id) => (await fetch(`/api/qa/${id}/files`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'kep', name: 'x.png', data: btoa('nem kép') }) })).status, sRow.assignment_id);
      check('nem kép tartalmú „képet” az app elutasít', [400, 409].includes(badUp) && Number((await one(`SELECT count(*)::int AS n FROM qa_files WHERE assignment_id = $1`, [sRow.assignment_id])).n) === 2, String(badUp));

      // a tesztek Claude-összefoglalója (a jelenlegi tesztkörről) + visszajelzés-állapot a feladat és a játék oldalán
      const reps = (await db.query(`SELECT r.id FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id WHERE r.game_id = $1 AND a.status IN ('submitted', 'reviewed')`, [ownGame])).rows.map((x) => x.id);
      await db.query(`INSERT INTO qa_summaries (game_id, report_ids, summary, findings, contradictions) VALUES ($1, $2::uuid[], 'A tesztelő szerint az irányítás gyors, a játék ígéretes, de rövid.', $3::jsonb, '[]'::jsonb)`,
        [ownGame, reps, JSON.stringify([{ text: 'Az irányítás jól működik.', quote: 'Gyors, jó irányítás.', reportId: reps[0] }])]);
      const fbThread = (await one(`SELECT id FROM mail_threads WHERE game_id = $1 ORDER BY last_message_at DESC NULLS LAST LIMIT 1`, [ownGame])) ?? (await one(`SELECT id FROM mail_threads ORDER BY last_message_at DESC NULLS LAST LIMIT 1`));
      await db.query(`INSERT INTO qa_feedback (game_id, thread_id, round_key, verdict, blocks) VALUES ($1, $2, $3, 'folytatjuk', '{}')`, [ownGame, fbThread.id, [...reps].sort().join(',')]);
      await page.goto(BASE + '/teszteles/' + asg);
      await page.waitForSelector('[data-testid=qa-summary]', { timeout: 10000 }).catch(() => null);
      check('feladat oldala: „A tesztek összefoglalója” (Claude) idézett megállapítással + visszajelzés-állapot', ((await page.textContent('[data-testid=qa-summary-text]').catch(() => '')) ?? '').includes('ígéretes')
        && await page.isVisible('[data-testid=qa-summary-finding]:has-text("Gyors, jó irányítás.")') && !(await page.isVisible('[data-testid=qa-summary-old]')) && await page.isVisible('[data-testid=qa-feedback]'));
      await page.locator('[data-testid=qa-summary]').scrollIntoViewIfNeeded().catch(() => null);
      await page.screenshot({ path: `${SHOTS}/77-teszteles-osszefoglalo.png` });
      await page.goto(BASE + '/jatekok/' + ownGame);
      await page.waitForSelector('[data-testid=qa-summary]', { timeout: 10000 }).catch(() => null);
      check('játék adatlap: a tesztek összefoglalója és a visszajelzés-állapot itt is (Admin)', await page.isVisible('[data-testid=qa-summary]') && await page.isVisible('[data-testid=qa-feedback]'));
      const leakSum = await (await p4.request.get(BASE + '/teszteles/' + asg, { maxRedirects: 0 })).text();
      check('Tesztelő: az összefoglalót és a fejlesztői visszajelzést nem látja', !/qa-summary|qa-feedback|ígéretes, de rövid/.test(leakSum));
    }
    // Dani 2026-12-28: a Tesztelő is kaphat sima feladatot – a Tesztelés oldalán látja, a levél tartalma nélkül
    {
      const teo = (await one(`SELECT id FROM users WHERE email = 'teo@example.com'`)).id;
      const lt = await one(`INSERT INTO todos (title, reason, source, source_ref) SELECT 'E2E tesztelőnek: kapott kód kipróbálása', 'TITKOS levélrészlet az árról', 'level', id::text FROM mail_threads LIMIT 1 RETURNING id`);
      await page.goto(BASE + '/feladatok?n=kiosztas');
      const c = page.locator('[data-testid=task]:has-text("E2E tesztelőnek")');
      check('kiosztás: a tesztelő is választható, szereppel jelölve', (await c.locator(`[data-testid=task-target] option[value="${teo}"]`).textContent()) === 'Teo Tesztelő (Tesztelő)');
      await c.locator('[data-testid=task-target]').selectOption(teo);
      check('kiosztás tesztelőnek: kiírja, hogy a levelet nem látja', ((await c.locator('[data-testid=tester-hint]').textContent()) ?? '').includes('a levelet nem'));
      await c.locator('[data-testid=task-tester-note]').fill('Indítsd el, és írd meg, működik-e.');
      check('kiosztás tesztelőnek: nincs vízszintes túlcsordulás', await noOverflow());
      await page.screenshot({ path: `${SHOTS}/98a-feladat-tesztelonek.png` });
      await c.locator('[data-testid=task-assign]').click();
      await page.waitForSelector('[data-testid=tasks-msg]:has-text("Kiosztva: Teo")');
      await p4.goto(BASE + '/teszteles'); await p4.waitForSelector('[data-testid=tester-task]');
      const html = await (await p4.request.get(BASE + '/teszteles')).text();
      const tt = p4.locator('[data-testid=tester-task]:has-text("E2E tesztelőnek")');
      check('Tesztelő: „Feladataim” – a cím és az üzenet látszik, a levél tartalma sehol', ((await tt.textContent()) ?? '').includes('Indítsd el, és írd meg') && !html.includes('TITKOS levélrészlet') && !html.includes('/levelek/'));
      check('Tesztelő: a feladatról értesítést kapott', !!(await one(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Új feladatod van'`, [teo])));
      check('Tesztelő: a Feladatok oldal továbbra is zárva', !(await (await p4.request.get(BASE + '/feladatok')).text()).includes('TITKOS') && (await p4.request.get(BASE + `/api/tasks/${lt.id}`)).status() === 403);
      await tt.locator('[data-testid=tester-task-stuck]').click();
      check('Tesztelő: „Elakadtam” ok nélkül nem küldhető', await tt.locator('[data-testid=tester-task-send]').isDisabled());
      await tt.locator('[data-testid=tester-task-text]').fill('A kódot nem fogadja el a bolt.');
      check('mobilon nincs vízszintes túlcsordulás (tesztelő feladatai)', await p4.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await p4.screenshot({ path: `${SHOTS}/98b-tesztelo-feladatai.png` });
      await tt.locator('[data-testid=tester-task-send]').click(); await p4.waitForSelector('[data-testid=tester-task-is-stuck]');
      check('Tesztelő: az elakadás visszaigazolva a képernyőn', await p4.isVisible('[data-testid=send-result]'));
      await page.goto(BASE + '/feladatok?n=ember');
      check('Emberre vár: a tesztelő elakadása az okkal látszik', ((await page.textContent('[data-testid=task]:has-text("E2E tesztelőnek") [data-testid=task-stuck]')) ?? '').includes('nem fogadja el a bolt'));
      await tt.locator('[data-testid=tester-task-done]').click(); await tt.locator('[data-testid=tester-task-send]').click();
      await p4.waitForSelector('[data-testid=tester-tasks-done]');
      check('Tesztelő: „Kész” → a feladat lezárva, a kiosztó értesítést kap', (await one(`SELECT status FROM todos WHERE id = $1`, [lt.id])).status === 'kesz' && !!(await one(`SELECT 1 FROM notifications WHERE title = 'Teo Tesztelő kész a feladattal'`)));
    }
    await ctx4.close();
  }

  // 23) Kétlépcsős belépés (TOTP): bekapcsolás, belépés kóddal, admin: kötelezővé tétel, kikapcsolás tartalékkóddal
  {
    const { createHmac } = await import('node:crypto');
    const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const b32dec = (s) => { let bits = 0, v = 0; const out = []; for (const ch of s.toUpperCase().replace(/[\s=-]/g, '')) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
    const totp = (secret, step) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = createHmac('sha1', b32dec(secret)).update(m).digest(); const o = h[19] & 15;
      return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0'); };
    const stepNow = () => Math.floor(Date.now() / 30000);
    const ctxM = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const pm = await ctxM.newPage();
    pm.on('dialog', (d) => d.accept());
    pm.on('pageerror', (e) => errors.push('2FA: ' + e.message));
    const loginForm = async (p, email, pw) => { await p.goto(BASE + '/belepes'); await p.fill('#email', email); await p.fill('#pw', pw); await p.click('button:has-text("Belépés")'); };
    await loginForm(pm, 'dani@arctavia.games', 'uj-jelszo-12345');
    await pm.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
    await pm.goto(BASE + '/beallitasok');
    check('2FA: a Beállításokban látszik (kikapcsolva)', ((await pm.textContent('[data-testid=mfa-link]').catch(() => '')) ?? '').includes('kikapcsolva'));
    await pm.click('[data-testid=mfa-link]');
    await pm.waitForSelector('[data-testid=mfa-start]');
    await pm.click('[data-testid=mfa-start]');
    await pm.waitForSelector('[data-testid=mfa-qr]');
    const secret = ((await pm.textContent('[data-testid=mfa-secret]')) ?? '').replace(/\s/g, '');
    check('2FA bekapcsolás: QR-kód, hitelesítő-app link és kézi kulcs látszik', /^[A-Z2-7]{32}$/.test(secret)
      && ((await pm.getAttribute('[data-testid=mfa-qr]', 'src')) ?? '').startsWith('data:image/png;base64,')
      && ((await pm.getAttribute('[data-testid=mfa-otpauth]', 'href')) ?? '').startsWith('otpauth://totp/Arctavia%20Desk'), secret.length + ' karakter');
    check('mobilon nincs vízszintes túlcsordulás (2FA beállítás)', await pm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await pm.screenshot({ path: `${SHOTS}/80-ketlepcsos-bekapcsolas.png`, fullPage: true });
    await pm.fill('[data-testid=mfa-confirm-code]', '000000');
    await pm.click('[data-testid=mfa-confirm]');
    await pm.waitForSelector('[data-testid=mfa-enroll] .alert.bad', { timeout: 10000 }).catch(() => null);
    check('2FA: rossz kóddal nem kapcsol be', await pm.isVisible('[data-testid=mfa-enroll] .alert.bad') && !(await one(`SELECT mfa_enabled_at FROM users WHERE email = 'dani@arctavia.games'`)).mfa_enabled_at);
    const s0 = stepNow();
    await pm.fill('[data-testid=mfa-confirm-code]', totp(secret, s0));
    await pm.click('[data-testid=mfa-confirm]');
    await pm.waitForSelector('[data-testid=mfa-codes]', { timeout: 10000 }).catch(() => null);
    const codes = (await pm.locator('[data-testid=mfa-code-item]').allTextContents()).map((c) => c.trim());
    const u0 = await one(`SELECT mfa_enabled_at, mfa_secret_box, mfa_recovery FROM users WHERE email = 'dani@arctavia.games'`);
    check('2FA bekapcsolva: 10 tartalékkód egyszer látszik; a kulcs titkosítva, a kódokból csak hash', codes.length === 10 && !!u0.mfa_enabled_at
      && !u0.mfa_secret_box.includes(secret) && u0.mfa_recovery.length === 10 && !u0.mfa_recovery.join().includes(codes[0]), codes.length + ' kód');
    await pm.screenshot({ path: `${SHOTS}/81-tartalekkodok.png`, fullPage: true });
    await pm.click('[data-testid=mfa-codes-done]');
    await pm.waitForSelector('[data-testid=mfa-status]:has-text("Bekapcsolva")', { timeout: 10000 }).catch(() => null);
    check('2FA: állapot „Bekapcsolva”, 10 tartalékkód maradt', ((await pm.textContent('[data-testid=mfa-status]')) ?? '').includes('10 tartalékkód'));

    // kilépés → belépés: jelszó után még nincs munkamenet, a kód kell
    await pm.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
    await loginForm(pm, 'dani@arctavia.games', 'uj-jelszo-12345');
    await pm.waitForSelector('[data-testid=login-mfa]', { timeout: 10000 }).catch(() => null);
    const noSess = await pm.evaluate(async () => (await fetch('/api/threads')).status);
    check('2FA belépés: jelszó után a kódot kéri, addig nincs belépés', await pm.isVisible('[data-testid=login-mfa]') && noSess === 401, String(noSess));
    await pm.screenshot({ path: `${SHOTS}/82-belepes-kod.png`, fullPage: true });
    await pm.fill('[data-testid=login-mfa-code]', '111111');
    await pm.click('[data-testid=login-mfa-submit]');
    await pm.waitForSelector('[data-testid=login-mfa] .alert.bad', { timeout: 10000 }).catch(() => null);
    check('2FA belépés: rossz kód → hibaüzenet, hátralévő próbák', ((await pm.textContent('[data-testid=login-mfa] .alert.bad').catch(() => '')) ?? '').includes('Még 4 próbálkozás'));
    await pm.fill('[data-testid=login-mfa-code]', totp(secret, s0 + 1));   // a bekapcsoló kód nem jó újra; a következő időlépésé igen
    await pm.click('[data-testid=login-mfa-submit]');
    await pm.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
    check('2FA belépés: helyes kóddal belép (naplózva)', !pm.url().includes('/belepes')
      && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'login' AND details->>'mfa' = 'totp'`)), pm.url());

    // admin: jelvény + kötelezővé tétel; Márk (még nincs 2FA) csak a beállító oldalt éri el
    await pm.goto(BASE + '/csapat');
    await pm.waitForSelector('[data-testid=mfa-required]');
    check('Felhasználók: 2FA-jelvény (Dani bekapcsolva, Márk nem)', ((await pm.textContent('[data-testid=user-row]:has-text("dani@arctavia.games") [data-testid=user-mfa]')) ?? '').includes('2FA')
      && ((await pm.textContent('[data-testid=user-row]:has-text("mark.ablonczy@arctavia.games") [data-testid=user-mfa]')) ?? '').includes('nincs'));
    await pm.check('[data-testid=mfa-required]');
    await pm.waitForTimeout(800);
    check('Admin: kötelezővé tehető a csapatnak', (await one(`SELECT value FROM app_settings WHERE key = 'auth.mfa_required'`))?.value === true);
    await pm.reload();
    await pm.locator('[data-testid=mfa-required-row]').scrollIntoViewIfNeeded();
    await pm.screenshot({ path: `${SHOTS}/83-felhasznalok-2fa.png` });
    const ctxMk = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const pmk = await ctxMk.newPage();
    pmk.on('pageerror', (e) => errors.push('2FA Márk: ' + e.message));
    await loginForm(pmk, 'mark.ablonczy@arctavia.games', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
    await pmk.waitForURL('**/beallitasok/ketlepcsos', { timeout: 15000 }).catch(() => null);
    await pmk.goto(BASE + '/levelek');
    const mkApi = await pmk.evaluate(async () => { const a = await fetch('/api/threads'); const b = await fetch('/api/auth/mfa'); return { a: a.status, code: (await a.json()).code, b: b.status }; });
    check('kötelező 2FA: beállítás nélkül csak a beállító oldal és a saját fiók API-ja érhető el', pmk.url().includes('/beallitasok/ketlepcsos') && await pmk.isVisible('[data-testid=mfa-must]')
      && mkApi.a === 403 && mkApi.code === 'MFA_SETUP' && mkApi.b === 200, `${pmk.url()} ${JSON.stringify(mkApi)}`);
    await pmk.screenshot({ path: `${SHOTS}/84-kotelezo-2fa.png`, fullPage: true });
    await pm.uncheck('[data-testid=mfa-required]');
    await pm.waitForTimeout(800);
    await pmk.goto(BASE + '/levelek');
    check('nem kötelező újra: Márk eléri a Leveleket', (await one(`SELECT value FROM app_settings WHERE key = 'auth.mfa_required'`))?.value === false && pmk.url().includes('/levelek'), pmk.url());
    await ctxMk.close();

    // kikapcsolás jelszóval + tartalékkóddal (a további futásokhoz is így marad tiszta)
    await pm.goto(BASE + '/beallitasok/ketlepcsos');
    await pm.fill('[data-testid=mfa-off-pw]', 'uj-jelszo-12345');
    await pm.fill('[data-testid=mfa-off-code]', codes[0]);
    await pm.click('[data-testid=mfa-off]');
    await pm.waitForSelector('[data-testid=mfa-status]:has-text("Kikapcsolva")', { timeout: 10000 }).catch(() => null);
    check('2FA kikapcsolható (jelszó + tartalékkód)', !(await one(`SELECT mfa_enabled_at FROM users WHERE email = 'dani@arctavia.games'`)).mfa_enabled_at
      && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'mfa_recovery_used'`)) && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'mfa_disabled'`)));
    await ctxM.close();
  }

  // 24) Leiratkozási lista: felismert kérés → javaslat → jóváhagyás; kézi felvétel; válasz csak megerősítéssel
  {
    await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
      VALUES ('e2e-oo', 't-e2e-oo', 'in', 'lena@pixelpress.example', 'Lena', '{info@arctavia.games}', '{}', 'Re: Lantern Drift for Pixel Press', 'Hi, thanks, but please remove me from your mailing list. Best, Lena', '[]', '{"Message-ID":"<e2e-oo@demo.example>"}', now())`);
    await page.goto(BASE + '/levelek');
    await page.click('button:has-text("Frissítés")');
    await page.waitForTimeout(1200);
    const sug = await one(`SELECT id, status, excerpt FROM contact_optouts WHERE pattern = 'lena@pixelpress.example'`);
    check('leiratkozási kérés felismerve – csak javaslat (nem tilt magától)', sug?.status === 'javaslat' && sug.excerpt.includes('please remove me'), JSON.stringify(sug));
    await page.goto(BASE + '/beallitasok?f=levelezes');   // UI 8. szakasz: a Beállítások fülekre bontva
    check('Beállítások: „Leiratkozott címek” – 1 jóváhagyásra vár', ((await page.textContent('[data-testid=optout-link]').catch(() => '')) ?? '').includes('1 jóváhagyásra vár'));
    const ooThread = (await one(`SELECT id FROM mail_threads WHERE subject = 'Re: Lantern Drift for Pixel Press'`)).id;
    await page.goto(BASE + '/levelek/' + ooThread);
    await page.waitForSelector('[data-testid=optout-suggestion]', { timeout: 10000 }).catch(() => null);
    check('levélnézet: a felismert mondat és a döntés gombjai látszanak', ((await page.textContent('[data-testid=optout-suggestion]').catch(() => '')) ?? '').includes('please remove me from your mailing list'));
    await page.screenshot({ path: `${SHOTS}/85-leiratkozas-javaslat.png` });
    await page.click('[data-testid=optout-approve]');
    await page.waitForSelector('[data-testid=optout-active]', { timeout: 10000 }).catch(() => null);
    check('jóváhagyás után a levélnézet jelzi: leiratkozott', await page.isVisible('[data-testid=optout-active]')
      && (await one(`SELECT status FROM contact_optouts WHERE id = $1`, [sug.id])).status === 'aktiv');

    // kézi felvétel: ingyenes levelező domainje nem, céges domain igen
    await page.goto(BASE + '/beallitasok/leiratkozas');
    await page.fill('[data-testid=optout-input]', '@gmail.com');
    await page.click('[data-testid=optout-add]');
    await page.waitForSelector('[data-testid=optout-msg]', { timeout: 10000 }).catch(() => null);
    check('kézi felvétel: ingyenes levelező egész domainje elutasítva', ((await page.textContent('[data-testid=optout-msg]')) ?? '').includes('Ingyenes levelezőnél'));
    await page.fill('[data-testid=optout-input]', '@bigco.example');
    await page.fill('[data-testid=optout-note]', 'telefonon kérte');
    await page.click('[data-testid=optout-add]');
    await page.waitForSelector('[data-testid=optout-row]:has-text("@bigco.example")', { timeout: 10000 }).catch(() => null);
    check('kézi felvétel: céges domain felkerül (megjegyzéssel)', ((await page.textContent('[data-testid=optout-row]:has-text("@bigco.example")').catch(() => '')) ?? '').includes('telefonon kérte')
      && await page.isVisible('[data-testid=optout-row]:has-text("lena@pixelpress.example")'));
    check('mobilon nincs vízszintes túlcsordulás (Leiratkozott címek)', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/86-leiratkozott-cimek.png`, fullPage: true });

    // válasz leiratkozott címzettnek: egyedi nézetben csak a megerősítő pipával
    const dr = await one(`SELECT d.thread_id, d.to_addrs FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND d.source <> 'utankovetes'
      AND NOT EXISTS (SELECT 1 FROM contact_optouts o WHERE o.pattern = ANY(d.to_addrs)) AND cardinality(d.risk_flags) = 0 ORDER BY t.updated_at DESC LIMIT 1`);
    if (!dr) check('van küldhető tervezet a leiratkozás-próbához', false);
    else {
      await page.fill('[data-testid=optout-input]', dr.to_addrs[0]);
      await page.click('[data-testid=optout-add]');
      await page.waitForSelector(`[data-testid=optout-row]:has-text("${dr.to_addrs[0]}")`, { timeout: 10000 }).catch(() => null);
      await page.goto(BASE + '/levelek/' + dr.thread_id);
      await page.waitForSelector('[data-testid=detail-send]');
      await page.click('[data-testid=detail-send]');
      await page.waitForSelector('[data-testid=pv-optout]', { timeout: 10000 }).catch(() => null);
      const disabledBefore = await page.isDisabled('[data-testid=confirm-send]');
      await page.locator('[data-testid=pv-optout]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/87-kuldes-leiratkozottnak.png` });
      await page.check('[data-testid=pv-optout-ack]');
      const enabledAfter = !(await page.isDisabled('[data-testid=confirm-send]'));
      await page.click('[data-testid=confirm-send]');
      await page.waitForSelector('[data-testid=send-result]', { timeout: 15000 }).catch(() => null);
      const ap = await one(`SELECT a.optout_ack FROM send_approvals a JOIN drafts d ON d.id = a.draft_id WHERE d.thread_id = $1 ORDER BY a.approved_at DESC LIMIT 1`, [dr.thread_id]);
      check('válasz leiratkozottnak: csak a megerősítő pipa után küldhető, a megerősítés rögzítve', disabledBefore && enabledAfter
        && ((await page.textContent('[data-testid=send-result]').catch(() => '')) ?? '').includes('Elküldve') && ap?.optout_ack?.[0] === dr.to_addrs[0], JSON.stringify({ disabledBefore, enabledAfter, ap }));
      await page.keyboard.press('Escape').catch(() => null);
    }
    // levétel a listáról
    await page.goto(BASE + '/beallitasok/leiratkozas');
    await page.click('[data-testid=optout-row]:has-text("@bigco.example") [data-testid=optout-remove]');
    await page.waitForTimeout(800);
    check('levétel a listáról', (await one(`SELECT status FROM contact_optouts WHERE pattern = '@bigco.example' ORDER BY created_at DESC LIMIT 1`)).status === 'visszavonva');
  }

  // 25) Ma oldal: csempék elöl, kattintható listák (szám = lista), magyarázó mező, negatív címke + idézet, 🧵 Eddig, OK mindegyik minden szálra, hosszú szöveg sem lóg ki
  {
    await db.query(`INSERT INTO projects (name, partner, kind, status, deal_health, deal_issue, deal_quote, deal_flagged_at)
      VALUES ('Frost Hollow', 'Northlight', 'futo', 'aktiv', 'romlik', 'A partner a korábbinál kedvezőtlenebb feltételt kér.', 'We would need exclusivity on Quest for the first year.', now())`);
    const lt = await one(`SELECT id, last_message_id FROM mail_threads WHERE hidden_at IS NULL AND state = 'valaszra_var' AND category = 'normal' ORDER BY last_message_at DESC LIMIT 1`);
    await db.query(`UPDATE mail_threads SET recap = $2, key_points = $3 WHERE id = $1`, [lt.id,
      JSON.stringify({ text: 'A partner a buildről érdeklődött, mi elküldtük a tesztkulcsot; most az ő visszajelzésükre várunk.', messageId: lt.last_message_id, count: 5, at: new Date().toISOString(), by: 'chat' }),
      JSON.stringify(['Link: https://example.com/' + 'verylongpathsegment'.repeat(12)])]);
    await db.query(`UPDATE mail_threads SET unread = true WHERE id = (SELECT id FROM mail_threads WHERE category = 'tajekoztato' AND hidden_at IS NULL ORDER BY last_message_at DESC LIMIT 1)`);
    await page.goto(BASE + '/ma');
    await page.waitForSelector('[data-testid=kpis]');
    check('Ma: a csempékkel kezdődik', await page.evaluate(() => document.querySelector('[data-testid=overview]')?.firstElementChild?.getAttribute('data-testid') === 'kpis'));
    check('mobilon nincs vízszintes túlcsordulás nagyon hosszú link esetén sem (Ma)', await noOverflow());
    const ub = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE hidden_at IS NULL AND category = 'normal' AND state = 'valaszra_var')::int AS vv FROM mail_threads WHERE unread`);
    const vvAll = await one(`SELECT count(*)::int AS n FROM mail_threads WHERE hidden_at IS NULL AND category = 'normal' AND state = 'valaszra_var'`);
    const ubText = (await page.textContent('[data-testid=unread-breakdown]').catch(() => '')) ?? '';
    check('olvasatlan sor: hány olvasatlan van még és miért; „csak ami nem kell” mód (Dani 2026-12-15)', ubText.includes(`Olvasatlan az appban: ${ub.total} levelezés`) && (ub.vv === 0 || ubText.includes(`${ub.vv} válaszra vár`)) && ubText.includes('tájékoztató')
      && ubText.includes('A válaszra váró olvasatlan marad'), ubText);
    // Dani 2026-12-22: három teendő-csempe átfedés nélkül; a tájékoztató számok külön sorban
    const todoTiles = await page.locator('[data-testid=kpis] > a').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    check('Ma: felül rád vár · javaslat · saját feladat (Dani 2026-12-23)', JSON.stringify(todoTiles) === JSON.stringify(['kpi-dontes', 'ma-task-suggestions', 'ma-tasks']), JSON.stringify(todoTiles));
    const parts = (await page.textContent('[data-testid=kpi-dontes-parts]')) ?? '', partSum = [...parts.matchAll(/(\d+) (levél|döntés)/g)].reduce((x, m) => x + Number(m[1]), 0);
    check('Ma: a „rád vár” csempe kiírja, miből áll, és az összege stimmel', partSum === Number(await page.textContent('[data-testid=kpi-dontes] b')), parts);
    check('Ma: a csempék szövege nem lóg ki (iPhone 13 és 360 px)', await (async () => { const fit = () => page.evaluate(() => [...document.querySelectorAll('.kpis > a')].every((a) => { const r = a.getBoundingClientRect(); return [...a.querySelectorAll('span, em')].every((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().right <= r.right - 4; }); }));
      const vp = page.viewportSize(), a = await fit(); await page.setViewportSize({ width: 360, height: 800 }); const b = await fit(); await page.setViewportSize(vp); return a && b; })());
    const mineN = await one(`SELECT count(*)::int AS n FROM todos t JOIN users u ON u.id = t.owner_id WHERE u.email = 'dani@arctavia.games' AND t.deleted_at IS NULL AND t.status NOT IN ('kesz', 'elutasitott')`);
    check('Ma: a „saját feladat” csak a belépett felhasználóé', Number(await page.textContent('[data-testid=ma-tasks] b')) === mineN.n, String(mineN.n));
    check('Ma: a kiment tartalom és a Claude intézi nem csempe', (await page.locator('[data-testid=kpi-tartalom], [data-testid=kpi-claude]').count()) === 0);
    check('Ma: a hírek külön, feliratozott részben, és csak ami nem nulla (Dani 2026-12-26)', ((await page.textContent('[data-testid=kpis-news-title]')) ?? '').includes('nem külön teendők')
      && (await page.locator('[data-testid=kpis-week] > a b').allTextContents()).every((x) => Number(x) > 0));
    check('Ma: legfeljebb 5 rád váró levél látszik; a Claude levelei, a jelentések és a többi alapból becsukva', await page.locator('[data-testid=ov-item]:visible').count() <= 5
      && !(await page.isVisible('[data-testid=ov-claude-title]')) && !(await page.isVisible('[data-testid=ov-more-info]')) && !(await page.isVisible('[data-testid=evening-card]')));
    await page.screenshot({ path: `${SHOTS}/ma-letisztitva.png`, fullPage: true }).catch(() => null);
    {
      const seen = [], per = {};
      for (const kind of ['dontes', 'claude', 'projekt']) {
        const html = await (await page.request.get(`${BASE}/ma/lista/${kind}`)).text();
        per[kind] = [...new Set([...html.matchAll(/href="\/levelek\/([0-9a-f-]{36})"/g)].map((m) => m[1]))]; seen.push(...per[kind]);
      }
      check('Ma: nincs átfedés – egy levelezés csak egy teendő-csempén szerepel, és minden válaszra váró benne van', new Set(seen).size === seen.length && per.dontes.length + per.claude.length >= vvAll.n,
        `rád vár ${per.dontes.length} · Claude ${per.claude.length} · hír ${per.projekt.length} · válaszra váró ${vvAll.n}`);
    }
    const order = await page.evaluate(() => ['kpis', 'ov-decisions-title', 'ov-featured-title', 'exec-summary', 'ov-rest'].map((id) => {
      const el = document.querySelector(`[data-testid=${id}]`); return el ? el.getBoundingClientRect().top + window.scrollY : null; }));
    const presentOrder = order.filter((x) => x !== null);
    check('Ma: sorrend – csempék, rád vár, kiemelt lehetőségek, mai hírek, alul a „Minden más”',
      order[0] !== null && order[1] !== null && order[3] !== null && order[4] !== null && presentOrder.every((y, i) => i === 0 || y > presentOrder[i - 1]), JSON.stringify(order));
    check('Ma: a „Minden OK” a döntésre várók tetején van (az első levélkártya előtt)', await page.evaluate(() => {
      const b = document.querySelector('[data-testid=ov-okall-box]'), it = document.querySelector('[data-testid=ov-item]');
      return !b || !it || b.getBoundingClientRect().top < it.getBoundingClientRect().top; }));
    check('Ma: a negatív fejlemények és a magyarázat alapból becsukva', !(await page.isVisible('[data-testid=kpi-help]')) && !(await page.isVisible('[data-testid=digest-link]')));
    await page.screenshot({ path: `${SHOTS}/88-ma-csempek.png` });
    await openRest(); await page.click('[data-testid=ov-more-info] > summary');
    const help = (await page.textContent('[data-testid=kpi-help]')) ?? '';
    check('magyarázó mező: minden csempe, a Döntésre várnak és a Minden OK jelentése', ['rád vár', 'a Claude intézi', 'az olvasott is', '24 óra', 'kiemelt lehetőség', 'negatív fejlemény', 'projekt-hír', 'Levelek a Ma oldalon', 'Minden OK', 'Eddig'].every((x) => help.includes(x)));
    const negText = (await page.textContent('[data-testid=negative]:has-text("Frost Hollow")').catch(() => '')) ?? '';
    check('negatív fejlemény: 1–3 szavas címke + idézet a levélből', (await page.textContent('[data-testid=negative]:has-text("Frost Hollow") [data-testid=negative-label]').catch(() => '')) === 'kizárólagosság'
      && negText.includes('„We would need exclusivity on Quest for the first year.”'), negText.slice(0, 160));
    check('🧵 Eddig: rövid összefoglaló a hosszú levelezés kártyáján', ((await page.textContent('[data-testid=recap]').catch(() => '')) ?? '').includes('Eddig (5 levél):'));
    const ready = await one(`SELECT count(*)::int AS n FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.hidden_at IS NULL AND t.category = 'normal'
      AND t.state = 'valaszra_var' AND NOT t.no_reply_suggested AND cardinality(d.risk_flags) = 0 AND d.source IS DISTINCT FROM 'kezi'
      AND NOT EXISTS (SELECT 1 FROM unnest(d.to_addrs || d.cc_addrs) a JOIN contact_optouts o ON o.status = 'aktiv' AND (o.pattern = lower(a) OR o.pattern = '@' || split_part(lower(a), '@', 2)))`);
    const okAll = (await page.textContent('[data-testid=ov-ok-all]').catch(() => '')) ?? '';
    check('Minden OK: az összes kész, kockázat nélküli válasz száma (nem csak a látható kártyáké)', ready.n === 0 ? okAll === '' : okAll.includes(`Minden OK – ${Math.min(ready.n, 50)}${ready.n > 50 ? ` / ${ready.n}` : ''} kész válasz`), `${okAll} / ${ready.n}`);
    const notReady = await one(`SELECT count(*)::int AS n FROM mail_threads t LEFT JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
      WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var' AND (t.no_reply_suggested OR d.id IS NULL OR cardinality(d.risk_flags) > 0 OR d.source = 'kezi'
        OR EXISTS (SELECT 1 FROM unnest(d.to_addrs || d.cc_addrs) a JOIN contact_optouts o ON o.status = 'aktiv' AND (o.pattern = lower(a) OR o.pattern = '@' || split_part(lower(a), '@', 2))))`);
    const nrText = (await page.textContent('[data-testid=ov-not-ready]').catch(() => '')) ?? '';
    check('Minden OK: kiírja, mi nem megy vele és miért (a szám egyezik)', notReady.n === 0 ? nrText === '' : nrText.includes(`Nem megy vele (${notReady.n})`), `${nrText} / ${notReady.n}`);
    await page.locator('[data-testid=ov-okall-box]').screenshot({ path: `${SHOTS}/113-minden-ok.png` }).catch(() => {});
    await page.locator('[data-testid=negative]:has-text("Frost Hollow")').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/89-ma-negativ.png` });
    await page.locator('[data-testid=ov-item]:has([data-testid=recap])').screenshot({ path: `${SHOTS}/91-ma-eddig.png` });
    let allEq = true; const det = [];
    for (const kind of ['dontes', 'claude', 'projekt', 'jatek', 'lehetoseg', 'negativ']) {
      await page.goto(BASE + '/ma');
      const link = kind === 'claude' ? '[data-testid=ov-claude-title] a' : `[data-testid=kpi-${kind}]`;   // a Claude intézi a szakaszcímről nyílik
      // a nulla értékű hír-csempe nem látszik – ilyenkor a lista is üres
      if (kind !== 'claude' && await page.locator(link).count() === 0) { await page.goto(`${BASE}/ma/lista/${kind}`); const e0 = await page.locator('[data-testid=kpi-row]').count(); det.push(`${kind}: 0/${e0}`); if (e0) allEq = false; continue; }
      if (kind === 'claude') await openRest();
      await page.waitForSelector(link);
      const n = Number(((await page.textContent(kind === 'claude' ? link : `${link} b`)) ?? '').match(/\d+/)?.[0]);
      await page.click(link);
      await page.waitForSelector(`[data-testid=kpi-list][data-kind=${kind}]`, { timeout: 10000 });
      const rows = await page.locator('[data-testid=kpi-row]').count();
      const cnt = Number(await page.textContent('[data-testid=kpi-list-count]'));
      det.push(`${kind}: ${n}/${rows}`);
      if (n !== rows || cnt !== rows) allEq = false;
      if (kind === 'claude') { check('csempe-lista: nincs vízszintes túlcsordulás', await noOverflow()); await page.screenshot({ path: `${SHOTS}/90-ma-lista-claude.png` }); }
    }
    check('Ma: minden csempe kattintható, a lista hossza = a csempe száma', allEq, det.join(' · '));
    // döntési kártya (Dani 2026-12-17): a „Döntésre vár” mindent mutat, ami nem megy ki magától; levelenként Miért te? + Javaslatom + Elküldöm / Átírom
    {
      await page.goto(BASE + '/ma/lista/dontes');
      await page.waitForSelector('[data-testid=kpi-list][data-kind=dontes]');
      const cards = page.locator('[data-testid=kpi-row][data-decision="1"]');
      const nCards = await cards.count();
      const whys = await page.locator('[data-testid=kpi-row][data-decision="1"] [data-testid=decision-why]').allTextContents();
      const props = await page.locator('[data-testid=kpi-row][data-decision="1"] [data-testid=decision-proposal]').allTextContents();
      check('Döntésre vár: a nem magától kimenő levelek is benne vannak, mindegyiken „Miért te?” és „AI javaslat”', nCards > 0 && whys.length === nCards && props.length === nCards
        && whys.every((w) => w.startsWith('Miért te?') && w.length > 12) && props.every((x) => x.startsWith('AI javaslat:')), `${nCards} · ${whys[0] ?? ''} · ${props[0] ?? ''}`);
      check('Döntésre vár: a listából a levél nyílik meg, itt nincs küldés / lezárás gomb', (await page.locator('[data-testid=kpi-row][data-decision="1"] [data-testid=decision-open]').count()) === nCards
        && (await page.locator('[data-testid=kpi-list] button:has-text("Elküldöm"), [data-testid=kpi-list] button:has-text("Nincs válasz")').count()) === 0);
      const sts = await page.locator('[data-testid=kpi-row][data-decision="1"] [data-testid=thread-status]').allTextContents();
      check('Döntésre vár: minden levélkártyán egymondatos „Állás” és a tények (hány levél, ki írt utoljára)', sts.length === nCards && sts.every((x) => /^Állás: .{10,}\d+ levél/.test(x)), sts[0] ?? '');
      check('Döntésre vár: nincs vízszintes túlcsordulás', await noOverflow());
      await page.screenshot({ path: `${SHOTS}/120-dontesre-var.png`, fullPage: true });
      if (nCards) {
        const href = await cards.first().locator('[data-testid=decision-open]').getAttribute('href');
        check('Döntésre vár: „Levél és válasz” a levél oldalára visz', /^\/levelek\/[0-9a-f-]{36}$/.test(href ?? ''), href ?? '');
      }
      await page.goto(BASE + '/ma/lista/valaszra');
      await page.waitForSelector('[data-testid=kpi-list][data-kind=valaszra]');
      check('Válaszra vár lista: a nálad lévő levélen is ott a döntési kártya', (await page.locator('[data-testid=kpi-row][data-decision="1"]').count()) > 0);
      await page.goto(BASE + '/ma');
      await page.waitForSelector('[data-testid=ov-item]');
      await page.locator('[data-testid=ov-item]:has([data-testid=decision-lines]) [data-testid=ov-ok]').first().click();
      await page.waitForSelector('[role=dialog][aria-label="Küldés jóváhagyása"] [data-testid=pv-to]', { timeout: 10000 }).catch(() => null);
      const dlg = (await page.textContent('[role=dialog][aria-label="Küldés jóváhagyása"]').catch(() => '')) ?? '';
      check('Ma: „Elküldöm” → megerősítő ablak a teljes szöveggel (nem küld azonnal)', dlg.includes('Címzett') && dlg.includes('Elküldendő szöveg'), dlg.slice(0, 120));
      await page.screenshot({ path: `${SHOTS}/121-dontes-elkuldom.png` });
      await page.locator('[role=dialog][aria-label="Küldés jóváhagyása"] button:has-text("Bezár")').click();
      // Dani 2026-12-27: a külön jóváhagyást kérő levélnél „Megnézem” (a listából úgysem küldhető); az „Átírom” rögtön a szöveghez visz
      const vc = page.locator('[data-testid=ov-item]:has([data-testid=ov-view])');
      const riskyCards = await page.locator('[data-testid=ov-item]:has-text("– külön jóváhagyás")').count();
      check('Ma: kockázatos levélnél „Megnézem” van az „Elküldöm” helyett', (await page.locator('[data-testid=ov-item]:has-text("– külön jóváhagyás") [data-testid=ov-ok]').count()) === 0 && (await vc.count()) >= Math.min(riskyCards, 1), String(riskyCards));
      await page.locator('[data-testid=ov-item]:has([data-testid=ov-ok]) [data-testid=ov-rewrite]').first().click();
      await page.waitForSelector('[data-testid=draft-body]', { timeout: 10000 }).catch(() => null); await page.waitForTimeout(900);
      check('Ma: „Átírom” → a levél szövege a képernyőn van', await page.evaluate(() => { const r = document.getElementById('body')?.getBoundingClientRect(); return !!r && r.top >= 0 && r.top < innerHeight * 0.7; }));
      await page.goto(BASE + '/ma'); await page.waitForSelector('[data-testid=ov-item]');
      const lines = await page.locator('[data-testid=ov-item] [data-testid=decision-lines]').count();
      check('Ma: a nálad lévő levélkártya egyszerű (Miért te? + AI javaslat, Elküldöm / Átírom)', lines > 0
        && (await page.locator('[data-testid=ov-item]:has([data-testid=decision-lines]) [data-testid=ov-rewrite]').count()) === lines
        && ((await page.locator('[data-testid=ov-item]:has([data-testid=decision-lines]) [data-testid=ov-ok]').first().textContent()) ?? '') === 'Elküldöm', String(lines));
      // Dani 2026-12-20: minden kártya egyforma – Miért te? / Miért látod? + AI javaslat + Elküldöm · Átírom · Nincs válasz
      const nItems = await page.locator('[data-testid=ov-item]').count();
      check('Ma: minden levélkártya egyforma (Miért … + AI javaslat, Átírom és Nincs válasz gomb)', nItems > 0 && lines === nItems
        && (await page.locator('[data-testid=ov-item] [data-testid=ov-noreply]').count()) === nItems
        && (await page.locator('[data-testid=ov-item] [data-testid=decision-proposal]').allTextContents()).every((x) => x.startsWith('AI javaslat:')), `${lines} / ${nItems}`);
      await page.locator('[data-testid=ov-item]:has([data-testid=decision-lines])').first().screenshot({ path: `${SHOTS}/122-ma-dontesi-kartya.png` });
    }
    // 🌙 esti jelentés (Dani 2026-12-17: „mehet” – H–P 18:30, Ma oldal + értesítés): a worker egy ütemének megfelelője, rögzített csütörtök 19:00-val
    {
      await page.goto(BASE + '/ma');
      const empty = (await page.textContent('[data-testid=evening-card]').catch(() => '')) ?? '';
      check('Esti jelentés: amíg nincs, a Ma oldal megmondja, mikor készül', empty.includes('18:30') && empty.includes('még nincs'), empty);
      execSync(`npx tsx -e "import('./src/lib/evening-report.ts').then(m => m.eveningReportTick(new Date('2026-12-17T18:00:00Z'))).then((r) => { console.log(JSON.stringify(r)); process.exit(0); })"`, { stdio: 'pipe' });
      await page.goto(BASE + '/ma');
      await openRest();
      await page.waitForSelector('[data-testid=evening-card]');
      await openRest();
      const closed = !(await page.locator('[data-testid=evening-card]').evaluate((el) => el.open));
      const head = (await page.textContent('[data-testid=evening-headline]')) ?? '';
      check('Esti jelentés: a Ma oldalon becsukva, a fő mondattal', closed && head.startsWith('Ma ') && head.includes('ment ki'), head);
      await page.locator('[data-testid=exec-summary]').evaluate((el) => el.scrollIntoView());
      await page.screenshot({ path: `${SHOTS}/123a-ma-esti-becsukva.png` });
      await page.goto(BASE + '/ma?esti=1');
      await page.waitForSelector('[data-testid=evening-body]');
      const open = await page.locator('[data-testid=evening-card]').evaluate((el) => el.open);
      const tile = Number(((await page.textContent('[data-testid=kpi-dontes] b')) ?? '').trim());
      const dec = (await page.textContent('[data-testid=evening-decisions]')) ?? '';
      const m = dec.match(/Rád vár: (\d+)/);
      check('Esti jelentés: az értesítés linkje (/ma?esti=1) nyitva mutatja; „Rád vár” = a „Döntésre vár” csempe', open && !!m && Number(m[1]) === tile, `${dec.slice(0, 80)} · csempe ${tile}`);
      const body = (await page.textContent('[data-testid=evening-body]')) ?? '';
      check('Esti jelentés: ma / magától kiment / holnap részek, levélküldés nélkül', body.includes('levél jött') && body.includes('Magától kiment') && /Holnap|Hétfőig/.test(body) && body.includes('Levelet nem küld'), body.slice(0, 120));
      const nt = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE title = '🌙 Esti jelentés' AND url = '/ma?esti=1'`);
      check('Esti jelentés: értesítés ment az Admin / Csapattag felhasználóknak', nt.rows[0].n > 0, String(nt.rows[0].n));
      check('Esti jelentés: nincs vízszintes túlcsordulás', await noOverflow());
      await page.locator('[data-testid=evening-card]').screenshot({ path: `${SHOTS}/123-esti-jelentes.png` });
    }
    await page.goto(BASE + '/levelek/' + lt.id);
    check('🧵 Eddig a levél oldalán is látszik', ((await page.textContent('[data-testid=thread-short]').catch(() => '')) ?? '').includes('Röviden:'));
  }

  // 26) Automatikus olvasottság: Ki / Csak ami nem igényel választ / Minden feldolgozott (csak admin); Dani 2026-12-15: „Csak ami nem kell” (migráció 057); a Ma oldal szövege követi
  {
    await page.goto(BASE + '/beallitasok?f=levelezes#gmail');   // UI 8. szakasz: a Beállítások fülekre bontva
    await page.waitForSelector('[data-testid=auto-read-nem_kell]');
    check('automatikus olvasottság: három választás, Dani döntése szerint „Csak ami nem igényel választ”', await page.isChecked('[data-testid=auto-read-nem_kell]')
      && !(await page.isChecked('[data-testid=auto-read-minden]')) && !(await page.isChecked('[data-testid=auto-read-ki]'))
      && ((await page.textContent('[data-testid=auto-read]')) ?? '').includes('Levelet ettől semmi nem küld ki'));
    await page.locator('[data-testid=auto-read]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid=auto-read]').screenshot({ path: `${SHOTS}/92-automatikus-olvasottsag.png` });
    await db.query(`UPDATE mail_threads SET unread = true WHERE id = (SELECT id FROM mail_threads WHERE category = 'tajekoztato' AND hidden_at IS NULL ORDER BY last_message_at DESC LIMIT 1)`);
    await page.goto(BASE + '/ma');
    await page.waitForSelector('[data-testid=kpis]');
    const nkText = (await page.textContent('[data-testid=unread-breakdown]').catch(() => '')) ?? '';
    check('Ma: „csak ami nem kell” módban ezt írja ki', nkText.includes('A válaszra váró olvasatlan marad'), nkText);
    await page.goto(BASE + '/beallitasok?f=levelezes#gmail');   // UI 8. szakasz: a Beállítások fülekre bontva
    await page.waitForSelector('[data-testid=auto-read-minden]');
    await page.check('[data-testid=auto-read-minden]');
    await page.waitForSelector('[data-testid=auto-read] [role=status]:has-text("Mentve")');
    check('„Minden feldolgozott” mentve (és naplózva)', (await one(`SELECT value FROM app_settings WHERE key = 'inbox.auto_read'`))?.value === true
      && (await one(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auto_read_set' AND details->>'mode' = 'minden'`)).n >= 1);
    await page.goto(BASE + '/ma');
    await page.waitForSelector('[data-testid=kpis]');
    const onText = (await page.textContent('[data-testid=unread-breakdown]').catch(() => '')) ?? '';
    check('Ma: „minden feldolgozott” módban ezt írja ki', onText.includes('maguktól olvasottak lesznek'), onText);
    await page.goto(BASE + '/beallitasok?f=levelezes#gmail');   // UI 8. szakasz: a Beállítások fülekre bontva
    await page.waitForSelector('[data-testid=auto-read-ki]');
    await page.check('[data-testid=auto-read-ki]');
    await page.waitForSelector('[data-testid=auto-read] [role=status]:has-text("Mentve")');
    check('kikapcsolás mentve', (await one(`SELECT value FROM app_settings WHERE key = 'inbox.auto_read'`))?.value === false);
    await page.check('[data-testid=auto-read-nem_kell]');
    await page.waitForSelector('[data-testid=auto-read] [role=status]:has-text("Mentve")');
    check('vissza „Csak ami nem igényel választ”-ra', (await one(`SELECT value FROM app_settings WHERE key = 'inbox.auto_read'`))?.value === 'nem_kell');
    const r = await page.request.put(BASE + '/api/settings/auto-read', { data: { mode: 'igen' } });
    check('hibás érték: elutasítva', r.status() === 400);
  }

  // 27) Vészleállítás (20.): STOP levélküldés – piros sáv minden oldalon, a küldés elutasítva, semmi nem megy ki; feloldás admin; háttérfolyamatok állapota
  {
    await page.goto(BASE + '/beallitasok#veszleallitas');
    await page.waitForSelector('[data-testid=stops]');
    check('vészleállítás: a kapcsolók látszanak, alapból minden fut', (await page.locator('[data-testid=stops] [data-on="1"]').count()) === 0
      && (await page.locator('[data-testid^=stop-][data-on]').count()) === 5
      && ((await page.textContent('[data-testid=stop-publish]')) ?? '').includes('Videók kitétele'));
    check('háttérfolyamatok állapota látszik', await page.isVisible('[data-testid=worker-health]'));
    await page.click('[data-testid=stop-email-switch]');   // UI 8. szakasz: egységes kapcsoló (FUT → LEÁLLÍTVA)
    await page.waitForSelector('[data-testid=stop-email][data-on="1"]');
    check('STOP levélküldés: mentve, ki és mikor', ((await page.textContent('[data-testid=stop-email]')) ?? '').includes('Leállította:'));
    await page.locator('[data-testid=stops]').screenshot({ path: `${SHOTS}/94-veszleallitas.png` });
    await page.goto(BASE + '/ma');
    const banner = (await page.textContent('[data-testid=stop-banner]').catch(() => '')) ?? '';
    check('piros sáv minden oldalon: „levélküldés leállítva”', banner.includes('levélküldés') && banner.includes('leállítva'), banner);
    await page.screenshot({ path: `${SHOTS}/95-veszleallitas-sav.png` });
    const d = await one(`SELECT d.id, d.version, t.last_message_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.hidden_at IS NULL ORDER BY d.created_at LIMIT 1`);
    const outBefore = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
    const r = await page.request.post(BASE + `/api/drafts/${d.id}/send`, { data: { version: d.version, expectedLastMessageId: d.last_message_id, idempotencyKey: 'e2estop' + Date.now(), mode: 'egyedi' } });
    const rj = await r.json();
    check('STOP alatt a küldés elutasítva, semmi nem ment ki', r.status() === 409 && rj.code === 'STOPPED'
      && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outBefore, JSON.stringify(rj));
    await page.goto(BASE + '/beallitasok#veszleallitas');
    await page.waitForSelector('[data-testid=stop-email-switch]');
    await page.click('[data-testid=stop-email-switch]');   // feloldás (admin)
    await page.waitForSelector('[data-testid=stop-email][data-on="0"]');
    await page.goto(BASE + '/ma');
    check('feloldás után a sáv eltűnik', !(await page.isVisible('[data-testid=stop-banner]')));
  }

  // 28) Feladatok: kiosztásra vár / divízióknál / emberre vár / kész; kiosztás, státusz, napló; a Ma oldalról elérhető
  {
    await page.goto(BASE + '/feladatok');
    await page.waitForSelector('[data-testid=tasks]');
    check('feladatok: a négy nézet fül látszik', (await Promise.all(['kiosztas', 'divizio', 'ember', 'kesz'].map((x) => page.isVisible(`[data-testid=tab-${x}]`)))).every(Boolean));
    if (!(await page.isVisible('[data-testid=task-title]'))) await page.click('[data-testid=task-new] > summary');
    await page.fill('[data-testid=task-title]', 'E2E: store link bekérése a Rustwood csapattól');
    await page.fill('[data-testid=task-due]', '2099-03-01');
    await page.click('[data-testid=task-create]');
    await page.waitForSelector('[data-testid=task]:has-text("E2E: store link")');
    const me = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const tk = await one(`SELECT id, owner_id, status FROM todos WHERE title LIKE 'E2E: store link%'`);
    check('új feladat: mentve, kiosztásra vár (nincs felelős)', !!tk && tk.owner_id === null && tk.status === 'uj');
    const card = page.locator('[data-testid=task]:has-text("E2E: store link")');
    check('kiosztásra vár: javasolt divízió az indokkal', /Javaslat: .+ – .+/.test((await card.locator('[data-testid=task-suggested]').textContent()) ?? ''));
    // egy koppintás: Marketing
    await card.locator('[data-testid=task-target]').selectOption('marketing');
    await card.locator('[data-testid=task-assign]').click();
    await page.waitForSelector('[data-testid=tasks-msg]:has-text("Kiosztva: Marketing")');
    check('Kiosztom → a Marketing divíziónál', (await one(`SELECT division FROM todos WHERE id = $1`, [tk.id])).division === 'marketing');
    // több feladat egyszerre, a javaslat szerint
    await db.query(`INSERT INTO todos (title, kind) VALUES ('E2E tömeges: creatorok keresése', 'feladat'), ('E2E tömeges: adatok bekérése', 'adatbekeres')`);
    await page.goto(BASE + '/feladatok?n=kiosztas');
    for (const x of ['creatorok keresése', 'adatok bekérése']) await page.check(`[data-testid=task]:has-text("E2E tömeges: ${x}") [data-testid=task-select]`);
    check('feladatok (kiosztás): nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/96a-feladatok-kiosztas.png` });
    await page.click('[data-testid=task-bulk-assign]');
    await page.waitForSelector('[data-testid=tasks-msg]:has-text("2 feladat kiosztva")');
    const bulk = (await db.query(`SELECT division FROM todos WHERE title LIKE 'E2E tömeges:%' ORDER BY title`)).rows.map((x) => x.division).sort();
    check('több feladat egyszerre, mind a javasolt divízióhoz', JSON.stringify(bulk) === JSON.stringify(['levelezes', 'marketing']), bulk.join(','));
    // a divízió (Claude) eredménye: az egyik kész, a másik elakad → emberhez
    const dKey = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${me.id}', 'e2e-divizio')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const dH = { authorization: `Bearer ${dKey}`, 'content-type': 'application/json' };
    check('divízió-végpont: kulcs nélkül 401', (await fetch(BASE + '/api/ingest/division-tasks')).status === 401);
    const dt = (await (await fetch(BASE + '/api/ingest/division-tasks', { headers: dH })).json()).tasks;
    const f1 = dt.find((x) => x.title.includes('creatorok keresése')), f2 = dt.find((x) => x.title.includes('adatok bekérése'));
    const dr = await (await fetch(BASE + '/api/ingest/division-tasks', { method: 'POST', headers: dH, body: JSON.stringify({ items: [
      { taskId: f1.taskId, run: f1.run, outcome: 'kesz', result: 'Javasolt creatorok: VR-rel foglalkozó, angol nyelvű csatornák listája elkészült.' },
      { taskId: f2.taskId, run: f2.run, outcome: 'elakadt', result: 'Összeírtam a hiányzó adatokat.', stuckReason: 'A partner feltételeket kér.', todo: 'Döntsd el, mit ajánljunk.' }] }) })).json();
    check('divízió: eredmény és elakadás betöltve', dr.results.every((x) => x.ok), JSON.stringify(dr));
    await page.goto(BASE + '/feladatok?n=divizio');
    await page.waitForSelector('[data-testid=tasks]');
    check('Divízióknál: csak a még folyamatban lévő', await page.isVisible('[data-testid=task]:has-text("E2E: store link")') && !(await page.isVisible('[data-testid=task]:has-text("E2E tömeges")')));
    await page.screenshot({ path: `${SHOTS}/96b-feladatok-divizioknal.png` });
    await page.goto(BASE + '/feladatok?n=kesz');
    check('Kész: az eredmény olvasható', ((await page.textContent('[data-testid=task]:has-text("creatorok keresése") [data-testid=task-result]')) ?? '').includes('Javasolt creatorok'));
    await page.click('[data-testid=task]:has-text("creatorok keresése") [data-testid=task-result] summary');
    await page.screenshot({ path: `${SHOTS}/96c-feladatok-kesz.png` });
    await page.goto(BASE + '/feladatok?n=ember');
    const stuck = page.locator('[data-testid=task]:has-text("adatok bekérése")');
    check('Emberre vár: az elakadás oka, a teendő és az előkészített rész', /A partner feltételeket kér\. Teendő: Döntsd el/.test((await stuck.textContent()) ?? '') && ((await stuck.locator('[data-testid=task-result]').textContent()) ?? '').includes('Összeírtam'));
    check('feladatok (emberre vár): nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/96d-feladatok-emberre-var.png` });
    await stuck.locator('[data-testid=task-done]').click();
    await page.waitForSelector('[data-testid=task]:has-text("adatok bekérése")', { state: 'detached' });
    // Dani 2026-12-28: elakadt „Próbáld ki…” feladat – videó, összefoglaló és továbblépés; a Játékoknál húzás, a továbbvitt játék lekerül a listáról
    {
      const gt = await one(`SELECT t.id AS thread, g.id AS game, g.name, t.links FROM mail_threads t JOIN games g ON g.id = t.game_id
        WHERE t.hidden_at IS NULL AND NOT t.internal AND t.project_id IS NULL AND g.deleted_at IS NULL AND g.merged_into IS NULL AND g.stage NOT IN ('elutasitott','felfuggesztett','lezart','felderitve') AND g.origin <> 'versenytars'
          AND NOT EXISTS (SELECT 1 FROM publisher_decisions d WHERE d.thread_id = t.id) AND NOT EXISTS (SELECT 1 FROM lead_choices l WHERE l.thread_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM qa_assignments a WHERE a.game_id = g.id) AND NOT EXISTS (SELECT 1 FROM publisher_scores s WHERE s.thread_id = t.id) ORDER BY g.name LIMIT 1`);
      check('húzás / tesztfeladat: van hozzá levélből jött mintajáték', !!gt);
      if (gt) {
        await db.query(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source) VALUES ($1, 'e2e-huzas', $2, '{}', 60, 72, 60, 'atment', 'app')`, [gt.thread, gt.name]);
        await db.query(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [gt.thread, JSON.stringify([{ label: 'YouTube', url: 'https://youtu.be/dQw4w9WgXcQ' }])]);
        const td = await one(`INSERT INTO todos (title, kind, priority, source, source_ref, status, blocked_reason, division, owner_id, owner, result, result_at) VALUES ('E2E próbáld ki a játékot', 'qa', 'magas', 'level', $1, 'blokkolt',
          'A játékot embernek kell kipróbálnia. Teendő: próbáld ki.', 'projektek', $2, 'Dani', 'Mit érdemes nézni: érthető-e az első lépés.', now()) RETURNING id`, [gt.thread, me.id]);
        await page.goto(BASE + '/feladatok?n=ember');
        const tc = page.locator('[data-testid=task]:has-text("E2E próbáld ki a játékot")');
        await tc.scrollIntoViewIfNeeded(); await tc.locator('[data-testid=thread-video] *').first().waitFor({ timeout: 10000 }).catch(() => null);
        check('elakadt tesztfeladat: látszik a videó', await tc.locator('[data-testid=thread-video] *').count() > 0);
        check('elakadt tesztfeladat: van továbblépés (kiadás, levél, másnak adom, kész)', (await Promise.all(['task-to-test', 'task-open-mail', 'task-give', 'task-done'].map((x) => tc.locator(`[data-testid=${x}]`).isVisible()))).every(Boolean));
        check('elakadt tesztfeladat: nincs vízszintes túlcsordulás', await noOverflow());
        await tc.screenshot({ path: `${SHOTS}/p60-elakadt-tesztfeladat.png` });
        await tc.locator('[data-testid=task-to-test]').click(); await page.waitForURL(/teszteles\?game=/, { timeout: 10000 }).catch(() => null);
        check('„Kiadom tesztelésre” a kiosztáshoz visz, a játékkal', page.url().includes(`/teszteles?game=${gt.game}`), page.url());
        const as = await page.request.post(BASE + '/api/qa', { data: { gameId: gt.game, testerId: me.id, force: true } });
        check('a kiadott teszt lezárja a „próbáld ki” feladatot', as.ok() && (await one(`SELECT status FROM todos WHERE id = $1`, [td.id])).status === 'kesz', String(as.status()));
        // félretett feladat: teszt alatt a döntés a „Várakozik” fülön áll, kézzel is félretehető és visszavehető
        {
          await db.query(`INSERT INTO todos (title, kind, source, source_ref, status) VALUES ('E2E Dönts a finanszírozási kérésről', 'dontes_elokeszites', 'level', $1, 'uj'), ('E2E Kérj képernyőképeket', 'adatbekeres', 'level', $1, 'uj')`, [gt.thread]);
          await page.goto(BASE + '/feladatok?n=kiosztas');
          const dT = page.locator('[data-testid=task]:has-text("E2E Dönts a finanszírozási")'), dK = page.locator('[data-testid=task]:has-text("E2E Kérj képernyőképeket")');
          check('teszt alatt lévő játék döntése nincs a kiosztásra várók között', await dT.count() === 0 && await dK.count() === 1);
          await dK.locator('[data-testid=task-park]').click(); await dK.waitFor({ state: 'detached', timeout: 10000 }).catch(() => null);
          await page.click('[data-testid=tab-var]'); await dT.waitFor({ timeout: 10000 }).catch(() => null);
          check('„Várakozik” fül: mindkettő ott van, az okkal', /teszt alatt van/.test((await dT.textContent().catch(() => '')) ?? '') && /Félretetted/.test((await dK.textContent().catch(() => '')) ?? ''));
          check('„Várakozik” fül: nincs vízszintes túlcsordulás', await noOverflow());
          await page.screenshot({ path: `${SHOTS}/p62-varakozik.png` });
          await dK.locator('[data-testid=task-unpark]').click(); await dK.waitFor({ state: 'detached', timeout: 10000 }).catch(() => null);
          await page.goto(BASE + '/feladatok?n=kiosztas');
          check('visszavett feladat újra a teendők között', await dK.count() === 1);
          await db.query(`DELETE FROM todos WHERE title IN ('E2E Dönts a finanszírozási kérésről', 'E2E Kérj képernyőképeket')`);
        }
        const asg0 = await one(`SELECT id FROM qa_assignments WHERE game_id = $1`, [gt.game]);
        if (asg0) { await page.goto(BASE + `/teszteles/${asg0.id}`); await db.query(`UPDATE qa_assignments SET status = 'cancelled' WHERE id = $1`, [asg0.id]); }
        // Játékok: húzás
        const cdpG = await page.context().newCDPSession(page);
        await page.goto(BASE + '/jatekok?q=' + encodeURIComponent(gt.name)); await page.waitForSelector('[data-testid=games]');
        const sw = page.locator('[data-testid=swipe]').filter({ has: page.locator(`a[href="/jatekok/${gt.game}"]`) }).first();
        check('Játékok: a levélből jött, pontozott játék húzható, magyarázattal', await sw.count() === 1 && await page.isVisible('[data-testid=lead-hint]'));
        await sw.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
        await page.screenshot({ path: `${SHOTS}/p61-jatekok-huzhato.png` });
        const gb = await sw.locator('.p-title').boundingBox(), gy = gb.y + gb.height / 2, gx = 195;
        await cdpG.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: gx, y: gy }] });
        for (let i = 1; i <= 12; i++) { await cdpG.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: gx + (170 * i) / 12, y: gy }] }); await page.waitForTimeout(12); }
        await cdpG.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForSelector('[data-testid=lead-done]', { timeout: 10000 }).catch(() => null);
        const lc = await one(`SELECT choice, status FROM lead_choices WHERE thread_id = $1`, [gt.thread]);
        check('Játékok, húzás jobbra: érdekel; projekt nem lesz belőle', lc?.choice === 'tovabb' && !(await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [gt.thread])).project_id, JSON.stringify(lc));
        await page.goto(BASE + '/jatekok'); await page.waitForSelector('[data-testid=games]');
        await page.waitForSelector(`[data-testid=game-card] a[href="/jatekok/${gt.game}"]`, { state: 'attached', timeout: 10000 }).catch(() => null);
        check('Játékok: a jobbra húzott játék itt van, „Minket kerestek” jelöléssel, visszavonható', await page.locator(`[data-testid=game-card] a[href="/jatekok/${gt.game}"]`).count() > 0 && await page.isVisible('[data-testid=lead-undo]') && await noOverflow());
        await page.screenshot({ path: `${SHOTS}/p62-jatekok-tovabbvitt.png` });
        await page.click('[data-testid=lead-undo]'); await page.waitForSelector('[data-testid=lead-yes]', { timeout: 10000 }).catch(() => null);
        check('Játékok: visszavonva a játék és a levelezés visszakerül', (await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [gt.thread])).project_id === null);
        await db.query(`DELETE FROM lead_choices WHERE thread_id = $1`, [gt.thread]); await db.query(`DELETE FROM publisher_scores WHERE basis_key = 'e2e-huzas'`); await db.query(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [gt.thread, JSON.stringify(gt.links ?? [])]);
        await db.query(`UPDATE todos SET deleted_at = now() WHERE id = $1`, [td.id]);
        await cdpG.detach().catch(() => null);
      }
    }
    // visszaveszem → magamnak osztom
    await page.goto(BASE + '/feladatok?n=divizio');
    await page.locator('[data-testid=task]:has-text("E2E: store link") [data-testid=task-back]').click();
    await page.waitForSelector('[data-testid=tasks-msg]:has-text("Visszavéve")');
    await page.goto(BASE + '/feladatok?n=kiosztas');
    await card.locator('[data-testid=task-target]').selectOption(me.id);
    await card.locator('[data-testid=task-assign]').click();
    await page.waitForSelector('[data-testid=tasks-msg]:has-text("Kiosztva: Dani")');
    await page.goto(BASE + '/feladatok?n=ember');
    check('embernek kiosztva: „Rád vár”', await page.isVisible('[data-testid=tasks-mine]') && (await one(`SELECT owner_id FROM todos WHERE id = $1`, [tk.id])).owner_id === me.id);
    await page.click('[data-testid=task]:has-text("E2E: store link") [data-testid=task-open]');
    await page.waitForSelector('[data-testid=task-detail]');
    await page.selectOption('[data-testid=task-detail] [data-testid=task-status]', 'folyamatban');
    await page.waitForSelector('[data-testid=tasks-msg]:has-text("Mentve")');
    check('státusz módosítva', (await one(`SELECT status FROM todos WHERE id = $1`, [tk.id])).status === 'folyamatban');
    await page.fill('[data-testid=task-detail] [data-testid=task-note]', 'Levélben kértük');
    await page.click('[data-testid=task-detail] [data-testid=task-note-save]');
    await page.waitForSelector('[data-testid=task-events]:has-text("Levélben kértük")');
    const evs = (await db.query(`SELECT kind FROM todo_events WHERE todo_id = $1 ORDER BY id`, [tk.id])).rows.map((r) => r.kind);
    check('napló: létrehozás, kiosztás, visszavétel, felelős, státusz, megjegyzés', JSON.stringify(evs) === JSON.stringify(['letrehozva', 'divizio', 'divizio', 'felelos', 'statusz', 'megjegyzes']), evs.join(','));
    check('feladatok: nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/96-feladatok.png` });
    const r = await page.request.put(BASE + `/api/tasks/${tk.id}`, { data: { status: 'blokkolt' } });
    check('blokkolt csak indokkal', r.status() === 409);
    await page.request.put(BASE + `/api/tasks/${tk.id}`, { data: { status: 'blokkolt', blockedReason: 'Nem válaszolnak' } });
    await page.goto(BASE + '/feladatok?n=elakadt');
    await page.waitForSelector('[data-testid=tasks]');
    check('régi „elakadt” link → Emberre vár: a blokkolt feladat itt, az okkal', ((await page.textContent('[data-testid=task]:has-text("E2E: store link")').catch(() => '')) ?? '').includes('Nem válaszolnak'));
    await page.screenshot({ path: `${SHOTS}/97-feladatok-elakadt.png` });
    await page.goto(BASE + '/ma');
    const own = Number(await page.textContent('[data-testid=ma-tasks] b')); await page.click('[data-testid=ma-tasks]'); await page.waitForSelector('[data-testid=tasks]');
    check('Ma oldal: „saját feladat” csempe → „Emberre vár” nézet (elöl a sajátjaim)', own > 0 && page.url().includes('n=ember') && Number(((await page.textContent('[data-testid=tab-ember]')) ?? '').match(/\d+/)?.[0]) >= own, `${own} ${page.url()}`);
    await page.goto(BASE + '/ma');
    check('Ma: továbbra is a csempékkel kezdődik', await page.evaluate(() => document.querySelector('[data-testid=overview]')?.firstElementChild?.getAttribute('data-testid') === 'kpis'));
  }

  // 29. Hibajavítás: ingyenes levelezőcím (gmail.com) partner domainként rossz projekthez kötötte a leveleket (Snowball VR → METAL RAGE)
  {
    const pr = await one(`INSERT INTO projects (name, kind, partner_domains) VALUES ('E2E Metal Rage', 'asztalon', '{gmail.com}') RETURNING id`);
    const th = await one(`INSERT INTO mail_threads (provider, provider_thread_id, subject, project_id, state) VALUES ('demo', 'e2e-snowball', 'Snowball VR, a finished Quest game looking for a publisher', $1, 'valaszra_var') RETURNING id`, [pr.id]);
    await db.query(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
      VALUES ($1, 'e2e-snowball-1', 'in', 'snowball.dev@gmail.com', 'Solo Dev', '{info@arctavia.games}', 'Snowball VR, a finished Quest game looking for a publisher', 'Hi, my game is out on Quest.', now())`, [th.id]);
    const r = await page.request.put(BASE + `/api/projects/${pr.id}`, { data: { partner_domains: ['gmail.com'] } });
    check('gmail.com kézzel sem menthető partner domainnek (409)', r.status() === 409 && ((await r.json()).error ?? '').includes('ingyenes'));
    execSync(`npx tsx -e "import('./src/lib/project-links.ts').then(m => m.cleanupFreePartnerDomains()).then(() => process.exit(0))"`, { stdio: 'pipe' });   // a worker egyszeri javítása
    check('egyszeri javítás: a gmail.com kikerült a partner domainek közül', JSON.stringify((await one(`SELECT partner_domains FROM projects WHERE id = $1`, [pr.id])).partner_domains) === '[]');
    await page.goto(BASE + '/asztalon');
    await page.waitForSelector('[data-testid=link-review-list]');
    check('Asztalon: „levél lehet rossz projektben” lista a Snowball VR levéllel', ((await page.textContent('[data-testid=link-review-list]')) ?? '').includes('Snowball VR'));
    check('asztalon: nincs vízszintes túlcsordulás', await noOverflow());
    await page.goto(BASE + `/levelek/${th.id}`);
    await page.waitForSelector('[data-testid=link-review]');
    check('levélnézet: „Lehet, hogy rossz projekt” figyelmeztetés az okkal', ((await page.textContent('[data-testid=link-review]')) ?? '').includes('gmail.com'));
    check('levél: magától nem vált le (még a projektben)', (await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [th.id])).project_id === pr.id);
    await page.screenshot({ path: `${SHOTS}/98-rossz-projekt.png` });
    await page.click('[data-testid=link-review-detach]');
    await page.waitForSelector('[data-testid=link-review]', { state: 'detached' });
    check('Leválasztom: a levél kikerült a projektből', (await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [th.id])).project_id === null);
    await page.goto(BASE + '/projektek');
    check('Projektek: üres lista nem jelenik meg', !(await page.isVisible('[data-testid=link-review-list]')));
  }

  // 30. 5.2 Tanítható agent: „Mit változtassak?” a kártyán, közös utasítássor, szabálytár (levél nem megy ki)
  {
    const t = await one(`SELECT t.id, d.id AS draft_id, d.version, d.to_addrs, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound
      FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
      WHERE t.state = 'valaszra_var' AND t.category = 'normal' AND NOT t.internal AND t.hidden_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM send_approvals a JOIN send_jobs j ON j.approval_id = a.id WHERE a.draft_id = d.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))
      ORDER BY t.created_at LIMIT 1`);
    const outBefore = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
    await page.goto(BASE + `/levelek/${t.id}`);
    await page.waitForSelector('[data-testid=coach-box]');
    check('levélnézet: „Mit változtassak?” doboz gyorsgombokkal', (await page.locator('[data-testid=coach-quick]').count()) === 4);
    await page.fill('[data-testid=coach-text]', 'Mostantól mindig kérj store linket a pitcheknél');
    await page.click('[data-testid=coach-send]');
    await page.waitForSelector('[data-testid=coach-item]:has-text("Feldolgozásra vár")');
    const cr = await one(`SELECT id, status, draft_version FROM coach_requests WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.id]);
    check('kérés rögzítve a látott tervezet-verzióval', cr?.status === 'var' && cr.draft_version === t.version);
    // a chat (Claude) feldolgozása – a valódi betöltési végponton, betöltési kulccsal
    const me = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const ingestKey = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${me.id}', 'e2e-coach')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const body = 'Hi,\n\nThank you for reaching out. Could you share the store link and a short gameplay video so we can take a closer look?\n\nBest regards,\nThe Arctavia Team';
    const r = await page.request.post(BASE + '/api/ingest/coach', { headers: { authorization: `Bearer ${ingestKey}` }, data: { items: [{ requestId: cr.id, answer: 'Beletettem a store link kérését.',
      drafts: [{ threadId: t.id, expectVersion: t.version, lastInboundMessageId: t.last_inbound, summary: 'Megköszönjük, store linket és videót kérünk.', body, lang: 'en' }],
      rule: { text: 'Játék-pitchnél mindig kérj store linket.', scope: 'játék-pitch', exceptions: '' } }] } });
    const rj = await r.json();
    check('chat-betöltés: új tervezet-verzió elfogadva', r.status() === 200 && rj.results?.[0]?.drafts?.[0]?.ok === true, JSON.stringify(rj));
    const d = await one(`SELECT version, body, to_addrs FROM drafts WHERE id = $1`, [t.draft_id]);
    check('tervezet: új verzió, a címzett nem változott', d.version === t.version + 1 && d.body === body && JSON.stringify(d.to_addrs) === JSON.stringify(t.to_addrs));
    await page.reload();
    await page.waitForSelector('[data-testid=coach-item]:has-text("Kész")');
    check('a válasz és a szabályjavaslat a kártyán', ((await page.textContent('[data-testid=coach-items]')) ?? '').includes('Beletettem') && await page.isVisible('[data-testid=rule-suggestion]'));
    check('a levél szövege az új változat', (await page.inputValue('[data-testid=draft-body]')).includes('store link'));
    await page.locator('[data-testid=coach-box]').screenshot({ path: `${SHOTS}/99-mit-valtoztassak.png` });
    await page.click('[data-testid=rule-save-common]');
    await page.waitForSelector('[data-testid=rule-suggestion]', { state: 'detached' });
    check('„Mentés közös szabályként”: aktív közös szabály', (await one(`SELECT status, kind FROM reply_rules WHERE text = 'Játék-pitchnél mindig kérj store linket.'`))?.status === 'aktiv');
    await page.click('[data-testid=draft-history] > summary');
    check('tervezet változatai visszanézhetők', (await page.locator('[data-testid=draft-history] details').count()) >= 1);
    check('levélnézet (coach): nincs vízszintes túlcsordulás', await noOverflow());
    // közös utasítássor a Levelek tetején
    await page.goto(BASE + '/levelek');
    await page.waitForSelector('[data-testid=command-bar]');
    await page.click('[data-testid=command-bar] > summary');
    await page.fill('[data-testid=command-text]', 'A VR-pitcheknél kérdezz rá a Quest-verzióra');
    await page.click('[data-testid=command-send]');
    await page.waitForSelector('[data-testid=command-recent]:has-text("Quest-verzióra")');
    check('közös utasítás rögzítve (célpont nélkül a chat választ)', (await one(`SELECT thread_id, status FROM coach_requests WHERE text LIKE 'A VR-pitcheknél%'`))?.status === 'var');
    check('levelek (utasítássor): nincs vízszintes túlcsordulás', await noOverflow());
    await page.locator('[data-testid=command-bar]').screenshot({ path: `${SHOTS}/100-kozos-utasitas.png` });
    // szabálytár
    await page.click('[data-testid=rules-link]');
    await page.waitForSelector('[data-testid=rule]');
    check('szabálytár: a közös szabály aktív, jóváhagyóval', ((await page.textContent('[data-testid=rule]:has-text("store linket")')) ?? '').includes('jóváhagyta'));
    await page.fill('[data-testid=rule-new-text]', 'Magyar partnernek tegezve írj.');
    await page.selectOption('[data-testid=rule-new-kind]', 'szemelyes');
    await page.click('[data-testid=rule-new-save]');
    await page.waitForSelector('[data-testid=rule]:has-text("tegezve")');
    check('saját szabály mentve és aktív', (await one(`SELECT status, kind FROM reply_rules WHERE text = 'Magyar partnernek tegezve írj.'`))?.kind === 'szemelyes');
    check('szabálytár: nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/101-szabalyok.png`, fullPage: true });
    // ütköző szabályok (Dani 2026-12-19: „álljon meg a küldés”) + szabályjavaslat a javításokból
    {
      const meU = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
      const ck = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${meU.id}', 'e2e-rule-conflicts')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
      const cAuth = { authorization: `Bearer ${ck}` };
      await page.fill('[data-testid=rule-new-text]', 'Játék-pitchnél soha ne kérj store linket, amíg nem játszottunk vele.');
      await page.selectOption('[data-testid=rule-new-kind]', 'vallalati');
      await page.click('[data-testid=rule-new-save]');
      await page.waitForSelector('[data-testid=rule]:has-text("soha ne kérj")');
      const g = await (await page.request.get(BASE + '/api/ingest/rule-conflicts', { headers: cAuth })).json();
      const ra = g.companyRules.find((r) => r.text === 'Játék-pitchnél mindig kérj store linket.'), rb = g.companyRules.find((r) => r.text.startsWith('Játék-pitchnél soha'));
      check('ütközés-ellenőrzés kell (a szabályok változtak), mindkét szabály a listában', g.needed === true && !!ra && !!rb);
      const fake = await (await page.request.post(BASE + '/api/ingest/rule-conflicts', { headers: cAuth, data: { stamp: g.stamp, conflicts: [{ ruleA: ra.id, versionA: ra.version, quoteA: 'mindig küldj buildet', ruleB: rb.id, versionB: rb.version, quoteB: 'soha ne kérj store linket', explanation: 'Kitalált idézet próbája – el kell utasítani.' }] } })).json();
      check('kitalált idézettel nem jelezhető ütközés', fake.accepted === 0);
      const okc = await (await page.request.post(BASE + '/api/ingest/rule-conflicts', { headers: cAuth, data: { stamp: g.stamp, conflicts: [{ ruleA: ra.id, versionA: ra.version, quoteA: 'mindig kérj store linket', ruleB: rb.id, versionB: rb.version, quoteB: 'soha ne kérj store linket', explanation: 'Az egyik mindig kéri a store linket, a másik tiltja – egyszerre nem tartható be.' }] } })).json();
      check('szó szerinti idézettel az ütközés felkerül', okc.accepted === 1 && okc.checkSaved === true);
      // szabályjavaslat két különböző levelezés javításából (a kártyán a forrás látszik)
      const th = (await db.query(`SELECT id, subject FROM mail_threads WHERE NOT internal ORDER BY subject LIMIT 2`)).rows;
      await db.query(`INSERT INTO reply_rules (text, scope, kind, status, proposed_by, evidence) VALUES ('Első válaszban kérj rövid gameplay-videót.', '', 'vallalati', 'javaslat', 'ai', $1)`,
        [JSON.stringify(th.map((t, i) => ({ kind: 'edit', id: `x:${i}`, quote: 'Could you also share a short gameplay video?', threadId: t.id, subject: t.subject })))]);
      await page.reload();
      await page.waitForSelector('[data-testid=rule-conflict]');
      const cTxt = (await page.textContent('[data-testid=rule-conflict]')) ?? '';
      check('Szabályok: „Ütköző szabályok” kártya – mindkét szabály, az ütköző rész és a megálló témák (minden téma)', cTxt.includes('mindig kérj store linket') && cTxt.includes('soha ne kérj') && cTxt.includes('minden téma'));
      check('szabályjavaslat: a javítások forrása látszik', ((await page.textContent('[data-testid=rule-evidence]')) ?? '').includes('gameplay video'));
      check('szabálytár (ütközés): nincs vízszintes túlcsordulás', await noOverflow());
      await page.locator('[data-testid=rule-conflict]').screenshot({ path: `${SHOTS}/p29-utkozo-szabalyok.png` });
      await page.locator('[data-testid=rule-evidence]').locator('xpath=ancestor::li[1]').screenshot({ path: `${SHOTS}/p30-szabalyjavaslat.png` });
      await page.click('[data-testid=conflict-b-off]');
      await page.waitForSelector('[data-testid=rule-conflict]', { state: 'detached' });
      check('„2. kikapcsolása”: a 2. szabály kikapcsolva, az ütközés megoldva', (await one(`SELECT status FROM reply_rules WHERE id = $1`, [rb.id])).status === 'inaktiv'
        && (await one(`SELECT status, decision FROM rule_conflicts ORDER BY created_at DESC LIMIT 1`)).decision === 'b_ki');
    }
    check('5.2: egyetlen levél sem ment ki', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outBefore);
  }

  // 31. 5.3 Önállósági kapu: kérdéssor, próbakör a régi leveleken, bekapcsolás (rögtön éles), majd vissza próbaüzemre (levél nem megy ki)
  {
    const outBefore = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
    const me = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const ingestKey = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${me.id}', 'e2e-autonomy')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const auth = { authorization: `Bearer ${ingestKey}` };
    await page.goto(BASE + '/levelek');
    await page.click('[data-testid=autonomy-link]');
    await page.waitForSelector('[data-testid=autonomy]');
    check('önállóság: 11 téma (az új „Folytatás” is), mind jóváhagyásos, a bekapcsolás tiltva', (await page.locator('section[data-testid^=cat-][data-mode=jovahagyas]').count()) === 11
      && await page.locator('[data-testid=cat-folytatas] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-build_elobb] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-lezaras] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-qa_visszajelzes] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-nemleges] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-store_link] [data-testid=cat-activate]').isDisabled());
    check('a kapu kiírja, mi hiányzik (20 eset)', ((await page.textContent('[data-testid=cat-store_link] [data-testid=gate-missing]')) ?? '').includes('/20'));
    check('creator, utánkövetés, köszönő és elutasítás: kapu nélkül is bekapcsolható (Dani 2026-12-15 / 12-16), a többinél nem',
      await page.locator('[data-testid=cat-creator_rutin] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-utankovetes] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-koszono] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-elutasitas] [data-testid=cat-activate]').isEnabled()
      && await page.locator('[data-testid=cat-elso_pitch] [data-testid=cat-activate]').isDisabled()
      && ((await page.textContent('[data-testid=cat-creator_rutin] [data-testid=gate-optional]')) ?? '').includes('feltételek nélkül')
      && (await page.locator('[data-testid=cat-store_link] [data-testid=gate-optional]').count()) === 0);
    await page.locator('[data-testid=cat-creator_rutin]').screenshot({ path: `${SHOTS}/111-creator-kapu-nelkul.png` });
    // „Miért nem ment ki magától?” (Dani 2026-12-15): minden várakozó válasznál látszik az ok; kikapcsolt témánál semmi nem mehet ki
    const waitItems = page.locator('[data-testid=auto-waiting-item]');
    const nWait = await waitItems.count();
    check('„Miért nem ment ki magától?”: a várakozó válaszok és az okuk látszik (minden téma ki → egyik sem megy ki)',
      nWait > 0 && (await page.locator('[data-testid=auto-waiting-item][data-ready="1"]').count()) === 0
      && (await page.locator('[data-testid=auto-waiting-item] [data-testid=auto-waiting-reasons]').count()) === nWait
      && (await page.locator('[data-testid=auto-waiting-reasons] li[data-code=nincs_tema], [data-testid=auto-waiting-reasons] li[data-code=tema_ki]').count()) >= nWait);
    await page.locator('[data-testid=auto-waiting]').screenshot({ path: `${SHOTS}/112-miert-nem-ment-ki.png` });
    const gw = await (await page.request.get(BASE + '/api/ingest/autonomy', { headers: auth })).json();
    check('a chat is látja a várakozó válaszok okát (csak kódok, levélszöveg nélkül)', Array.isArray(gw.waiting) && gw.waiting.length === nWait
      && gw.waiting.every((w) => Array.isArray(w.reasons) && !('body' in w)));
    // ellenőrző kérdéssor: kérés → a chat kérdése → válasz = közös szabály
    await page.click('[data-testid=cat-store_link] [data-testid=cat-calibration]');
    await page.waitForSelector('[data-testid=cat-store_link] [data-testid=cat-calibration]:has-text("készül")');
    const g = await (await page.request.get(BASE + '/api/ingest/autonomy', { headers: auth })).json();
    check('a chat megkapja a kérdéssor-kérést', g.calibrationRequests?.[0]?.category === 'store_link');
    const rq = await page.request.post(BASE + '/api/ingest/autonomy', { headers: auth, data: { calibration: [{ requestId: g.calibrationRequests[0].requestId, category: 'store_link',
      question: 'Ha egy játékbeküldésből hiányzik a store link, mit tegyen az agent?', options: [{ label: 'Kérje be udvariasan', rule: 'Hiányzó store linknél kérd be udvariasan, más feltétel nélkül.' }, { label: 'Ember döntsön', rule: '' }] }] } });
    check('kérdés betöltve', rq.status() === 200 && (await rq.json()).questions === 1);
    await page.reload();
    await page.waitForSelector('[data-testid=question]');
    await page.locator('[data-testid=question]').first().screenshot({ path: `${SHOTS}/102-ellenorzo-kerdes.png` });
    await page.click('[data-testid=question-option] >> nth=0');
    await page.waitForSelector('[data-testid=question]', { state: 'detached' });
    check('a válaszból aktív közös szabály lett', (await one(`SELECT status, kind FROM reply_rules WHERE text LIKE 'Hiányzó store linknél%'`))?.status === 'aktiv');
    // próbakör a régi leveleken
    await page.click('[data-testid=shadow-create]');
    await page.waitForSelector('[role=status]:has-text("próbakörbe")');
    const sg = await (await page.request.get(BASE + '/api/ingest/autonomy', { headers: auth })).json();
    check('próbakör: a chat megkapja a régi leveleket', (sg.shadowTests?.length ?? 0) >= 1, String(sg.shadowTests?.length));
    check('próbakör: a chat csak a bejövő levélig látja a levelezést', sg.shadowTests.every((t) => t.messages[t.messages.length - 1].direction === 'in'));
    const items = sg.shadowTests.map((t, i) => i === 0
      ? { testId: t.testId, category: 'store_link', summary: 'Megköszönjük, és bekérjük a store linket.', body: 'Hi,\n\nThank you for reaching out. Could you share the store link so we can take a closer look?\n\nBest regards,\nThe Arctavia Team', lang: 'en' }
      : { testId: t.testId, skip: 'Nem rutin téma.' });
    const sr = await page.request.post(BASE + '/api/ingest/autonomy', { headers: auth, data: { shadow: items } });
    check('próbakör: a válasz betöltve', sr.status() === 200 && (await sr.json()).shadow?.[0]?.ok === true);
    await page.reload();
    await page.waitForSelector('[data-testid=shadow-item]');
    await page.locator('[data-testid=shadow-item]').first().screenshot({ path: `${SHOTS}/103-probakor.png` });
    await page.click('[data-testid=shadow-good]');
    await page.waitForSelector('[data-testid=shadow-item]', { state: 'detached' });
    check('próbakör: az értékelés ellenőrzött eset lett', (await one(`SELECT count(*)::int AS n FROM autonomy_cases WHERE source = 'proba' AND category = 'store_link'`)).n === 1);
    // célzott próbakör: utánkövetés (a demóban nincs régi emlékeztető → őszinte „nem találtam”), creator gomb látszik
    check('célzott próbakör: creator- és utánkövetés-gomb', await page.isVisible('[data-testid=shadow-create-creator]') && await page.isVisible('[data-testid=shadow-create-followup]'));
    await page.click('[data-testid=shadow-create-followup]');
    await page.waitForSelector('[role=status]:has-text("régi levél")');
    check('utánkövetés-próbakör: visszajelzés a találatról', /Nem találtam ilyen régi levelet|régi levél került a próbakörbe/.test(await page.locator('[role=status]').first().innerText()));
    await page.locator('[data-testid=shadow]').screenshot({ path: `${SHOTS}/110-celzott-probakor.png` });
    // a kapu teljesül (a további 19 eset itt adatbázisból: korábbi jóváhagyások helyett) → admin bekapcsolja (rögtön éles), majd próbaüzemre vált
    await db.query(`INSERT INTO autonomy_cases (category, source, verdict, ref_id) SELECT 'store_link', 'eles', 'jo', gen_random_uuid() FROM generate_series(1, 19)`);
    await page.reload();
    await page.waitForSelector('[data-testid=cat-store_link] [data-testid=gate-ok]');
    await page.locator('[data-testid=cat-store_link]').screenshot({ path: `${SHOTS}/108-bekapcsolas-eles.png` });
    await page.click('[data-testid=cat-store_link] [data-testid=cat-activate]');
    await page.waitForSelector('[data-testid=cat-store_link][data-mode=auto][data-dry="0"]');
    check('bekapcsolva: rögtön élesben (próbaüzem nélkül)', (await one(`SELECT mode, dry_run FROM autonomy_categories WHERE key = 'store_link'`))?.dry_run === false);
    await page.click('[data-testid=cat-store_link] [data-testid=cat-dry]');
    await page.waitForSelector('[data-testid=cat-store_link][data-mode=auto][data-dry="1"]');
    check('visszaváltva próbaüzemre', (await one(`SELECT mode, dry_run FROM autonomy_categories WHERE key = 'store_link'`))?.dry_run === true);
    // mindig saját, friss levél + választerv – a megmaradt mintatervezetek közt jogi / kézi is lehet, amit az app helyesen nem küld magától
    const d = await (async () => {
        await db.query(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
          VALUES ('e2e-auto-1', 't-e2e-auto', 'in', 'ivy@emberlight.example', 'Ivy', '{info@arctavia.games}', '{}', 'Emberlight – store link', 'Hi, here is our pitch for Emberlight.', '{}', now(), true)`);
        execSync(`npx tsx -e "import('./src/lib/inbox.ts').then(m => m.syncInbox()).then(() => process.exit(0))"`, { stdio: 'pipe' });
        const t = await one(`SELECT id, last_inbound_id FROM mail_threads WHERE provider_thread_id = 't-e2e-auto'`);
        await db.query(`UPDATE mail_threads SET state = 'valaszra_var', ai_pending_at = NULL, no_reply_suggested = false WHERE id = $1`, [t.id]);
        await db.query(`DELETE FROM drafts WHERE thread_id = $1`, [t.id]);
        return one(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, source)
          VALUES ($1, $2, 'en', 'Store link bekérése.', 'Re: Emberlight – store link', $3, '{ivy@emberlight.example}', '{}', false, 'ai') RETURNING id`,
          [t.id, t.last_inbound_id, 'Hi Ivy,\n\nThank you for the pitch. Could you send us the Steam store link and a playable build?\n\nBest regards,\nThe Arctavia Team']);
      })();
    await db.query(`UPDATE drafts SET auto_category = 'store_link', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id]);
    // 2026-12-20: az első pitch-válasz csak Publisher Score után megy ki magától – a mintaadat beküldése „már pontozott”
    await db.query(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen)
      SELECT d.thread_id, 'e2e', '', '{}', 0, 100, 0, 'adat_kell' FROM drafts d WHERE d.id = $1 AND NOT EXISTS (SELECT 1 FROM publisher_scores s WHERE s.thread_id = d.thread_id)`, [d.id]);
    // 2026-12-28: a korábbi lépésből nyitott, cél nélküli közös utasítás alatt helyesen semmi nem megy ki – itt lezárjuk
    await db.query(`UPDATE coach_requests SET status = 'visszavonva' WHERE status = 'var' AND thread_id IS NULL`);
    const tick = execSync(`npx tsx -e "import('./src/lib/autonomy.ts').then(m => m.autoSendTick()).then((r) => { console.log('TICK=' + JSON.stringify(r)); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/TICK=(\S+)/)[1];
    check('próbaüzem: rögzítette, mit küldene', JSON.parse(tick).dry === 1 && JSON.parse(tick).sent === 0, tick);
    await page.reload();
    await page.waitForSelector('[data-testid=auto-item]:has-text("Próbaüzem")');
    check('önállóság: nincs vízszintes túlcsordulás', await noOverflow());
    // Dani 2026-12-27: mennyi levél megy ki magától – hányadik levelünk szerint, időszak-választóval
    await page.click('[data-testid=share-all]');
    const sum = await page.textContent('[data-testid=share-sum]');
    const ords = await page.$$eval('[data-testid=share-ordinal] tbody tr', (r) => r.map((x) => Number(x.children[1].textContent)));
    check('kimutatás: a sorszám szerinti sorok összege = az összes levél', ords.length > 0 && ords.reduce((x, y) => x + y, 0) === Number(sum.match(/(\d+) levélből/)?.[1]), `${sum} | ${ords}`);
    await page.click('[data-testid=auto-share] details summary');
    check('kimutatás: nincs vízszintes túlcsordulás, a táblázat elfér a kártyán', await noOverflow()
      && await page.$eval('[data-testid=auto-share]', (c) => [...c.querySelectorAll('table')].every((t) => t.getBoundingClientRect().right <= c.getBoundingClientRect().right + 1)));
    await (await page.$('[data-testid=auto-share]')).screenshot({ path: `${SHOTS}/127-mennyi-megy-magatol.png` });
    await page.screenshot({ path: `${SHOTS}/104-onallo-valaszolas.png`, fullPage: true });
    await page.click('[data-testid=cat-store_link] [data-testid=cat-pause]');
    await page.waitForSelector('[data-testid=cat-store_link][data-mode=jovahagyas]');
    check('vissza jóváhagyásra', (await one(`SELECT mode FROM autonomy_categories WHERE key = 'store_link'`))?.mode === 'jovahagyas');
    check('5.3: egyetlen levél sem ment ki', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outBefore);
  }

  {
    // 32) Hangasszisztens „B”: Claude-csatlakozó (MCP + OAuth) – alapból KI, admin kapcsolja; belépés + jóváhagyás; csak olvasás
    const { createHash, randomBytes } = await import('node:crypto');
    const CB = 'https://claude.ai/api/mcp/auth_callback';
    check('Claude-csatlakozó: alapból KI (regisztráció tiltva)', (await fetch(BASE + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [CB] }) })).status === 403);
    await page.goto(BASE + '/beallitasok');
    await page.locator('[data-testid=mcp-panel]').scrollIntoViewIfNeeded();
    check('Beállítások: a csatlakozó címe látszik', ((await page.textContent('[data-testid=mcp-url]')) ?? '').endsWith('/api/mcp'));
    await page.check('[data-testid=mcp-toggle]');
    await page.waitForSelector('[data-testid=mcp-panel] [role=status]:has-text("Mentve")');
    check('admin bekapcsolta', (await one(`SELECT value FROM app_settings WHERE key = 'mcp.enabled'`))?.value === true);
    const reg = await (await fetch(BASE + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CB] }) })).json();
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const auth = `/oauth/authorize?response_type=code&client_id=${reg.client_id}&redirect_uri=${encodeURIComponent(CB)}&code_challenge=${challenge}&code_challenge_method=S256&state=e2e-allapot`;
    const ctxC = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    let landed = '';
    await ctxC.route('https://claude.ai/**', (r) => { landed = r.request().url(); return r.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }); });
    const pc = await ctxC.newPage();
    pc.on('pageerror', (e) => errors.push('consent: ' + e.message));
    await pc.goto(BASE + auth);
    check('belépés nélkül a belépő oldalra visz, visszatérési címmel', pc.url().includes('/belepes?vissza=') && await pc.isVisible('[data-testid=login-oauth-note]'));
    await pc.fill('#email', 'mark.ablonczy@arctavia.games');
    await pc.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
    await pc.click('button:has-text("Belépés")');
    await pc.waitForSelector('[data-testid=oauth-allow]');
    check('belépés után a jóváhagyó oldal (Csapattag)', pc.url().includes('/oauth/authorize') && ((await pc.textContent('[data-testid=oauth-consent]')) ?? '').includes('Csak olvasás'));
    check('jóváhagyó oldal: nincs vízszintes túlcsordulás', await pc.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await pc.screenshot({ path: `${SHOTS}/105-claude-jovahagyas.png`, fullPage: true });
    await pc.click('[data-testid=oauth-allow]');
    for (let i = 0; i < 50 && !landed; i++) await pc.waitForTimeout(100);
    const back = landed ? new URL(landed) : null;
    check('engedélyezés után vissza a Claude-hoz kóddal és állapottal', !!back && back.searchParams.get('state') === 'e2e-allapot' && (back.searchParams.get('code') ?? '').startsWith('mc_'), landed.slice(0, 60));
    await ctxC.close();
    const tok = await (await fetch(BASE + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: back?.searchParams.get('code') ?? '', client_id: reg.client_id, redirect_uri: CB, code_verifier: verifier }) })).json();
    const mcp = (body) => fetch(BASE + '/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok.access_token}` }, body: JSON.stringify(body) }).then((r) => r.json());
    const init = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } });
    check('MCP: kapcsolat (initialize)', init.result?.serverInfo?.name === 'arctavia-desk');
    const day = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mai_attekintes', arguments: {} } });
    const dayData = JSON.parse(day.result?.content?.[0]?.text ?? '{}');
    const tile = await one(`SELECT count(*)::int AS n FROM mail_threads t WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var'`);
    check('MCP: „Mi van ma?” – a szám = a Ma oldal „válaszra vár” csempéje', dayData.szamok?.valaszra_varo_levelezes === tile.n, `${dayData.szamok?.valaszra_varo_levelezes} = ${tile.n}`);
    await page.reload();
    await page.waitForSelector('[data-testid=mcp-grants]');
    check('Beállítások: Márk hozzáférése látszik', ((await page.textContent('[data-testid=mcp-grants]')) ?? '').includes('Márk'));
    await page.locator('[data-testid=mcp-panel]').screenshot({ path: `${SHOTS}/106-claude-csatlakozo-beallitas.png` });
    await page.click('[data-testid=mcp-revoke]');
    await page.waitForSelector('[data-testid=mcp-grants]', { state: 'detached' });
    const after = await fetch(BASE + '/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }) });
    check('visszavonás után a kulcs nem él (401)', after.status === 401);
    await page.uncheck('[data-testid=mcp-toggle]');
    await page.waitForSelector('[data-testid=mcp-panel] [role=status]:has-text("Mentve")');
  }

  {
    // 33) 16.1 Feladat-javaslatok a levelekből – jóváhagyásos: Elfogadom → feladat, Elvetem → nem jön vissza
    const th = await one(`SELECT id, coalesce(nullif(topic, ''), subject) AS title FROM mail_threads WHERE hidden_at IS NULL AND NOT internal ORDER BY last_message_at DESC LIMIT 1`);
    await db.query(`INSERT INTO task_suggestions (thread_id, title, norm_title, reason, kind, priority, owner_id) VALUES
      ($1, 'E2E: döntés a kiadásról', 'e2e döntés a kiadásról', 'A fejlesztő a döntésünkre vár.', 'dontes_elokeszites', 'magas', (SELECT id FROM users WHERE email = 'dani@arctavia.games')),
      ($1, 'E2E: build kipróbálása', 'e2e build kipróbálása', 'Megjött a demó.', 'qa', 'kozepes', NULL)`, [th.id]);
    await page.goto(BASE + '/ma');
    check('Ma: a javaslatok száma a csempén', (await page.textContent('[data-testid=ma-task-suggestions] b')) === '2');
    const asg = Number(((await page.textContent('[data-testid=ma-tasks-assign]').catch(() => '')) ?? '').match(/\d+/)?.[0] ?? 0);
    await page.click('[data-testid=ma-task-suggestions]'); await page.waitForSelector('[data-testid=tab-kiosztas]');
    check('Ma: a kiosztásra váró feladatok száma a csempén = a Feladatok fülén', Number(((await page.textContent('[data-testid=tab-kiosztas]')) ?? '').match(/\d+/)?.[0]) === asg, String(asg));
    await page.goto(BASE + '/feladatok');
    await page.waitForSelector('[data-testid=task-suggestions]');
    check('Feladatok: 2 javaslat, a levelezésre mutat', (await page.locator('[data-testid=task-suggestion]').count()) === 2 && await page.isVisible(`[data-testid=task-suggestion] a[href="/levelek/${th.id}"]`));
    check('Feladatok (javaslatok): nincs vízszintes túlcsordulás', await noOverflow());
    await page.screenshot({ path: `${SHOTS}/107-feladat-javaslatok.png`, fullPage: true });
    const first = page.locator('[data-testid=task-suggestion]:has-text("E2E: döntés a kiadásról")');
    await first.locator('[data-testid=suggestion-owner]').selectOption({ label: 'Márk' });
    await first.locator('[data-testid=suggestion-accept]').click();
    await page.waitForSelector('[data-testid=task-suggestion]:has-text("E2E: döntés a kiadásról")', { state: 'detached' });
    const todo = await one(`SELECT t.source, t.source_ref, u.email FROM todos t LEFT JOIN users u ON u.id = t.owner_id WHERE t.title = 'E2E: döntés a kiadásról' AND t.deleted_at IS NULL`);
    check('Kiosztom → feladat Márknak, forrás: levél', todo?.source === 'level' && todo?.source_ref === th.id && todo?.email === 'mark.ablonczy@arctavia.games');
    await page.locator('[data-testid=task-suggestion]:has-text("E2E: build kipróbálása") [data-testid=suggestion-reject]').click();
    await page.waitForSelector('[data-testid=task-suggestions]', { state: 'detached' });
    check('Nem kell → nincs belőle feladat, a javaslat elvetve', !(await one(`SELECT 1 AS x FROM todos WHERE title = 'E2E: build kipróbálása'`))
      && (await one(`SELECT status FROM task_suggestions WHERE title = 'E2E: build kipróbálása'`))?.status === 'elvetve');
    await page.goto(BASE + '/feladatok?n=ember');
    check('a feladatnál link a levelezésre', await page.isVisible(`[data-testid=task-thread-link][href="/levelek/${th.id}"]`));
  }

  // 33. V1.8 9. Publisher Score (1. lépés): a chat pontoz idézettel, az app számol; 60 alatt elutasító tervezet kell (levél nem megy ki)
  {
    const me = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const ingestKey = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${me.id}', 'e2e-score')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const auth = { authorization: `Bearer ${ingestKey}` };
    const th = await one(`UPDATE mail_threads SET is_pitch = true WHERE subject LIKE 'New game pitch – Rustwood%' RETURNING id, provider_thread_id`);
    // 4: a játék a Steamen csak PC, „hamarosan” dátum nélkül, se trailer, se kép (a bolti adatot az app maga nézi)
    await one(`UPDATE mail_threads SET store_check = $2 WHERE id = $1 RETURNING id`, [th.id, JSON.stringify({ key: 'e2e-ps4', at: new Date().toISOString(), verdict: 'bizonytalan', reason: '', similar: [],
      items: [{ store: 'steam', url: 'https://store.steampowered.com/app/4242/', steam: { appId: 4242, name: 'Rustwood Tactics', url: 'https://store.steampowered.com/app/4242/', fetchedAt: new Date().toISOString(),
        price: null, free: false, releaseDate: 'Coming soon', comingSoon: true, genres: ['Strategy'], vr: false, reviews: null, screenshot: null, headerImage: null, trailer: null } }] })]);
    check('Publisher Score: kulcs nélkül 401', (await fetch(BASE + '/api/ingest/scores')).status === 401);
    check('Projektkereső: kulcs nélkül 401 (GET és POST)', (await fetch(BASE + '/api/ingest/project-leads')).status === 401
      && (await fetch(BASE + '/api/ingest/project-leads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401);
    // creator-keresések az esti futásban (Dani 2026-12-18): a chat-végpont szabályokkal; kulcs nélkül 401
    const infG = await (await page.request.get(BASE + '/api/ingest/influencers', { headers: auth })).json();
    check('Creator-keresés (esti futás): kulcs nélkül 401; kulccsal szabályok, tiltott oldalak, betöltési cím', (await fetch(BASE + '/api/ingest/influencers')).status === 401
      && Array.isArray(infG.requests) && typeof infG.remaining === 'number' && (infG.blockedHosts ?? []).includes('tiktok.com') && infG.submit === '/api/ingest/influencers'
      && /SENKIT NEM KERESEL MEG/.test((infG.howTo ?? []).join(' ')));
    // projektkereső: Quest nélküli (csak PC-s) VR-játék is megjelenik, jelölve (Dani 2026-12-18: „Jelenjenek”)
    const pcvr = await one(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage) VALUES ('E2E PCVR Gamma', 'e2e pcvr gamma', '{"PC VR"}', 'vr', 'scout', 'felderitve') RETURNING id`);
    await one(`INSERT INTO project_leads (source, ext_id, url, title, snippet, channel, views, status, game_id, game_name) VALUES ('youtube', 'e2ePCVR0001', 'https://www.youtube.com/watch?v=e2ePCVR0001',
      'E2E PCVR Gamma devlog', 'Coming to SteamVR', 'E2E Dev', 500, 'jatek', $1, 'E2E PCVR Gamma') RETURNING id`, [pcvr.id]);
    await page.goto(BASE + '/jatekok?nezet=uj&dontes=elemzes');
    const pc = page.locator('[data-testid=game-card]:has-text("E2E PCVR Gamma")').first();
    const nq = (await pc.locator('[data-testid=scout-noquest]').textContent().catch(() => '')) ?? '';
    const chip = (await pc.locator('[data-testid=scout-vr]').textContent().catch(() => '')) ?? '';
    check('Projektkereső: a Quest nélküli VR-játék kártyája megjelenik „PC VR – Quest-változat nem említve” jelöléssel, „Quest VR” címke nélkül', nq.includes('PC VR') && nq.includes('Quest-változat nem említve') && chip === 'VR (Quest nélkül)', `${nq} | ${chip}`);
    await pc.scrollIntoViewIfNeeded().catch(() => null);
    await page.screenshot({ path: `${SHOTS}/p21a-projektkereso-pcvr.png`, fullPage: true }).catch(() => null);
    // Megjelent VR / Early Access figyelés + kiadó-ellenőrzés (Dani 2026-12-20): Steam-only is; „nagyon kicsi” ≤ 3 Steam-játék, „nagyon friss” ≤ 90 napos első játék
    {
      const sp3 = await page.context().newPage();   // UI 8. szakasz: a források a Beállítások → Projektek / Játékok fülön
      await sp3.goto(BASE + '/beallitasok?f=projektek'); await sp3.waitForSelector('[data-testid=scout-sources-panel]', { timeout: 10000 }).catch(() => null);
      const srcTxt3 = async (k) => (await sp3.textContent(`[data-testid=scout-src-${k}]`).catch(() => '')) ?? '';
      check('források: Steam és Meta Quest megjelent / Early Access figyelés alapból KI', /KI/.test(await srcTxt3('steam_released'))
        && /KI/.test(await srcTxt3('quest_released')));
      const qn = await srcTxt3('quest_new');
      check('források: a vrdb.app-lista (friss Quest-játékok) alapból BE, az engedély látszik', /BE/.test(qn) && qn.includes('vrdb.app, szóban'), qn);
      await sp3.close();
      const src = (key, active) => page.evaluate(async (b) => (await fetch('/api/games/scout/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status, { key, active, note: '' });
      const noNote = await src('quest_released', true), stOn = await src('steam_released', true), stOff = await src('steam_released', false);
      check('Meta Quest megjelent figyelés: engedély-megjegyzés nélkül nem kapcsolható be (400); a Steam-figyelés megjegyzés nélkül be- és kikapcsolható', noNote === 400 && stOn === 200 && stOff === 200
        && (await one(`SELECT active FROM scout_sources WHERE key = 'steam_released'`)).active === false, `${noNote} ${stOn} ${stOff}`);
      const pc = JSON.stringify({ publisher: 'Tiny Pub E2E', flags: ['kicsi', 'friss'], likelyNone: true, status: 'ok', steamCount: 2, capped: false, firstRelease: null,
        sourceUrl: 'https://store.steampowered.com/search/results/?json=1&publisher=Tiny%20Pub%20E2E&category1=998&count=50&cc=us&l=english',
        note: 'Tiny Pub E2E: 2 Steam-játék a Steam kiadó-keresője szerint, az első megjelenése 2026-11-10.' });
      const w1 = await one(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, publisher, developer, release_watch, release_watch_on, release_watch_at, publisher_check, publisher_checked_at)
        VALUES ('E2E Watch Neon', 'e2e watch neon', '{"PC VR"}', 'vr', 'scout', 'felderitve', 'Tiny Pub E2E', 'Solo E2E', 'megjelent', current_date - 6, now(), $1::jsonb, now()) RETURNING id`, [pc]);
      await one(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/7700001/', 'store.steampowered.com/app/7700001', '7700001', 'scout') RETURNING id`, [w1.id]);
      await one(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, publisher, developer, release_watch, release_watch_on, release_watch_ea, release_watch_at)
        VALUES ('E2E Watch Beta', 'e2e watch beta', '{"PC VR"}', 'vr', 'scout', 'felderitve', 'Big Real Pub', 'Beta Dev', 'early_access', current_date - 300, true, now()) RETURNING id`);
      await page.goto(BASE + '/jatekok?nezet=uj&dontes=elemzes&allapot=megjelent');
      await page.waitForSelector('[data-testid=scout-watch-filter]');
      const names = async () => (await page.locator('[data-testid=game-card] b').allTextContents()).filter((t) => t.startsWith('E2E Watch'));
      const card = page.locator('[data-testid=game-card]:has-text("E2E Watch Neon")').first();
      const chipW = (await card.locator('[data-testid=scout-watch]').textContent().catch(() => '')) ?? '';
      const nopub = await card.locator('[data-testid=scout-nopub]').isVisible().catch(() => false);
      const pcl = (await card.locator('[data-testid=scout-pubcheck]').textContent().catch(() => '')) ?? '';
      const nq = (await card.locator('[data-testid=scout-noquest]').textContent().catch(() => '')) ?? '';
      check('„Megjelent (90 nap)” szűrő: csak a 90 napon belül megjelent játék; kártyán címke, „valószínűleg nincs kiadója” jelzés, ok és Steam-keresés link, „Quest-változat nem ismert”',
        JSON.stringify(await names()) === JSON.stringify(['E2E Watch Neon']) && chipW.startsWith('Megjelent (90 napon belül)') && nopub
        && pcl.includes('nagyon kicsi kiadó · nagyon friss kiadó') && pcl.includes('2 Steam-játék') && (await card.locator('[data-testid=scout-pubcheck] a').getAttribute('href') ?? '').includes('publisher=Tiny')
        && nq.includes('Quest-változat nem ismert'), `${JSON.stringify(await names())} | ${chipW} | ${pcl} | ${nq}`);
      await card.scrollIntoViewIfNeeded().catch(() => null);
      await card.screenshot({ path: `${SHOTS}/p33-megjelent-kiado.png` }).catch(() => null);
      await page.goto(BASE + '/jatekok?nezet=uj&dontes=elemzes&allapot=early_access');
      await page.waitForSelector('[data-testid=scout-watch-filter]');
      check('„Early Access” szűrő: csak az Early Access játék', JSON.stringify(await names()) === JSON.stringify(['E2E Watch Beta']), JSON.stringify(await names()));
      await page.goto(BASE + '/jatekok?nezet=uj&dontes=elemzes&allapot=nincs_kiado');
      await page.waitForSelector('[data-testid=scout-watch-filter]');
      check('„Valószínűleg nincs kiadója” szűrő: csak a jelzett játék', JSON.stringify(await names()) === JSON.stringify(['E2E Watch Neon']), JSON.stringify(await names()));
      await page.screenshot({ path: `${SHOTS}/p34-nincs-kiado-szuro.png`, fullPage: true }).catch(() => null);
      check('Projektkereső szűrők: nincs vízszintes túlcsordulás (iPhone 13 és 360 px)', await noOverflow() && await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    }
    // Ma, második csemposor (Dani 2026-12-18): utolsó 7 nap – új talált játék / új talált creator / kiment tartalom; a szám = a lista hossza
    {
      const srch = await one(`INSERT INTO influencer_searches (hardware, kind, channels, status) VALUES ('vr', 'kereses', '{youtube}', 'kesz') RETURNING id`);
      await one(`INSERT INTO influencer_results (search_id, channel, name, norm_key, followers, known) VALUES ($1, 'youtube', 'E2E Creator Delta', 'e2e creator delta', 48200, false) RETURNING id`, [srch.id]);
      await one(`INSERT INTO content_posts (platform, url, title, published_at) VALUES ('youtube', 'https://www.youtube.com/watch?v=e2eWEEK0001', 'E2E Poszt hét', now() - interval '1 day') RETURNING id`);
      // Dani 2026-12-25: csak a szűrőn átment játék „érkezik be” – az eddigi, pont nélküli találat nem számít
      const passed = (id, o = {}) => one(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, rubric_version, facts) VALUES ($1, 'e2e', 'E2E', '{}', 40, 70, 60, $2, 'app', 7, $3) RETURNING id`,
        [id, o.prescreen ?? 'atment', JSON.stringify({ stage: { stage: 1, stageMin: 30, stageMax: 60, available: 79, threshold: 45, prop: o.prop ?? 59, proof: o.proof ?? 'video' } })]);
      check('Ma: a szűrőn még át nem ment játék nincs az új talált játékok között', !((await (await page.request.get(BASE + '/ma/lista/ujjatek')).text()).includes('E2E PCVR Gamma')));
      await passed(pcvr.id);
      await page.goto(BASE + '/ma');
      await page.waitForSelector('[data-testid=kpis-week]');
      check('Ma: a tájékoztató számok között 2 csempe „7 nap” jelöléssel, a teendő-csempék alatt', (await page.locator('[data-testid=kpis-week] .kpi-per:text-is("7 nap")').count()) === 2
        && await page.evaluate(() => document.querySelector('[data-testid=kpis]').getBoundingClientRect().bottom <= document.querySelector('[data-testid=kpis-week]').getBoundingClientRect().top));
      await page.screenshot({ path: `${SHOTS}/p23a-ma-7nap-csempek.png` }).catch(() => null);
      const want = { ujjatek: 'E2E PCVR Gamma', ujcreator: 'E2E Creator Delta', tartalom: 'E2E Poszt hét' };
      let ok = true; const det = [];
      for (const kind of ['ujjatek', 'ujcreator', 'tartalom']) {
        // a kiment tartalom 2026-12-23 óta nem csempe, a listája él
        await page.goto(BASE + (kind === 'tartalom' ? '/ma/lista/tartalom' : '/ma'));
        if (kind !== 'tartalom') await page.waitForSelector(`[data-testid=kpi-${kind}]`);
        const n = Number(await page.textContent(kind === 'tartalom' ? '[data-testid=kpi-list-count]' : `[data-testid=kpi-${kind}] b`));
        if (kind !== 'tartalom') await page.click(`[data-testid=kpi-${kind}]`);
        await page.waitForSelector(`[data-testid=kpi-list][data-kind=${kind}]`, { timeout: 10000 });
        const rows = await page.locator('[data-testid=kpi-row]').count();
        const cnt = Number(await page.textContent('[data-testid=kpi-list-count]'));
        const has = (await page.locator(`[data-testid=kpi-row]:has-text("${want[kind]}")`).count()) === 1;
        det.push(`${kind}: ${n}/${rows}/${cnt}${has ? '' : ' (hiányzik)'}`);
        if (n !== rows || cnt !== rows || !has || n < 1) ok = false;
        if (kind === 'ujcreator') {
          check('Ma: új creator listán a csatorna és a követőszám', ((await page.locator('[data-testid=kpi-row]:has-text("E2E Creator Delta")').textContent()) ?? '').includes('YouTube · 48'));
          check('7 napos lista: nincs vízszintes túlcsordulás', await noOverflow());
          await page.screenshot({ path: `${SHOTS}/p23b-ma-uj-creatorok.png` }).catch(() => null);
        }
      }
      check('Ma: a 3 új csempe kattintható, a lista hossza = a csempe száma, és benne az új tétel', ok, det.join(' · '));
      // új talált játék lista (Dani 2026-12-25): videó, állapot, húzás jobbra = Érdekel / balra = Nem érdekel, visszavonással; levél nem indul
      {
        const sq = (id, o) => ({ store: 'sidequest', url: `https://sidequestvr.com/app/${id}`, sq: { appsId: String(id), name: 'x', url: `https://sidequestvr.com/app/${id}`, native: false, meta: true, comingSoon: true, releaseStatus: 'COMING_SOON', releaseDate: null, earlyAccess: false, genres: [], developers: [], publishers: [], trailer: null, image: null, quest: true, hardware: [], ...o } });
        const mk = async (name, item, i) => (await one(`INSERT INTO games (name, norm_name, platform_group, origin, stage, platforms, store_check, created_at) VALUES ($1, lower($1), 'vr', 'scout', 'felderitve', '{Quest}', $2::jsonb, now() + make_interval(secs => $3)) RETURNING id`,
          [name, JSON.stringify({ key: name, at: '2026-12-25', verdict: 'bizonytalan', reason: '', similar: [], items: [item] }), i])).id;
        const idA = await mk('E2E Swipe Alfa', sq(880001, { releaseDate: '2027-03-01', trailer: { mp4: 'https://cdn.sidequestvr.com/file/1/dash_h264.mpd', poster: null } }), 3);
        const idB = await mk('E2E Swipe Beta', sq(880002, { comingSoon: false, releaseStatus: 'RELEASED', genres: ['early access'] }), 2);
        const idC = await mk('E2E Swipe Gamma', sq(880003, { comingSoon: false, releaseStatus: 'RELEASED' }), 1);
        for (const x of [idA, idB, idC]) await passed(x);
        const outN = async () => (await one(`SELECT (SELECT count(*) FROM demo_mailbox WHERE direction = 'out')::int + (SELECT count(*) FROM drafts)::int + (SELECT count(*) FROM todos)::int AS n`)).n;
        const letters = async (id) => (await one(`SELECT count(*)::int AS n FROM dev_outreach WHERE game_id = $1 AND status = 'chatre_var'`, [id])).n;
        const before = await outN();
        const dec = async (id) => (await one(`SELECT scout_decision AS d FROM games WHERE id = $1`, [id])).d;
        await page.goto(BASE + '/ma/lista/ujjatek');
        await page.waitForSelector('[data-testid=swipe-hint]');
        const card = (n) => page.locator(`[data-testid=swipe]:has-text("${n}")`);
        const st = async (n) => ((await card(n).locator('[data-testid=release-state]').textContent()) ?? '').trim();
        check('Új játékok lista: állapot a kártya tetején (Hamarosan / Early Access / Megjelent)', await st('E2E Swipe Alfa') === 'Hamarosan' && await st('E2E Swipe Beta') === 'Early Access' && await st('E2E Swipe Gamma') === 'Megjelent',
          [await st('E2E Swipe Alfa'), await st('E2E Swipe Beta'), await st('E2E Swipe Gamma')].join(' | '));
        await card('E2E Swipe Alfa').scrollIntoViewIfNeeded();   // a videó csak látható kártyán töltődik be
        await card('E2E Swipe Alfa').locator('[data-testid=featured-media]').waitFor({ timeout: 8000 }).catch(() => null);
        check('Új játékok lista: videó a játéknál, ahol nincs, ott kiírja', await card('E2E Swipe Alfa').locator('[data-testid=featured-media][data-video=sidequest]').count() === 1
          && await card('E2E Swipe Alfa').locator('[data-testid=no-video]').count() === 0 && await card('E2E Swipe Beta').locator('[data-testid=no-video]').count() === 1);
        const cdp2 = await page.context().newCDPSession(page);
        const drag = async (n, dx, dy = 0, fromX = null, hold = null) => {
          await card(n).scrollIntoViewIfNeeded(); await page.waitForTimeout(150);
          const b = await card(n).boundingBox(); const x0 = fromX ?? b.x + b.width / 2, y0 = b.y + b.height - 90;
          await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
          for (let i = 1; i <= 12; i++) { await cdp2.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 12, y: y0 + (dy * i) / 12 }] }); await page.waitForTimeout(12); }
          if (hold) await hold();
          await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(500);
        };
        const url0 = page.url();
        await drag('E2E Swipe Gamma', 60); await drag('E2E Swipe Gamma', 20, -160); await drag('E2E Swipe Gamma', 200, 0, 10);
        check('Húzás: a rövid, a függőleges és a képernyő széléről induló mozdulat nem dönt', (await dec(idC)) === null && page.url() === url0);
        let side = null;
        await drag('E2E Swipe Alfa', 170, 0, null, async () => { side = await card('E2E Swipe Alfa').getAttribute('data-side'); await page.screenshot({ path: `${SHOTS}/uj-jatek-huzas.png` }).catch(() => null); });
        check('Húzás jobbra: Érdekel, elmentve; a kártya helyén Visszavonás', side === 'right' && (await dec(idA)) === 'erdekel' && await page.locator('[data-testid=swipe-done]:has-text("E2E Swipe Alfa") [data-testid=swipe-undo]').isVisible(), `${side} / ${await dec(idA)}`);
        await page.locator('[data-testid=swipe-done]:has-text("E2E Swipe Alfa") [data-testid=swipe-undo]').click(); await card('E2E Swipe Alfa').waitFor({ timeout: 8000 }).catch(() => null);
        check('Húzás: a Visszavonás visszaállítja', (await dec(idA)) === null && await card('E2E Swipe Alfa').isVisible());
        await drag('E2E Swipe Beta', -170);
        check('Húzás balra: Nem érdekel', (await dec(idB)) === 'nem_erdekel');
        await card('E2E Swipe Gamma').locator('[data-testid=swipe-yes]').click(); await page.locator('[data-testid=swipe-done]:has-text("E2E Swipe Gamma")').waitFor({ timeout: 8000 }).catch(() => null);
        await page.waitForTimeout(500);
        check('Gombbal is lehet dönteni; „Érdekel” után a Claude levelet kap megírásra, de semmi nem ment ki', (await dec(idC)) === 'erdekel' && (await letters(idC)) === 1 && (await letters(idB)) === 0 && (await outN()) === before,
          JSON.stringify([await letters(idC), await letters(idB), before, await outN()]));
        check('Új játékok lista: nincs vízszintes túlcsordulás', await noOverflow());
        check('Új játékok lista: alul link a „Még elemzés alatt” játékokra', (await page.getAttribute('[data-testid=new-games-analysing]', 'href').catch(() => null)) === '/jatekok?nezet=uj&dontes=elemzes');
        await page.goto(BASE + '/jatekok?nezet=uj');
        await card('E2E Swipe Alfa').waitFor({ timeout: 8000 }).catch(() => null);
        const scr = ((await card('E2E Swipe Alfa').locator('[data-testid=scout-score]').textContent().catch(() => '')) ?? '');
        check('Projektkereső alapnézet: az átment játék látszik, a szűrő eredményével; a pontozásra váró nem', scr.includes('Átment') && !scr.includes('küszöb') && ((await card('E2E Swipe Alfa').locator('[data-testid=scout-screen-score]').textContent().catch(() => '')) ?? '').includes('küszöb 45')
          && !(await page.isVisible('[data-testid=game-card]:has-text("E2E Scout Alpha")')), scr);
        await page.screenshot({ path: `${SHOTS}/projektkereso-atment.png` }).catch(() => null);
        await card('E2E Swipe Alfa').screenshot({ path: `${SHOTS}/projektkereso-kartya.png` }).catch(() => null);
        {   // a legígéretesebbek elöl + „Top 10” (Dani 2026-12-29)
          const ids = [];
          for (let i = 0; i < 12; i++) {
            const id = await mk(`E2E Rang ${String(i + 1).padStart(2, '0')}`, sq(881000 + i, { comingSoon: false, releaseStatus: 'RELEASED' }), 10 + i); ids.push(id);
            await one(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, rubric_version, facts) VALUES ($1, 'e2e', 'E2E', '{}', $2, $3, 60, 'atment', 'app', 7, $4) RETURNING id`,
              [id, 40 + i, 90 + i, JSON.stringify({ stage: { stage: 1, stageMin: 40 + i, stageMax: 69 + i, available: 79, threshold: 45, prop: 60, limit: 'vr', proof: 'video' } })]);
          }
          await page.goto(BASE + '/jatekok?nezet=uj');
          await page.waitForSelector('[data-testid=scout-top]', { timeout: 10000 }).catch(() => null);
          const names = (await page.locator('[data-testid=games] > [data-testid=game-cards] [data-testid=game-card] .p-title').allTextContents());
          check('Kereső: „Top 10”, a legmagasabb pontú elöl, a többi lenyitható', /^Top 10/.test((await page.textContent('[data-testid=scout-top]').catch(() => '')) ?? '') && names.length === 10 && names[0] === 'E2E Rang 12' && names[1] === 'E2E Rang 11'
            && /A többi játék \(\d+\)/.test((await page.textContent('[data-testid=games-more] summary').catch(() => '')) ?? ''), names.join(', '));
          const c12 = page.locator('[data-testid=game-card]:has-text("E2E Rang 12")').first();
          check('Kereső: az átment játék fő száma a várható Publisher Score, a sorban is ez áll; a Projekt-pont a részletek között', (await c12.locator('[data-testid=featured-score]').textContent().catch(() => '')) === '76/100'
            && /76\/100.*63%-a ismert/.test((await c12.locator('[data-testid=scout-rank]').textContent().catch(() => '')) ?? '') && !(await c12.locator('[data-testid=proj-score]').isVisible()));
          check('Kereső Top 10: nincs vízszintes túlcsordulás', await noOverflow());
          await page.screenshot({ path: `${SHOTS}/kereso-top10.png` }).catch(() => null);
          await c12.screenshot({ path: `${SHOTS}/kereso-top10-kartya.png` }).catch(() => null);
          await page.goto(BASE + '/jatekok?nezet=uj&sort=projekt');
          await page.waitForSelector('[data-testid=proj-score]', { timeout: 10000 }).catch(() => null);
          check('Kereső: Projekt-pont szerinti rendezésnél nincs „Top 10”, és a kártyán a Projekt-pont a fő szám', !(await page.isVisible('[data-testid=scout-top]')) && await page.locator('[data-testid=proj-score]').first().isVisible() && !(await page.isVisible('[data-testid=scout-rank]')));
          await page.goto(BASE + '/ma/lista/ujjatek');
          await page.waitForSelector('[data-testid=best-first]', { timeout: 10000 }).catch(() => null);
          check('Új játékok lista: a legígéretesebb elöl, a pontjával', /E2E Rang 12/.test((await page.locator('[data-testid=kpi-row]').first().textContent().catch(() => '')) ?? '') && /76\/100/.test((await page.locator('[data-testid=row-ps]').first().textContent().catch(() => '')) ?? ''));
          await page.screenshot({ path: `${SHOTS}/uj-jatekok-rang.png` }).catch(() => null);
          await db.query(`DELETE FROM games WHERE id = ANY($1)`, [ids]);
        }
        await page.goto(BASE + '/jatekok?nezet=uj&q=E2E%20Scout%20Alpha');
        check('Projektkereső: név szerint keresve a még elemzés alatt lévő játék is megvan', await page.locator('[data-testid=game-card]:has-text("E2E Scout Alpha")').count() === 1);
        await page.goto(BASE + '/jatekok?nezet=uj&q=E2E%20Swipe%20Alfa');
        await card('E2E Swipe Alfa').waitFor({ timeout: 8000 }).catch(() => null);
        check('Projektkereső: a kártyán is ott az állapot, és húzható', await st('E2E Swipe Alfa') === 'Hamarosan');
        await card('E2E Swipe Alfa').evaluate((el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -150); }); await page.waitForTimeout(400);   // a kártya a szűrők alatt, a képernyőn kívül kezdődik
        const cardTop = await card('E2E Swipe Alfa').boundingBox();
        await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: cardTop.y + 60 }] });
        for (let i = 1; i <= 12; i++) { await cdp2.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200 - i * 14, y: cardTop.y + 60 }] }); await page.waitForTimeout(12); }
        await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(600);
        check('Projektkereső: húzás balra = Nem érdekel', (await dec(idA)) === 'nem_erdekel');
        await cdp2.detach().catch(() => null);
        await one(`DELETE FROM games WHERE id = ANY($1) RETURNING id`, [[idA, idB, idC]]).catch(() => null);
      }
    }
    // YouTuber-felkutatás → megkeresés (Dani 2026-12-18: „ha leokézom, felveszi a listára és ír nekik”, „Elküldöm gombbal legyen”)
    {
      const srch = await one(`INSERT INTO influencer_searches (hardware, kind, channels, status) VALUES ('vr', 'kereses', '{youtube}', 'kesz') RETURNING id`);
      const res = await one(`INSERT INTO influencer_results (search_id, channel, name, norm_key, url, url_checked, followers, known, topics, contacts) VALUES ($1, 'youtube', 'E2E YouTuber Epsilon', 'e2e youtuber epsilon',
        'https://www.youtube.com/@e2eepsilon', true, 12000, false, 'Quest roguelikes', $2) RETURNING id`, [srch.id, JSON.stringify([{ kind: 'email', value: 'biz@e2eepsilon.example', source: 'https://www.youtube.com/@e2eepsilon/about' }])]);
      await page.goto(BASE + `/kreatorok/kereses/${srch.id}`);
      const row = page.locator('[data-testid=inf-row]:has-text("E2E YouTuber Epsilon")');
      await row.locator('[data-testid=inf-ok]').click();
      const gameVal = await row.locator('[data-testid=inf-ok-game] option').nth(1).getAttribute('value');
      await row.locator('[data-testid=inf-ok-game]').selectOption(gameVal);
      check('YouTuber OK: az űrlap kimondja, hogy most semmi nem megy ki, és csak az „Elküldöm” gombbal', ((await row.locator('[data-testid=inf-ok-form]').textContent()) ?? '').includes('Most semmi nem megy ki'));
      await row.locator('[data-testid=inf-ok-send]').evaluate((el) => { el.scrollIntoView({ block: 'end' }); window.scrollBy(0, 140); }).catch(() => null);
      await page.screenshot({ path: `${SHOTS}/p24a-youtuber-ok.png` }).catch(() => null);
      await row.locator('[data-testid=inf-ok-send]').click();
      await page.waitForSelector('[data-testid=inf-ok-state][data-status=chatre_var]', { timeout: 10000 }).catch(() => null);
      const cr = await one(`SELECT c.business_email, (SELECT count(*)::int FROM outreach_requests r WHERE r.creator_id = c.id AND r.status = 'chatre_var') AS n FROM creators c WHERE c.name = 'E2E YouTuber Epsilon'`);
      check('YouTuber OK: felkerül a Creator-listára (e-maillel), a levél a Claude-ra vár; piszkozat még nincs', await page.locator('[data-testid=inf-ok-state][data-status=chatre_var]').count() === 1
        && cr?.business_email === 'biz@e2eepsilon.example' && cr?.n === 1 && (await one(`SELECT count(*)::int AS n FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'E2E YouTuber Epsilon'`)).n === 0);
      check('Megkeresés (Claude): kulcs nélkül 401 (GET és POST)', (await fetch(BASE + '/api/ingest/outreach')).status === 401
        && (await fetch(BASE + '/api/ingest/outreach', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401);
      const og = await (await page.request.get(BASE + '/api/ingest/outreach', { headers: auth })).json();
      const rq = (og.requests ?? []).find((x) => x.creator?.name === 'E2E YouTuber Epsilon');
      const bad = await (await page.request.post(BASE + '/api/ingest/outreach', { headers: auth, data: { items: [{ requestId: rq?.requestId, subject: 'Hello', body: 'Hi,\n\nWe would pay $300 for a video about our new VR game – would that work for you?' }] } })).json();
      const good = await (await page.request.post(BASE + '/api/ingest/outreach', { headers: auth, data: { items: [{ requestId: rq?.requestId, subject: `${rq?.game?.name} – a VR game for your channel`,
        body: `Hi,\n\nWe are Arctavia, an indie publisher. We enjoy your Quest roguelike videos and think ${rq?.game?.name} could be a good fit for your channel. Would you like to take a look?` }] } })).json();
      check('Megkeresés (Claude): árat tartalmazó levél elutasítva; a jó levél piszkozat lesz', bad.results?.[0]?.ok === false && /Ár, díj/.test(bad.results?.[0]?.reason ?? '') && good.results?.[0]?.ok === true, JSON.stringify([bad.results?.[0], good.results?.[0]]));
      await page.goto(BASE + `/kreatorok/kereses/${srch.id}`);
      check('YouTuber OK: a találatnál „A levél kész” és link a Megkeresésekre', await page.locator('[data-testid=inf-ok-state][data-status=kesz] a[href="/kreatorok/megkeresesek"]').count() === 1);
      await page.goto(BASE + '/kreatorok/megkeresesek');
      const card = page.locator('[data-testid=outreach-card]:has-text("E2E YouTuber Epsilon")');
      check('Megkeresések: a Claude levele piszkozat, Márk CC-ben, „Elküldöm” gombbal', (await card.locator('[data-testid=outreach-status]').textContent()) === 'Piszkozat'
        && (await card.locator('[data-testid=outreach-cc]').inputValue()).includes('mark.ablonczy@arctavia.games') && await card.locator('[data-testid=outreach-send-now]').count() === 1);
      await card.locator('[data-testid=outreach-send-now]').evaluate((el) => { el.scrollIntoView({ block: 'end' }); window.scrollBy(0, 140); }).catch(() => null);
      await page.screenshot({ path: `${SHOTS}/p24b-megkeresesek-elkuldom.png` }).catch(() => null);
      check('Megkeresések: nincs vízszintes túlcsordulás', await noOverflow());
      await card.locator('[data-testid=outreach-send-now]').click();
      await page.waitForSelector('[data-testid=outreach-card]:has-text("E2E YouTuber Epsilon") [role=status]:has-text("sorba állítva")', { timeout: 10000 }).catch(() => null);
      const st = (await one(`SELECT d.status FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE c.name = 'E2E YouTuber Epsilon'`)).status;
      check('„Elküldöm”: megerősítés után jóváhagyva és sorba állítva (a worker küldi, napi limittel)', st === 'sorban' || st === 'elkuldve', st);
    }
    const g = await (await page.request.get(BASE + '/api/ingest/scores', { headers: auth })).json();
    const t = (g.threads ?? []).find((x) => x.threadId === th?.id);
    check('Publisher Score: a játékbeküldés a chatnek megy, 8 szempont részpontokkal, küszöb 45 / 60 / 80 (Dani: első szűrés 45)', !!t && g.dimensions?.length === 8 && g.dimensions.every((d) => d.subs?.length > 0)
      && g.thresholds?.prescreen === 45 && g.thresholds?.prescreenNonVr === 50 && g.thresholds?.midpoint === 60 && g.thresholds?.final === 80);
    const out0 = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
    const quote = 'a turn-based tactics game for PC';
    const one1 = { rating: 1, quote, note: 'Általános taktikai játék, VR nélkül.' };
    const dims = Object.fromEntries(g.dimensions.filter((d) => d.key !== 'platform').map((d) => [d.key, d.key === 'csapat' ? { rating: null, quote: '', note: 'Nincs adat a csapatról.' } : one1]));
    const r = await (await page.request.post(BASE + '/api/ingest/scores', { headers: auth, data: { scores: [{ providerThreadId: th.provider_thread_id, basisKey: t?.basisKey, gameName: 'Rustwood Tactics', dims,
      subs: { utem: one1, kozosseg: one1, penzugyi_kockazat: one1 }, pros: ['Kész trailer van.'], risks: ['Nem VR-játék.', 'Egyszemélyes csapat.'], conflicts: [] }] } })).json();
    // chat 38 pont × 0,1 = 3,8 + platform PC 6 + bolti állapot 1,2 + anyagok 0,4 = 11,4; nyitott az első lépcsőben 26 → legjobb eset 37,4 < 45
    check('Publisher Score: az első szűrés küszöbe (45) alatt „nem ment át” (a legjobb eset sem éri el)', r.results?.[0]?.ok === true && r.results[0].prescreen === 'nem_ment_at' && r.results[0].scoreMin === 11.4, JSON.stringify(r));
    await page.goto(BASE + `/levelek/${th.id}`);
    await page.waitForSelector('[data-testid=publisher-score]');
    check('levél oldala: egy szám (11,4–58,4 → 35, egyszer kerekítve), előzetes, „Első szűrés: nem ment át”, adatbizalom', (await page.textContent('[data-testid=ps-value]')).trim() === '35/100' && /nem ment át/.test(await page.textContent('[data-testid=ps-prescreen]'))
      && /Adatbizalom/.test(await page.textContent('[data-testid=ps-trust]')) && (await page.locator('[data-testid=ps-dim]').count()) === 8);
    check('a hiányzó szempont „nincs adat”, nem nulla', await page.isVisible('[data-testid=ps-dim]:has-text("Fejlesztőcsapat") :text("nincs adat")'));
    check('PS4: lépcső-sor egy számmal (első szűrés: 53 pont ismert a 79-ből, 11,4 / 53 × 79 = 17, nem VR-játék: küszöb 50) és részpontok (a platform a bolti adatból)', /Első szűrés: 17 \/ 79 pont, küszöb 50.*67%-ára van adat, ezekből arányosan.*Nem VR-játék: ezért 50 a küszöb/.test(await page.textContent('[data-testid=ps-stage]')) && !/11,4–/.test(await page.textContent('[data-testid=ps-stage]'))
      && /6\/10.*bolti adat/.test(await page.textContent('[data-testid=ps-dim]:has-text("Platform")')) && (await page.locator('[data-testid=ps-sub]').count()) >= 20
      && /–/.test(await page.textContent('[data-testid=ps-sub][data-key=trend]')));
    check('Publisher Score: nincs vízszintes túlcsordulás', await noOverflow());
    await page.click('[data-testid=ps-dim]:has-text("Zsáner piaci potenciál") [data-testid=ps-subs-box] summary');   // a részpontok lenyithatók
    check('PS4: a részpontok lenyithatók (alapból csukva)', await page.isVisible('[data-testid=ps-dim]:has-text("Zsáner piaci potenciál") [data-testid=ps-sub][data-key=hasonlok_arany]')
      && !(await page.isVisible('[data-testid=ps-sub][data-key=build]')));
    await page.addStyleTag({ content: '.topbar { position: static !important; }' });   // a rögzített fejléc ne takarja ki a képet
    await page.locator('[data-testid=publisher-score]').screenshot({ path: `${SHOTS}/109-publisher-score.png` });
    const pend = await (await page.request.get(BASE + '/api/ingest/pending', { headers: auth })).json();
    check('pending: a chat elutasítást kap feladatul', pend.rules?.some((x) => /UDVARIAS ELUTASÍTÁS/.test(x)) && typeof pend.publisherScores?.open === 'number');
    check('Publisher Score: levél nem ment ki', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === out0);

    // 33b. Publisher Score 2 (V1.8 9.): végső kapu, döntési kártya (csak admin), felülbírálás indokkal, küszöbök és mércék a Beállításokban
    check('PS2: a chat a 2. lépés szerinti mezőket kapja (összehasonlító játékok, állítások, Automation Score)', g.rubricVersion === 7 && g.automationDimensions?.length === 6
      && g.howTo?.some((x) => /peers/.test(x)) && g.howTo?.some((x) => /legfeljebb 7/.test(x)));
    await page.goto(BASE + `/levelek/${th.id}`);
    await page.waitForSelector('[data-testid=ps-gate]');
    check('PS2: végső kapu – játék-adatlap / teszt nélkül „Teszt kell”, 8 kapupont', /Teszt kell/.test(await page.textContent('[data-testid=ps-gate-status]'))
      && (await page.locator('[data-testid=ps-gate-item]').count()) === 8 && (await page.locator('[data-testid=ps-gate-item][data-ok="0"]:has-text("Beküldött teszt")').count()) === 1);
    check('PS2: „Kell” emberi teszt nélkül nem adható (a QA-kapu nem kerülhető meg)', await page.isDisabled('[data-testid=ps-decide-kell]'));
    check('PS2: a szempontok forrása látszik (a fejlesztő állítása)', ((await page.textContent('[data-testid=ps-dim]:has-text("Zsáner piaci potenciál")')) ?? '').includes('fejlesztő állítása'));
    await page.fill('[data-testid=ps-reason]', 'E2E: kérjük a buildet és a wishlist-számot.');
    await page.click('[data-testid=ps-decide-tovabbi_adat]');
    await page.waitForSelector('[data-testid=ps-decision]');
    const dec = await one(`SELECT decision, reason, gate_status FROM publisher_decisions WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [th.id]);
    check('PS2: „További adat kell” döntés naplózva (indok, kapu állapota)', dec?.decision === 'tovabbi_adat' && /buildet/.test(dec?.reason ?? '') && dec?.gate_status === 'QA', JSON.stringify(dec));
    const nScores = (await one(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [th.id])).n;
    await page.click('[data-testid=ps-dim]:has-text("Fejlesztőcsapat") [data-testid=ps-override-btn]');
    await page.fill('[data-testid=ps-override-rating]', '6');
    await page.click('[data-testid=ps-override-save]');
    check('PS2: felülbírálás indok nélkül nem megy', ((await page.textContent('[data-testid=ps-msg]').catch(() => '')) ?? '').includes('indok'));
    await page.fill('[data-testid=ps-override-reason]', 'E2E: ismerjük a csapat korábbi munkáit.');
    await page.click('[data-testid=ps-override-save]');
    await page.waitForSelector('[data-testid=ps-overridden]');
    const ov = await one(`SELECT source, (dims->'csapat'->>'rating')::int AS r FROM publisher_scores WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [th.id]);
    check('PS2: felülbírálás → új értékelés (ember), a régi megmarad', ov?.source === 'ember' && ov?.r === 6 && (await one(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [th.id])).n === nScores + 1);
    check('PS2: a minőséget nem lehet felülbírálni (csak emberi QA)', (await page.locator('[data-testid=ps-dim]:has-text("Játékminőség") [data-testid=ps-override-btn]').count()) === 0);
    check('PS2: döntési kártya – nincs vízszintes túlcsordulás', await noOverflow());
    await page.locator('[data-testid=ps-card]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid=publisher-score]').screenshot({ path: `${SHOTS}/115-publisher-dontesi-kartya.png` });
    check('PS2: döntés API belépés nélkül 401', (await fetch(BASE + `/api/threads/${th.id}/publisher`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"rights","ok":true}' })).status === 401);
    await page.goto(BASE + '/beallitasok?f=projektek#publisher-score');   // UI 8. szakasz: a Beállítások fülekre bontva
    await page.waitForSelector('[data-testid=ps-settings]');
    check('PS2: Beállítások – küszöbök (45, nem VR: 50 / 60 / 80 / 75 / 85 / 2) és mércék', await page.inputValue('[data-testid=ps-set-prescreenNonVr]') === '50' && await page.inputValue('[data-testid=ps-set-prescreen]') === '45' && await page.inputValue('[data-testid=ps-set-midpoint]') === '60' && await page.inputValue('[data-testid=ps-set-final]') === '80'
      && await page.inputValue('[data-testid=ps-set-trustMin]') === '75' && await page.inputValue('[data-testid=ps-set-automationMin]') === '85' && await page.inputValue('[data-testid=ps-set-capacityHoursMonth]') === '2'
      && (await page.locator('[data-testid^=ps-anchor-]').count()) === 10);
    await page.fill('[data-testid=ps-set-prescreen]', '90');
    await page.click('[data-testid=ps-settings-save]');
    await page.waitForSelector('[data-testid=ps-settings] .alert');
    check('PS2: a küszöbök sorrendje kötelező (első ≤ félúti ≤ végső)', /sorrendje/.test(await page.textContent('[data-testid=ps-settings] .alert')));
    await page.fill('[data-testid=ps-set-prescreen]', '45');
    await page.fill('[data-testid=ps-anchor-profitHuf]', '3000000');
    await page.click('[data-testid=ps-settings-save]');
    await page.waitForSelector('[data-testid=ps-settings] .alert.ok');
    check('PS2: mérce mentve (admin), naplózva', (await one(`SELECT value FROM app_settings WHERE key = 'publisher_score.settings'`))?.value?.anchors?.profitHuf === 3000000
      && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'publisher_score_settings'`)));
    check('PS2: Beállítások – nincs vízszintes túlcsordulás', await noOverflow());
    await page.locator('[data-testid=ps-settings]').screenshot({ path: `${SHOTS}/116-publisher-beallitasok.png` });

    // 33d. 4. rész (Dani 2026-12-22): 3 hasonló játék + becsült eladás az értékelésszámból; „Nem hasonló”
    check('Becsült eladás: a Beállításokban Dani számai (Steam 30–60, Meta 50–75)', (await Promise.all(['sprSteamMin', 'sprSteamMax', 'sprQuestMin', 'sprQuestMax'].map((k) => page.inputValue(`[data-testid=ps-set-${k}]`)))).join() === '30,60,50,75');
    const pr4 = [['901001', 'Hollow Tactics', 820, 86, 14.99, '2025-05-01'], ['901002', 'Grid Raiders', 2400, 78, 19.99, '2023-10-01'], ['901003', 'Iron Turns', 310, 71, 12.99, '2024-11-01'], ['901004', 'Hex Company', 150, 69, 9.99, '2025-02-01']];
    for (const [id, name, reviews, pct, usd, rel] of pr4) await one(`INSERT INTO ps_store_cache (store, ext_id, data, note) VALUES ('steam', $1, $2, '')`, [id, JSON.stringify({ store: 'steam', id, name, fetchedAt: new Date().toISOString(), ageYears: null, reviews, positivePct: pct, listUsd: usd, free: false, releaseOn: rel, developers: ['Minta'], vr: false })]);
    await one(`UPDATE publisher_scores SET ai_input = ai_input || $2::jsonb WHERE id = (SELECT id FROM publisher_scores WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1)`, [th.id, JSON.stringify({
      peers: pr4.map(([id, name]) => ({ store: 'steam', id, name, why: 'Körökre osztott taktikai harc kis csapattal, hasonló árszinten.' })), market: { chance: 'A zsánernek van állandó közönsége a Steamen.', risk: 'A gyengébb játékok kevés értékelést kaptak, könnyű elveszni a kínálatban.' } })]);
    const sim = (d) => page.evaluate(async (b) => (await fetch('/api/similar-games', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status, d);
    check('Hasonló játék API: belépés nélkül 401, hibás kérés 400', (await fetch(BASE + '/api/similar-games', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401 && await sim({ threadId: th.id }) === 400);
    await sim({ threadId: th.id, store: 'steam', id: '999999', name: 'x', exclude: false });     // újraszámolás a fenti jelöltekkel
    await page.goto(BASE + `/levelek/${th.id}`);
    await page.waitForSelector('[data-testid=similar-table]');
    const names = async () => (await page.locator('[data-testid=similar-name]').allTextContents()).join();
    check('3 hasonló játék: pontosan 3 (a negyedik tartalék)', await names() === 'Hollow Tactics,Grid Raiders,Iron Turns', await names());
    check('Becsült eladás: 820 értékelés × 30–60 = 24 600–49 200 db, becslésként jelölve', /24\s?600–49\s?200 db/.test(await page.textContent('[data-testid=similar-sales]')) && /nem valódi eladási adat/.test(await page.textContent('[data-testid=similar-sales-note]')));
    check('3 hasonló játék: piaci esély és kockázat; nincs vízszintes túlcsordulás', /Piaci esély/.test(await page.textContent('[data-testid=similar-market]')) && await noOverflow());
    await page.evaluate(() => { for (const e of document.querySelectorAll('body *')) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') e.style.visibility = 'hidden'; } });
    await page.locator('[data-testid=ps-peers]').screenshot({ path: `${SHOTS}/122-hasonlo-jatekok.png` });
    await page.locator('[data-testid=similar-drop]').nth(1).click();
    await page.waitForSelector('[data-testid=similar-excluded]');
    check('„Nem hasonló”: a tartalék lép a helyére, visszavonható', await names() === 'Hollow Tactics,Iron Turns,Hex Company' && await page.locator('[data-testid=similar-restore]').count() === 1, await names());
    await page.locator('[data-testid=similar-drop]').nth(0).click();
    await page.waitForSelector('[data-testid=similar-few]');
    check('„Nem hasonló” kétszer: csak 2 marad, nem tölti fel, a Claude újat keres', /Csak 2/.test(await page.textContent('[data-testid=similar-few]')) && /Claude/.test(await page.textContent('[data-testid=similar-few]'))
      && (await (await page.request.get(BASE + '/api/ingest/scores', { headers: auth })).json()).threads?.some((x) => x.threadId === th.id && x.excludedPeers?.length === 2));
    const wm = await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`);
    check('Hasonló játékok: levél nem ment ki', wm.n === out0);
    await page.goto(BASE + '/beallitasok?f=projektek#publisher-score');
    await page.waitForSelector('[data-testid=ps-settings]');

    // 33c. 3. rész (Dani 2026-12-21): USD alapdeviza, 30 000 USD ±10%, 24 órás javaslat (csak Nem kell / További adat), teljes döntési kártya
    check('3. rész: a Beállításokban a 30 000 USD határ és a ±10% sáv', await page.inputValue('[data-testid=ps-set-premiumUsd]') === '30000' && await page.inputValue('[data-testid=ps-set-bandPct]') === '10'
      && await page.isVisible('[data-testid=ps-proposal-stats]'));
    await page.goto(BASE + '/beallitasok?f=projektek#arfolyam');
    await page.waitForSelector('[data-testid=fx-settings]');
    check('3. rész: árfolyam – kezdőérték a mai EKB-ból számolva (1 USD = 341,272 Ft, 2026-12-21)', /1 USD = 341,272 Ft/.test(await page.textContent('[data-testid=fx-current]')) && /2026-12-21/.test(await page.textContent('[data-testid=fx-settings]')));
    check('3. rész: árfolyam forrás nélkül nem menthető', await page.isDisabled('[data-testid=fx-save]'));
    await page.fill('[data-testid=fx-rate]', '350,5');
    await page.fill('[data-testid=fx-source]', 'E2E kézi árfolyam');
    await page.click('[data-testid=fx-save]');
    await page.waitForSelector('[data-testid=fx-settings] .alert.ok');
    await page.waitForFunction(() => /350,5 Ft/.test(document.querySelector('[data-testid=fx-current]')?.textContent ?? ''));
    check('3. rész: új árfolyam mentve, naplózva, a régi megmarad', Number((await one(`SELECT rate FROM fx_rates ORDER BY created_at DESC, id DESC LIMIT 1`)).rate) === 350.5
      && (await one(`SELECT count(*)::int AS n FROM fx_rates`)).n === 2 && !!(await one(`SELECT 1 AS x FROM audit_log WHERE action = 'fx_rate_set'`)));
    check('3. rész: Beállítások árfolyam – nincs vízszintes túlcsordulás', await noOverflow());
    await page.locator('[data-testid=fx-settings]').screenshot({ path: `${SHOTS}/117-arfolyam.png` });
    check('3. rész: árfolyam-mentés belépés nélkül 401', (await fetch(BASE + '/api/settings/fx', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"rate":300,"date":"2026-12-21","source":"x y z"}' })).status === 401);

    await page.goto(BASE + `/levelek/${th.id}`);
    await page.waitForSelector('[data-testid=ps-card-extras]');
    check('3. rész: döntési kártya – USD-profit, besorolás, árfolyam, tesztek, versenytársak (pénzügyi számítás nélkül „Nincs adat”)', await page.isVisible('[data-testid=ps-card-money]')
      && (await page.getAttribute('[data-testid=ps-tier]', 'data-tier')) === 'ismeretlen' && /350,5 Ft/.test(await page.textContent('[data-testid=ps-fx]'))
      && await page.isVisible('[data-testid=ps-card-qa]') && await page.isVisible('[data-testid=ps-card-comp]'));
    check('3. rész: emberi teszt nélkül nincs javaslat (a QA-kapu előtt az app nem javasol)', (await page.locator('[data-testid=ps-proposal]').count()) === 0);
    // nyitott javaslat (kitalált tesztadat): „További adat kell”, 24 óra múlva magától
    const prop = await one(`INSERT INTO publisher_proposals (thread_id, proposal, tier, fx, reasons, next_step, key, due_at)
      VALUES ($1, 'tovabbi_adat', 'ismeretlen', '{"rate":350.5,"date":"2026-12-21","source":"E2E"}', '["E2E: hiányzik a pénzügyi számítás."]', 'E2E: kérjük a pénzügyi adatokat.', 'e2e', now() + interval '24 hours') RETURNING id`, [th.id]);
    await page.goto(BASE + '/ma');
    await page.waitForSelector('[data-testid=ma-proposals]');
    check('3. rész: Ma oldal – nyitott döntési javaslat (csak admin), link a levelezésre', /További adat/.test(await page.textContent('[data-testid=ma-proposal]')) && !!(await page.$(`a[data-testid=ma-proposal][href="/levelek/${th.id}"]`)));
    await page.goto(BASE + `/levelek/${th.id}`);
    await page.waitForSelector('[data-testid=ps-proposal]');
    check('3. rész: döntési kártya – javaslat indokkal, 24 órás visszaszámlálás, következő lépés', (await page.getAttribute('[data-testid=ps-proposal]', 'data-proposal')) === 'tovabbi_adat'
      && /magától így megy tovább/.test(await page.textContent('[data-testid=ps-proposal-auto]')) && /pénzügyi adatokat/.test(await page.textContent('[data-testid=ps-card-next]')));
    check('3. rész: döntési kártya – nincs vízszintes túlcsordulás', await noOverflow());
    await page.locator('[data-testid=ps-card-extras]').screenshot({ path: `${SHOTS}/118-dontesi-javaslat.png` });
    const outP = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
    await page.click('[data-testid=ps-proposal-accept]');
    await page.waitForFunction(() => !document.querySelector('[data-testid=ps-proposal-accept]'));
    const pr = await one(`SELECT p.status, d.decision, d.auto, d.proposal_id FROM publisher_proposals p LEFT JOIN publisher_decisions d ON d.id = p.decision_id WHERE p.id = $1`, [prop.id]);
    check('3. rész: „Elfogadom” → döntés naplózva (nem magától), a javaslat „elfogadva”', pr?.status === 'elfogadva' && pr?.decision === 'tovabbi_adat' && pr?.auto === false && pr?.proposal_id === prop.id, JSON.stringify(pr));
    check('3. rész: a döntés levelet nem küld', (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outP);
    await page.goto(BASE + '/ma');
    check('3. rész: elfogadás után a Ma oldalon nincs nyitott javaslat', (await page.locator('[data-testid=ma-proposals]').count()) === 0);

    // UX (Dani 2026-12-27: „Mehet mind a 6”): a „Következő lépés” gombjai végigvisznek a teszttől az Asztalig + „Még rád vár” a Ma oldalon
    const ug = await one(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('E2E Lépések', 'e2e lepesek', 'kezi', 'aktiv_egyuttmukodes') RETURNING id`);
    const u0 = await one(`SELECT game_id, project_id FROM mail_threads WHERE id = $1`, [th.id]);
    await one(`UPDATE mail_threads SET game_id = $2, project_id = NULL WHERE id = $1 RETURNING 1`, [th.id, ug.id]);
    await one(`UPDATE publisher_scores SET prescreen = 'atment' WHERE thread_id = $1 RETURNING 1`, [th.id]);
    const mid = (sel) => page.evaluate((x) => document.querySelector(x)?.scrollIntoView({ block: 'center' }), sel);
    const step = async (k) => { await page.goto(BASE + `/levelek/${th.id}`); await page.waitForSelector(`[data-testid=next-step][data-step=${k}]`, { timeout: 10000 }).catch(() => null); return (await page.getAttribute('[data-testid=next-step]', 'data-step').catch(() => null)) === k; };
    check('Következő lépés: teszt kiosztása', await step('kiosztas') && await noOverflow());
    await mid('[data-testid=next-step]'); await page.screenshot({ path: `${SHOTS}/ux-1-kovetkezo-teszt.png` });
    await page.click('[data-testid=next-go]'); await page.waitForURL(`**/teszteles?game=${ug.id}`); await page.waitForSelector('[data-testid=qa-new-game-picked]');
    check('Következő lépés → nyitott űrlap, a játék már kiválasztva', (await page.getAttribute('[data-testid=qa-new-game-picked]', 'data-value')) === ug.id && await page.isVisible('[data-testid=qa-new-save]'));
    await page.selectOption('[data-testid=qa-new-tester]', { index: 1 }); await page.click('[data-testid=qa-new-save]'); await page.waitForSelector('[data-testid=qa-msg]:has-text("Kiosztva")');
    // Dani 2026-12-27: a játék keresővel, két betűvel is megvan (ékezet nélkül is)
    await page.goto(BASE + '/teszteles'); await page.click('[data-testid=qa-new-box] > summary'); await page.waitForSelector('[data-testid=qa-new-game-search]');
    await page.screenshot({ path: `${SHOTS}/128-kiosztas-ajanlott.png` });
    await page.fill('[data-testid=qa-new-game-search]', 'e2e lepes');
    check('kiosztás: a játék keresővel, ékezet nélkül is megvan, és jelzi, hogy már tesztelik', (await page.textContent(`[data-testid=qa-new-game-option][data-id="${ug.id}"]`)).includes('már teszteli') && await noOverflow());
    await page.screenshot({ path: `${SHOTS}/128-kiosztas-kereses.png` });
    await page.click(`[data-testid=qa-new-game-option][data-id="${ug.id}"]`);
    check('kiosztás: egy koppintással kiválasztva', (await page.getAttribute('[data-testid=qa-new-game-picked]', 'data-value')) === ug.id);
    // Dani 2026-12-27: „Nem működik a kulcs” – a tesztelő jelzi, a kulcs félrekerül, az admin látja a kérő levelet
    const kg = await one(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('E2E Hibás Kulcs', 'e2e hibas kulcs', 'kezi', 'aktiv_egyuttmukodes') RETURNING id`);
    const kapi = async (url, data) => { const r = await page.request.post(BASE + url, { data, headers: { origin: BASE } }); return r.ok() ? r.json() : { fail: r.status(), text: await r.text() }; };
    await kapi('/api/qa/keys', { action: 'add', gameId: kg.id, platform: 'meta_quest', keys: 'E2EBR-OKEN1-AAAA1-BBBB2-CCCC3' });
    const kt = await kapi('/api/qa', { gameId: kg.id, testerId: (await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`)).id, platform: 'Meta Quest 3', force: true });
    const kk = await one(`SELECT id FROM game_keys WHERE game_id = $1`, [kg.id]);
    if (!(await one(`SELECT key_approved_at FROM qa_assignments WHERE id = $1`, [kt.id])).key_approved_at) { await kapi(`/api/qa/${kt.id}`, { action: 'attach_key', keyId: kk.id }); await kapi(`/api/qa/${kt.id}`, { action: 'approve_key' }); }
    await page.goto(BASE + '/teszteles/' + kt.id); await page.click('[data-testid=qa-key-reveal]'); await page.waitForSelector('[data-testid=qa-key-broken]');
    check('hibás kulcs: a gomb a kulcs mellett van', await noOverflow());
    await page.locator('[data-testid=qa-key]').screenshot({ path: `${SHOTS}/128-kulcs-gomb.png` });
    await page.click('[data-testid=qa-key-broken]'); await page.waitForSelector('[data-testid=qa-admin-key-problem]');
    check('hibás kulcs: visszajelzés a tesztelőnek, a levél szövege a csapatnak másolható', (await page.textContent('[data-testid=qa-msg]')).includes('Köszönjük') && !!(await page.$('[data-testid=qa-key-letter]')));
    check('hibás kulcs: a kulcstárban „Nem működik”', (await one(`SELECT status FROM game_keys WHERE id = $1`, [kk.id])).status === 'hibas');
    await page.screenshot({ path: `${SHOTS}/128-kulcs-jelezve.png`, fullPage: true });
    // Dani 2026-12-28: a kész teszt után négy gomb, a levelet a Claude írja, magától nem megy ki
    {
      const dg = await one(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('E2E Labda Zóna', 'e2e labda zona', 'kezi', 'aktiv_egyuttmukodes') RETURNING id`);
      const dt = await one(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id, state) VALUES ('demo', 'e2e-qd', 'Labda Zóna – Quest build', $1, 'megvalaszolva') RETURNING id`, [dg.id]);
      const dm = await one(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at) VALUES ($1, 'e2e-qd-1', 'in', 'mira@studio.example', 'Mira', '{info@arctavia.games}', 'Labda Zóna – Quest build', 'Hi, have you had a chance to try our build?', now() - interval '1 day') RETURNING id`, [dt.id]);
      // Dani 2026-12-28: a levelezés vége a MI régebbi levelünk („még nézzük”) – a teszt utáni levélnek ekkor is ki kell mennie
      const dout = await one(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at, created_at) VALUES ($1, 'e2e-qd-2', 'out', 'info@arctavia.games', 'Arctavia', '{mira@studio.example}', 'Re: Labda Zóna – Quest build', 'Hi Mira, we are still reviewing the game.', now() - interval '20 hours', now() - interval '20 hours') RETURNING id`, [dt.id]);
      await one(`UPDATE mail_threads SET last_message_id = $3, last_inbound_id = $2, last_message_at = now() - interval '20 hours', participants = '{mira@studio.example}' WHERE id = $1 RETURNING 1`, [dt.id, dm.id, dout.id]);
      const da = await one(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on, submitted_at) SELECT $1, id, id, 'submitted', current_date, now() FROM users WHERE email = 'dani@arctavia.games' RETURNING id, tester_id`, [dg.id]);
      await one(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
        VALUES ($1, $2, $3, 0,0,0,0,0,0,0, '', 'A menü lassú.', 'Az első pályán a labda beleragad a falba, és a játék lefagy.', '', 'Így nem lehetett játszani vele.', 'Quest 3', 10, '1.0', current_date, true, true) RETURNING 1`, [da.id, dg.id, da.tester_id]);
      const outQ = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
      await page.goto(BASE + '/teszteles/' + da.id); await page.waitForSelector('[data-testid=qa-review]');
      check('kész teszt: három döntés és a „Teszt újra kiosztása” gomb, kritikus hibánál a „Továbbvisszük” nem választható', await page.locator('[data-testid^=qa-decide-]').count() === 3 && await page.isVisible('[data-testid=qa-again]') && await page.isDisabled('[data-testid=qa-decide-tovabb]') && !(await page.isDisabled('[data-testid=qa-decide-javitas]')) && await noOverflow());
      await mid('[data-testid=qa-review]'); await page.locator('[data-testid=qa-review]').screenshot({ path: `${SHOTS}/130-negy-gomb.png` });
      await page.fill('[data-testid=qa-review-text]', 'A menüt ne említsd.');
      await page.locator('[data-testid=qa-decide-javitas]').click(); await page.waitForSelector('[data-testid=qa-decision][data-letter=keszul]', { timeout: 10000 }).catch(() => null);
      const cr = await one(`SELECT c.id, c.text FROM qa_decisions d JOIN coach_requests c ON c.id = d.coach_request_id WHERE d.assignment_id = $1`, [da.id]);
      check('„Javítást kérünk”: a kérésben a tesztelő szövege és a megjegyzés, levél közben nem ment ki', !!cr && cr.text.includes('beleragad a falba') && cr.text.includes('A menüt ne említsd.') && await page.isVisible('[data-testid=qa-decision]') && !(await page.$('[data-testid=qa-review]')) && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === outQ);
      await one(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, source, edited) VALUES ($1, $2, 'en', 'Megköszönjük a buildet, leírjuk a hibát, és javított buildet kérünk.', 'Re: Labda Zóna – Quest build', $3, '{mira@studio.example}', 'ai', true) RETURNING 1`, [dt.id, dm.id,
        'Hi Mira,\n\nThank you for your patience and for the build. Our team has played the game, and we found the following issue:\n\n- On the first level the ball gets stuck in the wall, and the game freezes.\n\nCould you please fix this and send us a new build? We will be happy to test it again. Until then we cannot take the next step.\n\nBest regards,\nThe Arctavia Team\narctavia.games']);
      await one(`UPDATE coach_requests SET status = 'kesz', answer = 'Megírtam.', answered_at = now() WHERE id = $1 RETURNING 1`, [cr.id]);
      await page.goto(BASE + '/teszteles/' + da.id); await page.waitForSelector('[data-testid=qa-decision][data-letter=kesz]', { timeout: 10000 }).catch(() => null);
      await mid('[data-testid=qa-decision]'); await page.locator('[data-testid=qa-decision]').screenshot({ path: `${SHOTS}/130-dontes-kesz.png` });
      await page.click('[data-testid=qa-decision-letter]'); await page.waitForURL(`**/levelek/${dt.id}#valasz`);
      await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((x) => x.value.includes('gets stuck in the wall')), null, { timeout: 10000 }).catch(() => null);
      const seen = await page.evaluate(() => [...document.querySelectorAll('textarea')].some((x) => x.value.includes('gets stuck in the wall'))), fits = await noOverflow();
      check('kész levél: a gomb a levélhez visz, ott a szöveg átnézhető', seen && fits, `szöveg: ${seen}, kilógás nélkül: ${fits}`);
      await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/130-level.png` });
      await page.locator('button:has-text("Elküldöm")').first().click(); await page.waitForSelector('[data-testid=confirm-send]', { timeout: 10000 }).catch(() => null);
      const sheet = (await page.textContent('.sheet').catch(() => '')) ?? '', can = await page.isEnabled('[data-testid=confirm-send]').catch(() => false);
      await page.screenshot({ path: `${SHOTS}/130-kuldes.png` });
      check('teszt utáni levél: a saját régebbi levelünk nem „új levél”, a küldés gomb él', can && !sheet.includes('új levél'), sheet.slice(0, 200));
      if (can) {
        // Dani 2027-01-01: a szerver elküldte, de a válasz útközben elveszett → „nem tudni”, az újranyomás nem küld másodszor (lásd a darabszámot lent)
        const u = '**/api/drafts/*/send';
        await page.route(u, async (r) => { await r.fetch().catch(() => null); await r.abort(); });
        await page.click('[data-testid=confirm-send]'); await page.waitForSelector('[data-testid=send-result]', { timeout: 15000 }).catch(() => null);
        const res = (await page.textContent('[data-testid=send-result]').catch(() => '')) ?? '';
        check('küldés közben megszakadt kapcsolat: nem állítja, hogy nem ment el, és újra nyomható', res.includes('nem tudom, elment-e') && !res.includes('Nem küldtük el') && await page.isEnabled('[data-testid=confirm-send]').catch(() => false), res);
        await page.unroute(u);
      }
      if (can) { await page.click('[data-testid=confirm-send]'); await page.waitForURL((u) => !u.pathname.includes(dt.id), { timeout: 15000 }).catch(() => null); }
      const gone = await one(`SELECT (SELECT status FROM drafts WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1) AS d, (SELECT count(*)::int FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.thread_id = $1 AND j.status = 'elkuldve') AS n`, [dt.id]);
      check('teszt utáni levél: egyszer, tényleg kiment', gone.d === 'elkuldve' && gone.n === 1, JSON.stringify(gone));
      // Dani 2026-12-28: a rossz játéknév a játék oldalán javítható
      await page.goto(BASE + '/jatekok/' + dg.id); await page.click('[data-testid=game-rename] summary'); await page.fill('[data-testid=game-rename-input]', 'E2E Labda Aréna');
      await page.click('[data-testid=game-rename-save]'); await page.waitForFunction(() => document.querySelector('[data-testid=game-rename]')?.textContent?.includes('Átnevezve'), null, { timeout: 10000 }).catch(() => null);
      await page.waitForFunction(() => document.querySelector('header, .topbar')?.textContent?.includes('E2E Labda Aréna') || document.querySelector('h1')?.textContent?.includes('E2E Labda Aréna'), null, { timeout: 10000 }).catch(() => null);
      const ren = await one(`SELECT name, name_by FROM games WHERE id = $1`, [dg.id]);
      check('játék átnevezése: új név a fejlécben és az adatbázisban, a gombnál visszaigazolás', ren.name === 'E2E Labda Aréna' && ren.name_by === 'kezi' && ((await page.textContent('[data-testid=game-rename]')) ?? '').includes('Átnevezve') && ((await page.textContent('h1')) ?? '').includes('E2E Labda Aréna') && await noOverflow(), JSON.stringify({ ...ren, h1: await page.textContent('h1').catch(() => null) }));
      await mid('[data-testid=game-rename]'); await page.screenshot({ path: `${SHOTS}/131-atnevezes.png` });
      await one(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1 RETURNING 1`, [dt.id]);
    }
    // Dani 2026-12-29: kész teszt + új levél egy kártyán, „Továbbvisszük” egy gombbal; a levél és a képek adatai az adatlapon; tanács az Asztalon
    {
      const cp = await page.context().newPage(); await cp.setViewportSize({ width: 640, height: 360 });
      await cp.setContent('<body style="margin:0;background:#fff;font:20px sans-serif"><div style="padding:24px"><b>Monthly active users</b><div style="display:flex;gap:18px;align-items:end;height:230px;margin-top:20px">' + [40, 70, 95, 150, 210].map((h, i) => `<div style="width:80px;height:${h}px;background:#e2703a;color:#fff;text-align:center">${['4,100', '7,200', '9,800', '15,400', '21,600'][i]}</div>`).join('') + '</div></div></body>');
      const png = (await cp.screenshot()).toString('base64'); await cp.close();
      const body = 'Hi, thank you for your answer! Ritmus Major has 98,000+ installs so far. Target price: $14.99. We plan a new free song pack every month.';
      const g = await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group, developer) VALUES ('Ritmus Major', 'ritmus major', 'pitch', 'ertekeles_alatt', '{Quest}', 'vr', 'Minta Stúdió') RETURNING id`);
      const th = await one(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id, state, category, topic) VALUES ('demo', 'e2e-ti', 'Publishing partnership', $1, 'valaszra_var', 'normal', 'Ritmus Major') RETURNING id`, [g.id]);
      const att = [{ name: 'image.png', size: Buffer.from(png, 'base64').length, mimeType: 'image/png' }];
      const m = await one(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at, attachments) VALUES ($1, 'e2e-ti-1', 'in', 'marta@minta.example', 'Minta Márta', '{info@arctavia.games}', 'Publishing partnership', $2, now(), $3) RETURNING id`, [th.id, body, JSON.stringify(att)]);
      await one(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, to_addrs, subject, body_text, attachments) VALUES ('e2e-ti-1', 'e2e-ti', 'in', 'marta@minta.example', '{info@arctavia.games}', 'Publishing partnership', $1, $2) RETURNING 1`, [body, JSON.stringify([{ ...att[0], data: png }])]);
      await one(`UPDATE mail_threads SET last_message_id = $2, last_inbound_id = $2, last_message_at = now(), intel_message_id = $2, intel_game_id = game_id, intel_at = now(), participants = '{marta@minta.example}', recap = $3 WHERE id = $1 RETURNING 1`, [th.id, m.id, JSON.stringify({ messageId: m.id, text: 'A stúdió elküldte a letöltési és játékosszámokat, és havonta ingyenes dalcsomagot tervez. Kiadót keresnek a marketinghez.' })]);
      for (const [field, value, quote, img] of [['letoltes', '98 000+ letöltés', 'Ritmus Major has 98,000+ installs so far', false], ['ar', '14,99 $', 'Target price: $14.99', false], ['tervek', 'Havonta új, ingyenes dalcsomag', 'We plan a new free song pack every month', false], ['aktiv_jatekosok', '21 600 havi játékos', '21,600', true]])
        await one(`INSERT INTO game_facts (game_id, field, value, kind, source_type, source_ref, source_idx, source_at, quote) VALUES ($1, $2, $3, 'allitas', $4, $5, $6, now(), $7) RETURNING 1`, [g.id, field, value, img ? 'kep' : 'email', m.id, img ? 0 : null, quote]);
      await one(`INSERT INTO mail_image_notes (message_id, idx, game_id, kind, reading) VALUES ($1, 0, $2, 'jatekosok', 'Havi aktív játékosok oszlopdiagramja öt időszakról, a legutolsó kiírt érték 21,600. Az időszakok nincsenek feliratozva.') RETURNING 1`, [m.id, g.id]);
      const a = await one(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on, submitted_at) SELECT $1, id, id, 'submitted', current_date, now() FROM users WHERE email = 'dani@arctavia.games' RETURNING id, tester_id`, [g.id]);
      await one(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
        VALUES ($1, $2, $3, 8,7,8,9,8,8,8, 'Pontos a ritmus.', 'A menü zsúfolt.', '', '', 'Nagyon jó a ritmusérzet, a dalválaszték bőséges. A menü kissé zsúfolt.', 'Quest 3', 50, '1.0', current_date, true, false) RETURNING 1`, [a.id, g.id, a.tester_id]);
      // a fejlesztő másik játéka ugyanabban a levélben, saját builddel
      const g2 = await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group, developer) VALUES ('Neon Lövölde', 'neon lovolde', 'pitch', 'ertekeles_alatt', '{Quest}', 'vr', 'Minta Stúdió') RETURNING id`);
      await one(`INSERT INTO thread_games (thread_id, game_id) VALUES ($1, $2) RETURNING 1`, [th.id, g2.id]);
      await one(`INSERT INTO qa_suggestions (game_id, thread_id, access, build_url) VALUES ($1, $2, 'link', 'https://drive.google.com/file/d/e2e-neon/view') RETURNING 1`, [g2.id, th.id]);
      await one(`INSERT INTO qa_tester_profiles (user_id, devices, available, max_open) SELECT id, '{quest3}', true, 9 FROM users WHERE email = 'dani@arctavia.games' ON CONFLICT (user_id) DO UPDATE SET devices = '{quest3}', available = true, max_open = 9 RETURNING 1`);
      await page.goto(BASE + '/ma'); const card = page.locator('[data-testid=ma-test]', { hasText: 'Ritmus Major' }); await card.waitFor({ timeout: 10000 }).catch(() => null);
      const ct = (await card.textContent().catch(() => '')) ?? '';
      check('Ma: kész teszt kártyája – pont, a teszt véleménye, az új levél lényege', ct.includes('80/100') && ct.includes('ritmusérzet') && ct.includes('Az új levél:') && ct.includes('dalcsomagot') && await card.locator('[data-testid=ma-test-tovabb]').isVisible() && await noOverflow(), ct.slice(0, 200));
      check('Ma: ugyanaz a levelezés nincs még egyszer a „Rád vár” listában', await page.locator(`a[href="/levelek/${th.id}"]`).count() === 1);
      await card.screenshot({ path: `${SHOTS}/141-kesz-teszt-kartya.png` });
      const out0 = (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n;
      // Dani 2026-12-29: „hiába kattintok a képre … húzgálni nem tudok” – a kártya koppintható és húzható
      await card.locator('[data-testid=ma-test-open]').click(); await page.waitForURL(`**/jatekok/${g.id}**`, { timeout: 10000 }).catch(() => null);
      check('Ma: a kész teszt kártyájára koppintva a játék oldala nyílik', page.url().includes(`/jatekok/${g.id}`), page.url());
      await page.goto(BASE + '/ma'); await card.waitFor({ timeout: 10000 }).catch(() => null); await card.evaluate((el) => el.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300);
      { const cdpM = await page.context().newCDPSession(page), bx = await card.locator('[data-testid=ma-test-score]').boundingBox(), x0 = 60, y = bx.y + bx.height / 2;
        await cdpM.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
        for (let i = 1; i <= 12; i++) { await cdpM.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (200 * i) / 12, y }] }); await page.waitForTimeout(12); }
        await cdpM.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
      await page.waitForSelector('[data-testid=ma-test-done]', { timeout: 15000 }).catch(() => null);
      const pr = await one(`SELECT id, kind FROM projects WHERE game_id = $1`, [g.id]);
      check('Jobbra húzás = „Továbbvisszük”: az Asztalon van, a levelet a Claude írja, semmi nem ment ki', pr?.kind === 'asztalon' && !!(await one(`SELECT 1 FROM coach_requests WHERE thread_id = $1 AND status = 'var'`, [th.id])) && (await one(`SELECT status FROM qa_assignments WHERE id = $1`, [a.id])).status === 'reviewed'
        && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === out0 && await page.isVisible('[data-testid=ma-test-desk]'), JSON.stringify(pr));
      await one(`INSERT INTO game_intel (game_id, history, history_at, advice, advice_at) VALUES ($1, $2, now(), $3, now()) RETURNING 1`, [g.id,
        JSON.stringify([{ when: '2025. március', kind: 'megjelenes', text: 'Megjelent Meta Questre.', url: 'https://news.example.com/ritmus', quote: 'Ritmus Major launched on Quest in March 2025' }]),
        JSON.stringify({ summary: 'Érdemes továbbvinni: a teszt jó, és a játéknak már van közönsége. Előbb az eladásokat kell tisztázni.', strengths: ['Jó ritmusérzet a teszt szerint'], risks: ['A letöltésszám a fejlesztő állítása, és nem eladás'], steps: [{ text: 'Kérjünk eladási adatot az elmúlt időszakról', why: 'a letöltés önmagában nem mutat bevételt' }, { text: 'Kérjük, hogy egyszerűsítsék a menüt', why: 'a tesztelő zsúfoltnak találta' }], questions: ['Mennyi a fizető játékosok aránya?'],
          comparison: 'A Ritmus Major a biztosabb kezdés, mert kész, és a teszt jó lett. A Neon Lövölde még korai.', games: [{ name: 'Ritmus Major', summary: 'Kész játék, jó teszttel.', known: ['98 000+ letöltés (a fejlesztő szerint)'], missing: ['Eladott példányok és bevétel'], test: 'Pontos ritmus, zsúfolt menü.', developer: 'A marketingben látja a legnagyobb lehetőséget.' },
            { name: 'Neon Lövölde', summary: 'Korai prototípus, ígéretes ötlettel.', known: ['Van kipróbálható build'], missing: ['Teszt'], test: '', developer: 'Ezt szánja a következő nagy játéknak.' }], competitors: [{ game: 'Ritmus Major', name: 'Szablya Mester', compare: 'Ismertebb, de kevesebb a közösségi tartalma.', url: null, quote: null }] })]);
      await page.click('[data-testid=ma-test-desk]'); await page.waitForURL(`**/asztalon/${pr?.id}`); await page.waitForSelector('[data-testid=game-advice]', { timeout: 10000 }).catch(() => null);
      check('Asztalon: tanács a játékhoz, link az összegyűjtött adatokra', ((await page.textContent('[data-testid=game-advice]')) ?? '').includes('Következő lépések') && await page.isVisible('[data-testid=project-game-intel]') && await noOverflow());
      await page.locator('[data-testid=advice-game] summary').first().click(); await page.locator('[data-testid=game-advice]').screenshot({ path: `${SHOTS}/142-tanacs.png` });
      check('Asztalon: átfogó elemzés mindkét játékról, versenytárssal', await page.locator('[data-testid=advice-game]').count() === 2 && ((await page.textContent('[data-testid=game-advice]')) ?? '').includes('Szablya Mester'));
      const st = () => page.textContent('[data-testid=desk-steps]').then((x) => x ?? '').catch(() => '');
      check('Asztal lépései: a másik játék egy gombbal kiosztható, az időpont még csak külön kérésre', (await st()).includes('Neon Lövölde') && await page.isVisible('[data-testid=desk-assign]') && (await page.textContent('[data-testid=desk-meeting]')).includes('Mégis most') && await noOverflow(), (await st()).slice(0, 300));
      await page.locator('[data-testid=desk-steps]').screenshot({ path: `${SHOTS}/145-asztal-lepesek.png` });
      await page.click('[data-testid=desk-assign]'); await page.waitForSelector('[data-testid=desk-msg]', { timeout: 10000 }).catch(() => null); await page.waitForSelector('[data-testid=desk-assign]', { state: 'detached', timeout: 10000 }).catch(() => null);
      const a2 = await one(`SELECT id, tester_id FROM qa_assignments WHERE game_id = $1`, [g2.id]);
      check('Asztal lépései: a kiosztás megtörtént, a kártya szerint tesztelik', !!a2 && /teszteli/.test(await st()), await st());
      await one(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
        VALUES ($1, $2, $3, 7,7,7,7,7,7,7, 'Jó ötlet.', '', '', '', 'Ígéretes.', 'Quest 3', 30, '0.1', current_date, true, false) RETURNING 1`, [a2.id, g2.id, a2.tester_id]);
      await one(`UPDATE qa_assignments SET status = 'reviewed', submitted_at = now(), reviewed_at = now() WHERE id = $1 RETURNING 1`, [a2.id]); await one(`UPDATE game_intel SET advice_at = now() WHERE game_id = $1 RETURNING 1`, [g.id]);
      await page.goto(BASE + '/ma'); check('Ma: „kész az elemzés, kérhetsz időpontot”, a játékra visz', ((await page.textContent('[data-testid=waiting-asztal]').catch(() => '')) ?? '').includes('kérhetsz időpontot'), (await page.textContent('[data-testid=ma-waiting]').catch(() => '')) ?? '');
      await page.goto(BASE + '/asztalon/' + pr?.id); await page.waitForSelector('[data-testid=desk-meeting]'); await page.locator('[data-testid=desk-steps] details summary').click(); await page.fill('[data-testid=desk-note]', 'Januárra kérjünk időpontot.');
      check('Asztal lépései: a megjegyzés mezője gépeléskor nem csukódik be', await page.isVisible('[data-testid=desk-note]') && await page.inputValue('[data-testid=desk-note]') === 'Januárra kérjünk időpontot.');
      await page.click('[data-testid=desk-meeting]'); await page.waitForSelector('[data-testid=desk-meeting-wait]', { timeout: 15000 }).catch(() => null);
      check('Asztal lépései: az időpont-egyeztető levelet a Claude írja, semmi nem ment ki', await page.isVisible('[data-testid=desk-meeting-wait]') && ((await one(`SELECT text FROM coach_requests WHERE thread_id = $1 AND status = 'var'`, [th.id]))?.text ?? '').includes('Januárra kérjünk') && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`)).n === out0);
      await page.goto(BASE + '/jatekok/' + g.id); await page.waitForSelector('[data-testid=game-image] img');
      await page.locator('[data-testid=game-image]').scrollIntoViewIfNeeded(); await page.waitForFunction(() => { const i = document.querySelector('[data-testid=game-image] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 }).catch(() => null);
      check('Játék adatlapja: adatok idézettel, a kép és az előélet', await page.evaluate(() => (document.querySelector('[data-testid=game-image] img')?.naturalWidth ?? 0) > 0) && ((await page.textContent('[data-testid=game-facts]')) ?? '').includes('98 000+') && await page.isVisible('[data-testid=fact-image]') && await page.isVisible('[data-testid=game-history-item]') && await noOverflow());
      await page.addStyleTag({ content: 'nav{visibility:hidden}' }); await page.locator('[data-testid=game-facts]').screenshot({ path: `${SHOTS}/143-megtudtuk.png` }); await page.locator('[data-testid=game-images]').screenshot({ path: `${SHOTS}/144-kepek.png` });
      await page.goto(BASE + '/levelek/' + th.id); await page.waitForSelector('[data-testid=intel-saved]', { timeout: 10000 }).catch(() => null);
      check('Levél: kiírja, hány adat került az adatlapra', ((await page.textContent('[data-testid=intel-saved] summary').catch(() => '')) ?? '').includes('4 adat'));
      const stat = await page.evaluate(async (u) => (await fetch(u)).status, `/api/mail-files/${m.id}:7`);
      check('nem létező melléklet: 404', stat === 404, String(stat));
      await one(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1 RETURNING 1`, [th.id]);
    }
    const ua = await one(`SELECT id, tester_id FROM qa_assignments WHERE game_id = $1`, [ug.id]);
    check('Következő lépés: a teszt fut, nincs vele teendő', await step('fut'));
    await one(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
      VALUES ($1, $2, $3, 8,8,8,8,8,8,8, 'a', 'b', 'c', 'd', 'e', 'Quest 3', 40, '1.0', current_date, true, false) RETURNING 1`, [ua.id, ug.id, ua.tester_id]);
    await one(`UPDATE qa_assignments SET status = 'submitted', submitted_at = now() WHERE id = $1 RETURNING 1`, [ua.id]);
    await page.goto(BASE + '/ma'); await page.waitForSelector('[data-testid=ma-tests]', { timeout: 10000 }).catch(() => null);
    const nSub = (await one(`SELECT count(*)::int AS n FROM qa_assignments WHERE status = 'submitted'`)).n;
    check('Ma: „kész teszt – döntsd el”, névvel és ponttal, a szám egyezik', ((await page.textContent('[data-testid=waiting-teszt_atnezes]').catch(() => '')) ?? '').startsWith(String(nSub)) && ((await page.textContent('[data-testid=ma-test-decisions]')) ?? '').includes('80/100') && await noOverflow());
    await mid('[data-testid=ma-test-decisions]'); await page.screenshot({ path: `${SHOTS}/ux-2-meg-rad-var.png` });
    await page.click('[data-testid=waiting-teszt_atnezes]'); await page.waitForURL('**/teszteles#atnezes'); await page.waitForSelector('#atnezes ~ [data-testid=qa-item]', { timeout: 10000 }).catch(() => null);
    await page.locator('[data-testid=qa-results]').screenshot({ path: `${SHOTS}/129-kesz-tesztek.png` }).catch(() => null);
    check('Ma → Tesztelés: annyi átnézendő teszt van, amennyit a sor ír', await page.locator('#atnezes ~ [data-testid=qa-item]').count() === nSub, String(nSub));
    check('Következő lépés: teszt átnézése', await step('atnezes'));
    await page.click('[data-testid=next-go]'); await page.waitForURL(`**/teszteles/${ua.id}`);
    await page.locator('[data-testid=qa-review-ok]').dispatchEvent('click');
    for (let i = 0; i < 40 && (await one(`SELECT status FROM qa_assignments WHERE id = $1`, [ua.id])).status !== 'reviewed'; i++) await page.waitForTimeout(150);
    check('Következő lépés: döntés; a gomb kinyitja és odagörget', await step('dontes'));
    await page.evaluate(() => document.querySelector('[data-testid=publisher-score]').removeAttribute('open'));
    await page.click('[data-testid=next-go]'); await page.waitForSelector('[data-testid=ps-decide-kell]', { state: 'visible' });
    await page.fill('[data-testid=ps-reason]', 'E2E: mehet tovább'); await page.click('[data-testid=ps-decide-kell]');
    await page.waitForSelector('[data-testid=next-go-inline]:has-text("Asztalra")', { timeout: 10000 }).catch(() => null);
    check('„Kell” után a gombok alatt ott a folytatás: „Asztalra”, és nincs mellette másik, ellentmondó következő lépés', await page.isVisible('[data-testid=next-go-inline]') && await page.locator('[data-testid=ps-card-next]').count() === 0);
    await mid('[data-testid=next-step-inline]'); await page.screenshot({ path: `${SHOTS}/ux-3-asztalra.png` });
    await page.click('[data-testid=next-go-inline]'); await page.waitForSelector('[data-testid=next-step][data-step=asztalon]', { timeout: 10000 }).catch(() => null);
    const up = await one(`SELECT p.id, p.kind FROM projects p JOIN mail_threads t ON t.project_id = p.id WHERE t.id = $1`, [th.id]);
    check('„Asztalra” → Asztalon-projekt, link a projektre; levél közben nem ment ki', up?.kind === 'asztalon' && !!(await page.$(`[data-testid=next-step] a[href="/asztalon/${up.id}"]`)) && (await one(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out' AND subject NOT LIKE '%Labda Zóna%'`)).n === outP);
    await one(`DELETE FROM lead_choices WHERE thread_id = $1 RETURNING 1`, [th.id]);
    await one(`UPDATE mail_threads SET game_id = $2, project_id = $3 WHERE id = $1 RETURNING 1`, [th.id, u0.game_id, u0.project_id]);
    if (up) await one(`UPDATE projects SET deleted_at = now() WHERE id = $1 RETURNING 1`, [up.id]);
    await one(`UPDATE games SET deleted_at = now() WHERE id = $1 RETURNING 1`, [ug.id]);
  }

  // 28) Megjelenés utáni mérés (V1.8 7. és 15.): +7 / +30 / +90 / +365; eladás, kívánságlista, előrejelzés csak adminnak
  {
    const own = await one(`INSERT INTO games (name, norm_name, origin, stage, release_on) VALUES ('E2E Release Own', 'e2e release own', 'kezi', 'aktiv_egyuttmukodes', current_date - 400) RETURNING id`);
    await one(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/900077/', 'store.steampowered.com/app/900077', '900077', 'kezi') RETURNING 1`, [own.id]);
    // kitalált tesztadat (csak a megjelenítéshez): a megjelenés napján 100, a +20. napon 50 darab
    await one(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES (current_date - 400, 'e2e-a', 'done'), (current_date - 380, 'e2e-b', 'done') ON CONFLICT DO NOTHING RETURNING 1`).catch(() => null);
    await one(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, gross_units_sold, net_units_sold, net_sales_usd) VALUES (current_date - 400, 'e2e-r1', 900077, 100, 100, 900), (current_date - 380, 'e2e-r2', 900077, 50, 50, 450) RETURNING 1`);
    await one(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', now(), now(), true) RETURNING 1`);
    await one(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', current_date - 369, 60, 54, 6) RETURNING 1`, [own.id]);   // +30 ±3-on belül
    await one(`INSERT INTO release_review_history (game_id, store, appid, release_on, status, counted, summary_total, milestones, note)
      VALUES ($1, 'steam', 900077, current_date - 400, 'kesz', 80, 80, $2, 'A ma is látható értékelések létrehozási ideje alapján.') RETURNING 1`,
      [own.id, JSON.stringify([{ offset: 7, day: 'x', total: 12, positive: 10, negative: 2 }, { offset: 365, day: 'y', total: 80, positive: 70, negative: 10 }])]);
    await one(`INSERT INTO publisher_scores (game_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at)
      VALUES ($1, 'e2e', '{}', 50, 70, 60, 'atment', $2, now() - interval '410 days') RETURNING 1`, [own.id, JSON.stringify({ own: { estimate: { units: { pesszimista: 100, alap: 140, optimista: 200 }, basis: 'darab' } },
        peers: { store: 'steam', used: [{ store: 'steam', reviews: 40 }, { store: 'steam', reviews: 60 }, { store: 'steam', reviews: 100 }] } })]);
    await page.goto(BASE + '/jatekok');
    await page.click('[data-testid=tab-megjelenes]');
    await page.waitForSelector('[data-testid=release-row]');
    check('Megjelenés után: a nézetváltóból elérhető, a saját játék a listán', page.url().endsWith('/jatekok/megjelenes') && await page.isVisible('[data-testid=release-row]:has-text("E2E Release Own")'));
    check('Megjelenés után: admin látja az előrejelzés-összesítőt (3 játék alatt nincs szám)', await page.isVisible('[data-testid=release-summary]') && ((await page.textContent('[data-testid=release-summary]')) ?? '').includes('kevés adat'));
    const fe = (await page.textContent('[data-testid=forecast-error]').catch(() => '')) ?? '';
    check('Előrejelzés pontossága: eladás és értékelésszám, +30 / +90 / +365; 1 játéknál nincs hibaszám („kevés adat”)', (await page.locator('[data-testid^=forecast-eladas-], [data-testid^=forecast-ertekeles-]').count()) === 6
      && /Eladás \(db\) · \+365\. nap.*kevés adat/.test(fe) && fe.includes('százalékos hibát nem számolunk'), fe.slice(0, 300));
    await page.locator('[data-testid=forecast-error]').screenshot({ path: `${SHOTS}/p31-elorejelzes-pontossag.png` });
    await page.click('[data-testid=release-row]:has-text("E2E Release Own") summary');
    const box = page.locator('[data-testid=release-row]:has-text("E2E Release Own") [data-testid=release-tracking]');
    const p7 = (await box.locator('[data-testid=release-p7]').textContent()) ?? '';
    const p30 = (await box.locator('[data-testid=release-p30]').textContent()) ?? '';
    const p90 = (await box.locator('[data-testid=release-p90]').textContent()) ?? '';
    check('+7. nap: visszaszámolt értékelés (12, 83,3%) + eladás 100 db', p7.includes('12 értékelés') && p7.includes('83,3% pozitív') && p7.includes('visszaszámolva') && p7.includes('Eladás eddig: 100 db'), p7);
    check('+30. nap: bolti pillanatkép (60, 90%), eladás 150 db, 2,5 db / értékelés', p30.includes('60 értékelés') && p30.includes('bolti pillanatkép') && p30.includes('150 db') && p30.includes('2,5 db / értékelés'), p30);
    check('+90. nap: nincs adat – nem pótoljuk becsléssel', p90.includes('Nincs adat ehhez a naphoz'), p90);
    const pred = (await box.locator('[data-testid=release-prediction]').textContent()) ?? '';
    check('előrejelzés: megjelenés előtti pont (60), becsült sáv, tény a +365. napon a sávon belül', pred.includes('60') && pred.includes('100 – 140 – 200 db') && pred.includes('a becsült sávon belül'), pred);
    const ce = (await box.locator('[data-testid=release-check-eladas-365]').textContent()) ?? '';
    const cr = (await box.locator('[data-testid=release-check-ertekeles-365]').textContent()) ?? '';
    check('becslés vs. tény a +365. napon: eladás 150 db és értékelésszám 80 (becslés 50 – 60 – 80) – mindkettő a sávon belül', ce.includes('tény 150') && ce.includes('a becsült sávon belül')
      && cr.includes('50 – 60 – 80') && cr.includes('tény 80') && cr.includes('a becsült sávon belül'), ce + ' | ' + cr);
    await box.locator('[data-testid=release-prediction]').screenshot({ path: `${SHOTS}/p32-becsles-vs-teny.png` });
    check('Megjelenés után: nincs vízszintes túlcsordulás (iPhone 13 és 360 px)', await noOverflow() && await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.screenshot({ path: `${SHOTS}/p17a-megjelenes-utan.png`, fullPage: true });
    await page.goto(BASE + `/jatekok/${own.id}`);
    await page.waitForSelector('[data-testid=release-tracking]');
    check('a játék adatlapján is látszik a „Megjelenés után” blokk', ((await page.textContent('[data-testid=release-tracking]')) ?? '').includes('+365. nap'));
    await page.locator('[data-testid=release-tracking]').screenshot({ path: `${SHOTS}/p17b-adatlap-megjelenes.png` });
    check('visszaszámolás API belépés nélkül 401', (await fetch(BASE + `/api/games/${own.id}/release`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401);
    // Csapattag: értékelésszámot lát, eladást / előrejelzést / összesítőt nem; a visszaszámolás tiltott
    const ctxR = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const pr = await ctxR.newPage();
    pr.on('pageerror', (e) => errors.push('release-csapattag: ' + e.message));
    await pr.goto(BASE + '/belepes');
    await pr.fill('#email', 'mark.ablonczy@arctavia.games');
    await pr.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
    await pr.click('button:has-text("Belépés")');
    await pr.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
    await pr.goto(BASE + '/jatekok/megjelenes');
    await pr.waitForSelector('[data-testid=release-row]');
    const html = await pr.content();
    check('Csapattag: lát értékelést, de eladást, előrejelzést, összesítőt nem (a HTML-ben sincs)', !(await pr.isVisible('[data-testid=release-summary]')) && !html.includes('release-admin') && !html.includes('Eladás eddig') && !html.includes('Becsült eladás')
      && !html.includes('forecast-error') && !html.includes('Előrejelzés pontossága') && !html.includes('release-check'));
    const r403 = await pr.request.post(BASE + `/api/games/${own.id}/release`, { data: {} });
    check('Csapattag: a visszaszámolás tiltott (403)', r403.status() === 403);
    await ctxR.close();
  }

  // 29) Ma oldal – „💰 Saját eladások” (BIZALMAS, csak admin): Steam 7 / 30 nap az előzőhöz, kívánságlista, havi CSV
  {
    // kitalált tesztadat (csak a megjelenítéshez); C = az utolsó teljes Steam-nap (a 28. blokk letöltése „most” futott)
    const C = `((now() AT TIME ZONE 'America/Los_Angeles')::date - 1)`;
    for (const [off, units, usd] of [[0, 10, 100.5], [7, 5, 50], [10, 4, 40]]) {
      await one(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES (${C} - ${off}, 'e2e-fin-${off}', 'done') ON CONFLICT DO NOTHING RETURNING 1`).catch(() => null);
      await one(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, net_units_sold, net_sales_usd) VALUES (${C} - ${off}, 'e2e-fin-${off}', 900077, $1, $2) RETURNING 1`, [units, usd]);
    }
    // kívánságlista: a 900077 friss, a régi 900001 (2025-04-30) régóta nem frissült → kimarad, megnevezzük
    await one(`INSERT INTO steam_wl_apps (appid) VALUES (900077) ON CONFLICT DO NOTHING RETURNING 1`).catch(() => null);
    await one(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES (900077, ${C}, 12, 1, 2, 0), (900077, ${C} - 8, 4, 0, 0, 0) RETURNING 1`);
    await page.goto(BASE + '/ma');
    await openRest();
    await page.waitForSelector('[data-testid=fin-card]');
    const head = (await page.textContent('[data-testid=fin-headline]')) ?? '';
    check('Ma – Saját eladások: admin látja, a fejléc a Steam utolsó 7 napja (10 db, 100,50 USD, +12% a 90,00-hoz)', head.includes('10 db') && head.includes('100,50 USD') && head.includes('+12%'), head);
    check('Ma – Saját eladások: alapból becsukva', !(await page.isVisible('[data-testid=fin-body]')));
    await page.click('[data-testid=fin-card] summary');
    const m7 = (await page.textContent('[data-testid=fin-meta-7]')) ?? '';
    check('Ma – Saját eladások: Meta 7 nap (2 db, nettó 20,00, nekünk 14,00), és kiírja, hogy 6 nap hiányzik; ott a frissítés gomb', m7.includes('2 db') && m7.includes('20,00 USD') && m7.includes('14,00 USD') && m7.includes('6 nap adata hiányzik') && await page.isVisible('[data-testid=fin-body] [data-testid=refresh-go]'), m7);
    const s7 = (await page.textContent('[data-testid=fin-steam-7]')) ?? '';
    const s30 = (await page.textContent('[data-testid=fin-steam-30]')) ?? '';
    // előző 7 nap = C-13 … C-7: a C-7 (5 db, 50) és a C-10 (4 db, 40) is benne → 9 db, 90 USD
    check('Steam 7 nap: 10 db (+11%) az előző 7 nap 9 db-jához, 100,50 USD (+12%) a 90,00-hoz', s7.includes('10 db') && s7.includes('+11%') && s7.includes('9 db') && s7.includes('90,00 USD') && s7.includes('+12%'), s7);
    check('Steam 30 nap: 19 db · 190,50 USD; előző 30 nap 0 → nincs %', s30.includes('19 db') && s30.includes('190,50 USD') && s30.includes('előzőhöz: –'), s30);
    const games = (await page.textContent('[data-testid=fin-games]')) ?? '';
    check('játékonként: a saját játék neve linkkel, 19 db', games.includes('E2E Release Own') && games.includes('19 db') && await page.isVisible('[data-testid=fin-games] a[href^="/jatekok/"]'), games);
    const w7 = (await page.textContent('[data-testid=fin-wl-7]')) ?? '';
    check('kívánságlista 7 nap: +12 (+200%), 1 levette, 2 megvette', w7.includes('+12') && w7.includes('+200%') && w7.includes('1 levette') && w7.includes('2 megvette'), w7);
    check('kívánságlista: a régóta nem frissülő alkalmazás kimarad és meg van nevezve', ((await page.textContent('[data-testid=fin-wl-lagging]')) ?? '').includes('E2E Steam App'));
    check('havi CSV: a feltöltött hónap látszik', await page.isVisible('[data-testid=fin-csv-row]'));
    check('Saját eladások: nincs vízszintes túlcsordulás (iPhone 13 és 360 px)', await noOverflow() && await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.locator('[data-testid=fin-card]').screenshot({ path: `${SHOTS}/p18a-ma-sajat-eladasok.png` });
    // Csapattag: a blokk nincs az oldalon (a HTML-ben sem)
    const ctxF = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const pf = await ctxF.newPage();
    pf.on('pageerror', (e) => errors.push('fin-csapattag: ' + e.message));
    await pf.goto(BASE + '/belepes');
    await pf.fill('#email', 'mark.ablonczy@arctavia.games');
    await pf.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
    await pf.click('button:has-text("Belépés")');
    await pf.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
    await pf.goto(BASE + '/ma');
    await pf.waitForSelector('[data-testid=kpis]');
    const fhtml = await pf.content();
    check('Csapattag: a Ma oldalon nincs Saját eladások blokk (a HTML-ben sincs)', !fhtml.includes('fin-card') && !fhtml.includes('Saját eladások') && !fhtml.includes('190,50'));
    await ctxF.close();
  }

  // 30) Heti belső játékriport (V1.8 16. + 7.1): a mentett riport a Ma oldalon; a saját eladás csak adminnak
  {
    const own = await one(`SELECT id FROM games WHERE name = 'E2E Release Own'`);
    // kitalált, mentett riport (a számítást a vitest ellenőrzi; itt a megjelenítést és a jogosultságot)
    const data = { weekStart: '2026-12-07', weekEnd: '2026-12-13', at: new Date().toISOString(), mail: { inbound: 14, outbound: 9, auto: 4, pitches: 2 },
      decisions: { kell: 1, nemKell: 0, tovabbiAdat: 0, erdekel: 1, nemErdekel: 0 },
      games: [{ gameId: own.id, name: 'E2E Release Own', inbound: 3, outbound: 2, scoreBefore: 55, scoreAfter: 62, decisions: ['Döntés: Kell'] }], gamesTotal: 1,
      competitors: [{ gameId: own.id, name: 'E2E Rival', fromDay: '2026-12-06', toDay: '2026-12-13', reviewsFrom: 100, reviewsTo: 130, delta: 30, pctFrom: 90, pctTo: 91 }], competitorsTotal: 1,
      competitorPrices: [{ gameId: own.id, name: 'E2E Rival', fromDay: '2026-12-06', toDay: '2026-12-13', currency: 'USD', priceFrom: 19.99, priceTo: 14.99, discountFrom: 0, discountTo: 25 }],
      competitorNews: [{ gameId: own.id, name: 'E2E Rival', title: 'Winter Update 1.2', url: 'https://store.steampowered.com/news/app/1/view/1', publishedAt: '2026-12-10T10:00:00Z' }], competitorNewsTotal: 1,
      marketing: { totalHuf: 65000, byStatus: { tervezett: 20000, lekotott: 0, elkoltott: 50000, visszaterites: 5000 }, waiting: 1, games: [{ gameId: own.id, name: 'E2E Release Own', netHuf: 65000, entries: 3 }] } };
    const secret = { sales: { coverage: '2026-12-13', complete: true, rows: [{ appid: '900077', name: 'E2E Release Own', gameId: own.id, units: 7, usd: 70.5, prevUnits: 5, prevUsd: 50 }] },
      wishlist: { coverage: '2026-12-13', complete: true, adds: 16, deletes: 3, purchases: 1, gifts: 0, prev: { adds: 7, deletes: 0, purchases: 0, gifts: 0 } } };
    await one(`INSERT INTO weekly_reports (week_start, headline, data, secret) VALUES ('2026-12-07', 'Múlt héten 14 levél jött, 9 ment ki (4 magától), 1 játéknál történt valami.', $1, $2) RETURNING 1`, [JSON.stringify(data), JSON.stringify(secret)]);
    await page.goto(BASE + '/ma?heti=1');
    await page.waitForSelector('[data-testid=weekly-card]');
    check('Heti riport: az értesítés linkjéről nyitva jön, fő mondattal', await page.isVisible('[data-testid=weekly-body]') && ((await page.textContent('[data-testid=weekly-headline]')) ?? '').includes('14 levél jött'));
    const wg = (await page.textContent('[data-testid=weekly-games]')) ?? '';
    check('Heti riport: játékonként levelek, Publisher Score 55 → 62, döntés', wg.includes('3 be / 2 ki levél') && wg.includes('55 → 62') && wg.includes('Döntés: Kell'), wg);
    check('Heti riport: versenytárs-delta (100 → 130, +30)', ((await page.textContent('[data-testid=weekly-competitors]')) ?? '').includes('+30'));
    const ws = (await page.textContent('[data-testid=weekly-sales]')) ?? '';
    check('Heti riport: admin látja a saját eladást (7 db · 70,50 USD; előző hét 5 db)', ws.includes('7 db') && ws.includes('70,50 USD') && ws.includes('5 db'), ws);
    const sp = (t) => (t ?? '').replace(/\s/g, ' ');
    const wpr = sp(await page.textContent('[data-testid=weekly-prices]').catch(() => ''));
    check('Heti riport: versenytárs-ár (19,99 → 14,99 USD, akció 0% → 25%)', wpr.includes('19,99 → 14,99 USD') && wpr.includes('akció 0% → 25%'), wpr);
    check('Heti riport: versenytárs-bejelentés linkkel', await page.isVisible('[data-testid=weekly-news] a[href*="store.steampowered.com/news"]:has-text("Winter Update 1.2")'));
    const wmk = sp(await page.textContent('[data-testid=weekly-marketing]').catch(() => ''));
    check('Heti riport: marketing 65 000 Ft, bontással, 1 jóváhagyásra vár', wmk.includes('65 000 Ft') && wmk.includes('elköltött 50 000') && /visszatérítés −5 ?000/.test(wmk) && wmk.includes('1 túlkeretes tétel'), wmk);
    const wwl = sp(await page.textContent('[data-testid=weekly-wishlist]').catch(() => ''));
    check('Heti riport: admin látja a kívánságlistát (+16, −3, nettó +13)', wwl.includes('+16 hozzáadás') && wwl.includes('−3 törlés') && wwl.includes('nettó +13'), wwl);
    check('Heti riport: nincs vízszintes túlcsordulás (360 px)', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.locator('[data-testid=weekly-card]').screenshot({ path: `${SHOTS}/p19a-ma-heti-riport.png` });
    const ctxW = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const pw = await ctxW.newPage();
    pw.on('pageerror', (e) => errors.push('weekly-csapattag: ' + e.message));
    await pw.goto(BASE + '/belepes');
    await pw.fill('#email', 'mark.ablonczy@arctavia.games');
    await pw.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
    await pw.click('button:has-text("Belépés")');
    await pw.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
    await pw.goto(BASE + '/ma?heti=1');
    await pw.waitForSelector('[data-testid=weekly-card]');
    const whtml = await pw.content();
    check('Csapattag: a heti riportot látja, a saját eladást nem (a HTML-ben sincs)', await pw.isVisible('[data-testid=weekly-games]') && !whtml.includes('weekly-sales') && !whtml.includes('70,50') && !whtml.includes('weekly-wishlist') && !whtml.includes('hozzáadás'));
    check('Csapattag: a heti marketing-naplót látja (Admin / Csapattag)', await pw.isVisible('[data-testid=weekly-marketing]'));
    // Dani 2026-12-28: „Rád vár” személyre szólóan, téma szerint – beállítás nélkül minden az adminnál; kiosztás után a két szám összege ugyanaz
    {
      const num = async (p) => { await p.goto(BASE + '/ma'); await p.waitForSelector('[data-testid=kpi-dontes]'); const o = await p.locator('[data-testid=ov-others] b').textContent({ timeout: 2000 }).catch(() => '');
        return { mine: Number(await p.textContent('[data-testid=kpi-dontes] b')), others: Number(/\d+/.exec(o ?? '')?.[0] ?? 0) }; };
      const a0 = await num(page), m0 = await num(pw);
      check('Rád vár: kiosztás nélkül minden az adminnál, a csapattagnál 0 és „Másnál vár”', a0.mine > 0 && a0.others === 0 && m0.mine === 0 && m0.others === a0.mine, JSON.stringify([a0, m0]));
      await page.goto(BASE + '/beallitasok?f=levelezes#rad-var');
      await page.waitForSelector('[data-testid=waiting-owner-projekt]', { state: 'visible', timeout: 10000 }).catch(() => null);
      for (const t of ['projekt', 'szerzodes']) {
        await page.selectOption(`[data-testid=waiting-owner-${t}]`, { label: 'Márk' });
        await page.waitForSelector(`[data-testid=waiting-owners-msg]:has-text("${t === 'projekt' ? 'Futó projektek' : 'Szerződés és pénz'} → Márk")`, { timeout: 10000 }).catch(() => null);
      }
      check('Beállítások: „Ki mit kap a Rád vár listában?” – mentve, nincs túlcsordulás', ((await page.textContent('[data-testid=waiting-owners-msg]').catch(() => '')) ?? '').includes('Márk') && await noOverflow());
      await page.locator('#rad-var').screenshot({ path: `${SHOTS}/p19b-ki-mit-kap.png` }).catch(() => null);
      const a1 = await num(page), m1 = await num(pw);
      check('Rád vár: kiosztás után Márknál is van, a két szám együtt a régi, a „Másnál vár” a másiké', m1.mine > 0 && a1.mine + m1.mine === a0.mine && a1.others === m1.mine && m1.others === a1.mine, JSON.stringify([a1, m1]));
      await page.screenshot({ path: `${SHOTS}/p19c-ma-masnal-var.png`, fullPage: true }).catch(() => null);
      await page.goto(BASE + '/ma'); await page.waitForSelector('[data-testid=ov-others]');
      const gapR = await page.evaluate(() => { const c = document.querySelector('[data-testid=ov-others]'), s = c.querySelector('[aria-hidden]'); return c.getBoundingClientRect().right - s.getBoundingClientRect().right; });
      check('„Másnál vár” sor: a nyíl a kártya jobb szélén', gapR >= 0 && gapR < 24, String(gapR));
      await page.goto(BASE + '/ma'); await page.click('[data-testid=ov-others]'); await page.waitForSelector('[data-testid=kpi-list]:has([data-testid=row-owner])', { timeout: 10000 }).catch(() => null);
      const owners = await page.locator('[data-testid=row-owner]').allTextContents();
      check('„Másnál vár” lista: a szám = a sorok, mindegyiken ott a név', owners.length === a1.others && owners.every((x) => x.includes('Márk')) && Number(await page.textContent('[data-testid=kpi-list-count]')) === a1.others && await noOverflow(), JSON.stringify(owners));
      await page.screenshot({ path: `${SHOTS}/p19d-masnal-var-lista.png` }).catch(() => null);
      const deny = await pw.request.put(BASE + '/api/settings/waiting-owners', { data: { owners: { projekt: null } } });
      await pw.goto(BASE + '/beallitasok?f=levelezes');
      check('Rád vár kiosztása: csapattag nem látja és nem módosíthatja', deny.status() === 403 && (await pw.locator('[data-testid=waiting-owners]').count()) === 0, String(deny.status()));
      await db.query(`DELETE FROM app_settings WHERE key = 'waiting.owners'`);
    }
    await ctxW.close();
  }

  // 31) Saját havi adat Excelből (.xlsx): munkalap-választás, előnézet ugyanúgy, mint CSV-nél (kitalált mintafájl)
  {
    await one(`INSERT INTO games (name, norm_name, origin, stage, aliases) VALUES ('Kitalált Játék VR', 'kitalalt jatek vr', 'kezi', 'aktiv_egyuttmukodes', ARRAY['Kitalált Játék VR']) RETURNING 1`);
    await page.goto(BASE + '/beallitasok/sajat-adatok');
    await page.waitForSelector('[data-testid=od-file]');
    await page.selectOption('[data-testid=od-platform]', 'meta');
    await page.fill('[data-testid=od-currency]', 'USD');
    await page.setInputFiles('[data-testid=od-file]', { name: 'minta.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: readFileSync('tests/fixtures/sales-sample.xlsx') });
    // az első lap csak megjegyzés → hibaüzenet, de a munkalap-választó megjelenik
    await page.waitForSelector('[data-testid=od-sheet-start]', { timeout: 15000 }).catch(() => null);
    check('Excel: az első (megjegyzés-) lapon érthető hiba (melyik lap, válassz másikat) + munkalap-választó', ((await page.textContent('[data-testid=od-msg]').catch(() => '')) ?? '').includes('„Összesítő” munkalapon nem találtam fejlécet') && ((await page.textContent('[data-testid=od-msg]').catch(() => '')) ?? '').includes('Válassz másik munkalapot') && await page.isVisible('[data-testid=od-sheet-start]'));
    await page.selectOption('[data-testid=od-sheet-start]', '1');
    await page.waitForSelector('[data-testid=od-preview]', { timeout: 15000 }).catch(() => null);
    const pv = (await page.textContent('[data-testid=od-preview]').catch(() => '')) ?? '';
    check('Excel: munkalap-váltás után a régi hibaüzenet eltűnik', !(await page.isVisible('[data-testid=od-msg]')));
    check('Excel: a „Havi adat” lap előnézete: a fájlnév a munkalappal, „új: 3”', pv.includes('minta.xlsx – Havi adat') && ((await page.textContent('[data-testid=od-counts]')) ?? '').includes('új: 3'), ((await page.textContent('[data-testid=od-counts]').catch(() => '')) ?? '') + ' | ' + pv.slice(0, 200));
    check('Excel: munkalap-választó az előnézetben is', await page.isVisible('[data-testid=od-sheet]'));
    check('Excel-előnézet: nincs vízszintes túlcsordulás (360 px)', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.screenshot({ path: `${SHOTS}/p20a-excel-import.png`, fullPage: true });
    await page.click('[data-testid=od-discard]');
    await page.waitForSelector('[data-testid=od-file]');
    check('Excel: elvetés után semmi nem került be', (await one(`SELECT count(*)::int AS n FROM sales_monthly WHERE note LIKE 'teszt; pontosvessző%'`)).n === 0);
    const r403 = await fetch(BASE + '/api/own-data', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'feltoltes_xlsx', fileName: 'x.xlsx', data: '', platform: 'steam' }) });
    check('Excel-feltöltés belépés nélkül 401', r403.status === 401);
  }

  // 32) 4. csomag (Dani 2026-12-20): elakadt / ismétlődően hibázó háttérfeladat jelzése; mentett szűrők (Levelek, Játékok) + Levelek-szűrők
  {
    await page.setViewportSize(devices['iPhone 13'].viewport);
    await one(`INSERT INTO worker_jobs (name, started_at, last_run_at, fail_streak, last_error, last_error_at) VALUES
      ('E2E Piacelemzés', now() - interval '40 minutes', now() - interval '50 minutes', 0, NULL, NULL),
      ('E2E Steam-letöltés', NULL, now() - interval '2 minutes', 3, 'HTTP 503', now()) RETURNING 1`);
    await page.goto(BASE + '/ma');
    await page.waitForSelector('[data-testid=ma-job-alert]', { timeout: 15000 }).catch(() => null);
    const ja = (await page.textContent('[data-testid=ma-job-alert]').catch(() => '')) ?? '';
    check('Ma: háttérfeladat-gond sáv (elakadt: 40 perce fut; hibázik: 3 egymás utáni kör)', ja.includes('E2E Piacelemzés: 40 perce fut') && ja.includes('E2E Steam-letöltés: 3 egymás utáni kör hibás'), ja);
    check('Ma: a sáv a Beállítások háttérfolyamatok részére visz', (await page.getAttribute('[data-testid=ma-job-alert]', 'href')) === '/beallitasok#hatter');
    await page.locator('[data-testid=ma-job-alert]').screenshot({ path: `${SHOTS}/p35a-ma-hatterfeladat-gond.png` }).catch(() => null);
    await page.goto(BASE + '/beallitasok');
    await page.waitForSelector('[data-testid=worker-health]');
    check('Beállítások: összesítő + feladatonkénti jelzés („40 perce fut”, „3 egymás utáni hibás kör”)', await page.isVisible('[data-testid=worker-issues]')
      && ((await page.textContent('[data-testid=worker-health]')) ?? '').includes('40 perce fut') && ((await page.textContent('[data-testid=worker-health]')) ?? '').includes('3 egymás utáni hibás kör'));
    await page.locator('[data-testid=worker-health]').screenshot({ path: `${SHOTS}/p35b-beallitasok-hatterfeladatok.png` }).catch(() => null);
    await one(`DELETE FROM worker_jobs WHERE name LIKE 'E2E %' RETURNING 1`).catch(() => null);
    await page.goto(BASE + '/ma');
    check('Ma: a gond megszűnése után nincs sáv', !(await page.isVisible('[data-testid=ma-job-alert]')));

    // Levelek: keresés + mentett szűrő
    await page.goto(BASE + '/levelek?f=osszes');
    await page.waitForSelector('[data-testid=mail-filters]');
    await page.click('[data-testid=mail-filters] summary');
    await page.fill('[data-testid=mail-search]', 'Agreement');
    await page.check('[data-testid=mail-ido]');
    await Promise.all([page.waitForURL(/q=Agreement/), page.click('[data-testid=mail-filter-go]')]);
    // az oldal darabokban érkezik: a kártyák már a DOM-ban lehetnek, mielőtt a képernyőn látszanának
    await page.waitForSelector('[data-testid=mail-filters-on]', { state: 'visible', timeout: 10000 }).catch(() => null);
    const subs = await page.locator('[data-testid=mail-card] .subj').allTextContents();
    check('Levelek: keresés („Agreement”) → csak a találat, „szűrve” jelzés', subs.length >= 1 && subs.every((x) => x.includes('Agreement')) && await page.isVisible('[data-testid=mail-filters-on]'), subs.join(' | '));
    check('Levelek: az URL-ben a nézet, a keresés és az időrend', /f=osszes/.test(page.url()) && /rend=ido/.test(page.url()));
    await page.click('[data-testid=saved-filter-open]');
    await page.fill('[data-testid=saved-filter-name]', 'Szerződések');
    await page.click('[data-testid=saved-filter-save]');
    await page.waitForSelector('[data-testid=saved-filter]:has-text("Szerződések")', { timeout: 10000 }).catch(() => null);
    check('Levelek: a mentett szűrő megjelent és aktív', await page.isVisible('[data-testid=saved-filter] a[aria-current=true]:has-text("Szerződések")'));
    check('Levelek: ugyanezt nem kínálja újra mentésre', !(await page.isVisible('[data-testid=saved-filter-open]')));
    check('Levelek (mentett szűrő): nincs vízszintes túlcsordulás (360 px)', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.screenshot({ path: `${SHOTS}/p35c-levelek-mentett-szuro.png` }).catch(() => null);
    await page.goto(BASE + '/levelek');
    await Promise.all([page.waitForURL(/q=Agreement/), page.click('[data-testid=saved-filter] a:has-text("Szerződések")')]);
    check('Levelek: a mentett szűrőre koppintva visszaáll (nézet + keresés + időrend)', /f=osszes/.test(page.url()) && /rend=ido/.test(page.url()) && (await page.inputValue('[data-testid=mail-search]')) === 'Agreement');
    await page.click('[data-testid=saved-filter-del]');
    await page.waitForSelector('[data-testid=saved-filter]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('Levelek: a mentett szűrő törölhető (csak a mentés, a levelek maradnak)', !(await page.isVisible('[data-testid=saved-filter]')) && (await page.locator('[data-testid=mail-card]').count()) >= 1);

    // Játékok: a meglévő szűrők menthetők
    await page.goto(BASE + '/jatekok?p=vr&sort=uj');
    await page.waitForSelector('[data-testid=saved-filters]');
    await page.click('[data-testid=saved-filter-open]');
    await page.fill('[data-testid=saved-filter-name]', 'VR, legújabb');
    await page.click('[data-testid=saved-filter-save]');
    await page.waitForSelector('[data-testid=saved-filter]:has-text("VR, legújabb")', { timeout: 10000 }).catch(() => null);
    check('Játékok: mentett szűrő (platform + rendezés)', ((await one(`SELECT query FROM saved_filters WHERE page = 'jatekok' AND name = 'VR, legújabb'`).catch(() => null))?.query) === 'p=vr&sort=uj');
    await page.screenshot({ path: `${SHOTS}/p35d-jatekok-mentett-szuro.png` }).catch(() => null);
    const r401 = await fetch(BASE + '/api/saved-filters', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page: 'jatekok', name: 'x', query: 'q=x' }) });
    check('Mentett szűrő belépés nélkül 401', r401.status === 401);
  }

  // 34) Proaktív fejlesztő-megkeresés (Dani 2026-12-20, 1. rész): „Érdekel” kártyán „✉ Megkeresés” → a Claude írja → Dani „Elküldöm” / „Nem érdekel”; kézbesíthetetlen címek
  {
    const me = await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`);
    const profile = { developerType: 'studio', developerName: 'E2E Forge', typeEvidence: null, website: null, prevGames: [], publishers: [], studioFacts: [], potential: 'Ígéretes.',
      contact: { email: 'biz@e2eforge.example', url: 'https://e2eforge.example/about' }, dropped: 0 };
    const g = await one(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, developer, scout_decision, scout_decided_at, scout_profile)
      VALUES ('E2E Dev Outreach', 'e2e dev outreach', '{"Quest"}', 'vr', 'scout', 'felderitve', 'E2E Forge', 'erdekel', now(), $1::jsonb) RETURNING id`, [JSON.stringify(profile)]);
    const outBefore = (await one(`SELECT count(*)::int AS n FROM mail_messages WHERE direction = 'out'`)).n;
    await page.goto(BASE + '/jatekok');
    await page.click('[data-testid=who-mi]');
    await page.waitForSelector('[data-testid=game-card]:has-text("E2E Dev Outreach")', { timeout: 10000 }).catch(() => null);
    const card = page.locator('[data-testid=game-card]:has-text("E2E Dev Outreach")').first();
    check('Fejlesztő-megkeresés: „✉ Megkeresés” gomb az „Érdekel” kártyán (admin)', await card.locator('[data-testid=dev-outreach-request]').isVisible());
    await card.locator('[data-testid=dev-outreach-request]').click();
    await page.waitForSelector('[data-testid=game-card]:has-text("E2E Dev Outreach") [data-testid=dev-outreach-state]', { timeout: 10000 }).catch(() => null);
    const req = await one(`SELECT id, status FROM dev_outreach WHERE game_id = $1`, [g.id]).catch(() => null);
    check('kérés a Claude-nak: „A Claude írja” állapot a kártyán, a gomb eltűnik; levél nem ment ki', req?.status === 'chatre_var'
      && /A Claude írja/.test((await card.locator('[data-testid=dev-outreach-state]').textContent().catch(() => '')) ?? '') && !(await card.locator('[data-testid=dev-outreach-request]').isVisible()), JSON.stringify(req));
    await page.screenshot({ path: `${SHOTS}/p36a-fejleszto-megkereses-kartya.png` }).catch(() => null);
    const ingestKey = execSync(`npx tsx -e "import('./src/lib/ingest.ts').then(m => m.createIngestKey('${me.id}', 'e2e-devout')).then((k) => { console.log('KEY=' + k.key); process.exit(0); })"`, { stdio: 'pipe' }).toString().match(/KEY=(\S+)/)[1];
    const auth = { authorization: `Bearer ${ingestKey}` };
    const pend = await (await page.request.get(BASE + '/api/ingest/dev-outreach', { headers: auth })).json();
    check('a Claude megkapja: a játék, a felderítés címe (knownContact), a szabályok', pend.requests?.length === 1 && pend.requests[0].knownContact?.email === 'biz@e2eforge.example' && pend.howTo?.length > 3, JSON.stringify(pend).slice(0, 300));
    const bad = await (await page.request.post(BASE + '/api/ingest/dev-outreach', { headers: auth, data: { items: [{ requestId: req.id, subject: 'E2E Dev Outreach – publishing', body: 'Hi E2E Forge team,\n\nWe love E2E Dev Outreach and can offer a revenue share with a big advance right away if you sign.\n\nBest regards,\nThe Arctavia Team', contact: null }] } })).json();
    check('ígéretes levél (bevételmegosztás, előleg) → az app elutasítja', bad.results?.[0]?.ok === false && /Ígéret/.test(bad.results[0].reason ?? ''), JSON.stringify(bad));
    const okr = await (await page.request.post(BASE + '/api/ingest/dev-outreach', { headers: auth, data: { items: [{ requestId: req.id, subject: 'E2E Dev Outreach – a quick publishing chat?',
      body: 'Hi E2E Forge team,\n\nWe are Arctavia, a publisher focused on VR games. E2E Dev Outreach caught our eye while browsing upcoming Quest titles, and we would love to learn more about it.\n\nWould you be open to a short call about publishing, and is there a playable build we could try?\n\nBest regards,\nThe Arctavia Team', contact: null }] } })).json();
    check('rendes levél → piszkozat a felderítés címére', okr.results?.[0]?.ok === true && okr.results[0].status === 'piszkozat', JSON.stringify(okr));
    await page.goto(BASE + '/jatekok?nezet=uj');
    check('Kereső: „Fejlesztő-megkeresések · 1” alnézet az adminnak', /Fejlesztő-megkeresések · 1$/.test((await page.textContent('[data-testid=tab-fejlesztok]').catch(() => '')) ?? ''));
    await page.goto(BASE + '/jatekok/megkeresesek');
    await page.waitForSelector('[data-testid=devout-row]', { timeout: 10000 }).catch(() => null);
    const row = page.locator('[data-testid=devout-row]:has-text("E2E Dev Outreach")').first();
    check('Megkeresések oldal: a levél van felül, a kapcsoló és a leírás alatta; a leírás az „Érdekel”-ről szól', await page.evaluate(() => { const y = (t) => document.querySelector(`[data-testid=${t}]`)?.getBoundingClientRect().top ?? -1; return y('devout-row') < y('devout-auto-settings') && y('devout-auto-settings') < y('devout-intro'); }) && /Érdekel/.test((await page.textContent('[data-testid=devout-intro]')) ?? ''));
    check('Megkeresések oldal: címzett + forrás, tárgy, szöveg, Márk CC, Elküldöm / Nem érdekel', ((await row.locator('[data-testid=devout-to]').inputValue().catch(() => '')) === 'biz@e2eforge.example')
      && /felderítés/i.test((await row.locator('[data-testid=devout-source]').textContent().catch(() => '')) ?? '') && /mark\.ablonczy/.test((await row.textContent()) ?? '')
      && await row.locator('[data-testid=devout-send]').isEnabled() && await row.locator('[data-testid=devout-no]').isVisible());
    { const at = (await one(`SELECT auto_send_at FROM dev_outreach WHERE id = $1`, [req.id]))?.auto_send_at; const h = at ? (new Date(at).getTime() - Date.now()) / 3600000 : 0;
      check('12 órás automatikus küldés: a piszkozaton „magától elküldöm” időpont (igazolt cím), beállítás BE / napi 10', h > 11.8 && h <= 12 && await row.locator('[data-testid=devout-auto]').isVisible()
        && await page.isChecked('[data-testid=devout-auto-toggle]') && (await page.inputValue('[data-testid=devout-auto-max]')) === '10', String(h)); }
    await page.locator('[data-testid=devout-auto-settings]').screenshot({ path: `${SHOTS}/120-megkereses-12-ora.png` }).catch(() => null);
    await row.locator('[data-testid=devout-auto-stop]').click();
    await page.waitForSelector('[data-testid=devout-row]:has-text("E2E Dev Outreach") [data-testid=devout-auto]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('„Ne küldd magától” → nincs időpont, csak „Elküldöm” gombbal megy', (await one(`SELECT auto_send_at, status FROM dev_outreach WHERE id = $1`, [req.id]))?.auto_send_at === null
      && !(await page.isVisible('[data-testid=devout-row]:has-text("E2E Dev Outreach") [data-testid=devout-auto]')));
    check('Megkeresések: nincs vízszintes túlcsordulás (360 px)', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.screenshot({ path: `${SHOTS}/p36b-fejleszto-megkeresesek.png`, fullPage: true }).catch(() => null);
    await row.locator('[data-testid=devout-send]').click();
    await page.waitForSelector('[data-testid=devout-row][data-status=sorban]', { timeout: 10000 }).catch(() => null);
    check('Elküldöm (megerősítéssel) → sorba kerül (a worker küldi, napi kerettel); ennek a tesztnek nincs workere, levél nem ment ki',
      (await one(`SELECT status FROM dev_outreach WHERE id = $1`, [req.id])).status === 'sorban' && (await one(`SELECT count(*)::int AS n FROM mail_messages WHERE direction = 'out'`)).n === outBefore);
    await page.locator('[data-testid=devout-row]:has-text("E2E Dev Outreach") [data-testid=devout-unqueue]').click();
    await page.waitForSelector('[data-testid=devout-row][data-status=piszkozat]', { timeout: 10000 }).catch(() => null);
    check('Kivétel a sorból → újra piszkozat', (await one(`SELECT status FROM dev_outreach WHERE id = $1`, [req.id])).status === 'piszkozat');
    await page.locator('[data-testid=devout-row]:has-text("E2E Dev Outreach") [data-testid=devout-no]').click();
    await page.waitForSelector('[data-testid=devout-row]:has-text("E2E Dev Outreach")', { state: 'detached', timeout: 10000 }).catch(() => null);
    const after = await one(`SELECT d.status, g.scout_decision, (SELECT count(*)::int FROM undeliverable_emails) AS und FROM dev_outreach d JOIN games g ON g.id = d.game_id WHERE d.id = $1`, [req.id]);
    check('Nem érdekel → lekerül a listáról, a játék „Nem érdekel”; nem kerül tiltólistára', after.status === 'elvetve' && after.scout_decision === 'nem_erdekel' && after.und === 0
      && !(await page.isVisible('[data-testid=devout-row]:has-text("E2E Dev Outreach")')), JSON.stringify(after));
    // kézbesíthetetlen cím: listázva, az admin leveheti
    await one(`INSERT INTO undeliverable_emails (email, source, note) VALUES ('gone@e2e.example', 'dev_outreach', 'E2E: végleges kézbesítési hiba') RETURNING email`);
    await page.goto(BASE + '/jatekok/megkeresesek');
    await page.click('[data-testid=devout-undeliverable] summary').catch(() => null);
    check('Kézbesíthetetlen címek: listázva', await page.isVisible('[data-testid=devout-undeliverable-row]:has-text("gone@e2e.example")'));
    await page.screenshot({ path: `${SHOTS}/p36c-kezbesithetetlen.png`, fullPage: true }).catch(() => null);
    await page.locator('[data-testid=devout-undeliverable-row]:has-text("gone@e2e.example") [data-testid=devout-undeliverable-clear]').click();
    await page.waitForTimeout(1200);
    check('Kézbesíthetetlen cím levétele (admin)', !!(await one(`SELECT cleared_at IS NOT NULL AS c FROM undeliverable_emails WHERE email = 'gone@e2e.example'`)).c);
    const u1 = await fetch(BASE + `/api/games/${g.id}/dev-outreach`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const u2 = await fetch(BASE + `/api/dev-outreach/${req.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'send', version: 1 }) });
    const u3 = await fetch(BASE + '/api/ingest/dev-outreach');
    check('Fejlesztő-megkeresés API belépés / kulcs nélkül 401', u1.status === 401 && u2.status === 401 && u3.status === 401, `${u1.status} ${u2.status} ${u3.status}`);
  }

  // 33) Hangasszisztens „A” (az appban), 1. lépés – próba: alapból KI, admin kapcsolja; csak olvas; kulcs nélkül érthető, kimondható hibaüzenet
  {
    check('Hangasszisztens: belépés nélkül az API 401', (await fetch(BASE + '/api/voice')).status === 401 && (await fetch(BASE + '/api/voice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Mi van ma?' }) })).status === 401);
    check('Hangasszisztens: belépés nélkül az oldal a belépőre visz', (await fetch(BASE + '/hang', { redirect: 'manual' })).status === 307);
    await page.goto(BASE + '/ma');
    check('Ma: kikapcsolva nincs 🎙️ gomb', !(await page.isVisible('[data-testid=ma-voice]')));
    await page.goto(BASE + '/hang');
    check('Hang oldal kikapcsolva: magyarázat + link a beállításhoz (admin)', await page.isVisible('[data-testid=voice-off] a[href="/beallitasok#hangasszisztens"]'));
    await page.goto(BASE + '/beallitasok#hangasszisztens');
    await page.locator('[data-testid=voice-panel]').scrollIntoViewIfNeeded();
    check('Beállítások: kulcs nélkül figyelmeztetés', await page.isVisible('[data-testid=voice-nokey]'));
    await page.check('[data-testid=voice-toggle]');
    await page.waitForSelector('[data-testid=voice-panel] [role=status]:has-text("Mentve")');
    check('admin bekapcsolta (napló)', (await one(`SELECT value FROM app_settings WHERE key = 'voice.enabled'`))?.value === true && (await one(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'voice_enabled'`)).n === 1);
    await page.fill('[data-testid=voice-cap]', '45');
    await page.click('[data-testid=voice-cap-save]');
    for (let i = 0; i < 30 && (await one(`SELECT value FROM app_settings WHERE key = 'voice.monthly_cap_usd'`))?.value !== 45; i++) await page.waitForTimeout(100);
    await page.waitForSelector('[data-testid=voice-spent]:has-text("0,00 / 45 USD")', { timeout: 5000 }).catch(() => null);
    check('havi keret mentve (45 USD), a kiírás is frissül', (await one(`SELECT value FROM app_settings WHERE key = 'voice.monthly_cap_usd'`))?.value === 45 && ((await page.textContent('[data-testid=voice-spent]')) ?? '').includes('0,00 / 45 USD'));
    check('Beállítások: prémium hang állapota (kulcs nélkül „nincs kulcs”) + ElevenLabs-modell választó', ((await page.textContent('[data-testid=voice-tts-status]')) ?? '').includes('nincs kulcs') && await page.isVisible('[data-testid=voice-eleven-model]'));
    await page.selectOption('[data-testid=voice-eleven-model]', 'eleven_flash_v2_5');
    for (let i = 0; i < 50 && (await one(`SELECT value FROM app_settings WHERE key = 'voice.eleven_model'`))?.value !== 'eleven_flash_v2_5'; i++) await page.waitForTimeout(100);
    {
      const em = await one(`SELECT value FROM app_settings WHERE key = 'voice.eleven_model'`), ea = await one(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'voice_eleven_model'`);
      check('ElevenLabs-modell mentve (napló)', em?.value === 'eleven_flash_v2_5' && ea.n === 1, `${JSON.stringify(em)} ${ea.n} ${await page.inputValue('[data-testid=voice-eleven-model]')}`);
    }
    await page.locator('[data-testid=voice-panel]').screenshot({ path: `${SHOTS}/p21a-hangasszisztens-beallitas.png` });
    await page.goto(BASE + '/ma');
    check('Ma: bekapcsolva megjelenik a 🎙️ gomb', await page.isVisible('[data-testid=ma-voice]'));
    await page.click('[data-testid=ma-voice]');
    await page.waitForSelector('[data-testid=voice-chat]');
    check('Hang oldal: hangválasztó, tempó és próba gomb (felolvasás bekapcsolva)', await page.isVisible('[data-testid=voice-voice]') && await page.isVisible('[data-testid=voice-rate]') && await page.isVisible('[data-testid=voice-test]'));
    // prémium hang (Dani 2026-12-21): hangforrás-választó; kulcs nélkül a Google / ElevenLabs nem választható, a telefon hangja marad
    check('Hang oldal: hangforrás-választó; kulcs nélkül a prémium hangok letiltva („nincs kulcs”), a telefon hangja a választott',
      await page.isVisible('[data-testid=voice-provider]') && (await page.inputValue('[data-testid=voice-provider]')) === 'telefon'
      && await page.$eval('[data-testid=voice-provider] option[value=google]', (o) => o.disabled) && await page.$eval('[data-testid=voice-provider] option[value=elevenlabs]', (o) => o.disabled)
      && ((await page.textContent('[data-testid=voice-provider]')) ?? '').includes('nincs kulcs'));
    {
      const t1 = await fetch(BASE + '/api/voice/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google', voice: 'hu-HU-Chirp3-HD-Kore', text: 'Szia' }) });
      const t2 = await page.evaluate(async () => (await fetch('/api/voice/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google', voice: 'hu-HU-Chirp3-HD-Kore', text: 'Szia' }) })).status);
      const t3 = await page.evaluate(async () => (await fetch('/api/voice/tts?provider=elevenlabs')).json());
      check('Prémium hang API: belépés nélkül 401; kulcs nélkül érthető hiba (409), nem szerverhiba; nincs költés', t1.status === 401 && t2 === 409 && (t3.error ?? '').includes('ElevenLabs')
        && (await one(`SELECT count(*)::int AS n FROM voice_tts_usage`)).n === 0, `${t1.status} ${t2} ${JSON.stringify(t3)}`);
    }
    check('Hang oldal: mikrofon gomb, Állj, szövegmező, folyamatos mód alapból be', await page.isVisible('[data-testid=voice-mic]') && await page.isVisible('[data-testid=voice-stop]') && await page.isVisible('[data-testid=voice-input]') && await page.isChecked('[data-testid=voice-loop]'));
    await page.uncheck('[data-testid=voice-speak]');
    await page.fill('[data-testid=voice-input]', 'Mi van ma?');
    await page.click('[data-testid=voice-send]');
    await page.waitForSelector('[data-testid=voice-a]');
    const a = (await page.textContent('[data-testid=voice-a]')) ?? '';
    check('kulcs nélkül: a kérdés látszik, a válasz érthető hibaüzenet (nem szerverhiba)', ((await page.textContent('[data-testid=voice-q]')) ?? '').includes('Mi van ma?') && a.includes('Anthropic API-kulcs'), a);
    check('kulcs nélkül nem ment ki AI-hívás', (await one(`SELECT count(*)::int AS n FROM ai_calls WHERE purpose = 'hang'`)).n === 0);
    check('Hang oldal: nincs vízszintes túlcsordulás (360 px)', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    await page.screenshot({ path: `${SHOTS}/p21b-hangasszisztens.png`, fullPage: true });
    // a mikrofon útja (a böngésző beszédfelismerését itt egy helyettesítő adja: „Mi a helyzet?”) – a kérdés a szerverhez megy, a válasz megjelenik
    await page.addInitScript(() => {
      // az újabb Chromiumban van saját (előtag nélküli) SpeechRecognition is – mindkét nevet a helyettesítőre állítjuk
      window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { setTimeout(() => { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'Mi a helyzet?' }], { isFinal: true })] }); this.onend?.(); }, 50); } stop() { this.onend?.(); } abort() {} };
    });
    await page.goto(BASE + '/hang');
    await page.waitForSelector('[data-testid=voice-chat]');
    await page.click('[data-testid=voice-mic]');
    await page.waitForSelector('[data-testid=voice-q]:has-text("Mi a helyzet?")', { timeout: 10000 }).catch(() => null);
    await page.waitForSelector('[data-testid=voice-a]', { timeout: 10000 }).catch(() => null);
    check('mikrofon: a felismert mondat kérdésként megy, a válasz megjelenik', await page.isVisible('[data-testid=voice-q]:has-text("Mi a helyzet?")') && ((await page.locator('[data-testid=voice-a]').last().textContent()) ?? '').includes('Anthropic API-kulcs'));
    // 2–3. lépés: szóbeli jóváhagyás (AI-hívás nélkül: a nyitott javaslatot itt az adatbázisba tesszük, a valódi javaslathoz API-kulcs kell)
    const daniId = (await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`)).id;
    const conv = (await one(`INSERT INTO voice_conversations (user_id) VALUES ($1) RETURNING id`, [daniId])).id;
    await one(`INSERT INTO voice_turns (conversation_id, role, text) VALUES ($1, 'user', 'Mostantól kérjünk Steam-oldalt minden pitch-re') RETURNING 1`, [conv]);
    await one(`INSERT INTO voice_turns (conversation_id, role, text) VALUES ($1, 'assistant', 'Új közös válaszszabály, azonnal aktív: „E2E: kérjünk Steam-oldalt minden pitch-re.” Mehet?') RETURNING 1`, [conv]);
    await one(`INSERT INTO voice_actions (conversation_id, user_id, kind, payload, readback) VALUES ($1, $2, 'szabaly', '{"text":"E2E: kérjünk Steam-oldalt minden pitch-re.","scope":""}', 'x') RETURNING 1`, [conv, daniId]);
    await one(`INSERT INTO voice_memories (user_id, text) VALUES ($1, 'E2E: reggel röviden kéri.') RETURNING 1`, [daniId]);
    const thr = (await one(`SELECT id FROM mail_threads WHERE hidden_at IS NULL ORDER BY last_message_at DESC NULLS LAST LIMIT 1`)).id;   // csak a lista-címke miatt; ki nem megy (visszavonjuk)
    await one(`INSERT INTO voice_actions (conversation_id, user_id, kind, payload, readback, status, confirmed_at, execute_at) VALUES ($1, $2, 'level', $3, 'Levél elküldése: E2E várakozó levél (Teszt Partner). Címzett: teszt@example.com.', 'varakozik', now(), now() + interval '10 minutes') RETURNING 1`,
      [conv, daniId, JSON.stringify({ threadId: thr })]);
    await page.goto(BASE + '/hang');
    await page.waitForSelector('[data-testid=voice-chat]');
    check('Hang oldal (admin): leírja a szóbeli végrehajtást + „Napi összefoglaló” gomb', ((await page.textContent('[data-testid=voice-info]')) ?? '').includes('csak az „igen”-edre') && await page.isVisible('[data-testid=voice-daily]'));
    check('Hang oldal: a várakozó levél látszik visszavonás gombbal', ((await page.textContent('[data-testid=voice-waiting]')) ?? '').includes('E2E várakozó levél (Teszt Partner)') && await page.isVisible('[data-testid=voice-cancel]'));
    await page.click('[data-testid=voice-memories] summary');
    check('Hang oldal: az emlék látszik', ((await page.textContent('[data-testid=voice-memories]')) ?? '').includes('E2E: reggel röviden kéri.'));
    await page.screenshot({ path: `${SHOTS}/p21c-hangasszisztens-jovahagyas.png`, fullPage: true });
    await page.fill('[data-testid=voice-input]', 'Igen');
    await page.click('[data-testid=voice-send]');
    await page.waitForSelector('[data-testid=voice-a]:has-text("Felvettem a szabályt")', { timeout: 10000 }).catch(() => null);
    check('„Igen” (AI-hívás nélkül) → a szabály aktív, a jóváhagyó Dani, a szavai naplózva',
      (await one(`SELECT count(*)::int AS n FROM reply_rules WHERE text = 'E2E: kérjünk Steam-oldalt minden pitch-re.' AND kind = 'vallalati' AND status = 'aktiv' AND approved_by = $1`, [daniId])).n === 1
      && (await one(`SELECT confirm_text FROM voice_actions WHERE kind = 'szabaly' AND conversation_id = $1`, [conv])).confirm_text === 'Igen'
      && (await one(`SELECT count(*)::int AS n FROM ai_calls WHERE purpose = 'hang'`)).n === 0);
    await page.click('[data-testid=voice-cancel]');
    await page.waitForSelector('[data-testid=voice-waiting]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('Visszavonás: a levél nem megy ki (visszavonva)', (await one(`SELECT status FROM voice_actions WHERE kind = 'level' AND conversation_id = $1`, [conv])).status === 'visszavonva' && !(await page.isVisible('[data-testid=voice-waiting]')));
    await page.click('[data-testid=voice-memory-del]');
    await page.waitForSelector('[data-testid=voice-memory]', { state: 'detached', timeout: 10000 }).catch(() => null);
    check('Emlék törölve', (await one(`SELECT count(*)::int AS n FROM voice_memories WHERE deleted_at IS NULL`)).n === 0);
    check('Hang oldal (jóváhagyással): nincs vízszintes túlcsordulás (360 px)', await (async () => { await page.setViewportSize({ width: 360, height: 800 }); const ok = await noOverflow(); await page.setViewportSize(devices['iPhone 13'].viewport); return ok; })());
    const ctxV = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
    const pv2 = await ctxV.newPage();
    pv2.on('pageerror', (e) => errors.push('voice-csapattag: ' + e.message));
    await pv2.goto(BASE + '/belepes');
    await pv2.fill('#email', 'mark.ablonczy@arctavia.games');
    await pv2.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
    await pv2.click('button:has-text("Belépés")');
    await pv2.waitForURL((u) => !u.pathname.startsWith('/belepes'), { timeout: 15000 }).catch(() => null);
    await pv2.goto(BASE + '/hang'); await pv2.waitForSelector('[data-testid=voice-info]', { timeout: 10000 }).catch(() => null);
    check('Csapattag: a hangoldal elérhető, Dani beszélgetését és várakozó levelét nem látja; csak kérdezhet', await pv2.isVisible('[data-testid=voice-chat]') && !(await pv2.isVisible('[data-testid=voice-q]')) && !(await pv2.isVisible('[data-testid=voice-waiting]')) && ((await pv2.textContent('[data-testid=voice-info]')) ?? '').includes('szóban nem hajt végre'));
    const r = await pv2.evaluate(async () => (await fetch('/api/settings/voice', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) })).status);
    check('Csapattag: a hangasszisztenst nem kapcsolhatja ki (403)', r === 403);
    await ctxV.close();
  }

  // „Még rád vár”: spam-gyanú a Ma oldalon (12. tétel, Dani 2026-12-28) – a szám a megnyíló lista
  {
    await db.query(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason) VALUES ('demo', 'e2e-sp', 'dev@kitalalt.example', 'E2E Fejlesztő', 'E2E spam pitch', 'x', now(), true, 'Valódi játékbeküldésnek tűnik.')`);
    await page.goto(BASE + '/ma');
    const n = Number(await page.textContent('[data-testid=waiting-spam] b').catch(() => '0'));
    await page.locator('[data-testid=ma-waiting]').screenshot({ path: `${SHOTS}/ma-meg-rad-var.png` }).catch(() => null);
    await page.click('[data-testid=waiting-spam]').catch(() => null); await page.waitForURL('**/levelek?f=spam', { timeout: 10000 }).catch(() => null);
    await page.waitForSelector('[data-testid=spam-item]', { timeout: 10000 }).catch(() => null);
    const shown = await page.locator('[data-testid=spam-item], [data-testid=inbox-spam-item]').count();
    check('Ma: „Még rád vár” – spam-gyanús levelek, a szám a megnyíló lista', n > 0 && n === shown, `${n} / ${shown}`);
    await db.query(`DELETE FROM spam_candidates WHERE provider_thread_id = 'e2e-sp'`);
  }

  // Játékfigyelő (Dani 2026-12-28, 8. tétel): játékonként mi változott, mit dicsérnek, mi a baj; kézi felvétel, elrejtés
  {
    const gw = (await one(`INSERT INTO games (name, norm_name, origin, platform_group) VALUES ('E2E Fagykikötő VR', 'e2e fagykikoto vr', 'kezi', 'vr') RETURNING id`)).id;
    await page.goto(BASE + '/jatekok/figyelo');
    await page.click('[data-testid=watch-add] > summary');
    check('Játékfigyelő: játék nélkül elmondja, mi a teendő; a felvétel keresős választóval megy', await page.isVisible('[data-testid=watch-empty]') && await page.isVisible('[data-testid=watch-pick-search]'));
    const add = await page.evaluate(async (id) => (await fetch('/api/games/watch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'add', gameId: id }) })).status, gw);
    await db.query(`INSERT INTO game_mentions (game_id, source, url, norm_url, place, title, quote, tone, theme, summary, verified) VALUES
      ($1, 'web', 'https://vr-magazin.example/a', 'vr-magazin.example/a', 'vr-magazin.example', 'Teszt', 'The climbing feels fantastic and natural', 'pozitiv', 'iranyitas', 'A mászást dicsérik.', true),
      ($1, 'web', 'https://forum.example/b', 'forum.example/b', 'forum.example', 'Teszt', 'it keeps crashing all the time', 'negativ', 'stabilitas', 'Összeomlásra panaszkodnak.', false)`, [gw]);
    await page.goto(BASE + '/jatekok/figyelo');
    check('Játékfigyelő: a dicséret és a baj külön, forráslinkkel; a nem ellenőrzött jelölve', add === 200 && await page.isVisible('[data-testid=watch-praise]:has-text("A mászást dicsérik.") a[href="https://vr-magazin.example/a"]')
      && await page.isVisible('[data-testid=watch-issues]:has-text("Összeomlásra panaszkodnak.") [data-testid=watch-unverified]') && await page.locator('[data-testid=watch-unverified]').count() === 1);
    await page.click('[data-testid=watch-manual] > summary');
    await page.fill('[data-testid=watch-manual-text]', 'Túl rövid a játék, két óra alatt a végére értem.'); await page.fill('[data-testid=watch-manual-place]', 'Meta bolt');
    await page.click('[data-testid=watch-manual-save]');
    check('Játékfigyelő: kézzel felvett vélemény megjelenik a bajok között', await page.waitForSelector('[data-testid=watch-issues]:has-text("Túl rövid a játék")', { timeout: 10000 }).then(() => true, () => false));
    await shot('jatekfigyelo');
    await page.click('[data-testid=watch-praise] [data-testid=watch-hide]');
    check('Játékfigyelő: „Nem rólunk szól” eltünteti', await page.waitForSelector('[data-testid=watch-praise]:has-text("Még nincs ilyen vélemény")', { timeout: 10000 }).then(() => true, () => false));
    check('Játékfigyelő: nincs vízszintes túlcsordulás', await noOverflow());
    const anonW = await browser.newContext();
    check('Játékfigyelő: belépés és kulcs nélkül zárt', (await anonW.request.post(BASE + '/api/games/watch', { data: {} })).status() === 401 && (await anonW.request.get(BASE + '/api/ingest/game-watch')).status() === 401
      && (await anonW.request.get(BASE + '/jatekok/figyelo', { maxRedirects: 0 })).status() === 307);
    await anonW.close();
    await db.query(`DELETE FROM game_mentions WHERE game_id = $1`, [gw]); await db.query(`DELETE FROM game_watch WHERE game_id = $1`, [gw]); await db.query(`UPDATE games SET deleted_at = now() WHERE id = $1`, [gw]);
  }

  // Projektek rendbetétele + Kereső kettéválasztva (Dani 2026-12-29)
  {
    const mk = async (name, pre) => {
      const g = (await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group) VALUES ($1, lower($1), 'pitch', 'uj_megkereses', '{Quest}', 'vr') RETURNING id`, [name])).id;
      const t = (await one(`INSERT INTO mail_threads (provider, provider_thread_id, subject, category, state, is_pitch, last_message_at, game_id) VALUES ('demo', 'e2e-rend-' || $1::text, 'Pitch: ' || $1::text, 'normal', 'megvalaszolva', true, now(), $2) RETURNING id`, [name, g])).id;
      await db.query(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, facts, score_min, score_max, prescreen, trust, rubric_version) SELECT $1::uuid, 'e2e-rend', $2, dims, facts, 30, 60, $3, 50, rubric_version FROM publisher_scores WHERE thread_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [t, name, pre]);
      return { g, t };
    };
    const a = await mk('E2E Rend Alfa', 'adat_kell'), b = await mk('E2E Rend Beta', 'atment');
    const has = (n) => page.locator(`[data-testid=game-card]:has-text("${n}")`).count();
    await page.goto(BASE + '/jatekok'); await page.waitForSelector('[data-testid=games]');
    check('Játékok: a szűrőn átment játék magától itt van, a még el nem döntött nincs', await has('E2E Rend Beta') === 1 && await has('E2E Rend Alfa') === 0);
    await page.goto(BASE + '/jatekok?nezet=bejovo'); await page.waitForSelector('[data-testid=game-card]:has-text("E2E Rend Alfa")', { state: 'attached', timeout: 10000 }).catch(() => null);
    check('Kereső → „Minket kerestek”: az el nem döntött, levélben jött játék; mellette külön „Mi kerestük”', await has('E2E Rend Alfa') === 1 && await has('E2E Rend Beta') === 0 && /Mi kerestük/.test((await page.textContent('nav.subtabs')) ?? '') && await noOverflow());
    await shot('rend-minket-kerestek');
    const more = page.locator('[data-testid=games-more] > summary'); if (!(await page.locator('[data-testid=game-card]:has-text("E2E Rend Alfa")').isVisible()) && await more.count()) await more.click();
    await page.locator('[data-testid=swipe]:has-text("E2E Rend Alfa") [data-testid=lead-yes]').click(); await page.waitForSelector('[data-testid=lead-done]:has-text("E2E Rend Alfa")', { timeout: 10000 }).catch(() => null);
    await page.goto(BASE + '/jatekok'); await page.waitForSelector('[data-testid=games]');
    check('„Érdekel” után a Játékok között van, projekt nélkül', await has('E2E Rend Alfa') === 1 && !(await one(`SELECT project_id FROM mail_threads WHERE id = $1`, [a.t])).project_id);
    await page.goto(BASE + '/jatekok?nezet=uj'); await page.waitForSelector('[data-testid=games]'); await shot('rend-mi-kerestuk');
    // elutasított játékok: külön fül, elöl, ahol a levél még nem ment ki; visszahozható
    await db.query(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'nem_kell', 'E2E', 'OK')`, [b.t]);
    await page.goto(BASE + '/jatekok'); await page.click('[data-testid=tab-elutasitott]'); await page.waitForURL(/s=elutasitott/);
    const rejB = page.locator('[data-testid=rej-nem] [data-testid=lead-done]:has-text("E2E Rend Beta")'); await rejB.waitFor({ timeout: 10000 }).catch(() => null);
    check('Játékok → „Elutasított” fül: elöl, ahol a levél még nem ment ki, „Mégis érdekel” gombbal', await rejB.count() === 1 && /nem ment ki/.test((await rejB.textContent()) ?? '') && await rejB.locator('[data-testid=lead-again]').isVisible() && await noOverflow());
    await shot('rend-elutasitott');
    await rejB.locator('[data-testid=lead-again]').click(); await page.waitForSelector('[data-testid=lead-done].right:has-text("E2E Rend Beta")', { timeout: 10000 }).catch(() => null);
    await page.goto(BASE + '/jatekok'); await page.waitForSelector('[data-testid=games]');
    check('„Mégis érdekel” után újra a Játékok között van', await has('E2E Rend Beta') === 1);
    // az Asztal rendezése
    const p = (await one(`INSERT INTO projects (name, partner, kind, status, auto_created) VALUES ('E2E Rend Gamma', 'Kitalált Stúdió', 'asztalon', 'aktiv', true) RETURNING id`)).id;
    await page.goto(BASE + '/asztalon'); await page.waitForSelector('[data-testid=desk-tidy]', { timeout: 10000 }).catch(() => null);
    await page.click('[data-testid=desk-tidy-go] > summary');
    check('Asztalon: rendezési lista, amíg nem nyomjuk meg, semmi nem mozdul', /E2E Rend Gamma/.test((await page.textContent('[data-testid=desk-tidy-go]').catch(() => '')) ?? '') && (await one(`SELECT status FROM projects WHERE id = $1`, [p])).status === 'aktiv' && await noOverflow());
    await shot('rend-asztal');
    for (const l of await page.locator('[data-testid=desk-tidy-go] label').all()) if (!/E2E Rend Gamma/.test((await l.textContent()) ?? '')) await l.locator('input').uncheck();
    page.once('dialog', (d) => d.accept().catch(() => null));
    await page.click('[data-testid=desk-tidy-do]'); await page.waitForSelector('[data-testid=desk-tidy-msg]', { timeout: 10000 }).catch(() => null);
    check('Asztalon: a kijelölt lekerül, és ezt kiírja', (await one(`SELECT status FROM projects WHERE id = $1`, [p])).status === 'archivalt' && /1 játék lekerült/.test((await page.textContent('[data-testid=desk-tidy-msg]').catch(() => '')) ?? ''));
    await page.click('[data-testid=desk-tidy-back] > summary'); await page.locator('[data-testid=desk-tidy-back] .row:has-text("E2E Rend Gamma") [data-testid=desk-tidy-undo]').click(); await page.waitForSelector('[data-testid=desk-tidy-msg]:has-text("újra az Asztalon")', { timeout: 10000 }).catch(() => null);
    check('Asztalon: „Visszateszem” után újra ott van', (await one(`SELECT status FROM projects WHERE id = $1`, [p])).status === 'aktiv');
    const anonD = await browser.newContext(); check('Asztal rendezése: belépés nélkül 401', (await anonD.request.post(BASE + '/api/desk/tidy', { data: { action: 'tidy', ids: [p] } })).status() === 401); await anonD.close();
    // a tesztelő látja, mire készült a játék
    const asgR = (await one(`INSERT INTO qa_assignments (game_id, tester_id, due_on, platform, status, assigned_by) SELECT $1, u.id, current_date + 3, 'Quest 3', 'assigned', u.id FROM users u WHERE u.email = 'dani@arctavia.games' RETURNING id`, [b.g])).id;
    await page.goto(BASE + '/teszteles/' + asgR);
    check('Tesztfeladat: kiemelve, mire készült a játék, és min kell tesztelni', /Quest/.test((await page.textContent('[data-testid=qa-made-for]').catch(() => '')) ?? '') && /Ezen teszteld: Quest 3/.test((await page.textContent('body')) ?? '') && await noOverflow());
    await shot('rend-teszt-platform');
    // „Teszt újra kiosztása” (Dani 2026-12-29): a lezárt teszt oldalán egy gomb, minden előre kitöltve
    await db.query(`UPDATE qa_assignments SET status = 'reviewed' WHERE id = $1`, [asgR]);
    await page.goto(BASE + '/teszteles'); await page.goto(BASE + '/teszteles/' + asgR + '#ujra'); await page.waitForSelector('[data-testid=qa-again-go]', { timeout: 10000 }).catch(() => null);
    check('Lezárt teszt: a „Teszt újra kiosztása” a linkről nyitva, a tesztelő előre kitöltve', await page.isVisible('[data-testid=qa-again-go]') && !!(await page.inputValue('[data-testid=qa-again-tester]')) && await noOverflow());
    await page.fill('[data-testid=qa-again-note]', 'Most a legújabb builddel próbáld.'); await page.locator('[data-testid=qa-again]').screenshot({ path: `${SHOTS}/rend-ujra-kiosztas.png` });
    const yes = (d) => d.accept().catch(() => null); page.on('dialog', yes);
    await page.click('[data-testid=qa-again-go]'); await page.waitForURL((u) => /\/teszteles\/[0-9a-f-]{36}$/.test(u.pathname) && !u.pathname.endsWith(asgR), { timeout: 20000 }).catch(() => null); page.off('dialog', yes);
    const asgN = await one(`SELECT id, brief, status FROM qa_assignments WHERE retest_of = $1`, [asgR]);
    check('Újra kiosztva: új feladat az üzenettel, a visszaigazolás látszik', asgN?.status === 'assigned' && asgN.brief === 'Most a legújabb builddel próbáld.' && page.url().endsWith(asgN.id) && await page.waitForSelector('[data-testid=qa-msg]:has-text("Újra kiosztva")', { timeout: 10000 }).then(() => true, () => false));
    if (asgN) { await db.query(`DELETE FROM slack_outbox WHERE assignment_id = $1`, [asgN.id]); await db.query(`DELETE FROM qa_assignments WHERE id = $1`, [asgN.id]); }
    await db.query(`DELETE FROM qa_assignments WHERE id = $1`, [asgR]); await db.query(`UPDATE projects SET deleted_at = now() WHERE id = $1`, [p]);
    await db.query(`UPDATE games SET deleted_at = now() WHERE id = ANY($1::uuid[])`, [[a.g, b.g]]); await db.query(`DELETE FROM mail_threads WHERE id = ANY($1::uuid[])`, [[a.t, b.t]]);
  }

  // Levelek: az egész kártya koppintható; a levél oldalán felül a lényeg, a többi összecsukva; indulás a Mán (Dani 2026-12-30)
  {
    await page.goto(BASE + '/levelek'); await page.waitForSelector('[data-testid=mail-card]');
    const cover = await page.evaluate(() => { const c = document.querySelector('[data-testid=mail-card]'); c.scrollIntoView({ block: 'center' }); const b = c.getBoundingClientRect(); let ok = 0, n = 0;
      for (let y = Math.max(b.top, 80) + 4; y < Math.min(b.bottom, innerHeight - 100); y += 8) for (let x = b.left + 6; x < b.right; x += 12) { n++; if (document.elementFromPoint(x, y)?.closest('a[href^="/levelek/"]')) ok++; } return ok / n; });
    check('Levelek: a kártya legalább 80%-a megnyitja a levelet', cover >= 0.8, String(cover));
    // betöltés közben sem lehet két alsó menü az oldalon (kicserélt menün elveszne a koppintás): a szerver válaszában egy van
    { const html = await (await page.request.get(BASE + '/ma')).text(); check('Alsó menü: egyetlen példány a szerver válaszában', (html.match(/<nav class="tabbar"/g) ?? []).length === 1, String((html.match(/<nav class="tabbar"/g) ?? []).length)); }
    await page.evaluate(() => sessionStorage.setItem('e2e-zarva', '1'));
    const lts = (await db.query(`SELECT t.id, t.subject, EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts x ON x.id = a.draft_id WHERE x.thread_id = t.id AND j.status IN ('sikertelen', 'ellenorzes_alatt')) AS failed
      FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' AND d.summary <> '' WHERE t.state = 'valaszra_var' AND t.hidden_at IS NULL AND t.category = 'normal' ORDER BY failed DESC, t.id LIMIT 12`)).rows;
    const badLetters = [];   // minden váró levélen, nem egy véletlen levélen; nyitva csak a sikertelen küldés lehet
    for (const lt of lts) {
      await page.goto(BASE + '/levelek/' + lt.id); await page.waitForSelector('[data-testid=quick-send]', { timeout: 10000 }).catch(() => null);
      const r = await page.evaluate(() => { const b = document.querySelector('[data-testid=quick-send]')?.getBoundingClientRect(); return { gomb: !!b && b.bottom < innerHeight, nyitva: [...document.querySelectorAll('details.fold[open]')].map((x) => x.id).join(), fej: document.querySelectorAll('[data-testid=thread-head]').length }; });
      if (!r.gomb || r.nyitva !== (lt.failed ? 'kuldesek' : '') || r.fej !== 1 || !(await noOverflow())) badLetters.push(`${lt.subject}: ${JSON.stringify(r)}`);
    }
    check('Levél: a lényeg és a válaszgombok az első képernyőn, a részletek összecsukva (minden váró levélnél)', lts.length > 0 && badLetters.length === 0, badLetters.join(' | ') || `${lts.length} levél`);
    await shot('level-uj');
    await page.click('[data-testid=quick-edit]'); await page.waitForTimeout(500);
    check('Levél: az „Átírom” kinyitja a válasz szövegét', await page.isVisible('[data-testid=draft-body]'));
    await page.evaluate(() => sessionStorage.removeItem('e2e-zarva'));
    await page.goto(BASE + '/'); check('Indulás: a Ma nyílik', new URL(page.url()).pathname === '/ma', page.url());
    const mf = await (await page.request.get(BASE + '/manifest.webmanifest')).json(); check('Telepített app: a Ma a kezdőoldal', mf.start_url === '/ma' && mf.id === '/');
  }

  // Menü 2. lépés (Dani 2026-12-25: „Megépítheted”): egy csoport minden oldalán ugyanaz a fülsor, a cím = a fül neve, nincs vissza nyíl; Beállítások összecsukva
  {
    const GROUPS = [
      ['Teendők|Feladatok|Csapat', { '/ma': 'Teendők', '/feladatok': 'Feladatok', '/csapat': 'Csapat' }],
      ['Új|Érdekel|Teszt|Döntés|Projekt', { '/projektek': 'Projekt|Projektek', '/projektek?f=temak': 'Projekt|Projektek', '/jatekok?nezet=bejovo': 'Új|Kereső', '/asztalon': 'Projekt|Projektek', '/jatekok': 'Érdekel|Játékok', '/jatekok/megjelenes': 'Érdekel|Játékok', '/jatekok/figyelo': 'Érdekel|Játékok', '/jatekok?nezet=uj': 'Új|Kereső', '/jatekok/megkeresesek': 'Új|Kereső', '/teszteles': 'Teszt|Tesztelés', '/jatekok/szakaszok': 'Új|Játékok', '/jatekok/szakaszok?s=dontes': 'Döntés|Játékok' }],
      ['Creatorok|Heti csomag|Tartalmak|Social', { '/kreatorok': 'Creatorok', '/kreatorok/kereses': 'Creatorok', '/kreatorok/megkeresesek': 'Creatorok', '/kreatorok/sablonok': 'Creatorok', '/marketing': 'Heti csomag', '/tartalmak': 'Tartalmak', '/tartalmak/kimutatas': 'Tartalmak', '/tartalmak/social': 'Social' }],
    ];
    const bad = [];
    for (const [want, pages] of GROUPS) for (const [path, name] of Object.entries(pages)) {
      const [on, title = on] = name.split('|');   // aktív fül | az oldal címe (a játékoknál a kettő eltér)
      await page.goto(BASE + path);
      const v = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('nav.toptabs a')].map((a) => a.textContent), on: [...document.querySelectorAll('nav.toptabs a[aria-current=page]')].map((a) => a.textContent),
        sub: document.querySelectorAll('nav.subtabs a[aria-current=page]').length, subs: document.querySelectorAll('nav.subtabs a').length, h1: (document.querySelector('h1')?.textContent ?? '').replace(/\.$/, ''), back: !!document.querySelector('[data-testid=back]') }));
      for (const k of ['tabs', 'on']) v[k] = v[k].map((x) => x.replace(/ · \d+$/, ''));   // a szakaszok füle mellett darabszám is van
      const titleOk = path === '/ma' ? v.h1.startsWith('Ma') : v.h1 === title;
      if (v.tabs.join('|') !== want || v.on.join('|') !== on || !titleOk || v.back || (v.subs > 0 && v.sub !== 1) || !(await noOverflow())) bad.push(`${path}: ${JSON.stringify(v)}`);
    }
    check('menü: minden oldalon ugyanaz a fülsor, egy oldal = egy cím, nincs vissza nyíl és túlcsordulás', bad.length === 0, bad.join(' · '));
    await page.goto(BASE + '/jatekok?nezet=uj'); await page.click('[data-testid=app-menu-button]');
    check('menü: a Keresőben a „Továbbiak” nyitva, és csak a „Kereső” aktív benne', (await page.locator('[data-testid=app-menu-more][open] a[aria-current=page]').allTextContents()).map((x) => x.slice(0, 6)).join('|') === 'Kereső');
    await page.click('[data-testid=app-menu-head-projektek]'); await page.waitForURL((u) => !u.search, { timeout: 10000 }).catch(() => null);
    check('menü: Keresőből a Játékokra váltva a lenyíló becsukódik', await page.waitForSelector('[data-testid=app-menu]', { state: 'detached', timeout: 5000 }).then(() => true, () => false) && page.url().endsWith('/jatekok/szakaszok'));
    await rawGoto(BASE + '/beallitasok#ai-keret'); await page.waitForTimeout(800);
    check('Beállítások: a #link kinyitja a szakaszt', await page.evaluate(() => document.getElementById('ai-keret')?.open === true));
    const plain = await rawContext({ storageState: await ctx.storageState(), ...devices['iPhone 13'] }); const pp = await plain.newPage();
    await pp.goto(BASE + '/beallitasok'); await pp.waitForTimeout(800);
    check('Beállítások: a hosszú szakaszok alapból csukva, a Vészleállítás nyitva', await pp.evaluate(() => document.getElementById('veszleallitas')?.open === true && document.getElementById('ai-keret')?.open === false && document.querySelectorAll('.set-sec').length >= 6));
    await pp.evaluate(() => { document.getElementById('veszleallitas').open = false; });
    await pp.click('a[href="/beallitasok#veszleallitas"] >> nth=0'); await pp.waitForTimeout(600);
    check('Beállítások: az oldalon belüli link is kinyitja a szakaszt', await pp.evaluate(() => document.getElementById('veszleallitas')?.open === true));
    await plain.close();
    await page.goto(BASE + '/tartalmak');
    check('Tartalmak: a link-mező úgy néz ki, mint a többi (teljes szélesség, 44 px)', await page.evaluate(() => { const i = document.querySelector('input[type=url]'); return !!i && i.offsetHeight >= 44 && i.offsetWidth > 250; }));
  }

  // Használhatósági mérés (Dani 2026-12-29): alapból KI; csak a gombok kerülnek be, beírt szöveg soha; „Nem ezt akartam”; heti lista és döntés
  {
    const uc = await rawContext({ storageState: await ctx.storageState(), ...devices['iPhone 13'] }), up = await uc.newPage();
    up.on('pageerror', (e) => errors.push(`ux: ${e.message}`)); up.on('dialog', (d) => d.dismiss());
    const evs = async () => (await db.query('SELECT kind, page, elem, result, act FROM ux_events ORDER BY at, n')).rows;
    const until = async (f) => { for (let i = 0; i < 40; i++) { if (await f()) return true; await up.waitForTimeout(250); } return false; };
    await up.goto(BASE + '/ma'); await up.waitForTimeout(800);
    check('használhatóság: alapból nem jegyez fel semmit, a gomb sem látszik', !(await up.isVisible('[data-testid=ux-miss]')) && (await evs()).length === 0);
    await up.goto(BASE + '/beallitasok'); await up.click('[data-testid=ux-link]'); await up.waitForSelector('[data-testid=ux-empty]');
    await up.click('[data-testid=ux-toggle]');
    check('használhatóság: bekapcsolva megjelenik a „Nem ezt akartam” gomb', await up.waitForSelector('[data-testid=ux-miss]', { timeout: 10000 }).then(() => true, () => false));
    await up.goto(BASE + '/levelek?q=TITKOSKERESO'); await up.waitForSelector('html[data-ux]');
    await up.locator('.tabbar a[href="/ma"]').tap(); await up.waitForURL('**/ma'); await up.waitForTimeout(600);
    await up.goto(BASE + '/beallitasok'); await up.waitForSelector('html[data-ux]');
    await up.fill('#pw-cur', 'TITKOSJELSZO1'); await up.fill('#pw-new', 'TITKOSJELSZO2'); await up.fill('#pw-new2', 'TITKOSJELSZO2');
    await up.locator('button:has-text("Jelszó módosítása")').tap(); await up.waitForSelector('text=/jelszó/i'); await up.waitForTimeout(1200);
    await up.locator('[data-testid=ux-miss]').first().tap();
    check('használhatóság: a „Nem ezt akartam” egy koppintás, visszajelzéssel', await up.waitForSelector('.flash:has-text("nem ezt akartad")', { timeout: 5000 }).then(() => true, () => false));
    const saved = await until(async () => (await evs()).some((e) => e.kind === 'nemezt') && (await evs()).some((e) => e.elem === 'link:/ma')), all = await evs();
    check('használhatóság: a linkről az látszik, hova visz; a hibás mentés hibaként kerül be', saved && all.some((e) => e.elem === 'link:/ma' && e.result === 'oldal') && all.some((e) => e.kind === 'gomb' && e.page === '/beallitasok' && e.result === 'hiba'), JSON.stringify(all).slice(0, 600));
    check('használhatóság: beírt szöveg és keresőszó nem kerül az adatbázisba', !/TITKOS/i.test(JSON.stringify(all)));
    await up.goto(BASE + '/beallitasok/hasznalat');
    check('használhatóság: az eset rögtön látszik a listában, olvasható gombnévvel', await up.waitForSelector('[data-testid=ux-live]:has-text("Jelszó módosítása"):has-text("Nem ezt akartam")', { timeout: 8000 }).then(() => true, () => false));
    check('használhatóság: nincs vízszintes túlcsordulás', await up.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await db.query(`INSERT INTO ux_findings (week_start, key, rank, kind, page, elem, n, kinds, roles, cases, suggestion) VALUES ('2026-12-21', '/ma|ov-ok', 1, 'ismetles', '/ma', 'ov-ok', 2, '{"ismetles":2}', '{tesztelo}', '[]', 'A gomb jelezze rögtön, hogy dolgozik.')`);
    await db.query(`INSERT INTO ux_findings (week_start, days, key, rank, kind, page, elem, n, kinds, roles, cases, suggestion) VALUES ('2026-12-26', 1, '/ma|quick-send', 1, 'ismetles', '/ma', 'quick-send', 1, '{"ismetles":1}', '{tesztelo}', '[]', 'Korábbi, még nyitott javaslat.')`);
    await up.goto(BASE + '/beallitasok/hasznalat');
    check('használhatóság: napi lista az alap, és a korábbról nyitva maradt tétel is látszik', (await up.getAttribute('[data-testid=ux-daily]', 'aria-checked')) === 'true' && await up.isVisible('[data-testid=ux-earlier]:has-text("Korábbi, még nyitott")'));
    await up.locator('[data-testid=ux-earlier]').scrollIntoViewIfNeeded(); await up.screenshot({ path: `${SHOTS}/ux-napi-lista.png` });
    await up.click('[data-testid=ux-daily]');
    check('használhatóság: a lista hetire állítható', await until(async () => (await db.query(`SELECT value FROM app_settings WHERE key = 'ux.daily'`)).rows[0]?.value?.enabled === false));
    await db.query(`DELETE FROM ux_findings WHERE key = '/ma|quick-send'`); await db.query(`DELETE FROM app_settings WHERE key = 'ux.daily'`);
    await up.goto(BASE + '/ma'); await up.click('[data-testid=waiting-ux]'); await up.waitForSelector('[data-testid=ux-suggestion]');
    await up.click('[data-testid=ux-yes]');
    check('használhatóság: a javaslatról a Ma oldalról nyíló listában lehet dönteni', await up.waitForSelector('[data-testid=ux-decided]:has-text("Javítsuk")', { timeout: 8000 }).then(() => true, () => false)
      && (await db.query(`SELECT decision FROM ux_findings`)).rows[0].decision === 'javitsuk');
    await up.click('[data-testid=ux-undo]'); await up.waitForSelector('[data-testid=ux-yes]');
    const anonU = await browser.newContext();
    check('használhatóság: belépés nélkül zárt', (await anonU.request.post(BASE + '/api/ux', { data: {} })).status() === 401 && (await anonU.request.get(BASE + '/api/ingest/ux')).status() === 401 && (await anonU.request.get(BASE + '/beallitasok/hasznalat', { maxRedirects: 0 })).status() === 307);
    await anonU.close();
    await up.click('[data-testid=ux-toggle]'); await up.waitForSelector('html:not([data-ux])', { timeout: 10000 }); const cnt = (await evs()).length;
    await up.goto(BASE + '/levelek'); await up.waitForTimeout(800);
    check('használhatóság: kikapcsolva nem jegyez fel többet', (await evs()).length === cnt && (await up.request.post(BASE + '/api/ux', { data: { sid: '3f2b8c1e-0000-4000-8000-000000000001', sent: 1, ev: [{}] } })).status() === 202);
    await db.query('DELETE FROM ux_findings'); await db.query('DELETE FROM ux_events'); await uc.close();
  }

  // Egyszerűbb app (Dani 2026-12-30: „egyértelmű legyen … a learning curve kicsi”): Ma = egyszerre egy teendő, Játékok = egy lista öt szakasszal, egy játék = egy oldal
  {
    const sc = await rawContext({ storageState: await ctx.storageState(), ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' }); await sc.clearCookies({ name: 'ma_nezet' });
    const sp = await sc.newPage(); sp.on('pageerror', (e) => errors.push('egyszerű nézet: ' + e.message));
    const go = async (u) => { await sp.goto(BASE + u); await sp.waitForFunction(() => !document.querySelector('.skeleton')); await sp.waitForTimeout(500); };
    const fits = () => sp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    const key = () => sp.getAttribute('[data-testid=todo-item]', 'data-key');
    await go('/ma');
    check('Ma: alapból egyszerre egy teendő, számlálóval; a régi hosszú lista nincs ott', await sp.locator('[data-testid=todo-item]').count() === 1 && /^1 \/ \d+ teendő$/.test((await sp.textContent('[data-testid=todo-count]')) ?? '') && await fits());
    await sp.screenshot({ path: `${SHOTS}/egyszeru-ma.png` });
    const n = Number(await sp.getAttribute('[data-testid=todo-queue]', 'data-left')), k1 = await key();
    await sp.click('[data-testid=todo-skip]'); await sp.waitForTimeout(300);
    // Dani 2027-01-01: „mindig 1/10 marad … amikor megnezek egy feladatot es visszalepek ujra a feladatok elejere megy”
    const num = async () => ((await sp.textContent('[data-testid=todo-count]')) ?? '').match(/\d+/g)?.map(Number) ?? [], [, tot] = await num();
    check('Ma: „Következő” a következőt hozza, a számláló lép (2 / n), semmi nem vész el', await key() !== k1 && (await num()).join() === `2,${tot}` && Number(await sp.getAttribute('[data-testid=todo-queue]', 'data-left')) === n);
    await sp.click('[data-testid=todo-prev]'); await sp.waitForTimeout(200); const back1 = await key() === k1 && (await num())[0] === 1;
    for (let i = 0; i < n; i++) { await sp.click('[data-testid=todo-skip]'); await sp.waitForTimeout(120); }
    check('Ma: „Előző” visszalép; a végén körbeér, és ezt kiírja', back1 && await key() === k1 && (await num())[0] === 1 && await sp.isVisible('[data-testid=todo-round]'));
    // egy levél-teendőig lapozunk (nem az első), megnyitjuk, visszalépünk
    for (let i = 0; i < n && ((await num())[0] === 1 || !(await key())?.startsWith('level-')); i++) { await sp.click('[data-testid=todo-skip]'); await sp.waitForTimeout(120); }
    const kl = await key(), pl = (await num())[0], tid = kl?.replace('level-', '');
    await sp.screenshot({ path: `${SHOTS}/teendo-szamlalo.png` });
    await sp.locator(`[data-testid=todo-item] a[href^="/levelek/${tid}"]`).first().click(); await sp.waitForURL('**/levelek/**'); await sp.waitForSelector('[data-testid=back]');
    await sp.click('[data-testid=back]'); await sp.waitForSelector('[data-testid=todo-item]', { timeout: 15000 }).catch(() => null); await sp.waitForTimeout(600);
    check('Ma: megnyitott teendőből visszalépve ugyanott folytatódik', kl?.startsWith('level-') && pl > 1 && await key() === kl && (await num()).join() === `${pl},${tot}`, `${kl} ${pl} → ${await key()} ${await num()}`);
    await go('/ma'); check('Ma: újratöltés után is ugyanott', await key() === kl, `${await key()}`);
    // közben elkészül: az összes eggyel kevesebb, a helyére a következő lép
    await sp.locator(`[data-testid=todo-item] a[href^="/levelek/${tid}"]`).first().click(); await sp.waitForURL('**/levelek/**'); await sp.waitForSelector('[data-testid=back]');
    await one(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1 RETURNING 1`, [tid]);
    await sp.click('[data-testid=back]'); await sp.waitForFunction((k) => { const e = document.querySelector('[data-testid=todo-item]'); return e && e.getAttribute('data-key') !== k; }, kl, { timeout: 15000 }).catch(() => null);
    const after = await num();
    check('Ma: elkészült teendő után eggyel kevesebb van, és a helyén a következő jön', after[1] === tot - 1 && (after[0] === pl || after[0] === 1) && await key() !== kl, `${pl}/${tot} → ${after.join('/')}`);
    await one(`UPDATE mail_threads SET hidden_at = NULL WHERE id = $1 RETURNING 1`, [tid]);
    await go('/ma?esti=1'); check('Ma: az esti jelentés linkje a teljes nézetet nyitja', await sp.locator('[data-testid=todo-queue]').count() === 0);
    await go('/ma'); await sp.click('[data-testid=todo-all]'); await sp.waitForSelector('[data-testid=todo-single]', { timeout: 10000 }).catch(() => null);
    const full = await sp.locator('[data-testid=todo-queue]').count() === 0; await go('/ma');
    check('Ma: „Összes egyben” a teljes nézet, és megmarad; onnan vissza lehet váltani', full && await sp.isVisible('[data-testid=todo-single]'));
    await sp.click('[data-testid=todo-single]'); await sp.waitForSelector('[data-testid=todo-queue]', { timeout: 10000 }).catch(() => null);
    check('Ma: vissza az egyesével nézetre', await sp.isVisible('[data-testid=todo-queue]'));

    // Dani 2027-01-01: kiadó színnel és lenyíló résszel; mikor, melyik platformra jelent meg, és hol találtuk
    {
      const mk = async (name, dev, pub, rel) => (await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group, scout_decision, developer, publisher, store_check) VALUES ($1, lower($1), 'scout', 'felderitve', '{Quest}', 'vr', 'erdekel', $2, $3, $4) RETURNING id`,
        [name, dev, pub, JSON.stringify({ key: 'k', at: '', verdict: 'bizonytalan', reason: '', similar: [], items: [{ store: 'steam', url: 'https://store.steampowered.com/app/1', steam: { appId: 1, name, url: 'https://store.steampowered.com/app/1', releaseOn: rel, releaseDate: rel, comingSoon: false, genres: [], publishers: [pub], developers: [dev], reviews: { total: 321, pct: 88 } } }] })])).id;
      const prof = (key, name, n, mid) => one(`INSERT INTO publisher_profiles (key, name, size) VALUES ($1, $2, $3) RETURNING 1`, [key, name, JSON.stringify({ key, name, status: 'ismert', counted: n, min: mid, mid, max: mid, more: false, steamTotal: n, sources: [{ label: 'Steam', url: 'https://store.steampowered.com/' }], at: '2027-01-01T00:00:00Z',
        games: Array.from({ length: n }, (_, i) => ({ store: 'steam', id: String(i), name: `${name} játék ${i + 1}`, reviews: 500 - i, priceUsd: 9.99, free: false, releaseOn: '2021-04-02' })) })]);
      const ids = [await mk('E2E Zöld Sziget', 'Holdfény', 'Holdfény', '2026-11-12'), await mk('E2E Narancs Part', 'Holdfény', 'Kis Part', '2026-10-01'), await mk('E2E Piros Hegy', 'Holdfény', 'Nagy Hegy', '2026-09-01')];
      await prof('kis part', 'Kis Part', 3, 120000); await prof('nagy hegy', 'Nagy Hegy', 14, 5200000);
      await go('/jatekok/szakaszok?s=erdekel');
      const row = (id) => sp.locator(`[data-testid=path-game][href="/jatekok/${id}"]`), colors = [];
      for (const id of ids) colors.push(await row(id).locator('[data-testid=pub-tag]').getAttribute('data-color'));
      const rt = (await row(ids[0]).textContent()) ?? '';
      check('Játékok lista: a kiadó zöld / narancs / piros, szóval is; megjelenés, hol találtuk, bolti értékelés', colors.join() === 'zold,narancs,piros' && rt.includes('saját') && rt.includes('Steam: megjelent 2026. nov. 12.') && rt.includes('Hol találtuk: Steam') && rt.includes('88% pozitív') && await fits(), `${colors} ${rt}`);
      await row(ids[0]).scrollIntoViewIfNeeded(); await sp.screenshot({ path: `${SHOTS}/kiado-lista.png` });
      await go('/jatekok/' + ids[2]);
      const first = await sp.evaluate(() => { const a = document.querySelector('[data-testid=game-when]'), b = document.querySelector('[data-testid=game-path]'); return !!a && (!b || !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); });
      check('játék oldala: legelöl a megjelenés platformmal és az, hogy hol találtuk', first && ((await sp.textContent('[data-testid=game-when]')) ?? '').includes('Hol találtuk'), await sp.textContent('[data-testid=game-when]').catch(() => ''));
      await sp.screenshot({ path: `${SHOTS}/kiado-jatek.png` });
      await sp.click('[data-testid=fold-g-kiado] > summary'); await sp.waitForTimeout(300); const pt = (await sp.textContent('[data-testid=publisher-card]')) ?? '';
      check('játék oldala: lenyíló „Kiadó” rész: hány játéka van, melyek, becsült eladás, mit jelent nekünk', pt.includes('Nagy kiadó áll mögötte') && pt.includes('Játékai: 14') && pt.includes('Nagy Hegy játék 1') && pt.includes('5,2 millió USD') && await fits(), pt);
      await sp.locator('[data-testid=fold-g-kiado]').scrollIntoViewIfNeeded(); await sp.screenshot({ path: `${SHOTS}/kiado-lenyilo.png` });
      await db.query('DELETE FROM games WHERE id = ANY($1)', [ids]); await db.query(`DELETE FROM publisher_profiles WHERE key IN ('kis part', 'nagy hegy')`);
    }
    const g = (await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group) VALUES ('E2E Út Játék', 'e2e ut jatek', 'kezi', 'uj_megkereses', '{Quest}', 'vr') RETURNING id`)).id;
    const where = async () => { const r = []; for (const s of ['uj', 'erdekel', 'teszt', 'dontes', 'projekt']) { await go(`/jatekok/szakaszok?s=${s}`); if (await sp.locator(`[data-testid=path-game][href="/jatekok/${g}"]`).count()) r.push(s); if (!(await fits())) r.push(`túllóg: ${s}`); } return r.join(); };
    check('Játékok: a játék egyetlen szakaszban van (Érdekel)', await where() === 'erdekel');
    const who = (await one(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`)).id;
    const as = (await one(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $2, 'assigned', current_date + 3) RETURNING id`, [g, who])).id;
    check('Játékok: kiosztott teszt után a Teszt szakaszban, máshol nem', await where() === 'teszt');
    await go('/jatekok/szakaszok?s=teszt'); await sp.screenshot({ path: `${SHOTS}/egyszeru-szakasz.png` });
    await sp.click(`[data-testid=path-game][href="/jatekok/${g}"]`); await sp.waitForURL(`**/jatekok/${g}`); await sp.waitForSelector('[data-testid=path-next]');
    await sp.waitForTimeout(600);
    const box = await sp.evaluate(() => { const b = document.querySelector('[data-testid=path-next]').getBoundingClientRect(); return { top: b.top, open: [...document.querySelectorAll('details.fold[open]')].length }; });
    check('Játék oldala: a következő lépés az első képernyőn, a részletek becsukva', box.top < 664 && box.open === 0 && /teszteli/.test((await sp.textContent('[data-testid=path-next]')) ?? '') && await fits(), JSON.stringify(box));
    await sp.screenshot({ path: `${SHOTS}/egyszeru-jatek.png` });
    await go('/jatekok/szakaszok?s=teszt'); await sp.fill('[data-testid=path-search]', 'E2E Út'); await sp.press('[data-testid=path-search]', 'Enter'); await sp.waitForURL(/q=/, { timeout: 10000 }).catch(() => null); await sp.waitForTimeout(500);
    check('Játékok: a kereső név szerint megtalálja a játékot', await sp.locator(`a[href="/jatekok/${g}"]`).count() > 0, sp.url());
    await db.query('DELETE FROM qa_assignments WHERE id = $1', [as]); await db.query('UPDATE games SET deleted_at = now() WHERE id = $1', [g]); await sc.close();
  }

  // Húzogatós válogatás (Dani 2026-12-31: „mint a Tinder … undo … megnézhessem, miket dobtam el”)
  {
    const mkG = async (name, sc) => { const g = (await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group, developer) VALUES ($1, $2, 'scout', 'felderitve', '{Quest}', 'vr', 'Minta Stúdió') RETURNING id`, [name, name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')])).id;
      await db.query(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, facts, score_min, score_max, prescreen, trust, rubric_version) VALUES ($1, 'e2e-pakli', $2, '{}', '{"stage":{"stage":1,"stageMin":78,"stageMax":79,"available":79,"threshold":45,"prop":99,"limit":"vr","proof":"video"}}', $3, $3, 'atment', 60, 7)`, [g, name, sc]); return g; };
    const a = await mkG('E2E Pakli Egy', 99), b = await mkG('E2E Pakli Kettő', 98), cdp = await page.context().newCDPSession(page);
    const cur = () => page.getAttribute('[data-testid=deck-card]', 'data-key').catch(() => null), dec = async (g) => (await one(`SELECT scout_decision AS d FROM games WHERE id = $1`, [g])).d;
    const until = async (f) => { for (let i = 0; i < 40; i++) { if (await f()) return true; await page.waitForTimeout(250); } return false; };
    const drag = async (dx) => { const x0 = 195, y = await page.evaluate(() => { const r = document.querySelector('.deckname').getBoundingClientRect(); return r.top + r.height / 2; });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
      for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 10, y }] }); await page.waitForTimeout(12); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(450); };
    await page.goto(BASE + '/jatekok/szakaszok?s=uj'); await page.click('[data-testid=path-deck]'); await page.waitForSelector('[data-testid=deck-card]', { timeout: 10000 }).catch(() => null);
    check('Válogatás: egyszerre egy kártya, a legjobb elöl, és kiírja, mi történik húzáskor', await page.locator('[data-testid=deck-card]').count() === 1 && await cur() === `scout-${a}` && /Claude megírja/.test((await page.textContent('[data-testid=deck-hint]')) ?? '') && await noOverflow(), String(await cur()));
    const bar = await page.evaluate(() => { const r = document.querySelector('[data-testid=deck-yes]').getBoundingClientRect(), t = document.querySelector('nav.tabbar').getBoundingClientRect(); return r.bottom <= t.top + 1 && r.top > 0; });
    check('Válogatás: a gombok az első képernyőn, az alsó menü fölött', bar); await shot('valogatas-jatek');
    await drag(-190);
    check('Válogatás: balra húzva eldobva, jön a következő kártya', await until(async () => await dec(a) === 'nem_erdekel') && await cur() === `scout-${b}`, `${await dec(a)} ${await cur()}`);
    await page.click('[data-testid=deck-undo]');
    check('Válogatás: „Vissza” visszahozza az előzőt', await until(async () => await dec(a) === null && await cur() === `scout-${a}`));
    await drag(190);
    check('Válogatás: jobbra húzva érdekel, a megkeresést a Claude írja, levél nem ment', await until(async () => await dec(a) === 'erdekel' && (await one(`SELECT count(*)::int AS n FROM dev_outreach WHERE game_id = $1 AND status = 'chatre_var'`, [a])).n === 1));
    await page.click('[data-testid=deck-no]'); await until(async () => await dec(b) === 'nem_erdekel');
    await page.waitForTimeout(400); await page.goto(BASE + '/jatekok/valogatas'); await page.click('[data-testid=deck-dropped]'); await page.waitForSelector('[data-testid=dropped]', { timeout: 10000 }).catch(() => null);
    const row = page.locator('[data-testid=drop-row]:has-text("E2E Pakli Kettő")');
    check('Eldobottak: az eldobott játék ott van, levél nem ment', /levél nem ment/.test((await row.textContent().catch(() => '')) ?? '') && await noOverflow()); await shot('valogatas-eldobottak');
    await row.locator('[data-testid=drop-again]').click();
    check('Eldobottak: „Mégis érdekel” visszaveszi, és kiírja, mi történt', await until(async () => await dec(b) === 'erdekel') && await row.locator('[data-testid=drop-msg]').waitFor({ timeout: 5000 }).then(() => true, () => false));

    const s = (await one(`INSERT INTO influencer_searches (hardware, channels, status, label) VALUES ('vr', '{youtube}', 'kesz', 'e2e-pakli') RETURNING id`)).id;
    const cr = (await one(`INSERT INTO influencer_results (search_id, channel, name, url, norm_key, followers, score, topics, contacts) VALUES ($1, 'youtube', 'E2E Pakli Csatorna', 'https://www.youtube.com/@e2epakli', 'e2epakli', 24500, 100, 'Quest akció', '[{"kind":"email","value":"hi@pakli.example","source":"https://pakli.example"}]') RETURNING id`, [s])).id;
    const own = (await one(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group) VALUES ('E2E Pakli Saját', 'e2e pakli sajat', 'kezi', 'uj_megkereses', '{Quest}', 'vr') RETURNING id`)).id;
    const reqN = async (st) => (await one(`SELECT count(*)::int AS n FROM outreach_requests WHERE result_id = $1 AND status = $2`, [cr, st])).n;
    await page.goto(BASE + '/kreatorok'); await page.click('[data-testid=creators-deck]'); await page.waitForSelector('[data-testid=deck-card]', { timeout: 10000 }).catch(() => null);
    if (await page.locator('[data-testid=deck-game-change]').count()) await page.click('[data-testid=deck-game-change]');
    await page.click('[data-testid=deck-yes]');
    check('Creator-válogatás: játék nélkül nem enged jobbra, és megmondja, mi hiányzik', /válaszd ki/.test((await page.textContent('[data-testid=deck-msg]')) ?? '') && await cur() === `creator-${cr}`, String(await cur()));
    await page.fill('[data-testid=deck-game-search]', 'Pakli Saj'); await page.click(`[data-testid=deck-game-option][data-id="${own}"]`); await shot('valogatas-creator');
    await page.click('[data-testid=deck-yes]');
    check('Creator-válogatás: jobbra a Claude kapja a levelet', await until(async () => await reqN('chatre_var') === 1) && await cur() !== `creator-${cr}`);
    await page.click('[data-testid=deck-undo]');
    check('Creator-válogatás: „Vissza” leállítja a levelet, a kártya visszajön', await until(async () => await reqN('chatre_var') === 0 && await cur() === `creator-${cr}`));
    await page.click('[data-testid=deck-no]'); await until(async () => (await one(`SELECT count(*)::int AS n FROM creator_choices WHERE result_id = $1 AND choice = 'nem' AND undone_at IS NULL`, [cr])).n === 1);
    await page.goto(BASE + '/kreatorok/valogatas?lista=eldobott');
    check('Eldobott creator: megvan a listában, nincs tiltólistán', await page.isVisible('[data-testid=drop-row]:has-text("E2E Pakli Csatorna")') && (await one(`SELECT count(*)::int AS n FROM creators WHERE blocked AND name = 'E2E Pakli Csatorna'`)).n === 0 && await noOverflow());
    const anonK = await browser.newContext(); check('Válogatás: belépés nélkül 401', (await anonK.request.post(BASE + '/api/deck', { data: { kind: 'scout', id: a, choice: 'erdekel' } })).status() === 401); await anonK.close();
    await db.query(`DELETE FROM influencer_searches WHERE id = $1`, [s]); await db.query(`DELETE FROM dev_outreach WHERE game_id = ANY($1::uuid[])`, [[a, b]]); await db.query(`UPDATE games SET deleted_at = now() WHERE id = ANY($1::uuid[])`, [[a, b, own]]); await cdp.detach().catch(() => null);
  }

  // ——— Az app a Mán nyílik akkor is, ha a telefon közben bezárta, vagy a Levelek keresőjébe írtál (Dani 2027-01-01) ———
  {
    const rc = await rawContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest', storageState: await ctx.storageState() });
    await rc.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); let v = 'visible'; Object.defineProperty(document, 'visibilityState', { get: () => v }); window.__lat = (x) => { v = x; document.dispatchEvent(new Event('visibilitychange')); }; });
    const rp = await rc.newPage(); rp.on('pageerror', (e) => errors.push(`indulas: ${e.message}`));
    const ago = (min) => rp.evaluate((m) => localStorage.setItem('desk.hatterben', String(Date.now() - m * 60_000)), min);
    const open = async (u) => { await rp.goto(BASE + u); await shown(rp); await rp.waitForTimeout(700); };
    // a telefon bezárta az appot: esemény nélkül szűnt meg, csak a feljegyzett idő maradt (az újratöltés maga is eseményt ad, ezért semleges oldalról állítjuk be)
    const revive = async (min) => { await rp.goto(BASE + '/offline.html'); await ago(min); await rp.goto(BASE + '/levelek'); };
    const at = async () => { await rp.waitForTimeout(1500); return new URL(rp.url()).pathname; };
    await revive(20); const killed = await at();
    await revive(3); const short = await at();
    await open('/levelek'); await rp.evaluate(() => { for (let d = document.querySelector('[data-testid=mail-search]')?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true; }); await rp.fill('[data-testid=mail-search]', 'valami', { timeout: 5000 }); await rp.evaluate(() => window.__lat('hidden')); await ago(20); await rp.evaluate(() => window.__lat('visible')); const searched = await at();
    await rp.goBack(); const backTo = await at();
    await rp.evaluate(() => caches.open('desk-shell-v4').then((c) => c.put('/__ertesites', new Response(String(Date.now()))))); await revive(20); const pushed = await at();
    check('Indulás: bezárt app és kereső után a Ma oldalon nyílik; rövid szünet és értesítés után marad', killed === '/ma' && short === '/levelek' && searched === '/ma' && backTo === '/levelek' && pushed === '/levelek', JSON.stringify({ killed, short, searched, backTo, pushed }));
    await rc.close();
  }

  check('nincs JavaScript-hiba az oldalakon', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('a teszt végigfutott', false, e.message);
  await shot('hiba');
} finally {
  r2Server.close(); r2Server.closeAllConnections?.(); await browser.close();
  await db.end();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} ellenőrzés sikeres.`);
  process.exit(failed.length ? 1 : 0);
}
