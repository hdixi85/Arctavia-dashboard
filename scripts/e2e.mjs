// Végponttól végpontig teszt keskeny mobilkijelzőn (iPhone 13 méret), a futó szerver ellen.
// Futtatás: npm run db:reset && npm run build && npm start   (másik terminálban)  →  npm run e2e
// Lefedi az 1. fázis elfogadási feltételeit (Levelek, küldés, köteg, hibák).
import { createRequire } from 'node:module';
// playwright: helyben `npm i -D playwright && npx playwright install chromium`
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';
import pg from 'pg';

const BASE = process.env.E2E_BASE ?? 'http://localhost:3000';
const DB = process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/arctavia_desk';
const SHOTS = process.env.E2E_SHOTS ?? 'e2e-screens';
mkdirSync(SHOTS, { recursive: true });
const db = new pg.Client({ connectionString: DB });
await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok, extra }); console.log(`${ok ? '✔' : '✘'} ${name}${extra ? ' – ' + extra : ''}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'hu-HU', timezoneId: 'Europe/Budapest' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const noOverflow = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });

try {
  // 1) Belépés
  await page.goto(BASE + '/levelek');
  check('bejelentkezés nélkül a belépő oldalra irányít', page.url().includes('/belepes'));
  await page.fill('#email', 'dani@arctavia.games');
  await page.fill('#pw', process.env.DEMO_PASSWORD ?? 'arctavia-demo');
  await page.click('button:has-text("Belépés")');
  await page.waitForURL('**/levelek');
  await page.waitForSelector('[data-testid=mail-card]');
  check('Levelek az induló nézet, Döntésre vár blokkal', await page.isVisible('text=Döntésre vár'));
  check('lejárt teendők száma külön látszik', await page.isVisible('[data-testid=kpi-lejart]'));
  check('mobilon nincs vízszintes túlcsordulás (Levelek)', await noOverflow());
  const firstCard = await page.textContent('[data-testid=mail-card]');
  check('a kártyán prioritás szöveggel + válaszjavaslat', /Sürgős|Fontos|Alacsony/.test(firstCard) && /Válaszjavaslat/.test(firstCard));
  await shot('01-levelek');

  // 2) Teljes levél megnyitása, előzmények, melléklet, szerkesztés
  await page.click('[data-testid=mail-card] >> text=Nordlight Racers');
  await page.waitForSelector('[data-testid=messages]');
  check('a teljes eredeti levél megnyílik', await page.isVisible('text=Milestone 3 build is uploaded'));
  check('mellékletek és címzettek látszanak', await page.isVisible('text=M3_changelog.pdf') && await page.isVisible('text=ops@polarpixel.example'));
  check('mobilon nincs vízszintes túlcsordulás (levél)', await noOverflow());
  await shot('02-level-reszletek');
  await page.goto(BASE + '/levelek?f=dontes');

  // 3) Egyedi küldés szerkesztéssel, BCC az előnézetben, dupla koppintás
  await page.click('[data-testid=mail-card] >> text=Rustwood Tactics');
  await page.waitForSelector('[data-testid=draft-body]');
  const body = await page.inputValue('[data-testid=draft-body]');
  await page.fill('[data-testid=draft-body]', body.replace('Thank you for reaching out', 'Thank you very much for reaching out'));
  await page.click('[data-testid=detail-send]');
  await page.waitForSelector('[data-testid=pv-bcc]');
  const bccText = await page.textContent('[data-testid=pv-bcc]');
  check('az előnézet mutatja Márk BCC-jét', bccText.includes('mark.ablonczy@arctavia.games'));
  check('az előnézet mutatja a tényleges címzettet', (await page.textContent('[data-testid=pv-to]')).includes('theo@quietfox.example'));
  await shot('03-kuldes-elonezet');
  await page.dblclick('[data-testid=confirm-send]');   // dupla koppintás
  await page.waitForSelector('[data-testid=send-result]');
  check('egyedi küldés sikeres', (await page.textContent('[data-testid=send-result]')).includes('Elküldve'));
  const rust = await one(`SELECT count(*)::int n FROM demo_mailbox WHERE direction='out' AND subject ILIKE '%Rustwood%' AND provider_message_id LIKE 'demo-out-%'`);
  check('dupla koppintás után is pontosan egy levél ment el', rust.n === 1, `${rust.n} db`);
  const bccRow = await one(`SELECT bcc_addrs FROM demo_mailbox WHERE subject ILIKE '%Rustwood%' AND provider_message_id LIKE 'demo-out-%'`);
  check('a szimulált elküldött levélen rajta van Márk BCC-je', JSON.stringify(bccRow.bcc_addrs) === '["mark.ablonczy@arctavia.games"]');
  const ver = await one(`SELECT a.draft_version, a.draft_edited FROM send_approvals a JOIN drafts d ON d.id=a.draft_id JOIN mail_threads t ON t.id=d.thread_id WHERE t.subject ILIKE '%Rustwood%'`);
  check('a jóváhagyás a szerkesztett verzióhoz kötött', ver.draft_version === 2 && ver.draft_edited === true);
  await shot('04-kuldes-eredmeny');
  await page.click('button:has-text("Bezár")');

  // 4) Időközben érkezett új levél: nyitott előnézet után új levél jön → nem küld
  await page.goto(BASE + '/levelek?f=dontes');
  await page.click('[data-testid=mail-card] >> text=Lantern Drift');
  await page.waitForSelector('[data-testid=detail-send]');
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
  await page.goto(BASE + '/levelek?f=dontes');
  await page.click('[data-testid=ok-all]');
  await page.waitForSelector('[data-testid=batch-item]');
  check('a köteg mutatja a darabszámot', /levél<\/b> kijelölve|levél kijelölve/.test(await page.innerHTML('[data-testid=batch-count]')));
  check('a kockázatos levél kimarad, külön megnyitásra utal', await page.isVisible('text=Megnyitás és külön jóváhagyás'));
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
  check('hiányzó BCC-nél jól látható beállítási jelzés', await page.isVisible('text=A küldés blokkolva'));
  await page.click('[data-testid=ok-send] >> nth=0');
  await page.waitForSelector('text=Beállítási hiba');
  check('…és a küldés gomb tiltott', await page.isDisabled('[data-testid=confirm-send]'));
  await shot('07-hianyzo-bcc');
  await page.click('button:has-text("Bezár")');
  await db.query(`DELETE FROM app_settings WHERE key = 'mail_bcc_address'`);

  // 7) Beállítások: kapcsolat, mérőszámok, napló
  await page.goto(BASE + '/beallitasok');
  check('a beállításokban látszik, melyik kapcsolat él', await page.isVisible('text=Demó postafiók'));
  const appr = Number(await page.textContent('[data-testid=m-approvals]'));
  check('mérőszámok: jóváhagyások száma', appr >= 3, String(appr));
  check('a napló rögzíti a jóváhagyást', await page.isVisible('text=Küldés jóváhagyva'));
  check('mobilon nincs vízszintes túlcsordulás (beállítások)', await noOverflow());
  await shot('08-beallitasok');

  // 8) Későbbre / Nem igényel választ / Tájékoztató
  await page.goto(BASE + '/levelek?f=dontes');
  await page.click('[data-testid=mail-card] >> text=Free Steam key');
  await page.click('button:has-text("Nem igényel választ")');
  await page.waitForSelector('text=Nem igényel választ – áthelyezve');
  const st = await one(`SELECT state FROM mail_threads WHERE subject ILIKE '%Free Steam key%'`);
  check('Nem igényel választ állapot rögzítve', st.state === 'nem_igenyel');
  await page.click('button:has-text("Visszasorolás")');
  await page.waitForTimeout(500);
  check('visszasorolás működik', (await one(`SELECT state FROM mail_threads WHERE subject ILIKE '%Free Steam key%'`)).state === 'valaszra_var');
  await page.click('button:has-text("Holnap 9:00")');
  await page.waitForTimeout(500);
  check('Későbbre beállítható', (await one(`SELECT state FROM mail_threads WHERE subject ILIKE '%Free Steam key%'`)).state === 'kesobbre');

  check('nincs JavaScript-hiba az oldalakon', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('a teszt végigfutott', false, e.message);
  await shot('hiba');
} finally {
  await browser.close();
  await db.end();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} ellenőrzés sikeres.`);
  process.exit(failed.length ? 1 : 0);
}
