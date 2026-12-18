import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { ownFinance } from '@/lib/own-finance';
import { changePct, commonLastDay, prevMonth, sumIn, windows } from '@/lib/own-finance-util';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Ma oldal – „💰 Saját eladások” (BIZALMAS, csak admin): az utolsó teljes adatnapig 7 / 30 nap az előző 7 / 30 naphoz,
 * kívánságlista a közös utolsó napig, havi CSV a legutóbbi és az előző hónap. Csak adatbázisból, becslés nélkül.
 */
describe('tiszta számítások', () => {
  it('időablak: az utolsó N nap a végnappal együtt, előtte N nap átfedés nélkül', () => {
    expect(windows('2026-03-09', 7)).toEqual({ cur: { from: '2026-03-03', to: '2026-03-09' }, prev: { from: '2026-02-24', to: '2026-03-02' } });
    expect(windows('2026-03-01', 30)).toEqual({ cur: { from: '2026-01-31', to: '2026-03-01' }, prev: { from: '2026-01-01', to: '2026-01-30' } });
  });
  it('összeg: csak az ablakon belüli nap (a határnap is benne van)', () => {
    const rows = [{ day: '2026-03-02', v: 1 }, { day: '2026-03-03', v: 2 }, { day: '2026-03-09', v: 4 }, { day: '2026-03-10', v: 8 }];
    expect(sumIn(rows, { from: '2026-03-03', to: '2026-03-09' }, (r) => r.v)).toBe(6);
  });
  it('változás %: csak pozitív előző értékből; kerekítve', () => {
    expect(changePct(15, 4)).toBe(275);
    expect(changePct(2, 3)).toBe(-33);
    expect(changePct(5, 0)).toBeNull();
    expect(changePct(5, -2)).toBeNull();
  });
  it('közös utolsó nap = a legrégebbi; a 7 napnál többet késő alkalmazás kimarad; előző hónap', () => {
    const a = { id: 'a', last: '2026-03-09' }, b = { id: 'b', last: '2026-03-02' }, c = { id: 'c', last: '2026-03-01' }, d = { id: 'd', last: null };
    expect(commonLastDay([a, b, d])).toEqual({ last: '2026-03-02', used: [a, b], lagging: [] });   // pont 7 nap: még benne
    expect(commonLastDay([a, c, d])).toEqual({ last: '2026-03-09', used: [a], lagging: [c] });     // 8 nap: kimarad
    expect(commonLastDay([d]).last).toBeNull();
    expect(prevMonth('2026-01-01')).toBe('2025-12-01');
    expect(prevMonth('2026-11-01')).toBe('2026-10-01');
  });
});

describe('adatbázis', () => {
  let own = '';
  const fin = async (date: string, appid: number, units: number, usd: number, type: string | null = null, status = 'done') => {
    await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, $2) ON CONFLICT (date) DO UPDATE SET status = $2`, [date, status]);
    await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, line_item_type, net_units_sold, net_sales_usd) VALUES ($1, $2, $3, $4, $5, $6)`,
      [date, `${date}-${appid}-${type}`, appid, type, units, usd]);
  };

  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    own = await createGame({ name: 'Own Rocket VR', origin: 'kezi' });
    await addLink(own, 'https://store.steampowered.com/app/4444/Own_Rocket_VR/', { sourceType: 'kezi' });
    await q(`INSERT INTO steam_fin_names (kind, ref, name) VALUES ('app', '7777', 'Mystery App')`);
  });
  afterAll(async () => { await closePool(); });

  it('üres adatbázis: nincs Steam, kívánságlista, CSV', async () => {
    expect(await ownFinance()).toEqual({ steam: null, wishlist: null, csv: [], monthly: [] });
  });

  it('Steam: 7 / 30 nap az utolsó teljes napig, határnapokkal; mikrotranzakció csak az USD-ben; játékonként', async () => {
    // utolsó sikeres letöltés 2026-03-10 (csendes-óceáni) → teljes adat 2026-03-09-ig
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-03-10 20:00:00+00', '2026-03-10 20:00:00+00', true)`);
    await fin('2026-03-10', 4444, 77, 777);           // a lefedett napon túl → kimarad
    await fin('2026-03-09', 4444, 10, 100);
    await fin('2026-03-05', 4444, 50, 25, 'Microtransaction');
    await fin('2026-03-03', 4444, 5, 50);              // 7 napos ablak első napja
    await fin('2026-03-02', 4444, 4, 40);              // előző 7 nap utolsó napja
    await fin('2026-02-08', 7777, 2, 20);              // 30 napos ablak első napja
    await fin('2026-02-07', 7777, 3, 30);              // előző 30 nap utolsó napja
    await fin('2026-01-09', 4444, 1, 10);              // előző 30 nap első napja
    await fin('2026-01-08', 4444, 99, 999);            // mindkét ablakon kívül
    const f = await ownFinance();
    expect(f.steam!.coverage).toBe('2026-03-09');
    const [p7, p30] = f.steam!.periods;
    expect(p7).toMatchObject({ len: 7, cur: { from: '2026-03-03', to: '2026-03-09', units: 15, usd: 175, microUsd: 25 }, prev: { from: '2026-02-24', to: '2026-03-02', units: 4, usd: 40 }, unitsPct: 275, usdPct: 338 });
    expect(p30).toMatchObject({ len: 30, cur: { units: 21, usd: 235 }, prev: { units: 4, usd: 40 }, unitsPct: 425, usdPct: 488 });
    expect(f.steam!.games).toEqual([
      { appid: '4444', name: 'Own Rocket VR', gameId: own, units: 19, usd: 215, prevUsd: 10, usdPct: 2050 },
      { appid: '7777', name: 'Mystery App', gameId: null, units: 2, usd: 20, prevUsd: 30, usdPct: -33 },
    ]);
  });

  it('Steam: függő nap előtt megáll; letöltés nélkül nincs Steam-rész', async () => {
    await fin('2026-03-01', 4444, 1, 10);
    expect((await ownFinance()).steam).toBeNull();
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-03-10 20:00:00+00', '2026-03-10 20:00:00+00', true)`);
    await fin('2026-03-05', 4444, 1, 10, null, 'pending');
    expect((await ownFinance()).steam!.coverage).toBe('2026-03-04');
  });

  it('kívánságlista: a legrégebbi utolsó napig (egyik alkalmazás se hiányozzon a végéről)', async () => {
    await q(`INSERT INTO steam_wl_apps (appid) VALUES (1), (2)`);
    const wl = (appid: number, date: string, adds: number, deletes = 0, purchases = 0) =>
      q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES ($1, $2, $3, $4, $5, 0)`, [appid, date, adds, deletes, purchases]);
    await wl(1, '2026-03-09', 100);       // a közös utolsó nap után → kimarad
    await wl(1, '2026-03-07', 10, 1, 2);
    await wl(2, '2026-03-07', 0);
    await wl(2, '2026-03-01', 5);         // 7 napos ablak első napja
    await wl(2, '2026-02-28', 3);         // előző 7 nap utolsó napja
    await q(`UPDATE steam_wl_days SET date = '2026-03-06' WHERE appid = 2 AND date = '2026-03-07'`);   // a 2. alkalmazás csak 03-06-ig van meg
    const w = (await ownFinance()).wishlist!;
    expect(w.last).toBe('2026-03-06');
    // 03-06-ig: a 03-07-es sor is kimarad
    expect(w.periods[0]).toMatchObject({ len: 7, cur: { from: '2026-02-28', to: '2026-03-06', adds: 8, deletes: 0, purchases: 0 }, prev: { adds: 0 }, unitsPct: null });
    await q(`UPDATE steam_wl_days SET date = '2026-03-07' WHERE appid = 2 AND date = '2026-03-06'`);
    const w2 = (await ownFinance()).wishlist!;
    expect(w2.last).toBe('2026-03-07');
    expect(w2.periods[0]).toMatchObject({ cur: { from: '2026-03-01', adds: 15, deletes: 1, purchases: 2 }, prev: { adds: 3 }, unitsPct: 400 });
    expect(w2.lagging).toEqual([]);
    // egy régóta nem frissülő alkalmazás nem rántja vissza a blokkot – kimarad (a számokból is), és megnevezzük
    await q(`INSERT INTO steam_wl_apps (appid) VALUES (3)`);
    await q(`INSERT INTO steam_fin_names (kind, ref, name) VALUES ('app', '3', 'Old App')`);
    await wl(3, '2026-02-20', 1000);
    await wl(3, '2026-03-01', 0);   // utolsó napja 03-01: 8 nappal a legfrissebb (03-09) előtt
    const w3 = (await ownFinance()).wishlist!;
    expect(w3.last).toBe('2026-03-07');
    expect(w3.lagging).toEqual([{ appid: '3', name: 'Old App', last: '2026-03-01' }]);
    expect(w3.periods[1]).toMatchObject({ len: 30, cur: { from: '2026-02-06', adds: 18 } });   // a 3. alkalmazás 02-20-i 1000-e nincs benne
  });

  it('havi CSV: platform + pénznem szerint a legutóbbi és az előző hónap; a lecserélt sor és a hiányzó előző hónap nem 0', async () => {
    const other = await createGame({ name: 'Second Game', origin: 'kezi' });
    const m = (platform: string, month: string, currency: string, units: number | null, net: number | null, superseded = false, game = own) =>
      q(`INSERT INTO sales_monthly (game_id, platform, month, currency, units, net, superseded_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [game, platform, month, currency, units, net, superseded ? new Date() : null]);
    await m('meta', '2026-02-01', 'USD', 100, 500);
    await m('meta', '2026-02-01', 'USD', 999, 9999, true);
    await m('meta', '2026-01-01', 'USD', 80, 400);
    await m('meta', '2026-02-01', 'EUR', 10, 20, false, other);   // másik játék, más pénznem → külön sor
    await m('steam', '2025-12-01', 'USD', 7, null);
    await m('steam', '2025-10-01', 'USD', 9, 90);
    const c = (await ownFinance()).csv;
    expect(c).toEqual([
      { platform: 'meta', currency: 'EUR', month: '2026-02-01', units: 10, net: 20, prev: null, unitsPct: null, netPct: null },
      { platform: 'meta', currency: 'USD', month: '2026-02-01', units: 100, net: 500, prev: { month: '2026-01-01', units: 80, net: 400 }, unitsPct: 25, netPct: 25 },
      { platform: 'steam', currency: 'USD', month: '2025-12-01', units: 7, net: null, prev: null, unitsPct: null, netPct: null },
    ]);
  });

  // Dani 2026-12-18: „Meta és Steam is külön és egyben is”
  it('havi összesítő: Steam (letöltés, különben fájl) + Meta (fájl) + együtt; közös összeg csak azonos pénznemnél; folyamatban lévő hónap', async () => {
    const m = (platform: string, month: string, currency: string | null, units: number | null, net: number | null) =>
      q(`INSERT INTO sales_monthly (game_id, platform, month, currency, units, net) VALUES ($1, $2, $3, $4, $5, $6)`, [own, platform, month, currency, units, net]);
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-03-10 20:00:00+00', '2026-03-10 20:00:00+00', true)`);
    await fin('2026-03-09', 4444, 10, 100);
    await fin('2026-03-10', 4444, 77, 777);            // a lefedett napon túl → kimarad
    await fin('2026-02-15', 4444, 5, 50);
    await fin('2026-02-16', 4444, 3, 30, 'Microtransaction');
    await m('steam', '2026-02-01', 'USD', 999, 9999);   // ebben a hónapban van letöltés → a fájl nem számít (nincs dupla)
    await m('meta', '2026-03-01', 'USD', 4, 40);
    await m('meta', '2026-02-01', 'EUR', 2, 20);
    await m('steam', '2026-01-01', 'USD', 6, 60);       // letöltés nincs → a fájl
    const mo = (await ownFinance()).monthly;
    expect(mo.map((r) => r.month)).toEqual(['2026-03', '2026-02', '2026-01']);
    expect(mo[0]).toMatchObject({ partialTo: '2026-03-09', steam: { units: 10, net: 100, currency: 'USD', source: 'api' }, meta: [{ units: 4, net: 40, currency: 'USD' }],
      total: { units: 14, net: 140, currency: 'USD' }, totalNote: null });
    expect(mo[1]).toMatchObject({ partialTo: null, steam: { units: 5, net: 80, source: 'api' }, meta: [{ currency: 'EUR' }], total: null });
    expect(mo[1].totalNote).toMatch(/pénznem/);
    expect(mo[2]).toMatchObject({ steam: { units: 6, net: 60, source: 'csv' }, meta: [], total: null, totalNote: null });
  });
});
