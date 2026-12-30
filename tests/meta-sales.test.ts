import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { authUploader, createUploaderKey, EXT_VERSION, finishJob, ingestMeta, lastMetaRun, metaCoverage, metaView, nameMetaApp, nextJob, requestMeta, revokeUploaderKey, setMetaAuto, setMetaDaily, type Uploader } from '@/lib/meta-sales';
import { MetaFileError, parseDaily, parseMetaFile, splitLine } from '@/lib/own-data/meta-daily';
import { readZip, entryText } from '@/lib/own-data/xlsx';
import { ownFinance } from '@/lib/own-finance';
import { apiDenied } from '@/lib/permissions';
import { refreshState } from '@/lib/own-refresh';
import { storeZip } from '@/lib/store-zip';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Meta (Quest) saját eladások napi bontásban. Minden azonosító és összeg kitalált; a fájl alakja a Meta nyilvános leírása szerinti. */
const CH = 'CH, date, app_id, action_type, geo_country, payment_id, count, recv_currency, recv_amount, recv_usd_amount, dev_usd_amount, fb_usd_amount, tax_usd_amount';
let pay = 1;
const sd = (day: string, app: string, act: string, recv = 12, dev = 7, fb = 3, tax = 2, cc = 'HU') => `SD, ${day}, ${app}, ${act}, ${cc}, ${pay++}, 1, EUR, 11.0, ${recv}, ${dev}, ${fb}, ${tax}`;
const report = (day: string, rows: string[], co = '555') => [`RH, ${co}, daily_detail, ${day} 00:00:00 PST, ${day} 23:59:59 PST, 1`, `SH, ${co}, payment_detail`, CH, ...rows, 'SF, 1', 'RF, 1', ''].join('\n');
const zip = (days: Record<string, string[]>, co?: string) => storeZip(Object.entries(days).map(([d, r]) => ({ name: `${d}.csv`, data: Buffer.from(report(d, r, co)) })));
const A = '9001000000000001', B = '9001000000000002';

describe('a fájl olvasása', () => {
  it('mezők: vessző idézőjelben, szóköz a vessző után, dupla idézőjel, üres mező', () => {
    expect(splitLine('SD, "a, b",c ,,"x ""y"""')).toEqual(['SD', 'a, b', 'c', '', 'x "y"']);
  });
  it('a Meta szorzói: S és K +1, R, C és N −1, D és J 0; a nettó adó nélkül, a jutalék előtt', () => {
    const d = parseDaily(report('2026-03-05', ['S', 'S', 'R', 'C', 'K', 'N', 'D', 'J'].map((a) => sd('2026-03-05', A, a))), 'x.csv');
    const sum = (k: 'units' | 'net' | 'dev') => d.rows.reduce((s, r) => s + r[k], 0);
    expect([d.day, d.timezone, sum('units'), sum('net'), sum('dev')]).toEqual(['2026-03-05', 'PST', 0, 0, 0]);
    expect(d.rows.find((r) => r.action === 'S')).toMatchObject({ count: 2, units: 2, net: 20, dev: 14 });
    expect(d.rows.find((r) => r.action === 'R')).toMatchObject({ units: -1, net: -10, dev: -7 });
  });
  it('ha a visszatérítés már negatív összeggel jön, nem fordul pozitívra', () => {
    const d = parseDaily(report('2026-03-05', [sd('2026-03-05', A, 'R', -12, -7, -3, -2)]), 'x.csv');
    expect(d.rows[0]).toMatchObject({ units: -1, net: -10, dev: -7 });
  });
  it('az oszlopneveket a CH sorból veszi: átrendezett sorrendnél is jó', () => {
    const t = ['RH, 1, daily_detail, 2026-03-05 00:00:00 UTC, 2026-03-05 23:59:59 UTC, 1', 'SH, 1, payment_detail', 'CH, app_id, tax_usd_amount, date, action_type, dev_usd_amount, recv_usd_amount, count',
      `SD, ${A}, 2, 2026-03-05, S, 7, 12, 1`, 'RF, 1'].join('\n');
    expect(parseDaily(t, 'x').rows[0]).toMatchObject({ appId: A, net: 10, dev: 7, country: '' });
  });
  it('szó szerint ismételt sor egyszer számít; két külön vásárlás kétszer', () => {
    const one = sd('2026-03-05', A, 'S');
    expect(parseDaily(report('2026-03-05', [one, one, sd('2026-03-05', A, 'S')]), 'x').rows[0].units).toBe(2);
  });
  it('ami nem illik a leírásra, hiba – nem találgatunk', () => {
    const ok = report('2026-03-05', [sd('2026-03-05', A, 'S')]);
    const fails: [string, RegExp][] = [['valami,más\n1,2', /nem a Meta/], [ok.replace('RF, 1', ''), /csonka/], [ok.replace(', S, HU', ', X, HU'), /ismeretlen művelet/], [ok.replace('tax_usd_amount', 'tax'), /hiányzó oszlop: tax_usd_amount/],
      [ok.replace('12, 7, 3, 2', '12, n.a., 3, 2'), /hibás vagy hiányzó érték/], [ok.replace('daily_detail', 'summary'), /nem napi/], [ok.replace('2026-03-05 23:59:59', '2026-03-31 23:59:59'), /melyik napról/], [ok.replace('SF, 1', 'ZZ, 1'), /ismeretlen sorfajta/],
      [ok.replace(', 12, 7, 3, 2', ', 12, 7, 3'), /mezőinek száma/]];
    for (const [t, re] of fails) expect(() => parseDaily(t, 'x.csv')).toThrow(re);
  });
  it('ZIP: minden nap; CSV nélküli vagy sérült ZIP → érthető hiba; egy hibás nap az egészet megállítja', () => {
    expect(parseMetaFile(zip({ '2026-03-06': [], '2026-03-05': [sd('2026-03-05', A, 'S')] })).map((d) => [d.day, d.rows.length])).toEqual([['2026-03-05', 1], ['2026-03-06', 0]]);
    expect(() => parseMetaFile(storeZip([{ name: 'a.pdf', data: Buffer.from('x') }]))).toThrow(/nincs CSV/);
    expect(() => parseMetaFile(zip({ '2026-03-05': [] }).subarray(0, 60))).toThrow(MetaFileError);
    expect(() => parseMetaFile(storeZip([{ name: 'a.csv', data: Buffer.from(report('2026-03-05', [])) }, { name: 'b.csv', data: Buffer.from('rossz') }]))).toThrow(/b\.csv/);
  });
});

describe('a bővítmény csomagja', () => {
  it('a ZIP visszaolvasható, és a bővítmény csak a szükséges oldalakhoz fér hozzá', () => {
    const f = Buffer.from('árvíztűrő'), z = storeZip([{ name: 'm/a.js', data: f }, { name: 'm/b.js', data: Buffer.from('2') }]);
    expect(entryText(z, readZip(z), 'm/a.js')).toBe('árvíztűrő');
    const m = JSON.parse(readFileSync('extension/meta-eladasok/manifest.json', 'utf8'));
    expect(m.version).toBe(EXT_VERSION);
    expect(m.permissions.sort()).toEqual(['alarms', 'downloads', 'scripting', 'storage']);   // süti-, előzmény-, minden-oldal jog soha
    expect(m.host_permissions).toEqual(['https://arctavia-desk.onrender.com/*', 'https://developers.meta.com/*', 'https://*.fbcdn.net/*', 'https://*.fbsbx.com/*']);
  });
});

describe('adatbázis', () => {
  let admin = '';
  const load = (days: Record<string, string[]>, co?: string) => ingestMeta(zip(days, co), { by: admin, source: 'kezi' });
  const key = async (): Promise<Uploader> => {
    const k = await createUploaderKey(admin, 'Teszt');
    return (await authUploader(new Request('http://x', { headers: { authorization: `Bearer ${k.key}` } }))) as Uploader;
  };
  const at = (iso: string) => new Date(iso);
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
  });
  afterAll(async () => { await closePool(); });

  it('újratöltés nem duplázódik: a nap cserélődik; a fizetési azonosító nem marad meg', async () => {
    await load({ '2026-03-05': [sd('2026-03-05', A, 'S'), sd('2026-03-05', A, 'S')] });
    const r = await load({ '2026-03-05': [sd('2026-03-05', A, 'S'), sd('2026-03-05', A, 'S'), sd('2026-03-05', A, 'R')], '2026-03-06': [sd('2026-03-06', B, 'S')] });
    expect(r).toMatchObject({ days: 2, changed: 2, first: '2026-03-05', last: '2026-03-06' });
    expect(await q1(`SELECT sum(units)::int AS u, sum(net_usd)::float AS n FROM meta_fin_rows`)).toEqual({ u: 2, n: 20 });
    const cols = (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_name LIKE 'meta_fin_%'`)).map((x) => x.c);
    expect(cols.filter((c) => /pay/.test(c))).toEqual([]);
  });
  it('hibás fájlból semmi nem kerül be', async () => {
    await expect(ingestMeta(storeZip([{ name: 'a.csv', data: Buffer.from(report('2026-03-05', [sd('2026-03-05', A, 'S')])) }, { name: 'b.csv', data: Buffer.from('x') }]), { by: admin, source: 'kezi' })).rejects.toThrow(MetaFileError);
    expect(await metaCoverage()).toBeNull();
  });

  it('Saját eladások: 7 / 30 nap, hiányzó napnál nincs %, havi sor és Steammel közös összeg', async () => {
    const game = await createGame({ name: 'Own Rocket VR', origin: 'kezi' });
    await addLink(game, `https://www.meta.com/experiences/own-rocket/${A}/`, { sourceType: 'kezi' });
    const days: Record<string, string[]> = {};
    for (let i = 1; i <= 14; i++) { const d = `2026-03-${String(i).padStart(2, '0')}`; days[d] = [sd(d, A, 'S'), ...(i > 7 ? [sd(d, B, 'S')] : [])]; }
    await load(days);
    let f = await ownFinance();
    expect(f.meta?.coverage).toBe('2026-03-14');
    expect(f.meta?.periods[0]).toMatchObject({ cur: { units: 14, usd: 140, dev: 98, missing: 0 }, prev: { units: 7, missing: 0 }, unitsPct: 100, usdPct: 100 });
    expect(f.meta?.periods[1]).toMatchObject({ cur: { missing: 16 }, usdPct: null });   // 30 napból csak 14 van betöltve
    expect(f.meta?.games).toEqual([{ appId: A, name: 'Own Rocket VR', gameId: game, units: 14, usd: 140, dev: 98 }, { appId: B, name: null, gameId: null, units: 7, usd: 70, dev: 49 }]);
    expect(f.monthly[0]).toMatchObject({ month: '2026-03', meta: [{ units: 21, net: 210, dev: 147, source: 'api', to: '2026-03-14', missing: 0 }] });

    await q(`INSERT INTO steam_fin_runs (kind, finished_at, ok) VALUES ('sync', '2026-03-15T20:00:00Z', true)`);
    await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ('2026-03-10', 'x', 'done')`);
    await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, net_units_sold, net_sales_usd) VALUES ('2026-03-10', 'k', 1, 3, 30)`);
    f = await ownFinance();
    expect(f.monthly[0].total).toEqual({ units: 24, net: 240, currency: 'USD' });
    await q(`DELETE FROM meta_fin_days WHERE day = '2026-03-04'`);
    f = await ownFinance();
    expect(f.monthly[0].total).toBeNull();
    expect(f.monthly[0].totalNote).toContain('1 nap hiányzik');
    expect(f.meta?.periods[0].unitsPct).toBeNull();
  });
  it('ismeretlen azonosító elnevezhető; a stúdió listájából magától is megvan a név', async () => {
    const studio = (await q1<{ id: string; name: string }>(`SELECT a->>'quest' AS id, a->>'name' AS name FROM app_settings s, jsonb_array_elements(s.value->'apps') a WHERE s.key = 'marketing.studio' AND a->>'quest' IS NOT NULL LIMIT 1`))!;
    await load({ '2026-03-05': [sd('2026-03-05', B, 'S'), sd('2026-03-05', studio.id, 'S')] });
    expect(Object.fromEntries((await metaView()).apps.map((a) => [a.app_id, a.name]))).toEqual({ [B]: null, [studio.id]: studio.name });
    await nameMetaApp(B, 'Test Pilot VR', admin);
    expect((await metaView()).apps.find((a) => a.app_id === B)?.name).toBe('Test Pilot VR');
    await expect(nameMetaApp('123', 'X', admin)).rejects.toThrow(MetaFileError);
  });

  it('alapból KI; engedély-megjegyzés nélkül nem kapcsolható be; kikapcsolva se gomb, se napi letöltés', async () => {
    const u = await key();
    expect(await requestMeta(admin)).toEqual({ started: false, reason: 'ki' });
    expect(await nextJob(u, at('2026-03-10T12:00:00Z'))).toBeNull();
    await expect(setMetaAuto(true, 'ok', admin)).rejects.toThrow(/engedély/);
    await setMetaAuto(true, 'szóbeli engedély, teszt', admin);
    expect((await requestMeta(admin)).started).toBe(true);
    await setMetaAuto(false, '', admin);
    expect(await lastMetaRun()).toMatchObject({ status: 'hiba', code: 'kikapcsolva' });
    expect((await metaView()).settings.note).toBe('szóbeli engedély, teszt');
  });
  it('gomb → egy feladat, egyszer viszik el; „kész” csak megjött fájllal', async () => {
    await setMetaAuto(true, 'szóbeli engedély, teszt', admin);
    expect(await requestMeta(admin)).toEqual({ started: false, reason: 'nincs_gep' });
    // Dani 2026-12-29: a bővítmény fent volt, csak nem volt összekapcsolva – az üzenet erre a lépésre mutasson, ne csak telepítésre
    expect((await refreshState()).meta).toMatchObject({ installed: false, auto: true, text: expect.stringMatching(/már fent van.*Összekapcsolás/) });
    const u = await key();
    await requestMeta(admin); await requestMeta(admin);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM meta_fin_runs`))!.n).toBe(1);
    expect((await refreshState()).meta.state).toBe('fut');
    const j = (await nextJob(u))!;
    expect(j).toMatchObject({ user: true, prev: true });
    expect(await nextJob(u, at('2026-03-10T06:00:00Z'))).toBeNull();
    await finishJob(j.id, null);   // „kész”-t mond, de fájl nem jött
    expect(await lastMetaRun()).toMatchObject({ status: 'hiba', code: 'ures' });
    expect((await refreshState()).meta).toMatchObject({ state: 'hiba', last: null });

    await requestMeta(admin);
    const k = (await nextJob(u))!;
    await ingestMeta(zip({ '2026-03-05': [sd('2026-03-05', A, 'S')] }), { by: admin, source: 'bovitmeny', runId: k.id });
    await finishJob(k.id, 'nem_talalom');   // a fájl megjött, a második oldal hibája már nem számít
    expect(await lastMetaRun()).toMatchObject({ status: 'kesz', message: 'Megjött, adat 2026-03-05-ig.' });
    expect((await refreshState()).meta).toMatchObject({ state: 'kesz', last: '2026-03-05', installed: true });
    expect(await finishJob(k.id, null)).toBe(false);
  });
  it('lejárt belépés: érthető üzenet; a gép hiánya nem mutat friss állapotot', async () => {
    await setMetaAuto(true, 'szóbeli engedély, teszt', admin);
    const u = await key();
    await requestMeta(admin);
    await finishJob((await nextJob(u))!.id, 'belepes');
    expect((await refreshState()).meta.text).toMatch(/belépést kér/);
    await requestMeta(admin);
    await q(`UPDATE meta_fin_runs SET requested_at = now() - interval '5 minutes' WHERE status = 'kert'`);
    expect((await refreshState()).meta).toMatchObject({ state: 'fut', text: expect.stringMatching(/gépedre vár/) });
    await q(`UPDATE meta_fin_runs SET requested_at = now() - interval '25 hours' WHERE status = 'kert'`);
    expect((await refreshState()).meta).toMatchObject({ state: 'hiba', text: expect.stringMatching(/24 órán belül/) });
    await requestMeta(admin); await nextJob(u);
    await q(`UPDATE meta_fin_runs SET started_at = now() - interval '9 minutes' WHERE status = 'fut'`);
    expect(await lastMetaRun()).toMatchObject({ status: 'hiba', code: 'idotullepes' });
  });
  it('naponta egyszer magától (külön kapcsoló, alapból KI): 10 óra után, ha a tegnapi nap hiányzik; hiba után aznap nem próbálja újra', async () => {
    await expect(setMetaDaily(true, admin)).rejects.toThrow(/Előbb/);
    await setMetaAuto(true, 'szóbeli engedély, teszt', admin);
    const u = await key();
    expect(await nextJob(u, at('2026-03-10T09:10:00Z'))).toBeNull();        // alapból csak gombra
    await setMetaDaily(true, admin);
    expect(await nextJob(u, at('2026-03-10T08:30:00Z'))).toBeNull();        // 9:30
    const j = (await nextJob(u, at('2026-03-10T09:10:00Z')))!;              // 10:10
    expect(j).toMatchObject({ user: false, prev: true });
    await finishJob(j.id, 'nem_jott_fajl');
    expect(await nextJob(u, at('2026-03-10T15:00:00Z'))).toBeNull();
    await load({ '2026-02-28': [], '2026-03-10': [] });
    expect(await nextJob(u, at('2026-03-11T15:00:00Z'))).toBeNull();        // a tegnapi nap megvan
    expect(await nextJob(u, at('2026-03-12T15:00:00Z'))).toMatchObject({ prev: false });
  });
  it('kulcs: csak a hash-e van meg, visszavonva vagy nem adminként nem jó; a felület csak adminnak', async () => {
    const k = await createUploaderKey(admin, 'Teszt');
    const req = () => authUploader(new Request('http://x', { headers: { authorization: `Bearer ${k.key}` } }));
    expect(await req()).toMatchObject({ user_id: admin });
    expect(JSON.stringify(await q(`SELECT * FROM meta_fin_keys`))).not.toContain(k.key);
    await q(`UPDATE users SET role = 'csapattag' WHERE id = $1`, [admin]);
    expect(((await req()) as Response).status).toBe(401);
    await q(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin]);
    await revokeUploaderKey(k.id, admin);
    expect(((await req()) as Response).status).toBe(401);
    for (const p of ['/api/own-data/refresh', '/api/own-data/meta', '/api/own-data/meta/bovitmeny']) expect(apiDenied({ role: 'csapattag' } as never, 'GET', p)).toMatch(/admin/);
  });
});
