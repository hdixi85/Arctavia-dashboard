import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { MAX_REVIEW_PAGES, recountDue, recountReviews, releaseOverview, releaseSnapshotsDue, releaseView } from '@/lib/release-tracking';
import { addDays, countAtOffsets, cumulativeAt, medianIf, nearestSnap, openWindows, unitsPerReview, verdictOf } from '@/lib/release-util';
import { budapestDay } from '@/lib/time';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Megjelenés utáni mérés (V1.8 7. és 15.): +7 / +30 / +90 / +365. nap. Csak valódi adat (pillanatkép a tűréshatáron belül, vagy a Steam
 * értékelés-listájából visszaszámolva); az eladás és az előrejelzés BIZALMAS – csak admin kapja meg.
 */
const today = () => budapestDay(new Date());
const sec = (day: string, hour = 12) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`) / 1000;

describe('tiszta számítások', () => {
  it('visszaszámolás: a nap végéig (UTC) létrehozott értékelések; a még el nem ért pont kimarad', () => {
    const rel = '2026-01-01';
    const reviews = [
      { createdSec: sec('2026-01-02'), up: true }, { createdSec: sec('2026-01-08', 23), up: false },   // +7. nap vége előtt (01-08 23:00)
      { createdSec: sec('2026-01-09', 0), up: true },                                                    // +7 után
      { createdSec: sec('2026-03-30'), up: true },                                                       // +90 előtt
      { createdSec: sec('2026-06-01'), up: true },
    ];
    const r = countAtOffsets(reviews, rel, '2026-07-01');
    expect(r.map((x) => [x.offset, x.total, x.positive, x.negative])).toEqual([[7, 2, 1, 1], [30, 3, 2, 1], [90, 4, 3, 1]]);   // +365 még nincs
    expect(r[0].day).toBe('2026-01-08');
    // a cél napja maga még nem zárult le → nem számoljuk
    expect(countAtOffsets(reviews, rel, '2026-01-08').length).toBe(0);
    expect(countAtOffsets(reviews, rel, '2026-01-09').length).toBe(1);
  });

  it('pillanatkép-ablak: csak a tűréshatáron belül (±1 / ±3 / ±7 / ±14 nap)', () => {
    expect(openWindows('2026-12-01', '2026-12-08')).toEqual([7]);
    expect(openWindows('2026-12-01', '2026-12-10')).toEqual([]);
    expect(openWindows('2026-12-01', '2026-12-28')).toEqual([30]);
    expect(openWindows('2026-12-01', '2027-01-04')).toEqual([]);
    expect(openWindows('2026-01-01', '2027-01-15')).toEqual([365]);
    expect(openWindows('2026-01-01', '2027-01-16')).toEqual([]);
  });

  it('becslés vs. tény, medián kis mintánál nincs, arány csak elég értékelésnél, halmozott összeg', () => {
    const e = { pesszimista: 100, alap: 200, optimista: 300 };
    expect([verdictOf(e, 99), verdictOf(e, 100), verdictOf(e, 300), verdictOf(e, 301)]).toEqual(['alatta', 'savon_belul', 'savon_belul', 'felette']);
    expect(medianIf([5, 1], 3)).toEqual({ n: 2, median: null });
    expect(medianIf([5, 1, 9, null], 3)).toEqual({ n: 3, median: 5 });
    expect(medianIf([1, 2, 3, 4], 3).median).toBe(2.5);
    expect(unitsPerReview(1000, 49, 50)).toBeNull();
    expect(unitsPerReview(1000, 50, 50)).toBe(20);
    expect(cumulativeAt([{ day: '2026-01-01', units: 5, netUsd: 10.111 }, { day: '2026-01-03', units: 2, netUsd: 1 }], '2026-01-02')).toEqual({ units: 5, netUsd: 10.11 });
    const snaps = [{ day: '2026-01-05', v: 1 }, { day: '2026-01-09', v: 2 }];
    expect(nearestSnap(snaps, '2026-01-08', 1, () => true)?.v).toBe(2);
    expect(nearestSnap(snaps, '2026-01-07', 1, () => true)).toBeNull();
  });
});

describe('adatbázis', () => {
  let rel = '';
  let own = '', pitched = '', lonely = '';
  let steamPages: { items: { timestamp_created: number; voted_up: boolean }[]; cursor: string; total?: number }[] = [];
  let steamFail = false;
  let steamCalls: string[] = [];

  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    rel = addDays(today(), -400);    // mind a 4 mérési pont lezárult
    own = await createGame({ name: 'Own Rocket VR', origin: 'kezi' });
    await addLink(own, 'https://store.steampowered.com/app/4444/Own_Rocket_VR/', { sourceType: 'kezi' });
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [own, rel]);
    pitched = await createGame({ name: 'Pitched Blade', origin: 'pitch' });
    await addLink(pitched, 'https://store.steampowered.com/app/5555/Pitched_Blade/', { sourceType: 'email' });
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [pitched, rel]);
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id) VALUES ('demo', 'th-pb', 'Pitch: Pitched Blade', now(), $1)`, [pitched]);
    // bolti link van, de se levelezés, se projekt, se pont, se saját eladás → nem figyelt
    lonely = await createGame({ name: 'Lonely Store Game', origin: 'kezi' });
    await addLink(lonely, 'https://store.steampowered.com/app/6666/Lonely/', { sourceType: 'kezi' });
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [lonely, rel]);
    // saját Steam-eladás: a megjelenés napján 100, a +20. napon 50, a +200. napon 30 darab
    for (const [d, units, net] of [[rel, 100, 900], [addDays(rel, 20), 50, 450], [addDays(rel, 200), 30, 270]] as const) {
      await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'done') ON CONFLICT DO NOTHING`, [d]);
      await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, gross_units_sold, net_units_sold, net_sales_usd) VALUES ($1, $2, 4444, $3, $3, $4)`, [d, 'k' + d, units, net]);
    }
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', now(), now(), true)`);
    steamPages = []; steamFail = false; steamCalls = [];
    setMarketGapForTests(0);
    setMarketFetchForTests((async (u: string) => {
      steamCalls.push(u);
      if (u.includes('/appreviews/')) {
        if (steamFail) return new Response('nope', { status: 502 });
        const cur = decodeURIComponent(/cursor=([^&]+)/.exec(u)?.[1] ?? '*');
        const i = cur === '*' ? 0 : Number(cur.replace('c', ''));
        const p = steamPages[i] ?? { items: [], cursor: cur };
        return new Response(JSON.stringify({ success: 1, cursor: p.cursor, ...(i === 0 ? { query_summary: { total_reviews: p.total ?? 0 } } : {}), reviews: p.items }));
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch);
  }, 30000);
  afterEach(() => { setMarketFetchForTests(null); setMarketGapForTests(400); });
  afterAll(async () => { await closePool(); });

  it('figyelt játék: saját eladással vagy levelezéssel igen, magában álló bolti játék nem; versenytárs sem', async () => {
    expect(await releaseView(own, true)).not.toBeNull();
    expect(await releaseView(pitched, true)).not.toBeNull();
    expect(await releaseView(lonely, true)).toBeNull();
    const rival = await createGame({ name: 'Rival Game', origin: 'versenytars' });
    await addLink(rival, 'https://store.steampowered.com/app/7777/Rival/', { sourceType: 'kezi' });
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('demo', 'th-r', 'x', $1)`, [rival]);
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [rival, rel]);
    expect(await releaseView(rival, true)).toBeNull();
  });

  it('eladás halmozva a mérési napig – csak adminnak; másnak a mező sincs meg', async () => {
    const a = (await releaseView(own, true))!;
    expect(a.points.map((p) => p.sales?.units ?? null)).toEqual([100, 150, 150, 180]);
    expect(a.points[3].sales?.netUsd).toBe(1620);
    expect(a.admin?.salesNote).toBeNull();
    const nonAdmin = (await releaseView(own, false))!;
    expect(nonAdmin.admin).toBeUndefined();
    expect(nonAdmin.points.every((p) => !('sales' in p) && !('ratio' in p))).toBe(true);
    // Dani 2026-12-19 (B): hogy a játék a miénk, nem-adminnak bizalmas
    expect(a.own).toBe(true);
    expect(nonAdmin.own).toBe(false);
    // nem saját (tárgyalt) játéknál nincs eladás-mező adminnak sem
    const p = (await releaseView(pitched, true))!;
    expect(p.points.every((x) => x.sales === undefined)).toBe(true);
  });

  it('eladás csak ha a Steam-letöltés lefedi a napot (függő nap előtte → nem)', async () => {
    await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'pending')`, [addDays(rel, 60)]);
    const a = (await releaseView(own, true))!;
    expect(a.points.map((p) => p.sales === null)).toEqual([false, false, true, true]);
    // sikeres letöltés nélkül semmi
    await q(`DELETE FROM steam_fin_dates WHERE status = 'pending'`);
    await q(`UPDATE steam_fin_runs SET ok = false`);
    const b = (await releaseView(own, true))!;
    expect(b.points.every((p) => p.sales === null)).toBe(true);
    expect(b.admin?.salesNote).toMatch(/nem futott le sikeresen/);
  });

  it('értékelésszám: a pillanatkép elsőbbséget kap, a visszaszámolt a hiányzó pontra kerül; arány csak ≥50 értékelésnél', async () => {
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', $2, 60, 54, 6)`, [own, addDays(rel, 31)]);   // +30 ±3-on belül
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', $2, 999, 900, 99)`, [own, addDays(rel, 95)]);  // +90 ±7-en belül
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', $2, 5)`, [own, addDays(rel, 10)]);                                   // +7-nek túl messze (±1)
    steamPages = [{ total: 3, cursor: 'c1', items: [
      { timestamp_created: sec(addDays(rel, 2)), voted_up: true }, { timestamp_created: sec(addDays(rel, 5)), voted_up: false }, { timestamp_created: sec(addDays(rel, 300)), voted_up: true }] }];
    const r = await recountReviews(own);
    expect(r.status).toBe('kesz');
    const a = (await releaseView(own, true))!;
    expect(a.points.map((p) => [p.steam?.total ?? null, p.steam?.source ?? null])).toEqual([[2, 'visszaszamolt'], [60, 'pillanatkep'], [999, 'pillanatkep'], [3, 'visszaszamolt']]);
    expect(a.points[1].steam?.pct).toBe(90);
    expect(a.points.map((p) => p.ratio)).toEqual([null, 2.5, 0.2, null]);    // 150/60, 150/999 (≥50); 2 és 3 értékelés: kevés
    expect(a.history?.counted).toBe(3);
  });

  it('visszaszámolás: lapozás cursorral; túl sok értékelés → nem lapoz; Steam-hiba → a régi eredmény megmarad', async () => {
    let k = 0; const i50 = () => k++ % 2 === 0;
    steamPages = [
      { total: 150, cursor: 'c1', items: Array.from({ length: 100 }, (_, i) => ({ timestamp_created: sec(addDays(rel, 100)) - i, voted_up: true })) },
      { cursor: 'c2', items: Array.from({ length: 50 }, () => ({ timestamp_created: sec(addDays(rel, 3)), voted_up: i50() })) },
      { cursor: 'c2', items: [] },
    ];
    expect((await recountReviews(own)).status).toBe('kesz');
    const h = (await q1<{ milestones: { offset: number; total: number; positive: number }[]; counted: number }>(`SELECT milestones, counted FROM release_review_history WHERE game_id = $1`, [own]))!;
    expect(h.counted).toBe(150);
    expect(h.milestones.map((m) => [m.offset, m.total, m.positive])).toEqual([[7, 50, 25], [30, 50, 25], [90, 50, 25], [365, 150, 125]]);
    // Steam-hiba: a mentett mérföldkövek maradnak, az állapot „hiba”
    steamFail = true;
    expect((await recountReviews(own)).status).toBe('hiba');
    const h2 = (await q1<{ status: string; milestones: unknown[] }>(`SELECT status, milestones FROM release_review_history WHERE game_id = $1`, [own]))!;
    expect(h2.status).toBe('hiba');
    expect(h2.milestones.length).toBe(4);
    // hibás állapotból a pont nem jelenik meg visszaszámoltként (csak „kesz” számít)
    expect((await releaseView(own, true))!.points.every((p) => p.steam === null)).toBe(true);
    // túl sok értékelés: egyetlen kérés, nem lapoz tovább
    steamFail = false; steamCalls = [];
    steamPages = [{ total: MAX_REVIEW_PAGES * 100 + 1, cursor: 'c1', items: [] }];
    expect((await recountReviews(own)).status).toBe('tul_sok');
    expect(steamCalls.length).toBe(1);
    // nem saját játéknál nem számolunk vissza (a Steamet sem hívjuk)
    steamCalls = [];
    expect((await recountReviews(pitched)).status).toBe('nem_kell');
    expect(steamCalls.length).toBe(0);
  });

  it('megjelenési nap nélkül: saját játéknál az első eladás napja; tárgyaltnál nincs mérés', async () => {
    await q(`UPDATE games SET release_on = NULL WHERE id = ANY($1)`, [[own, pitched]]);
    const a = (await releaseView(own, true))!;
    expect(a.releaseOn).toBe(rel);
    expect(a.releaseFrom).toBe('elso_eladas');
    expect(await releaseView(pitched, true)).toBeNull();
  });

  it('előrejelzés vs. tény: csak a megjelenés ELŐTT készült pont számít; a +365. napi tényhez mérjük', async () => {
    const est = { units: { pesszimista: 100, alap: 160, optimista: 200 }, basis: 'darab' };
    await q(`INSERT INTO publisher_scores (game_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at)
      VALUES ($1, 'a', '{}', 50, 70, 60, 'atment', $2, $3::date - 10), ($1, 'b', '{}', 90, 90, 60, 'atment', '{}', $3::date + 5)`, [own, JSON.stringify({ own: { estimate: est } }), rel]);
    const a = (await releaseView(own, true))!;
    expect(a.admin?.prediction?.score).toBe(60);           // a megjelenés előtti (50–70 → 60), nem a későbbi 90
    expect(a.admin?.prediction?.verdict).toBe('savon_belul');   // 180 db a +365. napon, sáv 100–200
    expect((await releaseView(own, false))!.admin).toBeUndefined();
    // tárgyalt játék: van pont, de eladási adat nincs → nincs ítélet, magyarázat van
    const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = 'th-pb'`))!;
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at) VALUES ($1, 'c', '{}', 20, 30, 50, 'nem_ment_at', $2, $3::date - 3)`,
      [t.id, JSON.stringify({ own: { estimate: est } }), rel]);
    const p = (await releaseView(pitched, true))!;
    expect(p.admin?.prediction?.verdict).toBeNull();
    expect(p.admin?.prediction?.verdictNote).toMatch(/saját játékainkról/);
  });

  it('áttekintés: legújabb elöl; az összesítő 3 játék alatt nem ír számot; nem adminnak nincs összesítő', async () => {
    const v = await releaseOverview(true);
    expect(v.rows.map((r) => r.name).sort()).toEqual(['Own Rocket VR', 'Pitched Blade']);
    expect(v.summary?.every((s) => s.median90 === null)).toBe(true);
    const nv = await releaseOverview(false);
    expect(nv.summary).toBeNull();
    expect(nv.rows.every((r) => r.admin === undefined)).toBe(true);
  });

  it('worker: visszaszámolás csak saját játéknál, 20 órán belül nem ismétli; pillanatkép csak a mérési ablakban', async () => {
    steamPages = [{ total: 1, cursor: 'c1', items: [{ timestamp_created: sec(addDays(rel, 1)), voted_up: true }] }];
    expect(await recountDue(5)).toBe(1);
    expect(await recountDue(5)).toBe(0);
    // ablakban lévő tárgyalt játék (ma = +7. nap) → bolti lekérés; ablakon kívüli → nincs
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [pitched, addDays(today(), -7)]);
    steamCalls = [];
    expect(await releaseSnapshotsDue(6)).toBe(1);
    expect(steamCalls.some((u) => u.includes('appdetails?appids=5555'))).toBe(true);
    expect(await releaseSnapshotsDue(6)).toBe(0);       // 20 órán belül újra nem
  });
});
