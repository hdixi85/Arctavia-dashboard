import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, listGames, mergeGames } from '@/lib/games';
import { addCompetitor, competitorView, MAX_COMPETITORS, refreshCompetitors, refreshDueCompetitors, searchCandidates, updateCompetitor } from '@/lib/games/competitors';
import { deltaOver, isStale, percentileOf, positivePct, quantile, stats } from '@/lib/games/competitor-util';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 7.1 – Versenytársak: kézi lista, deduplikált bolti adat, Steam pozitív/negatív külön, Meta csillag külön, elavult jelzés. */
let userId = '';
let steamDown = false;
let calls: string[] = [];
const APPS: Record<string, { name: string; reviews: [number, number] }> = {
  '1079800': { name: 'Pistol Whip', reviews: [9400, 600] },
  '620980': { name: 'Beat Saber', reviews: [70000, 2000] },
  '1': { name: 'Small Rival', reviews: [30, 10] },
  '2': { name: 'Mid Rival', reviews: [400, 100] },
};
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  steamDown = false; calls = [];
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    calls.push(u);
    if (steamDown && u.includes('steampowered')) return new Response('', { status: 503 });
    if (u.includes('storesearch')) return new Response(JSON.stringify({ items: [{ id: 1079800, name: 'Pistol Whip' }, { id: 2, name: 'Mid Rival' }] }));
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app && APPS[app]) return new Response(JSON.stringify({ [app]: { success: true, data: { name: APPS[app].name, price_overview: { final_formatted: '$19.99' }, release_date: { date: '1 Jan, 2024' }, genres: [], categories: [{ description: 'VR Only' }] } } }));
    const rv = /appreviews\/(\d+)/.exec(u)?.[1];
    if (rv && APPS[rv]) { const [p, n] = APPS[rv].reviews; return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: p + n, total_positive: p, total_negative: n } })); }
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
});
afterEach(() => { setMarketFetchForTests(null); });
afterAll(closePool);

const steam = (id: string) => `https://store.steampowered.com/app/${id}/`;

describe('számítások', () => {
  it('medián, kvartilis (4-től), percentilis (5-től), pozitív % a darabszámokból', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(stats([10, null, 30, 20])).toEqual({ n: 3, median: 20, q1: null, q3: null });
    expect(stats([1, 2, 3, 4, 5])).toMatchObject({ n: 5, median: 3, q1: 2, q3: 4 });
    expect(stats([])).toEqual({ n: 0, median: null, q1: null, q3: null });
    expect(percentileOf(50, [10, 20, 30])).toBeNull();
    expect(percentileOf(35, [10, 20, 30, 40, 50])).toBe(60);
    expect(positivePct(9400, 600)).toBe(94);
    expect(positivePct(0, 0)).toBeNull();
    expect(positivePct(null, 3)).toBeNull();
  });
  it('változás csak valódi korábbi pillanatképből (nem rekonstruál)', () => {
    const s = [{ day: '2026-11-01', total: 100 }, { day: '2026-12-01', total: 160 }, { day: '2026-12-09', total: 175 }];
    expect(deltaOver(s, 7)).toEqual({ delta: 15, from: '2026-12-01', to: '2026-12-09' });
    expect(deltaOver(s, 30)).toEqual({ delta: 75, from: '2026-11-01', to: '2026-12-09' });
    expect(deltaOver(s, 60)).toBeNull();
    expect(deltaOver([{ day: '2026-12-09', total: 1 }], 7)).toBeNull();
  });
  it('elavult: sikertelen utolsó próbálkozás vagy 48 óránál régebbi adat', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    expect(isStale({ last_ok_at: '2026-12-10T10:00:00Z', last_error: null }, now)).toBe(false);
    expect(isStale({ last_ok_at: '2026-12-10T10:00:00Z', last_error: 'A Steam nem válaszolt.' }, now)).toBe(true);
    expect(isStale({ last_ok_at: new Date('2026-12-07T10:00:00Z'), last_error: null }, now)).toBe(true);
    expect(isStale(null, now)).toBe(true);
  });
});

describe('Versenytársak (7.1)', () => {
  it('felvétel Steam-linkkel: saját adatlap (versenytárs, nem lead), pozitív és negatív darabszám külön, szűrővel és forrással', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const r = await addCompetitor(own, { url: steam('1079800') }, userId);
    expect(r.existed).toBe(false);
    const g = await q1<{ origin: string; stage: string }>(`SELECT origin, stage FROM games WHERE id = $1`, [r.competitorId]);
    expect(g).toEqual({ origin: 'versenytars', stage: 'felderitve' });
    const m = await q1<{ reviews_total: number; positive: number; negative: number; filter: string; source_url: string }>(`SELECT * FROM game_metrics WHERE game_id = $1 AND store = 'steam'`, [r.competitorId]);
    expect(m).toMatchObject({ reviews_total: 10000, positive: 9400, negative: 600 });
    expect(m!.filter).toContain('összes nyelv');
    expect(m!.source_url).toContain('GetAppReviews'); expect(decodeURIComponent(m!.source_url!)).toContain('"appid":1079800');
    // a Játékok listán (leadek) alapból nem jelenik meg, szűrővel igen
    expect((await listGames({})).some((x) => x.id === r.competitorId)).toBe(false);
    expect((await listGames({ origin: 'versenytars' })).some((x) => x.id === r.competitorId)).toBe(true);
    const v = (await competitorView(own))!;
    expect(v.active.map((c) => c.name)).toEqual(['Pistol Whip']);
    expect(v.active[0].steam).toMatchObject({ total: 10000, positive: 9400, negative: 600, pct: 94, stale: false });
    expect(v.active[0].quest).toBeNull();
    expect(v.own.steam).toBeNull();
  });

  it('deduplikált: ugyanaz a versenytárs két saját játékhoz egy adatlap; ismételt felvétel nem duplikál; önmaga nem lehet', async () => {
    const a = await createGame({ name: 'Own A', origin: 'kezi' });
    const b = await createGame({ name: 'Own B', origin: 'kezi' });
    const r1 = await addCompetitor(a, { url: steam('620980') }, userId);
    const r2 = await addCompetitor(b, { url: steam('620980') }, userId);
    expect(r2.competitorId).toBe(r1.competitorId);
    expect(r2.existed).toBe(true);
    await addCompetitor(a, { url: steam('620980') }, userId);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_competitors WHERE game_id = $1`, [a]))!.n).toBe(1);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE name = 'Beat Saber'`))!.n).toBe(1);
    await expect(addCompetitor(r1.competitorId, { url: steam('620980') }, userId)).rejects.toThrow(/saját versenytársa/);
  });

  it('cím alapján csak találatokat ad (választásra), magától nem vesz fel semmit; csak névvel is felvehető', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const c = await searchCandidates('pistol');
    expect(c.map((x) => x.name)).toEqual(['Pistol Whip', 'Mid Rival']);
    expect(c[0].url).toBe(steam('1079800'));
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_competitors`))!.n).toBe(0);
    const r = await addCompetitor(own, { name: 'Indie Unknown VR' }, userId);
    expect(r.note).toMatch(/Bolti link nélkül/);
    const v = (await competitorView(own))!;
    expect(v.active[0]).toMatchObject({ name: 'Indie Unknown VR', steam: null, quest: null, steamUrl: null });
    await expect(addCompetitor(own, {}, userId)).rejects.toThrow(/címét vagy a store-linkjét/);
    await expect(addCompetitor(own, { url: 'javascript:alert(1)' }, userId)).rejects.toThrow(/http/);
  });

  it('archiválás, újraaktiválás, sorrend; az archivált adat megmarad; legfeljebb 15 aktív', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const ids: string[] = [];
    for (const id of ['1', '2', '1079800']) ids.push((await addCompetitor(own, { url: steam(id) }, userId)).competitorId);
    expect((await competitorView(own))!.active.map((c) => c.name)).toEqual(['Small Rival', 'Mid Rival', 'Pistol Whip']);
    await updateCompetitor(own, ids[2], { action: 'fel' }, userId);
    expect((await competitorView(own))!.active.map((c) => c.name)).toEqual(['Small Rival', 'Pistol Whip', 'Mid Rival']);
    await updateCompetitor(own, ids[0], { action: 'fel' }, userId);   // már az első: nem változik
    expect((await competitorView(own))!.active[0].name).toBe('Small Rival');
    await updateCompetitor(own, ids[0], { action: 'archival' }, userId);
    let v = (await competitorView(own))!;
    expect(v.active.map((c) => c.name)).toEqual(['Pistol Whip', 'Mid Rival']);
    expect(v.archived.map((c) => c.name)).toEqual(['Small Rival']);
    expect(v.archived[0].steam?.total).toBe(40);                       // archívum megmarad
    await updateCompetitor(own, ids[0], { action: 'aktival' }, userId);
    v = (await competitorView(own))!;
    expect(v.active.length).toBe(3);
    await updateCompetitor(own, ids[1], { action: 'megjegyzes', note: 'Hasonló árazás' }, userId);
    expect((await competitorView(own))!.active.find((c) => c.id === ids[1])!.note).toBe('Hasonló árazás');
    await expect(updateCompetitor(own, own, { action: 'archival' }, userId)).rejects.toThrow(/Nincs ilyen/);
    // korlát
    for (let i = 0; i < MAX_COMPETITORS - 3; i++) await addCompetitor(own, { name: `Rival ${i}` }, userId);
    await expect(addCompetitor(own, { name: 'Egy túl sok' }, userId)).rejects.toThrow(/Legfeljebb 15/);
  });

  it('összesítés: Steam medián és Meta külön; saját játék percentilise 5 versenytárstól', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    for (const id of ['1', '2', '1079800']) await addCompetitor(own, { url: steam(id) }, userId);
    let v = (await competitorView(own))!;
    expect(v.bench.steamReviews).toMatchObject({ n: 3, median: 500, q1: null });
    expect(v.bench.questRating.n).toBe(0);
    expect(v.bench.ownSteamPercentile).toBeNull();
    // Meta-adat külön skálán (nem keveredik a Steam %-kal)
    const c = await addCompetitor(own, { name: 'Quest Rival' }, userId);
    await q(`INSERT INTO game_metrics (game_id, store, day, rating, rating_count) VALUES ($1, 'quest', current_date, 4.3, 820)`, [c.competitorId]);
    await addCompetitor(own, { url: steam('620980') }, userId);
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', $2, $2, '2', 'kezi') ON CONFLICT DO NOTHING`, [own, steam('2') + 'x']);
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', current_date, 450, 400, 50)`, [own]);
    v = (await competitorView(own))!;
    expect(v.bench.questRating).toMatchObject({ n: 1, median: 4.3 });
    expect(v.bench.steamPct.median).not.toBe(4.3);
    expect(v.bench.steamReviews.n).toBe(4);
    expect(v.own.steam).toMatchObject({ total: 450, pct: 88.9 });
    expect(v.bench.ownSteamPercentile).toBeNull();                      // 4 versenytársnál még nincs percentilis
  });

  it('sikertelen frissítés: az előző pillanatkép marad, elavultként; nem nulla', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const r = await addCompetitor(own, { url: steam('1079800') }, userId);
    await refreshCompetitors(own, userId);   // sikeres: bekerül a lekérési állapot
    let c = (await competitorView(own))!.active[0];
    expect(c.steam).toMatchObject({ total: 10000, stale: false, error: null });
    steamDown = true;
    const res = await refreshCompetitors(own, userId);
    expect(res).toMatchObject({ failed: 1, noStore: 1 });              // a saját játéknak nincs bolti linkje
    c = (await competitorView(own))!.active[0];
    expect(c.steam).toMatchObject({ total: 10000, positive: 9400, stale: true });
    expect(c.steam!.error).toBeTruthy();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_metrics WHERE game_id = $1`, [r.competitorId]))!.n).toBe(1);
  });

  it('változás a korábbi pillanatképekből; napi frissítés 20 óránként egyszer', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const r = await addCompetitor(own, { url: steam('1079800') }, userId);
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', current_date - 8, 9900), ($1, 'steam', current_date - 31, 9000)`, [r.competitorId]);
    const c = (await competitorView(own))!.active[0];
    expect(c.steam!.delta7!.delta).toBe(100);
    expect(c.steam!.delta30!.delta).toBe(1000);
    calls = [];
    expect(await refreshDueCompetitors(8)).toBe(1);                     // csak a bolti linkes játék
    expect(calls.some((u) => u.includes('appreviews/1079800'))).toBe(true);
    expect(await refreshDueCompetitors(8)).toBe(0);                     // 20 órán belül nem kéri újra
  });

  it('összevonásnál a versenytárs-kapcsolat átkerül, önmagára mutató kapcsolat nem marad', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const dup = await createGame({ name: 'Frost Arena (régi)', origin: 'kezi' });
    const r = await addCompetitor(dup, { url: steam('1079800') }, userId);
    await addCompetitor(own, { name: 'Frost Arena (régi)' }, userId);    // a duplikátum a versenytársa (hibásan)
    await mergeGames(own, dup, userId);
    const rows = await q<{ game_id: string; competitor_id: string }>(`SELECT game_id, competitor_id FROM game_competitors`);
    expect(rows).toEqual([{ game_id: own, competitor_id: r.competitorId }]);
  });
});
