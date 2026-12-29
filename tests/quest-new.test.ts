import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { migrate } from '../scripts/migrate';
import { addGameByLink, dayOf, scoutSideQuest } from '@/lib/games/scout';
import { NEW_PAGES, scoutQuestNew } from '@/lib/games/scout-quest-new';
import { scoutAll } from '@/lib/games/release-watch';
import { scoutWhere } from '@/lib/games';
import { parseVrdbNew, setMarketFetchForTests, setMarketGapForTests } from '@/lib/market/sources';
import { setSideQuestFetchForTests } from '@/lib/market/sidequest';
import { checkStudioSizes } from '@/lib/studio-size';

/**
 * Második Quest-forrás (Dani 2026-12-29: egy friss, videós Quest-játék „hogyhogy nem került fel a listámra?”): a SideQuest listájából hiányzott.
 * A nevek és azonosítók kitaláltak.
 */
const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
type G = { id: string; name: string; ago: number; ratings?: number; video?: boolean; dev?: string; cat?: string };
/** Ugyanolyan alakú beágyazott adat, mint a valódi oldalon: idézőjel nélküli kulcsok, .5 alakú szám, kapcsos zárójel a névben. */
const page = (gs: G[]) => `<html><script>start({data:[{type:"data",data:{slug:"new-releases",appListWire:{t:${gs.length},a:[${gs.map((g) =>
  `{i:"${g.id}",n:${JSON.stringify(g.name)},g:["Action","Survival"],rt:[${g.ratings ? 4.4 : '.0'},${g.ratings ?? 0},2],rd:${Date.parse(`${day(g.ago)}T00:00:00Z`)},rds:"x",d:"${g.dev ?? 'Kitalált Stúdió'}",x:void 0,ih:"https://static2.vrdb.app/images/a.webp"${g.video === false ? '' : `,tr:"https://static2.vrdb.app/videos/v${g.id}.mp4"`},c:"${g.cat ?? 'Games'}",fl:16}`).join(',')}]},z:1}}]})</script></html>`;
const gamePage = (id: string, o: { name: string; dev: string; date?: string }) => `<html><head><link rel="canonical" href="https://vrdb.app/game/x-y/${id}"/><script type="application/ld+json">${JSON.stringify({ '@type': 'VideoGame', name: o.name, genre: ['Action', 'Survival'], author: { name: o.dev } })}</script></head>
  <body><div>Release Date</div><div>${o.date ?? ''}</div><video poster="https://static2.vrdb.app/images/p.webp"><source src="https://static2.vrdb.app/videos/abc-1.mp4"></video><script>x={internet_connection:"no",description:"# Bemutató ![{\\"type\\":\\"video\\"}](https://static2.vrdb.app/videos/q.mp4) Barlangi túlélőjáték."}</script></body></html>`;
let calls: string[] = [];
const serve = (pages: Record<number, G[]>, games: Record<string, string> = {}, status = 200) => setMarketFetchForTests((async (u: string) => {
  calls.push(String(u));
  if (String(u).includes('/new-releases')) { const n = Number(/page=(\d+)/.exec(String(u))?.[1] ?? 1); return new Response(status === 200 ? page(pages[n] ?? []) : 'no', { status }); }
  const id = /\/game\/x\/(\d+)/.exec(String(u))?.[1];
  return id && games[id] ? new Response(games[id]) : new Response('nincs', { status: 404 });
}) as unknown as typeof fetch);
const game = (name: string) => q1<{ id: string; developer: string; trailer: { mp4: string } | null; release_watch: string | null; release_watch_on: string | null; origin: string; store_check: { items: { quest?: { ratingCount: number; description?: string | null } }[] } | null }>(
  `SELECT id, developer, trailer, release_watch, release_watch_on::text, origin, store_check FROM games WHERE name = $1`, [name]);
const src = () => q1<{ active: boolean; cursor: number; last_result: string; blocked_at: Date | null; permission_note: string }>(`SELECT active, cursor, last_result, blocked_at, permission_note FROM scout_sources WHERE key = 'quest_new'`);
const again = () => q(`UPDATE scout_sources SET last_run_at = now() - interval '2 days' WHERE key = 'quest_new'`);

beforeEach(async () => { await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public'); await migrate(); setMarketGapForTests(0); calls = []; });
afterEach(() => { setMarketFetchForTests(null); setSideQuestFetchForTests(null); });
afterAll(async () => { setMarketGapForTests(400); await closePool(); });

describe('vrdb.app „New Releases” lista', () => {
  it('a beágyazott lista kiolvasása; más alakú oldalnál null, idegen tárhelyű videó nem kell', () => {
    const r = parseVrdbNew(page([{ id: '900000000000001', name: 'Kő "és" {Bot}: 1.5', ago: 2, ratings: 121 }]))!;
    expect(r).toEqual([expect.objectContaining({ metaId: '900000000000001', name: 'Kő "és" {Bot}: 1.5', developer: 'Kitalált Stúdió', releaseOn: day(2), ratingCount: 121, rating: 4.4, category: 'Games', trailer: 'https://static2.vrdb.app/videos/v900000000000001.mp4' })]);
    expect(parseVrdbNew('<html>új felület</html>')).toBeNull();
    expect(parseVrdbNew(page([{ id: '900000000000001', name: 'A', ago: 2 }]).replace('static2.vrdb.app/videos', 'evil.example/videos'))![0].trailer).toBeNull();
    expect(dayOf('December 28, 2026')).toBe('2026-12-28');
    expect(dayOf('Coming Soon')).toBeNull();
  });

  it('a SideQuestből hiányzó friss játék bekerül videóval, fejlesztővel, leírással, és a Keresőben látszik; app, mod és régi nem', async () => {
    expect(await src()).toMatchObject({ active: true });
    expect((await src())!.permission_note).toContain('szóban');
    serve({ 1: [{ id: '900000000000001', name: 'Barlangi Tábor', ago: 1, ratings: 121 }, { id: '900000000000002', name: 'Fali Naptár', ago: 1, cat: 'Apps' }, { id: '900000000000003', name: 'Majom Csata MODDED', ago: 3 }],
      2: [{ id: '900000000000004', name: 'Régi Kaland', ago: 200 }] }, { '900000000000001': gamePage('900000000000001', { name: 'Barlangi Tábor', dev: 'Kitalált Stúdió' }) });
    const r = (await scoutQuestNew())!;
    expect(r).toMatchObject({ added: 1, excluded: 1, blocked: false });
    const g = (await game('Barlangi Tábor'))!;
    expect(g).toMatchObject({ developer: 'Kitalált Stúdió', release_watch: 'megjelent', release_watch_on: day(1), origin: 'scout', trailer: { mp4: 'https://static2.vrdb.app/videos/v900000000000001.mp4' } });
    expect(g.store_check!.items[0].quest).toMatchObject({ ratingCount: 121, description: 'Bemutató Barlangi túlélőjáték.' });
    expect(await q(`SELECT 1 FROM games g WHERE g.id = $1 AND ${scoutWhere('elemzes')}`, [g.id])).toHaveLength(1);
    expect(await q(`SELECT name FROM games`)).toHaveLength(1);
    expect(await q1(`SELECT source, reason FROM scout_excluded`)).toEqual({ source: 'quest', reason: 'mod' });
    // aznap még egyszer nem kérdez; másnap ugyanaz a játék nem duplikálódik
    const n = calls.length;
    expect((await scoutQuestNew())!.note).toContain('ma már lefutott');
    expect(calls).toHaveLength(n);
    await again();
    expect(await scoutQuestNew()).toMatchObject({ added: 0 });
    expect(await q(`SELECT 1 FROM games`)).toHaveLength(1);
  });

  it('napi keret: elöl a videós, sok értékelésű; a többi másnap; videó később → pótolva', async () => {
    const list: G[] = [{ id: '900000000000011', name: 'Néma', ago: 1, ratings: 900, video: false }, { id: '900000000000012', name: 'Kicsi', ago: 1, ratings: 1 }, { id: '900000000000013', name: 'Nagy', ago: 50, ratings: 300 }];
    serve({ 1: list });
    expect(await scoutQuestNew({ adds: 2 })).toMatchObject({ added: 2 });
    expect((await q<{ name: string }>(`SELECT name FROM games ORDER BY name`)).map((x) => x.name)).toEqual(['Kicsi', 'Nagy']);
    expect((await src())!.last_result).toContain('még 1 játék vár');
    await again();
    expect(await scoutQuestNew()).toMatchObject({ added: 1 });
    expect((await game('Néma'))!.trailer).toBeNull();
    await again();
    serve({ 1: [{ ...list[0], video: true }] });
    await scoutQuestNew();
    expect((await game('Néma'))!.trailer?.mp4).toContain('v900000000000011');
  });

  it('a 90 napot lapozva járja végig, a helyet megjegyzi', async () => {
    const pages: Record<number, G[]> = {};
    for (let p = 1; p <= 30; p++) pages[p] = [{ id: String(900000000001000 + p), name: `Játék ${p}`, ago: p * 4, ratings: 0 }];   // a 23. oldalon már 92 napos
    serve(pages);
    await scoutQuestNew({ adds: 100 });
    expect((await src())!.cursor).toBe(NEW_PAGES + 11);
    await again(); await scoutQuestNew({ adds: 100 });
    expect((await src())!.cursor).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games`))!.n).toBe(22);
  });

  it('ismert játéknál csak a hiányzót pótolja; levelezésben lévőhöz és a döntéshez nem nyúl', async () => {
    const a = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, scout_decision) VALUES ('Ismert', 'ismert', '{"Quest"}', 'vr', 'scout', 'felderitve', 'nem_erdekel') RETURNING id`))!.id;
    const b = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin) VALUES ('Pitch', 'pitch', '{"Quest"}', 'vr', 'pitch') RETURNING id`))!.id;
    for (const [id, m] of [[a, '900000000000021'], [b, '900000000000022']]) await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'quest', $2, $2, $3, 'scout')`, [id, `https://www.meta.com/experiences/${m}/`, m]);
    serve({ 1: [{ id: '900000000000021', name: 'Ismert', ago: 2 }, { id: '900000000000022', name: 'Pitch', ago: 2 }] });
    expect(await scoutQuestNew()).toMatchObject({ added: 0, updated: 1 });
    expect(await q1(`SELECT developer, scout_decision, trailer IS NOT NULL AS v FROM games WHERE id = $1`, [a])).toEqual({ developer: 'Kitalált Stúdió', scout_decision: 'nem_erdekel', v: true });
    expect(await q1(`SELECT developer, trailer IS NOT NULL AS v FROM games WHERE id = $1`, [b])).toEqual({ developer: '', v: false });
  });

  it('elutasításnál leáll és kikapcsol; más alakú oldalnál szól, de bekapcsolva marad; kikapcsolva nem kérdez', async () => {
    serve({}, {}, 429);
    expect(await scoutQuestNew()).toMatchObject({ blocked: true });
    expect(calls).toHaveLength(1);
    expect(await src()).toMatchObject({ active: false });
    expect(await scoutQuestNew()).toBeNull();
    expect(calls).toHaveLength(1);
    await q(`UPDATE scout_sources SET active = true, blocked_at = NULL, last_run_at = NULL WHERE key = 'quest_new'`);
    setMarketFetchForTests((async () => new Response('<html>új felület</html>')) as unknown as typeof fetch);
    expect((await scoutQuestNew())!.note).toContain('más alakú');
    expect(await src()).toMatchObject({ active: true });
  });

  it('„Átnézés most”: rövid futás, a napi teljes futást nem váltja ki', async () => {
    serve({ 1: [{ id: '900000000000031', name: 'Gyors', ago: 1 }] });
    const r = await scoutAll({ details: 1, adds: 5, quick: true });
    expect(r.questNew).toMatchObject({ added: 1 });
    expect(await q1(`SELECT last_run_at FROM scout_sources WHERE key = 'quest_new'`)).toEqual({ last_run_at: null });
  });
});

describe('kézi felvétel Meta-linkkel', () => {
  it('név nélkül is megy: név, fejlesztő, videó, leírás a boltból; a stúdióméret elindul', async () => {
    serve({}, { '900000000000041': gamePage('900000000000041', { name: 'Kézi Barlang', dev: 'Másik Stúdió', date: 'December 1, 2026' }) });
    const r = await addGameByLink('https://www.meta.com/experiences/900000000000041/', '', null);
    const g = (await game('Kézi Barlang'))!;
    expect(g).toMatchObject({ id: r.id, developer: 'Másik Stúdió', origin: 'kezi', trailer: { mp4: 'https://static2.vrdb.app/videos/abc-1.mp4' } });
    expect(await q(`SELECT 1 FROM games g WHERE g.id = $1 AND ${scoutWhere('elemzes')}`, [g.id])).toHaveLength(1);
    await checkStudioSizes(1);
    expect(calls.some((u) => u.includes('/studios?q='))).toBe(true);   // a fejlesztő neve megvan, ezért rákeres a stúdióra
  });
  it('a beírt fejlesztő elsőbbséget kap; ha a bolti másolat nem érhető el, név kell', async () => {
    serve({}, { '900000000000042': gamePage('900000000000042', { name: 'Bolti Név', dev: 'Bolti Stúdió' }) });
    await addGameByLink('https://www.meta.com/experiences/900000000000042/', 'Saját Név', null, 'kezi', { developer: 'Beírt Stúdió' });
    expect((await game('Saját Név'))!.developer).toBe('Beírt Stúdió');
    await expect(addGameByLink('https://www.meta.com/experiences/900000000000043/', '', null)).rejects.toThrow(/nevét/);
    await addGameByLink('https://www.meta.com/experiences/900000000000043/', 'Csak Név', null);
    expect(await game('Csak Név')).toMatchObject({ developer: '' });
    // régebben fejlesztő nélkül felvett játék: a napi futás pótolja
    serve({}, { '900000000000043': gamePage('900000000000043', { name: 'Csak Név', dev: 'Pótolt Stúdió' }) });
    await scoutQuestNew();
    expect((await game('Csak Név'))!.developer).toBe('Pótolt Stúdió');
  });
});

describe('SideQuest: a lista végéig', () => {
  it('a „hamarosan” lista 10 oldal után is folytatódik, a megjelentek a teljes 90 napig', async () => {
    const seen: string[] = [];
    setSideQuestFetchForTests((async (u: string) => {
      const skip = Number(/skip=(\d+)/.exec(u)?.[1] ?? 0), soon = u.includes('COMING_SOON');
      seen.push(`${soon ? 'S' : 'R'}${skip}`);
      const n = soon ? (skip < 1000 ? 100 : 81) : skip < 2500 ? 100 : 0;
      return new Response(JSON.stringify({ total: 1, hits: Array.from({ length: n }, (_, i) => ({ apps_id: String(1 + skip + i + (soon ? 0 : 50000)), name: `Régi ${skip} ${i}`, platforms: {}, urls: [], release_status: soon ? 'COMING_SOON' : 'RELEASED',
        release_date: soon ? null : `${day(Math.floor(skip / 25))}T00:00:00.000Z`, genres: [], tags: [] })) }));
    }) as unknown as typeof fetch, 0);
    await q(`UPDATE scout_sources SET active = true WHERE key IN ('sq_meta', 'quest_released')`);
    await scoutSideQuest(40);
    expect(seen).toContain('S1000');
    expect(seen).toContain('R2200');   // 88 napos oldal
    expect(seen.filter((x) => x.startsWith('S'))).toHaveLength(11);
  });
});
