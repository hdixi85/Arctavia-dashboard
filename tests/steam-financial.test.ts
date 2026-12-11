import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { apiArea, apiDenied } from '@/lib/permissions';
import {
  checkSteamConnection, getSteamState, normDate, requestSteamSync, retryFailedDates, rowKey, setSteamFetchForTests, steamSyncDue, steamView, syncSteamSales,
} from '@/lib/steam-financial';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 15.1 – saját Steam-eladások napi letöltése (IPartnerFinancialsService). Hamis Steam-szerverrel, valódi hívás nélkül. */
let userId = '';
let calls: string[] = [];
type Day = { pages: { results: Record<string, unknown>[]; max_id: string }[] };
let server: { changed: Record<string, { dates: string[]; next: string }>; days: Record<string, Day>; status?: number; failDate?: string };

const row = (over: Record<string, unknown> = {}) => ({
  partnerid: 1, date: '2025/04/28', line_item_type: 'Package', packageid: 500, bundleid: 0, appid: 0, game_item_id: 0, package_sale_type: 'Steam', key_request_id: 0,
  platform: 'Windows', country_code: 'HU', base_price: '999', sale_price: '999', currency: 'USD', combined_discount_id: 0, primary_appid: 123456,
  gross_units_sold: 3, gross_units_returned: -1, gross_sales_usd: '29.9700', gross_returns_usd: '-9.9900', net_tax_usd: '4.0000', gross_units_activated: 0,
  net_units_sold: 2, net_sales_usd: '15.9800', avg_sale_price_usd: '9.9900', additional_revenue_share_tier: 0, ...over,
});

function fake(url: string) {
  calls.push(url);
  const u = new URL(url);
  const method = u.pathname.split('/')[2];
  const json = (response: unknown) => ({ status: server.status ?? 200, json: async () => ({ response }) });
  if (server.status) return Promise.resolve(json({}));
  if (method === 'GetChangedDatesForPartner') {
    const c = server.changed[u.searchParams.get('highwatermark') ?? ''] ?? { dates: [], next: u.searchParams.get('highwatermark')! };
    return Promise.resolve(json({ dates: c.dates, result_highwatermark: c.next }));
  }
  const date = u.searchParams.get('date')!;
  if (server.failDate === date) return Promise.resolve({ status: 500, json: async () => ({}) });
  const d = server.days[date] ?? { pages: [{ results: [], max_id: '0' }] };
  const hw = u.searchParams.get('highwatermark_id')!;
  // lapozás: a 0-s kérésre az első lap, a lap max_id-jára a következő; az utolsó lap után a max_id = a küldött érték
  const idx = hw === '0' ? 0 : d.pages.findIndex((p) => p.max_id === hw) + 1;
  const p = d.pages[idx];
  if (!p) return Promise.resolve(json({ results: [], max_id: hw }));
  return Promise.resolve(json({
    results: p.results, max_id: p.max_id,
    app_info: [{ appid: 123456, app_name: 'Frost Arena' }], package_info: [{ packageid: 500, package_name: 'Frost Arena Standard' }], country_info: [{ country_code: 'HU', country_name: 'Hungary', region: 'Europe' }],
  }));
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  calls = [];
  server = { changed: {}, days: {} };
  setSteamFetchForTests(fake);
});
afterEach(() => { setSteamFetchForTests(null); delete process.env.STEAM_FINANCIAL_API_KEY; });
afterAll(closePool);

describe('alapok', () => {
  it('nap-formátumok; sor-azonosító a Steam egyedi mezőiből (értékmezőtől független)', () => {
    expect(normDate('2025/04/28')).toBe('2025-04-28');
    expect(normDate('20250428')).toBe('2025-04-28');
    expect(normDate('2025-04-28')).toBe('2025-04-28');
    expect(normDate('tegnap')).toBeNull();
    expect(rowKey(row())).toBe(rowKey(row({ gross_units_sold: 99, net_sales_usd: '1.0000' })));
    expect(rowKey(row())).not.toBe(rowKey(row({ country_code: 'DE' })));
  });
  it('csak admin: API-terület', () => {
    expect(apiArea('/api/own-data/steam')).toBe('admin');
    expect(apiDenied({ role: 'csapattag' } as never, 'GET', '/api/own-data/steam')).toMatch(/admin/);
    expect(apiDenied({ role: 'admin' } as never, 'POST', '/api/own-data/steam')).toBeNull();
  });
});

describe('szinkron', () => {
  it('első futás: highwatermark 0 → napok sorba; lapozás max_id-ig; a highwatermark elmentve; nevek; havi összesítő', async () => {
    server.changed['0'] = { dates: ['2025/04/28', '2025/04/29'], next: '1841518117865' };
    server.days['2025/04/28'] = { pages: [{ results: [row()], max_id: '10' }, { results: [row({ country_code: 'DE' })], max_id: '11' }] };
    server.days['2025/04/29'] = { pages: [{ results: [row({ date: '2025/04/29' })], max_id: '12' }] };
    const r = await syncSteamSales();
    expect(r).toMatchObject({ ok: true, datesQueued: 2, datesLoaded: 2, rowsLoaded: 3 });
    // a nap a Steam által adott formában megy vissza; az első lap highwatermark_id = 0, majd a max_id, végül az utolsó max_id (üres válasz)
    const sales = calls.filter((c) => c.includes('GetDetailedSales') && c.includes('date=2025%2F04%2F28')).map((c) => new URL(c).searchParams.get('highwatermark_id'));
    expect(sales).toEqual(['0', '10', '11']);
    expect((await getSteamState()).highwatermark).toBe('1841518117865');
    expect((await getSteamState()).lastSuccessAt).toBeTruthy();
    const rows = await q<{ net_sales_usd: string; gross_units_returned: number }>(`SELECT net_sales_usd::text, gross_units_returned FROM steam_fin_rows ORDER BY id`);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ net_sales_usd: '15.9800', gross_units_returned: -1 });
    expect((await q1<{ name: string }>(`SELECT name FROM steam_fin_names WHERE kind = 'app' AND ref = '123456'`))?.name).toBe('Frost Arena');
    const v = await steamView();
    expect(v.months).toHaveLength(1);
    expect(v.months[0]).toMatchObject({ appid: '123456', app_name: 'Frost Arena', month: '2025-04', units_sold: 9, net_units: 6, net_usd: '47.9400', days: 2 });
    expect(v.dates).toMatchObject({ done: 2, pending: 0, failed: 0, rows: 3, first: '2025-04-28', last: '2025-04-29' });
  });

  it('második futás a mentett highwatermarkkal; újra megjelenő nap: a régi sorok cserélődnek (nem duplikálódnak)', async () => {
    server.changed['0'] = { dates: ['2025/04/28'], next: '100' };
    server.days['2025/04/28'] = { pages: [{ results: [row(), row({ country_code: 'DE' })], max_id: '5' }] };
    await syncSteamSales();
    server.changed['100'] = { dates: ['2025/04/28'], next: '200' };
    server.days['2025/04/28'] = { pages: [{ results: [row({ net_sales_usd: '20.0000' })], max_id: '6' }] };
    const r = await syncSteamSales();
    expect(r).toMatchObject({ ok: true, datesLoaded: 1, rowsLoaded: 1 });
    expect(calls.filter((c) => c.includes('GetChangedDates')).map((c) => new URL(c).searchParams.get('highwatermark'))).toEqual(['0', '100']);
    const rows = await q<{ net_sales_usd: string }>(`SELECT net_sales_usd::text FROM steam_fin_rows`);
    expect(rows).toEqual([{ net_sales_usd: '20.0000' }]);
    expect((await getSteamState()).highwatermark).toBe('200');
  });

  it('nincs változás: csak egy hívás, semmi nem változik', async () => {
    const r = await syncSteamSales();
    expect(r).toMatchObject({ ok: true, calls: 1, datesQueued: 0 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM steam_fin_dates`))?.n).toBe(0);
  });

  it('egy nap hibája: a többi betöltődik, a hibás vár (5 próbálkozás után sikertelen), újrapróbálható; a hibás nap régi adata megmarad', async () => {
    server.changed['0'] = { dates: ['2025/04/28', '2025/04/29'], next: '7' };
    server.days['2025/04/28'] = { pages: [{ results: [row()], max_id: '1' }] };
    server.failDate = '2025/04/29';
    let r = await syncSteamSales();
    expect(r).toMatchObject({ ok: true, datesLoaded: 1 });
    let d = await q1<{ status: string; attempts: number; last_error: string }>(`SELECT status, attempts, last_error FROM steam_fin_dates WHERE date = '2025-04-29'`);
    expect(d).toMatchObject({ status: 'pending', attempts: 1 });
    expect(d!.last_error).toMatch(/HTTP 500/);
    expect((await getSteamState()).lastSuccessAt).toBeNull();   // nem teljes → nem „sikeres letöltés”
    for (let i = 0; i < 4; i++) r = await syncSteamSales();
    d = await q1(`SELECT status, attempts, last_error FROM steam_fin_dates WHERE date = '2025-04-29'`);
    expect(d).toMatchObject({ status: 'failed', attempts: 5 });
    server.failDate = undefined;
    server.days['2025/04/29'] = { pages: [{ results: [row({ date: '2025/04/29' })], max_id: '3' }] };
    expect(await retryFailedDates(userId)).toBe(1);
    r = await syncSteamSales();
    expect(r).toMatchObject({ ok: true, datesLoaded: 1 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM steam_fin_rows`))?.n).toBe(2);
    expect((await getSteamState()).lastSuccessAt).toBeTruthy();
  });

  it('elfogyó hívás-keret: a nap félbe nem töltődik be, a következő futás folytatja', async () => {
    server.changed['0'] = { dates: ['2025/04/28'], next: '9' };
    server.days['2025/04/28'] = { pages: [{ results: [row()], max_id: '1' }, { results: [row({ country_code: 'DE' })], max_id: '2' }] };
    const r = await syncSteamSales({ maxCalls: 2 });
    expect(r).toMatchObject({ ok: true, datesLoaded: 0 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM steam_fin_rows`))?.n).toBe(0);
    expect((await q1<{ status: string; attempts: number }>(`SELECT status, attempts FROM steam_fin_dates`))).toMatchObject({ status: 'pending', attempts: 0 });
    await syncSteamSales();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM steam_fin_rows`))?.n).toBe(2);
  });

  it('elutasított kulcs: érthető hiba, a highwatermark nem lép, a kulcs sehol nem jelenik meg', async () => {
    process.env.STEAM_FINANCIAL_API_KEY = 'TITKOSKULCS1234567890';
    setSteamFetchForTests(async (url) => { calls.push(url); return { status: 403, json: async () => ({}) }; });
    const r = await syncSteamSales();
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/Financial/);
    expect((await getSteamState()).highwatermark).toBe('0');
    const c = await checkSteamConnection(userId);
    expect(c.ok).toBe(false);
    const dump = JSON.stringify([r, c, await q(`SELECT * FROM steam_fin_runs`), await q(`SELECT * FROM audit_log`), await q(`SELECT * FROM app_settings`), await steamView()]);
    expect(dump).not.toContain('TITKOSKULCS');
  });

  it('hálózati hiba szövegéből a kulcs kitakarva', async () => {
    process.env.STEAM_FINANCIAL_API_KEY = 'TITKOSKULCS1234567890';
    setSteamFetchForTests(async (url) => { throw new Error(`connect failed ${url}`); });
    const r = await syncSteamSales();
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('TITKOSKULCS');
    expect(JSON.stringify(await q(`SELECT error FROM steam_fin_runs`))).not.toMatch(/TITKOSKULCS|key=(?!•)/);
  });

  it('kulcs nélkül: nincs hívás, a worker nem indul', async () => {
    setSteamFetchForTests(null);
    delete process.env.STEAM_FINANCIAL_API_KEY;
    expect(await steamSyncDue()).toBe(false);
    const c = await checkSteamConnection(userId);
    expect(c).toMatchObject({ ok: false });
    expect(c.message).toMatch(/STEAM_FINANCIAL_API_KEY/);
  });
});

describe('ütemezés és ellenőrzés', () => {
  it('első alkalommal esedékes; siker után 23 óráig nem; kézi kérésre igen; hiba után 1 óráig nem', async () => {
    expect(await steamSyncDue()).toBe(true);
    await syncSteamSales();
    expect(await steamSyncDue()).toBe(false);
    expect(await steamSyncDue(new Date(Date.now() + 24 * 3600_000))).toBe(true);
    await requestSteamSync(userId);
    expect(await steamSyncDue()).toBe(true);
    await syncSteamSales();
    expect((await getSteamState()).requestedAt).toBeNull();
    expect(await steamSyncDue()).toBe(false);
    server.status = 403;
    await syncSteamSales();
    expect(await steamSyncDue(new Date(Date.now() + 30 * 60_000))).toBe(false);
    expect(await steamSyncDue(new Date(Date.now() + 24 * 3600_000))).toBe(true);
  });

  it('kapcsolat-ellenőrzés: nem lépteti a highwatermarkot, nem tölt le napot; naplózza', async () => {
    server.changed['0'] = { dates: ['2025/04/28', '2025/04/29'], next: '55' };
    const c = await checkSteamConnection(userId);
    expect(c).toMatchObject({ ok: true });
    expect(c.message).toMatch(/2 napra/);
    expect((await getSteamState()).highwatermark).toBe('0');
    expect(calls.some((u) => u.includes('GetDetailedSales'))).toBe(false);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM steam_fin_dates`))?.n).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'steam_fin_checked'`))?.n).toBe(1);
  });

  it('saját játékhoz kötés a Steam appid alapján (versenytárs nem)', async () => {
    const g = await createGame({ name: 'Frost Arena (saját)', origin: 'kezi' });
    await addLink(g, 'https://store.steampowered.com/app/123456/', { sourceType: 'kezi' });
    server.changed['0'] = { dates: ['2025/04/28'], next: '1' };
    server.days['2025/04/28'] = { pages: [{ results: [row()], max_id: '1' }] };
    await syncSteamSales();
    const v = await steamView();
    expect(v.months[0]).toMatchObject({ game_id: g, game_name: 'Frost Arena (saját)' });
  });
});
