import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { apiArea, apiDenied } from '@/lib/permissions';
import { pendingForChat } from '@/lib/ingest';
import { addManualMetrics, addPost } from '@/lib/content';
import { buildFacts, discardReport, factValues, unknownValues, ingestMonthly, listReports, monthlyDue, monthlyPayload, monthlyRunDay, requestReport } from '@/lib/monthly-report';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 15. + 14. – havi elemzés: az app számolja a tényeket, a chat írja a szöveget, az app ellenőrzi a számokat. */
let userId = '';
let gameId = '';
const NOW = new Date('2026-12-11T10:00:00Z');
const APP = 123456;

async function salesRow(date: string, country: string, units: number, returned: number, net: string, gross = net) {
  await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $2, 'done') ON CONFLICT DO NOTHING`, [date, date]);
  await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, country_code, gross_units_sold, gross_units_returned, net_units_sold, gross_sales_usd, gross_returns_usd, net_tax_usd, net_sales_usd)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, $9)`, [date, `${date}-${country}`, APP, country, units, returned, units + returned, gross, net]);
}
async function wlDay(date: string, adds: number, deletes = 1) {
  await q(`INSERT INTO steam_wl_apps (appid) VALUES ($1) ON CONFLICT DO NOTHING`, [APP]);
  await q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES ($1, $2, $3, $4, 0, 0)`, [APP, date, adds, deletes]);
}
async function fixture() {
  gameId = await createGame({ name: 'Frost Arena', origin: 'kezi' });
  await addLink(gameId, `https://store.steampowered.com/app/${APP}/`, { sourceType: 'kezi' });
  // október: 2 nap eladás (HU + DE), szeptember: 1 nap; tavaly október: nincs
  await salesRow('2026-10-05', 'HU', 3, -1, '15.9800');
  await salesRow('2026-10-06', 'DE', 3, 0, '30.0000');
  await salesRow('2026-09-10', 'HU', 2, 0, '20.0000');
  // kívánságlista: 10-08…10-14 napi 2, 10-15…10-17 napi 5; szeptember 30: 10
  for (let d = 8; d <= 14; d++) await wlDay(`2026-10-${String(d).padStart(2, '0')}`, 2);
  for (let d = 15; d <= 17; d++) await wlDay(`2026-10-${d}`, 5);
  await wlDay('2026-09-30', 10);
  // tartalmak: egy októberi (a játékhoz kötve) és egy szeptemberi
  const a = await addPost({ url: 'https://www.tiktok.com/@a/video/111111111111', gameId, publishedAt: '2026-10-15T10:00:00Z', title: 'Okt klip' }, userId);
  await addManualMetrics(a.id, { views: 100 }, userId, '2026-10-20T10:00:00Z');
  await addManualMetrics(a.id, { views: 500 }, userId, '2026-11-02T10:00:00Z');   // a hónap után: nem számít
  const b = await addPost({ url: 'https://www.tiktok.com/@a/video/222222222222', gameId, publishedAt: '2026-09-01T10:00:00Z', title: 'Szept klip' }, userId);
  await addManualMetrics(b.id, { views: 1000 }, userId, '2026-09-25T10:00:00Z');
  await addManualMetrics(b.id, { views: 1600 }, userId, '2026-10-28T10:00:00Z');
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('jogosultság', () => {
  it('a havi elemzés csak admin', () => {
    expect(apiArea('/api/own-data/monthly')).toBe('admin');
    expect(apiDenied({ role: 'csapattag' } as never, 'GET', '/api/own-data/monthly')).toMatch(/admin/);
  });
});

describe('tények', () => {
  it('eladás, változás, visszatérítés, országok, kívánságlista, tartalmak – a nyers adatból számolva', async () => {
    await fixture();
    const f = await buildFacts('2026-10', NOW);
    expect(f).toMatchObject({ month: '2026-10', monthComplete: true, daysInMonth: 31, coverage: { salesDaysLoaded: 2, salesFirst: '2026-10-05', salesLast: '2026-10-06', wishlistDaysLoaded: 10 } });
    expect(f.apps).toHaveLength(1);
    const a = f.apps[0];
    expect(a).toMatchObject({ appid: String(APP), name: 'Frost Arena', gameId });
    expect(a.sales).toMatchObject({ units: 6, returned: -1, netUnits: 5, netUsd: 45.98, days: 2 });
    expect(a.previousMonth?.netUsd).toBe(20);
    expect(a.sameMonthLastYear).toBeNull();
    expect(a.change).toEqual({ netUsdPct: 129.9, unitsPct: 200, netUsdVsLastYearPct: null });   // (45,98−20)/20 = 129,9%; (6−2)/2 = 200%
    expect(a.refundRatePct).toBe(16.7);                                                         // 1/6
    expect(a.topCountries).toEqual([{ country: 'DE', netUsd: 30, sharePct: 65.2 }, { country: 'HU', netUsd: 15.98, sharePct: 34.8 }]);
    expect(a.wishlist).toEqual({ adds: 29, deletes: 10, purchases: 0, gifts: 0, days: 10 });
    expect(a.wishlistPrevious?.adds).toBe(10);
    expect(a.wishlistAddsChangePct).toBe(190);
    expect(f.content.postsTracked).toBe(2);
    expect(f.content.publishedInMonth).toEqual([expect.objectContaining({ title: 'Okt klip', publishedAt: '2026-10-15', monthEnd: expect.objectContaining({ views: 100 }),
      wishlistAround: { appid: String(APP), wishlistAddsPerDayBefore7: 2, wishlistAddsPerDayAfter3: 5 } })]);
    expect(f.content.olderTopByViewsGained).toEqual([expect.objectContaining({ title: 'Szept klip', viewsGainedInMonth: 600 })]);
  });
  it('platformonkénti összesítő: csak a mért posztok, hiányzó mérés nem 0, platformok külön', async () => {
    await fixture();
    const c = await addPost({ url: 'https://www.tiktok.com/@a/video/333333333333', gameId, publishedAt: '2026-10-20T10:00:00Z', title: 'Okt klip 2' }, userId);
    await addManualMetrics(c.id, { views: 40 }, userId, '2026-10-30T10:00:00Z');
    await addPost({ url: 'https://www.youtube.com/watch?v=abcdefghijk', gameId, publishedAt: '2026-10-05T10:00:00Z', title: 'YT mérés nélkül' }, userId);
    const d = await addPost({ url: 'https://www.tiktok.com/@a/video/444444444444', gameId, publishedAt: '2026-08-01T10:00:00Z', title: 'Aug klip' }, userId);
    await addManualMetrics(d.id, { views: 300 }, userId, '2026-10-10T10:00:00Z');   // csak a hónapon belül mérve: nincs növekedés
    const f = await buildFacts('2026-10', NOW);
    expect(f.content.byPlatform).toEqual([
      { platform: 'tiktok', publishedInMonth: 2, newPostsWithViews: 2, newPostsViewsAtMonthEnd: 140, olderPostsWithGain: 1, olderPostsViewsGained: 600 },
      { platform: 'youtube', publishedInMonth: 1, newPostsWithViews: 0, newPostsViewsAtMonthEnd: null, olderPostsWithGain: 0, olderPostsViewsGained: null },
    ]);
  });
  it('hiányos kívánságlista-idősornál nincs „előtte/utána” (nem becsülünk); folyó hónap: részleges', async () => {
    await fixture();
    await q(`DELETE FROM steam_wl_days WHERE date = '2026-10-10'`);
    const f = await buildFacts('2026-10', NOW);
    expect(f.content.publishedInMonth[0].wishlistAround).toBeNull();
    const cur = await buildFacts('2026-12', NOW);
    expect(cur.monthComplete).toBe(false);
    expect(cur.notes.join(' ')).toMatch(/részleges/);
  });
  it('számellenőrzés érték szerint: a tizedesjel számít (12,5 ≠ 125), tizedesvessző = pont', () => {
    const src = [factValues({ a: 12.5, b: 1234.5, c: 45.98, d: '2026-10-05', e: 20 })];
    expect(unknownValues(['A változás 12,5% volt, a nettó 1234.5 és 45,98 USD, október 5-én; 20.00.'], src)).toEqual([]);
    expect(unknownValues(['+125%'], src)).toEqual(['125']);
    expect(unknownValues(['$12,345'], src)).toEqual(['12,345']);
    expect(unknownValues(['4598 USD'], src)).toEqual(['4598']);
  });
  it('ismeretlen visszaküldésnél a visszatérítési arány null, nem 0', async () => {
    await fixture();
    await q(`UPDATE steam_fin_rows SET gross_units_returned = NULL`);
    expect((await buildFacts('2026-10', NOW)).apps[0].refundRatePct).toBeNull();
  });
  it('a számellenőrzés forrása nem tartalmazza az azonosítók, linkek, időbélyeg számjegyeit', () => {
    expect(factValues({ gameId: 'a1b2-345', url: 'https://youtu.be/x999', generatedAt: '2026-12-11T10:00:00Z', apps: [{ netUsd: 45.98, name: 'Frost 2' }], m: null })).toBe('45.98 Frost 2');
  });
});

describe('kérés és ütemezés', () => {
  it('jövőbeli hónap nem kérhető; a várakozó próba frissül, nem duplikálódik; havi elemzés hónaponként egy', async () => {
    await expect(requestReport('2027-01', 'demo', userId, NOW)).rejects.toThrow(/Jövőbeli/);
    const a = await requestReport('2026-10', 'demo', userId, NOW);
    const b = await requestReport('2026-10', 'demo', userId, NOW);
    expect(a.created).toBe(true);
    expect(b).toEqual({ id: a.id, created: false });
    const h1 = await requestReport('2026-11', 'havi', null, NOW);
    const h2 = await requestReport('2026-11', 'havi', null, NOW);
    expect(h2).toEqual({ id: h1.id, created: false });
    expect((await listReports()).length).toBe(2);
  });
  it('havi futás: a hónap 2-án, Budapest szerint 6 óra után, az előző hónapra – egyszer', async () => {
    expect(await monthlyDue(new Date('2026-12-01T10:00:00Z'))).toBeNull();     // 1-je
    expect(await monthlyDue(new Date('2026-12-02T04:30:00Z'))).toBeNull();     // 5:30 Budapest
    expect(await monthlyDue(new Date('2026-12-02T05:30:00Z'))).toBe('2026-11-01');
    expect(await monthlyDue(new Date('2026-07-02T03:30:00Z'))).toBeNull();           // nyári idő: 5:30 Budapest
    expect(await monthlyDue(new Date('2026-07-02T04:30:00Z'))).toBe('2026-06-01');   // nyári idő: 6:30 Budapest
    await requestReport('2026-11', 'havi', null, NOW);
    expect(await monthlyDue(new Date('2026-12-05T10:00:00Z'))).toBeNull();
  });
  it('ha a 2-a hétvégére esik: az utána következő hétfő (Dani döntése)', async () => {
    expect(monthlyRunDay('2026-12')).toBe('2026-12-02');   // szerda
    expect(monthlyRunDay('2027-01')).toBe('2027-01-04');   // 2-a szombat → hétfő 4-e
    expect(monthlyRunDay('2026-08')).toBe('2026-08-03');   // 2-a vasárnap → hétfő 3-a
    expect(await monthlyDue(new Date('2027-01-02T10:00:00Z'))).toBeNull();   // szombat
    expect(await monthlyDue(new Date('2027-01-03T10:00:00Z'))).toBeNull();   // vasárnap
    expect(await monthlyDue(new Date('2027-01-04T04:30:00Z'))).toBeNull();   // hétfő 5:30
    expect(await monthlyDue(new Date('2027-01-04T05:30:00Z'))).toBe('2026-12-01');
    expect(await monthlyDue(new Date('2027-01-06T03:00:00Z'))).toBe('2026-12-01');   // ha a hétfő kimaradt: utána is
  });
  it('a chat a várakozó elemzést látja a betöltési listán; a lekérés frissíti a tényeket', async () => {
    const r = await requestReport('2026-10', 'demo', userId, NOW);
    expect((await pendingForChat()).monthlyReports).toEqual([expect.objectContaining({ id: r.id, month: '2026-10', kind: 'demo', fetch: `/api/ingest/monthly/${r.id}` })]);
    await fixture();   // a kérés után érkezett adat
    const p = await monthlyPayload(r.id);
    expect(p?.facts.apps[0].sales?.netUsd).toBe(45.98);
    expect((await q1<{ facts: { apps: unknown[] } }>(`SELECT facts FROM monthly_reports WHERE id = $1`, [r.id]))?.facts.apps).toHaveLength(1);
    await discardReport(r.id, userId);
    expect(await monthlyPayload(r.id)).toBeNull();
    await expect(discardReport(r.id, userId)).rejects.toThrow(/Csak váró/);
  });
});

describe('a chat szövegének ellenőrzése', () => {
  const text = (over: object = {}) => ({ summary: 'Októberben a nettó bevétel 45.98 USD volt, 129.9%-kal több, mint szeptemberben. A hónap lezárult.', perApp: [], content: [], risks: [], nextSteps: [], ...over });
  it('kitalált szám → elutasítás, hibaüzenet mentve; ismeretlen appid → elutasítás; jó szöveg → kész + értesítés adminnak', async () => {
    await fixture();
    const r = await requestReport('2026-10', 'demo', userId, NOW);
    const bad = await ingestMonthly({ requestId: r.id, ...text({ risks: ['A visszatérítés 25% lehet.'] }) } as never, 'k1');
    expect(bad).toMatchObject({ ok: false, reason: expect.stringMatching(/25/) });
    expect((await q1<{ last_error: string; status: string }>(`SELECT last_error, status FROM monthly_reports WHERE id = $1`, [r.id]))).toMatchObject({ status: 'chatre_var', last_error: expect.stringMatching(/25/) });
    expect((await ingestMonthly({ requestId: r.id, ...text({ perApp: [{ appid: '999', text: 'x' }] }) } as never, 'k1')).reason).toMatch(/999/);
    // a játék azonosítójának (UUID) számjegyei nem „ismert” számok: rögzített azonosítóval, determinisztikusan
    await q(`UPDATE monthly_reports SET facts = jsonb_set(facts, '{apps,0,gameId}', '"77777777-7777-4777-8777-777777777777"') WHERE id = $1`, [r.id]);
    expect((await ingestMonthly({ requestId: r.id, ...text({ risks: ['Kockázat: 77777777 darab.'] }) } as never, 'k1')).ok).toBe(false);
    const ok = await ingestMonthly({ requestId: r.id, ...text({ perApp: [{ appid: String(APP), text: 'Németország adta a nettó 65.2%-át; a visszatérítési arány 16.7%.' }],
      content: ['Az októberi klip után a napi új kívánságlistás szám 2-ről 5-re nőtt (7 nap előtte, 3 nap utána) – ez együttmozgás, nem bizonyított ok.'] }) } as never, 'k1');
    expect(ok).toEqual({ ok: true });
    const row = (await q1<{ status: string; last_error: string | null; result: { perApp: unknown[] } }>(`SELECT status, last_error, result FROM monthly_reports WHERE id = $1`, [r.id]))!;
    expect(row).toMatchObject({ status: 'kesz', last_error: null });
    expect(row.result.perApp).toHaveLength(1);
    const n = await q<{ title: string; url: string; role: string }>(`SELECT n.title, n.url, u.role FROM notifications n JOIN users u ON u.id = n.user_id`);
    expect(n.length).toBeGreaterThan(0);
    expect(n.every((x) => x.role === 'admin')).toBe(true);
    expect(n[0]).toMatchObject({ title: 'Elkészült a próba-elemzés (2026-10)', url: `/beallitasok/sajat-adatok/havi-elemzes?id=${r.id}` });
    expect((await ingestMonthly({ requestId: r.id, ...text() } as never, 'k1')).reason).toMatch(/már nem vár/);
  });
});
