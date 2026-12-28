import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { addGameByLink, appIdsFromSearch, mergeStoreItem, scoutQuestAll, scoutSideQuest, scoutSteamVr } from '@/lib/games/scout';
import { listGames, mergeGames } from '@/lib/games';
import { gameCards } from '@/lib/game-cards';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { classifySq, parseSq, parseSqV2, setSideQuestFetchForTests, sqList, SQ_API_V2, SQ_UA, V2_NOTE_COMING, type SqData } from '@/lib/market/sidequest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { CHAT_DIM_KEYS, DIMS, peersFeedback, psBriefsForGames, storeFacts } from '@/lib/publisher-score';
import { scoutPoints, SUB_DEFS } from '@/lib/ps-subs';
import { scoutScreen, SCOUT_PASSED_SQL } from '@/lib/scout-filter';
import { rescoreScoutDue, upgradeOldScoutScores, scoutWindowOpen, decideScout, decisionHistory, devLine, ingestScout, scoutForChat, scoutToScore, verifyProfile } from '@/lib/scout-vr';
import { clearWebVerifyCache, privateIp, safeUrl, setWebVerifyForTests } from '@/lib/web-verify';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Új vizsgált Quest VR-játékok (Dani 2026-12-17): Meta Quest „Coming soon” + SideQuest (minden) a SideQuest adatszolgáltatásából (admin kapcsolja be),
 * Steam csak a hamarosan megjelenők közül és csak ha Questen is megvan; 2D app / eszköz / mod / csak PC-s VR kizárva; egy játék = egy kártya több forráslinkkel;
 * „szerzett / 60” (a hiányzó adat 0); Érdekel / Nem érdekel módosítható, frissítéskor megmarad, levelet nem ír.
 */
let uid = '';
let keyId = '';

type HitIn = { id: string; name: string; meta?: string; steam?: string; native?: boolean; status?: 'COMING_SOON' | 'RELEASED'; hw?: string[]; genres?: string[];
  dev?: string[]; pub?: string[]; trailer?: boolean; desc?: string; questFlag?: boolean };
const hit = (h: HitIn) => {
  const platforms: Record<string, Record<string, unknown>> = {};
  if (h.steam) platforms['1'] = { store_url: `https://store.steampowered.com/app/${h.steam}` };
  if (h.meta) platforms['2'] = { store_url: `https://www.meta.com/experiences/${h.meta}` };
  if (h.native) platforms['-1'] = { store_url: `https://sidequestvr.com/app/${h.id}/x` };
  return {
    apps_id: h.id, name: h.name, platforms, urls: [], release_status: h.status ?? 'COMING_SOON', release_date: '2027-03-01T00:00:00.000Z', is_early_access: false,
    genres: h.genres ?? ['action', 'adventure'], tags: [], developer: h.dev ?? [], publisher: h.pub ?? [],
    resolved_hardware_platforms: (h.hw ?? []).map((d) => ({ display_name: d })), legacy_supports_quest: h.questFlag ?? false,
    trailer_video_url: h.trailer ? `https://cdn.sidequestvr.com/file/${h.id}/dash_h264.mpd` : null, hero_image_url: `https://cdn.sidequestvr.com/file/${h.id}/hero.jpg`,
    short_description: h.desc ?? `${h.name} is a virtual reality game where you play with your own hands in a world full of surprises.`, content_website_url: null, rating: null, rating_count: 0,
  };
};
const QUEST = ['Meta Quest 3', 'Meta Quest 2'];
// Meta-bolti hamarosan megjelenő (Meta + SideQuest-saját duplikátum ugyanattól a fejlesztőtől), Meta + Steam, csak Steam (PC), 2D app, port, megjelent Meta-játék (hatókörön kívül)
const SOON0 = [
  hit({ id: '501', name: 'Orbit Dash', meta: '111000111', hw: QUEST, dev: ['Nova Forge Studio'], pub: ['Nova Forge Studio'], trailer: true }),
  hit({ id: '502', name: 'Blade Rush', meta: '222000222', steam: '9001', hw: [...QUEST, 'Valve Index (family)'], dev: ['Edge Labs'], pub: ['Big Pub'] }),
  hit({ id: '503', name: 'Steam Only Shooter', steam: '9003', hw: ['Valve Index (family)', 'HTC Vive (family)', 'Meta Quest 3'], dev: ['PC Guys'] }),
];
const RELEASED0 = [
  hit({ id: '601', name: 'Orbit Dash', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], dev: ['Nova Forge'], questFlag: true }),
  hit({ id: '602', name: 'Desk Notes', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], genres: ['utilities', 'productivity'], questFlag: true }),
  hit({ id: '603', name: 'Doom Port Q', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], genres: ['gameport', 'retro', 'fps'], questFlag: true }),
  hit({ id: '604', name: 'Old Hit', meta: '333000333', status: 'RELEASED', hw: QUEST, dev: ['Someone'] }),
  hit({ id: '605', name: 'Pico Only Thing', native: true, status: 'RELEASED', hw: ['PICO (family)'], dev: ['Pico Dev'] }),
];
let soon = SOON0;
let released = RELEASED0;
let sqUrls: string[] = [];
let sqAgents: string[] = [];
let sqStatus = 200;
let steamUrls: string[] = [];

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  keyId = (await createIngestKey(uid, 'teszt')).id;
  sqUrls = []; sqAgents = []; sqStatus = 200; steamUrls = [];
  soon = SOON0.map((h) => ({ ...h })); released = RELEASED0.map((h) => ({ ...h }));
  setSideQuestFetchForTests((async (u: string, init?: RequestInit) => {
    sqUrls.push(u);
    sqAgents.push(String((init?.headers as Record<string, string>)?.['User-Agent'] ?? ''));
    if (sqStatus !== 200) return new Response('no', { status: sqStatus });
    const skip = Number(/skip=(\d+)/.exec(u)?.[1] ?? 0);
    const list = u.includes('release_status=COMING_SOON') ? soon : released;
    return new Response(JSON.stringify({ total: list.length, hits: skip === 0 ? list : [] }));
  }) as unknown as typeof fetch, 0);
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    steamUrls.push(u);
    if (u.includes('/search/results/')) {
      if (u.includes('filter=comingsoon') && /start=0\b/.test(u)) return new Response(JSON.stringify({ items: [
        { name: 'Blade Rush', logo: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/9001/capsule_sm_120.jpg' },
        { name: 'PC Only Sim', logo: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/9002/capsule_sm_120.jpg' }] }));
      return new Response(JSON.stringify({ items: [] }));
    }
    if (/appids=9001/.test(u)) return new Response(JSON.stringify({ 9001: { success: true, data: { name: 'Blade Rush', is_free: false, developers: ['Edge Labs'], short_description: 'Slice through neon arenas.',
      header_image: 'https://cdn.example/9001-header.jpg', release_date: { date: 'Coming soon', coming_soon: true }, genres: [{ description: 'Action' }], categories: [{ description: 'VR Only' }] } } }));
    if (/appreviews\/\d+/.test(u)) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 0, total_positive: 0, total_negative: 0 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
  clearWebVerifyCache();
  setWebVerifyForTests((async (u: string) => {
    const pages: Record<string, string> = {
      'https://novaforge.example/about': '<p>Nova Forge Studio is a team of 6 developers based in Oslo, founded in 2019.</p><p>Our previous VR game Snow Drift launched on Quest.</p><p>Snow Drift was published by Big Pub.</p><p>Business: biz@novaforge.example</p>',
    };
    return pages[u] ? new Response(pages[u], { headers: { 'content-type': 'text/html' } }) : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
  }) as unknown as typeof fetch, async (host: string) => (host.startsWith('intranet.') ? ['93.184.216.34', '10.0.0.5'] : ['93.184.216.34']));
}, 30000);
afterEach(async () => { setMarketFetchForTests(null); setSideQuestFetchForTests(null); setWebVerifyForTests(null); await setAiMode('api').catch(() => {}); });
afterAll(closePool);

const enable = (keys: string[]) => q(`UPDATE scout_sources SET active = true, permission_note = 'teszt' WHERE key = ANY($1)`, [keys]);
const gameByName = async (name: string) => q<{ id: string; platforms: string[]; developer: string; publisher: string; scout_decision: string | null; store_check: { key: string; at: string } }>(
  `SELECT id, platforms, developer, publisher, scout_decision, store_check FROM games WHERE name = $1 AND merged_into IS NULL`, [name]);
const linksOf = async (id: string) => (await q<{ kind: string; external_id: string | null }>(`SELECT kind, external_id FROM game_links WHERE game_id = $1 ORDER BY kind, external_id`, [id]))
  .map((l) => `${l.kind}:${l.external_id}`);

type DimIn = { rating: number | null; quote: string; note: string };
const dims = (r: number | null, quote = ''): Record<string, DimIn> => Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: r, quote, note: '' }]));
const P0 = { developerType: 'ismeretlen' as const, developerName: '', typeEvidence: null, website: null, prevGames: [], publishers: [], studioFacts: [], potential: '', contact: null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const item = (gameId: string, basisKey: string, profile: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): any =>
  ({ gameId, basisKey, gameName: 'Orbit Dash', dims: dims(null), profile: { ...P0, ...profile }, ...extra });

describe('SideQuest-adat: értelmezés és szűrés', () => {
  const d = (h: HitIn) => parseSq(hit(h) as never)!;
  it('Meta-bolti hamarosan megjelenő Quest-játék bekerül; a SideQuest-saját mind; a csak PC-s, a 2D app, a mod és a Quest nélküli kimarad', () => {
    const on = { meta: true, native: true };
    expect(classifySq(d({ id: '1', name: 'A', meta: '1234567', hw: QUEST }), on)).toEqual({ kind: 'ok', watch: null });
    expect(classifySq(d({ id: '2', name: 'B', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'] }), on)).toEqual({ kind: 'ok', watch: null });
    // a Steamen jelölt Quest-headset PC-s (Link) játékot jelent – nem Quest-játék
    expect(classifySq(d({ id: '3', name: 'C', steam: '1', hw: ['Valve Index (family)', 'Meta Quest 3'] }), on)).toMatchObject({ kind: 'kizart', reason: 'csak_pc' });
    expect(classifySq(d({ id: '4', name: 'Desk', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], genres: ['utilities', 'productivity'] }), on)).toMatchObject({ kind: 'kizart', reason: 'nem_jatek' });
    expect(classifySq(d({ id: '5', name: 'Doom Port Q', native: true, hw: ['Meta Quest (family)'], genres: ['gameport', 'fps'] }), on)).toMatchObject({ kind: 'kizart', reason: 'mod' });
    expect(classifySq(d({ id: '6', name: 'Pico', native: true, hw: ['PICO (family)'] }), on)).toMatchObject({ kind: 'kizart', reason: 'nincs_quest' });
    // játék-műfajjal az „eszköz” címke nem zár ki (pl. egy építős játék „tools” címkével)
    expect(classifySq(d({ id: '7', name: 'Builder', native: true, hw: ['Meta Quest (family)'], genres: ['tools', 'sandbox'] }), on)).toEqual({ kind: 'ok', watch: null });
    // Meta-boltban már megjelent: hatókörön kívül (csak a hamarosan megjelenők) – nem kerül be, és nem is jelöljük kizártnak
    expect(classifySq(d({ id: '8', name: 'Old', meta: '7654321', status: 'RELEASED', hw: QUEST }), on)).toEqual({ kind: 'kivul' });
    // kikapcsolt forrás: semmi
    expect(classifySq(d({ id: '9', name: 'A', meta: '1234567', hw: QUEST }), { meta: false, native: true })).toEqual({ kind: 'kivul' });
    expect(classifySq(d({ id: '10', name: 'B', native: true, hw: ['Meta Quest (family)'] }), { meta: true, native: false })).toEqual({ kind: 'kivul' });
  });
  it('csak https és a SideQuest saját tárhelye; a leírás sima szöveg', () => {
    const x = parseSq({ ...hit({ id: '11', name: 'X', meta: '1234567', trailer: true }), trailer_video_url: 'http://evil.example/a.mp4', hero_image_url: 'https://evil.example/a.jpg',
      short_description: '', description: '<p>Hello &amp; <b>welcome</b></p><script>alert(1)</script>' } as never)!;
    expect(x.trailer).toBeNull();
    expect(x.image).toBeNull();
    expect(x.description).toBe('Hello & welcome');
    expect(x.metaUrl).toBe('https://www.meta.com/experiences/1234567/');
    expect(parseSq({ apps_id: 'x; drop', name: 'a' } as never)).toBeNull();
  });
});

describe('felderítés: Meta Quest + SideQuest + Steam', () => {
  it('kikapcsolva nem kér le semmit; bekapcsolva: Meta-találat, SideQuest-találat, a duplikátum egy kártya két linkkel, a kizártak külön', async () => {
    const off = await scoutSideQuest();
    expect(off.note).toMatch(/ki van kapcsolva/);
    expect(sqUrls).toHaveLength(0);

    await enable(['sq_meta', 'sq_native']);
    const r = await scoutSideQuest();
    expect(r.blocked).toBe(false);
    // nyíltan megnevezi magát
    expect(sqAgents.every((a) => a === SQ_UA && /ArctaviaDesk/.test(a))).toBe(true);
    expect(sqUrls.some((u) => u.includes('release_status=COMING_SOON'))).toBe(true);
    // Meta-találat
    const blade = await gameByName('Blade Rush');
    expect(blade).toHaveLength(1);
    expect(blade[0].platforms).toEqual(['Quest', 'PC VR']);
    expect(blade[0].publisher).toBe('Big Pub');            // a kiadó külön a fejlesztőtől
    expect(blade[0].developer).toBe('Edge Labs');
    expect(await linksOf(blade[0].id)).toEqual(['quest:222000222', 'steam:9001']);
    // duplikátum: a Meta-tétel és a SideQuest-saját tétel ugyanaz a játék (azonos név + fejlesztő) → egy adatlap, Meta + SideQuest link
    const orbit = await gameByName('Orbit Dash');
    expect(orbit).toHaveLength(1);
    expect(await linksOf(orbit[0].id)).toEqual(['quest:111000111', 'store:sidequest:601']);
    // kizártak: 2D app, port, csak PC-s, Quest nélküli; a már megjelent Meta-játék hatókörön kívül (sem adatlap, sem kizárt)
    const ex = await q<{ name: string; reason: string }>(`SELECT name, reason FROM scout_excluded ORDER BY name`);
    expect(ex).toEqual([{ name: 'Desk Notes', reason: 'nem_jatek' }, { name: 'Doom Port Q', reason: 'mod' }, { name: 'Pico Only Thing', reason: 'nincs_quest' },
      { name: 'Steam Only Shooter', reason: 'csak_pc' }]);
    expect(await gameByName('Desk Notes')).toHaveLength(0);
    expect(await gameByName('Old Hit')).toHaveLength(0);
    expect(await q1(`SELECT 1 FROM scout_excluded WHERE name = 'Old Hit'`)).toBeNull();

    // Steam: csak a hamarosan megjelenők; a Questen is meglévő (Blade Rush) bolti adata bekerül, a többi „nincs Quest-változat”
    const s = await scoutSteamVr();
    expect(steamUrls.filter((u) => u.includes('/search/results/')).every((u) => u.includes('filter=comingsoon') && u.includes('vrsupport=402'))).toBe(true);
    expect(s.excluded).toBe(1);
    expect(await q1(`SELECT 1 FROM games WHERE name = 'PC Only Sim'`)).toBeNull();
    expect((await q1<{ reason: string }>(`SELECT reason FROM scout_excluded WHERE source = 'steam' AND ext_id = '9002'`))!.reason).toBe('nincs_quest');
    const sc = (await gameByName('Blade Rush'))[0].store_check as unknown as { items: { sq?: unknown; steam?: unknown }[] };
    expect(sc.items.some((i) => i.steam) && sc.items.some((i) => i.sq)).toBe(true);

    // a kártyán: egy kártya, két forráslink; videó (SideQuest-trailer) vagy „Nincs nyilvános videó”
    const games = await listGames({ scout: 'nyitott', stage: '' });
    expect(games.map((g) => g.name).sort()).toEqual(['Blade Rush', 'Orbit Dash']);
    const cards = await gameCards(games, true);
    const oc = cards.find((c) => c.name === 'Orbit Dash')!;
    expect(oc.scout!.sources.map((x) => x.label)).toEqual(['Meta Quest', 'SideQuest']);
    expect(oc.scout!.noVideo).toBe(false);
    expect(oc.videos[0]).toMatchObject({ kind: 'store', store: 'sidequest', mp4: 'https://cdn.sidequestvr.com/file/501/dash_h264.mpd' });
    const bc = cards.find((c) => c.name === 'Blade Rush')!;
    expect(bc.scout!.sources.map((x) => x.label)).toEqual(['Meta Quest', 'Steam']);
    expect(bc.scout!.dataCredit).toMatchObject({ label: 'adat: SideQuest' });
    expect(bc.scout!.noVideo).toBe(true);
    expect(bc.scout!.release).toMatch(/^Hamarosan · 2027-03-01/);
    expect(bc.scout!.devLine).toBe('Fejlesztői háttér nem igazolt');   // a chat még nem nézett utána
    // a kép sarkában a Projekt-pont (projektkereső, 100): Meta-bolt 25, már van kiadója (Big Pub ≠ Edge Labs) 0, a többi nincs adat
    expect([bc.score, bc.scoreOf, bc.noImage]).toEqual([25, 100, 'nincs kép']);
    expect(bc.scout!.project.criteria.find((c) => c.key === 'kiado')).toMatchObject({ rating: 0 });
  });

  it('kézi SideQuest-link (névvel a végén) és a felderítés ugyanarra a játékra mutat – nincs duplikátum', async () => {
    const r = await addGameByLink('https://sidequestvr.com/app/601/orbit-dash-sq', 'Orbit Dash SQ', uid);
    await enable(['sq_native']);
    await scoutSideQuest();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE id <> $1 AND norm_name = 'orbit dash'`, [r.id]))!.n).toBe(0);
    const sc = (await q1<{ store_check: { items: { sq?: { appsId: string } }[] } }>(`SELECT store_check FROM games WHERE id = $1`, [r.id]))!.store_check;
    expect(sc.items.map((i) => i.sq?.appsId)).toEqual(['601']);
  });

  it('a Steamen kizárt („nincs Quest-változat”) játék lekerül a Kizárva listáról, amint Questen is előkerül (meglévő adatlap frissítésekor is)', async () => {
    const r = await addGameByLink('https://www.meta.com/experiences/222000222/', 'Blade Rush', uid);
    await q(`UPDATE scout_sources SET active = true WHERE key = 'steam_vr'`);
    await scoutSteamVr();
    expect(await q1(`SELECT 1 FROM scout_excluded WHERE source = 'steam' AND ext_id = '9001'`)).not.toBeNull();
    await enable(['sq_meta']);
    await scoutSideQuest();
    expect((await gameByName('Blade Rush')).map((g) => g.id)).toEqual([r.id]);
    expect(await q1(`SELECT 1 FROM scout_excluded WHERE source = 'steam' AND ext_id = '9001'`)).toBeNull();
    expect(await q1(`SELECT 1 FROM scout_excluded WHERE source = 'steam' AND ext_id = '9002'`)).not.toBeNull();
  });

  it('azonos név, de más fejlesztő → külön adatlap + „lehet, hogy ugyanaz” javaslat (ember dönt)', async () => {
    soon = [hit({ id: '701', name: 'Orbit Dash', meta: '444000444', hw: QUEST, dev: ['Totally Other Team'] })];
    released = [hit({ id: '601', name: 'Orbit Dash', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], dev: ['Nova Forge'], questFlag: true })];
    await enable(['sq_meta', 'sq_native']);
    const r = await scoutSideQuest();
    expect(await gameByName('Orbit Dash')).toHaveLength(2);
    expect(r.merges).toBe(1);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_merge_suggestions WHERE status = 'nyitott'`))!.n).toBe(1);
  });

  it('ha a SideQuest elutasítja (429), mindkét forrás leáll, és kiírja', async () => {
    await enable(['sq_meta', 'sq_native']);
    sqStatus = 429;
    const r = await scoutSideQuest();
    expect(r.blocked).toBe(true);
    expect(r.note).toMatch(/elutasította.*429/);
    const s = await q<{ key: string; active: boolean; blocked: boolean; last_result: string }>(`SELECT key, active, blocked_at IS NOT NULL AS blocked, last_result FROM scout_sources WHERE key IN ('sq_meta','sq_native') ORDER BY key`);
    expect(s.every((x) => !x.active && x.blocked && /elutasította/.test(x.last_result))).toBe(true);
    expect(sqUrls).toHaveLength(1);   // nem próbálkozik tovább
  });

  it('több SideQuest-tétel: a trailer a második tételből is megjelenik, és a chat mindkét forrást látja', async () => {
    soon = [hit({ id: '501', name: 'Orbit Dash', meta: '111000111', hw: QUEST, dev: ['Nova Forge Studio'] })];
    released = [hit({ id: '601', name: 'Orbit Dash', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], dev: ['Nova Forge'], questFlag: true, trailer: true })];
    await enable(['sq_meta', 'sq_native']);
    await scoutSideQuest();
    const [g] = await gameByName('Orbit Dash');
    const card = (await gameCards(await listGames({ scout: 'nyitott', stage: '' }), true)).find((c) => c.id === g.id)!;
    expect(card.videos[0]).toMatchObject({ store: 'sidequest', mp4: 'https://cdn.sidequestvr.com/file/601/dash_h264.mpd' });
    expect(card.scout!.noVideo).toBe(false);
    expect((await scoutForChat()).games.find((x) => x.gameId === g.id)!.context).toMatch(/VR: Meta Quest store \+ SideQuest \(sideload\)/);
  });

  it('a bolti adat változás-ideje csak tartalmi változásnál frissül (az értékelésszám ingadozása nem indít újrapontozást)', () => {
    const base = parseSq(hit({ id: '1', name: 'A', meta: '1234567', hw: QUEST }) as never)!;
    const a = mergeStoreItem(null, { store: 'sidequest', url: base.url, sq: base }, '2026-12-01T00:00:00Z');
    const same = mergeStoreItem(a, { store: 'sidequest', url: base.url, sq: { ...base, ratingCount: 99, fetchedAt: 'x' } as SqData }, '2026-12-02T00:00:00Z');
    expect(same.at).toBe('2026-12-01T00:00:00Z');
    const changed = mergeStoreItem(a, { store: 'sidequest', url: base.url, sq: { ...base, releaseStatus: 'RELEASED', comingSoon: false } }, '2026-12-03T00:00:00Z');
    expect(changed.at).toBe('2026-12-03T00:00:00Z');
    expect(changed.items).toHaveLength(1);
  });
});

describe('pontszám: „szerzett / 60”', () => {
  const full = (r: number | null, skip: string[] = []) => Object.fromEntries(DIMS.map((d) => [d.key, { rating: null, subs: (SUB_DEFS[d.key] ?? []).map((s) => ({ ...s, rating: skip.includes(s.key) ? null : r, source: (r === null ? null : 'store') as 'store' | null, quote: '', note: '' })) }]));
  it('csak a nyilvános adatból szerezhető első-szűrés részpontok (69) számítanak, 60-ra arányosítva; a hiányzó 0; 45-től ajánlott', () => {
    expect(scoutPoints(full(10), DIMS)).toMatchObject({ max: 69, shown: 60, missingShown: 0, recommend: true });
    expect(scoutPoints(full(null), DIMS)).toMatchObject({ max: 69, shown: 0, missingShown: 60, recommend: false });
    // a levelezésből jövő részpontok (válaszidő, előleg, build, ütemterv) és a QA nem számítanak bele
    const onlyMail = full(null);
    for (const d of Object.values(onlyMail) as { subs: { key: string; rating: number | null }[] }[]) for (const s of d.subs) if (['megbizhatosag', 'penzugyi_kockazat', 'build', 'utemterv', 'qa', 'lefele'].includes(s.key)) s.rating = 10;
    expect(scoutPoints(onlyMail, DIMS).shown).toBe(0);
    // határ: 51,75 / 69 → 45 / 60 → ajánlott; 7,5 alatt nem
    expect(scoutPoints(full(7.5), DIMS)).toMatchObject({ shown: 45, recommend: true });
    expect(scoutPoints(full(7.4), DIMS)).toMatchObject({ shown: 44, recommend: false });
  });
  it('fejlesztő-sor: „Egyéni fejlesztő”, „Stúdió · név”, „Fejlesztői háttér nem igazolt”', () => {
    expect(devLine('egyeni', 'Anna')).toBe('Egyéni fejlesztő');
    expect(devLine('studio', 'Nova Forge Studio')).toBe('Stúdió · Nova Forge Studio');
    expect(devLine('ismeretlen', 'X')).toBe('Fejlesztői háttér nem igazolt');
  });
});

describe('forrás-ellenőrzés (web-verify)', () => {
  it('tiltott és belső címeket nem nyit meg', async () => {
    for (const u of ['http://novaforge.example/about', 'https://www.facebook.com/x', 'https://sidequestvr.com/app/1', 'https://www.meta.com/x', 'https://steamdb.info/app/1',
      'https://127.0.0.1/', 'https://user:pw@novaforge.example/', 'https://novaforge.example:8080/', 'https://box.internal/', 'https://printer.local/', 'https://intranet.example/'])
      expect(await safeUrl(u), u).toBeNull();
    expect(await safeUrl('https://novaforge.example/about')).not.toBeNull();
    expect(await safeUrl('https://cdn.facebook.com.example/x')).not.toBeNull();   // csak a valódi tiltott domain és aldomainjei
    expect(await safeUrl('https://m.facebook.com/x')).toBeNull();
    expect(privateIp('192.168.1.10')).toBe(true);
    expect(privateIp('::1')).toBe(true);
    expect(privateIp('93.184.216.34')).toBe(false);
  });

  it('stúdió-adatlap: weboldal, korábbi VR-játék, kiadói kapcsolat, üzleti cím – mind csak szó szerinti idézettel; típus forrás nélkül „nem igazolt”', async () => {
    const src = 'https://novaforge.example/about';
    const p = await verifyProfile({
      ...P0, developerType: 'studio', developerName: 'Nova Forge Studio',
      typeEvidence: { text: 'Stúdió, 6 fős csapat.', url: src, quote: 'Nova Forge Studio is a team of 6 developers' },
      website: { text: 'Osló székhelyű VR-stúdió.', url: src, quote: 'based in Oslo, founded in 2019' },
      prevGames: [{ text: 'Korábbi VR-játék: Snow Drift (Quest).', url: src, quote: 'Our previous VR game Snow Drift launched on Quest' },
        { text: 'Korábbi VR-játék: Kitalált.', url: src, quote: 'Our previous VR game Invented launched' }],
      publishers: [{ text: 'A Snow Driftet a Big Pub adta ki.', url: src, quote: 'Snow Drift was published by Big Pub' },
        { text: 'Tiltott forrás.', url: 'https://www.facebook.com/nova', quote: 'Snow Drift was published by Big Pub' }],
      studioFacts: [{ text: '50 fős stúdió.', url: src, quote: 'a team of 50 developers' }],
      potential: 'Nagy potenciál, 300 000 eladás várható.',
      contact: { email: 'biz@novaforge.example', url: src, quote: 'Business: biz@novaforge.example' },
    }, 'store=Meta Quest; name=Orbit Dash');
    expect(p.developerType).toBe('studio');
    expect(devLine(p.developerType, p.developerName)).toBe('Stúdió · Nova Forge Studio');
    expect(p.website?.text).toBe('Osló székhelyű VR-stúdió.');
    expect(p.prevGames.map((f) => f.text)).toEqual(['Korábbi VR-játék: Snow Drift (Quest).']);
    expect(p.publishers.map((f) => f.url)).toEqual([src]);
    expect(p.studioFacts).toEqual([]);
    expect(p.dropped).toBe(3);
    expect(p.potential).not.toMatch(/300/);
    expect(p.contact).toEqual({ email: 'biz@novaforge.example', url: src });

    const q2 = await verifyProfile({ ...P0, developerType: 'egyeni', developerName: 'Kitalált Kft', typeEvidence: { text: 'x', url: src, quote: 'a solo developer from Oslo' } }, 'store=Steam');
    expect(q2.developerType).toBe('ismeretlen');
    expect(q2.developerName).toBe('');
  });
});

describe('pontozás és döntés', () => {
  async function scouted() {
    await enable(['sq_meta', 'sq_native']);
    await scoutSideQuest();
    return (await gameByName('Orbit Dash'))[0].id;
  }

  it('a chat levelezés nélkül pontoz; a kártyán „szerzett / 60”; a pont nem állít döntést; utána nem kéri újra', async () => {
    const gid = await scouted();
    const forChat = await scoutForChat();
    const g = forChat.games.find((x) => x.gameId === gid)!;
    expect(g.context).toMatch(/Meta Quest store \+ SideQuest/);
    expect(g.context).toMatch(/Publisher on record \(store\): Nova Forge Studio/);
    expect(forChat.scoutStage).toMatchObject({ threshold: 45, minKnownPct: 50 });   // Dani 2026-12-25: a levelekkel közös első szűrés
    expect(JSON.stringify(forChat.howTo)).toMatch(/Levelet ne írj/);
    // Dani 2026-12-25: csak reggel (7:40-es futás) vagy a „Frissítés most” gomb után 15 percig
    expect(await scoutWindowOpen(new Date('2026-12-28T06:40:00Z'))).toBe(true);     // 7:40 Budapest (tél)
    expect(await scoutWindowOpen(new Date('2026-07-06T05:40:00Z'))).toBe(true);     // 7:40 Budapest (nyár)
    expect(await scoutWindowOpen(new Date('2026-12-28T08:40:00Z'))).toBe(false);    // 9:40
    await q(`INSERT INTO app_settings (key, value) VALUES ('scout.manual_window', to_jsonb('2026-12-28T10:00:00Z'::text))`);
    expect(await scoutWindowOpen(new Date('2026-12-28T10:14:00Z'))).toBe(true);
    expect(await scoutWindowOpen(new Date('2026-12-28T10:16:00Z'))).toBe(false);
    await q(`UPDATE app_settings SET value = to_jsonb(now()::text) WHERE key = 'scout.manual_window'`);
    const pend = (await pendingForChat()).scoutGames;
    expect(pend.open).toBe(1);                                                      // videóval: Orbit Dash
    expect(pend.noVideoAside).toBeGreaterThanOrEqual(1);                            // videó nélkül félretéve (Dani 2026-12-28)
    expect(pend.waiting).toBe(pend.open);

    expect((await ingestScout({ games: [item(gid, 'rossz-kulcs')] }, keyId)).results[0]).toMatchObject({ ok: false });
    const r = await ingestScout({ games: [item(gid, g.basisKey, { developerType: 'studio', developerName: 'Nova Forge Studio',
      typeEvidence: { text: 'Stúdió.', url: 'https://novaforge.example/about', quote: 'Nova Forge Studio is a team of 6 developers' }, potential: 'Erős VR-hook.' },
    { dims: { ...dims(null), marketing: { rating: 7, quote: 'is a virtual reality game where you play with your own hands', note: 'kézzel játszható' } } })] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, dropped: 0, profileDropped: 0 });
    expect(r.results[0].scout).toMatch(/^\d+\/60$/);
    const row = await q1<{ thread_id: string | null; scout: { shown: number; of: number } }>(`SELECT thread_id, facts->'scout' AS scout FROM publisher_scores WHERE game_id = $1`, [gid]);
    expect(row!.thread_id).toBeNull();
    expect(row!.scout.of).toBe(60);
    expect((await scoutToScore(10)).some((x) => x.id === gid)).toBe(false);
    // a pont csak ajánlás – döntést nem állít
    expect((await gameByName('Orbit Dash'))[0].scout_decision).toBeNull();

    const card = (await gameCards(await listGames({ scout: 'nyitott', stage: '' }), true)).find((c) => c.id === gid)!;
    expect(card.scout!.points).toMatchObject({ shown: row!.scout.shown, of: 60 });
    // a kép sarkában a Projekt-pont (100; projektkereső): Meta-bolt 25 + saját kiadás 15 + készültség 6 (bolti oldal, dátum nélkül: 4 / 10 – 2026-12-23 óta olvassuk); a Publisher Score „szerzett / 60” a kártyán marad (points)
    expect([card.score, card.scoreOf]).toEqual([46, 100]);
    expect(card.score).toBe(card.scout!.project.total);
    expect(card.scout!.devLine).toBe('Stúdió · Nova Forge Studio');
    expect(card.scout!.publisher).toBe('Nova Forge Studio');
    expect(card.scout!.potentialText).toBe('Erős VR-hook.');
    // a fő listán (aktív folyamatok) nem jelenik meg
    expect((await listGames({ stage: 'aktiv' })).some((x) => x.id === gid)).toBe(false);
  });

  it('a Meta-oldal és a SideQuest bolti adata számít: platform 10 (nem a 7-es plafon), bolti állapot és trailer is pontot ad (2026-12-23)', async () => {
    const gid = await scouted();
    await q(`UPDATE games SET meta_check = $2 WHERE id = $1`, [gid, JSON.stringify({ ok: true, metaId: '111000111', url: 'https://www.meta.com/experiences/111000111/', name: 'Orbit Dash', status: 'nem_kaphato', availability: null,
      price: null, currency: null, devices: ['Quest 3'], category: 'Games', subCategories: ['Action'], publisher: 'Nova Forge Studio', creator: 'Nova Forge Studio', rating: null, ratingCount: null, fetchedAt: '2026-12-22T08:00:00.000Z' })]);
    const g = (await scoutForChat()).games.find((x) => x.gameId === gid)!;
    const r = await ingestScout({ games: [item(gid, g.basisKey, {}, { platforms: { list: ['quest'], quote: 'meta.store.devices=Quest 3' } })] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, peersUsed: 0, peersNeeded: 3 });
    const row = await q1<{ dims: Record<string, { subs: { key: string; rating: number | null; source: string | null; capped?: boolean }[] }> }>(`SELECT dims FROM publisher_scores WHERE game_id = $1`, [gid]);
    const sub = (d: string, k: string) => row!.dims[d].subs.find((x) => x.key === k)!;
    expect(sub('platform', 'platform')).toMatchObject({ rating: 10, source: 'store' });
    expect(sub('platform', 'platform').capped).toBeUndefined();
    expect(sub('keszultseg', 'bolti_allapot').rating).toBe(4);   // dátum nélkül: a SideQuest-dátum sokszor helykitöltő
    expect(sub('marketing', 'anyagok').rating).toBe(8);          // van trailer
  });

  describe('szűrő: ugyanaz az első szűrés, mint a levélben kapott játékoknál (Dani 2026-12-25)', () => {
    const Q = 'is a virtual reality game where you play with your own hands';
    const passed = async (gid: string) => (await q1<{ p: boolean }>(`SELECT ${SCOUT_PASSED_SQL} AS p FROM games g WHERE g.id = $1`, [gid]))!.p;
    const send = async (gid: string, extra: Record<string, unknown> = {}) => {
      const g = (await scoutForChat()).games.find((x) => x.gameId === gid)!;
      return (await ingestScout({ games: [item(gid, g.basisKey, {}, extra)] }, keyId)).results[0];
    };
    const good = { dims: dims(7, Q), subs: { utem: { rating: 7, quote: Q, note: '' }, kozosseg: { rating: 7, quote: Q, note: '' }, penzugyi_kockazat: { rating: 7, quote: Q, note: '' } },
      platforms: { list: ['quest'], quote: Q } };
    const screenOf = async (gid: string) => scoutScreen((await psBriefsForGames([gid])).get(gid));

    it('aki átment, átmegy; akiről kevés az adat, „Még elemzés alatt” – döntést egyik sem kap, és egyik sem tűnik el', async () => {
      const gid = await scouted();
      expect(await passed(gid)).toBe(false);                                                    // pont nélkül nem jön elő
      expect(await screenOf(gid)).toEqual({ state: 'elemzes', text: 'Még elemzés alatt – a pontozásra vár' });
      expect(await send(gid, good)).toMatchObject({ ok: true, dropped: 0, screen: 'atment', screenText: 'Első szűrés: 59 / 79, küszöb 45 – átment' });
      expect(await passed(gid)).toBe(true);
      expect(await screenOf(gid)).toMatchObject({ state: 'atment' });
      await q(`DELETE FROM publisher_scores`);
      expect(await send(gid)).toMatchObject({ ok: true, screen: 'elemzes', screenText: 'Még elemzés alatt – kevés a nyilvános adat' });
      expect(await passed(gid)).toBe(false);
      await q(`DELETE FROM publisher_scores`);
      const low = { ...good, dims: dims(3, Q), subs: Object.fromEntries(Object.entries(good.subs).map(([k, v]) => [k, { ...v, rating: 3 }])) };
      const r = await send(gid, low);
      expect(r.screen).not.toBe('atment');
      expect(await passed(gid)).toBe(false);
      expect((await gameByName('Orbit Dash'))[0].scout_decision).toBeNull();
      expect((await listGames({ scout: 'nyitott', stage: '' })).some((x) => x.id === gid)).toBe(true);
    });

    it('a VR-listáról jött játékra a VR-határ (45) érvényes akkor is, ha a bolti adatból a platform nem derül ki', async () => {
      const gid = await scouted();
      await q(`UPDATE games SET store_check = NULL WHERE id = $1`, [gid]);
      await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) VALUES ($1, 'trailer', 'https://www.youtube.com/watch?v=mintavideo1', 'youtube-mintavideo1', 'kezi')`, [gid]);
      await send(gid);
      expect((await q1<{ s: unknown }>(`SELECT facts->'stage' AS s FROM publisher_scores WHERE game_id = $1`, [gid]))!.s).toMatchObject({ threshold: 45, limit: 'vr' });
    });

    it('a régi szabályú pont nem számít átmentnek; a 6-os verziót az app Claude nélkül újraszámolja, a régebbit nem', async () => {
      const gid = await scouted();
      await send(gid, good);
      const asOld = (v: number) => q(`UPDATE publisher_scores SET rubric_version = $1, rescored_at = NULL`, [v]);
      const due = async () => (await scoutToScore(50)).some((x) => x.id === gid);
      expect(await rescoreScoutDue(10)).toBe(0);                                                // friss pont: nincs mit tenni
      await asOld(5);
      expect(await passed(gid)).toBe(false);
      expect(await screenOf(gid)).toMatchObject({ state: 'elemzes' });
      expect(await rescoreScoutDue(10)).toBe(0);
      expect(await due()).toBe(true);                                                           // a chat pontozza újra
      await asOld(6);
      expect(await rescoreScoutDue(10)).toBe(1);
      expect(await rescoreScoutDue(10)).toBe(0);
      expect(await passed(gid)).toBe(true);
      expect(await due()).toBe(false);                                                          // nem kerül még egyszer a Claude elé
      const rows = await q<{ source: string; rubric_version: number; scout: unknown; b: string }>(`SELECT source, rubric_version, facts->'scout' AS scout, basis_key AS b FROM publisher_scores ORDER BY created_at`);
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ source: 'app', rubric_version: 7, scout: rows[0].scout, b: rows[0].b });
    });

    describe('régi (4-es, 5-ös) pont frissítése Claude nélkül (Dani 2026-12-28)', () => {
      const peers = ['801', '802', '803'].map((id) => ({ store: 'steam', id, name: `Minta VR ${id}`, why: 'hasonló játékmenet' }));
      const cachePeers = async (ids: string[]) => { for (const id of ids) await q(`INSERT INTO ps_store_cache (store, ext_id, data, note, fetched_at) VALUES ('steam', $1, $2, '', now())`,
        [id, JSON.stringify({ store: 'steam', id, name: `Minta VR ${id}`, reviews: 200, positivePct: 85, listUsd: 20, free: false, releaseOn: '2025-05-01', fetchedAt: new Date().toISOString(), ageYears: null, developers: ['Minta Stúdió'], vr: true })]); };
      const old = async (gid: string) => { await send(gid, { ...good, peers }); await q(`DELETE FROM ps_store_cache`); await q(`UPDATE publisher_scores SET rubric_version = 5, rescored_at = NULL`); };
      const n = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores`))!.n;
      const due = async (gid: string) => (await scoutToScore(50)).some((x) => x.id === gid);

      it('ha a hasonló játékok adata megvan, kikerül a sorból; a piac részpont is kitöltődik', async () => {
        const gid = await scouted();
        await old(gid); await cachePeers(['801', '802', '803']);
        expect(await due(gid)).toBe(true);
        expect(await upgradeOldScoutScores()).toEqual({ upgraded: 1, toClaude: 0 });
        const last = (await q1<{ source: string; v: number; used: number; piac: number | null; scout: unknown }>(`SELECT source, rubric_version AS v, jsonb_array_length(facts->'peers'->'used') AS used,
          (dims->'piac'->>'rating')::int AS piac, facts->'scout' AS scout FROM publisher_scores ORDER BY created_at DESC LIMIT 1`))!;
        expect(last).toMatchObject({ source: 'app', v: 7, used: 3 }); expect(last.piac).not.toBeNull(); expect(last.scout).toBeTruthy();
        expect(await due(gid)).toBe(false);
        expect(await passed(gid)).toBe(true);
        expect(await upgradeOldScoutScores()).toEqual({ upgraded: 0, toClaude: 0 });
      });
      it('ha nincs meg a 3 hasonló játék, semmit nem ír felül: a Claude-nál marad, és nem próbálja minden körben újra', async () => {
        const gid = await scouted();
        await old(gid); await cachePeers(['801', '802']);
        expect(await upgradeOldScoutScores()).toEqual({ upgraded: 0, toClaude: 1 });
        expect(await n()).toBe(1); expect(await due(gid)).toBe(true);
        expect(await upgradeOldScoutScores()).toEqual({ upgraded: 0, toClaude: 0 });
      });
      it('változott bolti adat: mehet, ha a Claude idézetei a mostani adatban is benne vannak; ha nem, marad a Claude-nál', async () => {
        const gid = await scouted();
        await old(gid); await cachePeers(['801', '802', '803']);
        await q(`UPDATE games SET store_check = jsonb_set(store_check, '{at}', '"2026-12-25T10:00:00.000Z"') WHERE id = $1`, [gid]);
        expect(await upgradeOldScoutScores()).toMatchObject({ upgraded: 1 });
        expect(await due(gid)).toBe(false);
        await q(`UPDATE publisher_scores SET rubric_version = 5, rescored_at = NULL`);
        await q(`UPDATE games SET store_check = replace(store_check::text, 'with your own hands', 'in short rounds')::jsonb WHERE id = $1`, [gid]);
        await q(`UPDATE games SET store_check = jsonb_set(store_check, '{at}', '"2026-12-26T10:00:00.000Z"') WHERE id = $1`, [gid]);
        expect(await upgradeOldScoutScores()).toMatchObject({ upgraded: 0, toClaude: 1 });
        expect(await due(gid)).toBe(true);
      });
      it('a „Nem érdekel” játékhoz és a részpontok előtti (3-as) ponthoz nem nyúl', async () => {
        const gid = await scouted();
        await old(gid); await cachePeers(['801', '802', '803']);
        await q(`UPDATE publisher_scores SET rubric_version = 3`);
        expect(await upgradeOldScoutScores()).toEqual({ upgraded: 0, toClaude: 0 });
        await q(`UPDATE publisher_scores SET rubric_version = 5`);
        await decideScout(gid, 'nem_erdekel', uid);
        expect(await upgradeOldScoutScores()).toEqual({ upgraded: 0, toClaude: 0 });
      });
    });

    it('beállítás-változás után újraszámol; ha egy weboldalról igazolt adat elveszne, vagy a bolti adat változott, marad a Claude-nál', async () => {
      const gid = await scouted();
      await send(gid, good);
      await q(`INSERT INTO app_settings (key, value) VALUES ('publisher_score.settings', '{"prescreen": 60, "prescreenNonVr": 60, "midpoint": 60, "final": 80}') ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`);
      expect(await rescoreScoutDue(10)).toBe(1);
      expect(await passed(gid)).toBe(false);                                                    // 58,7 pont, a határ most 60
      expect(await screenOf(gid)).toMatchObject({ state: 'elemzes', text: 'Még elemzés alatt – első szűrés: 59 / 79, küszöb 60, még nem érte el' });
      // változott bolti adat: a régi bemenetből nem számolunk
      await q(`UPDATE publisher_scores SET rubric_version = 6, rescored_at = NULL`);
      await q(`UPDATE games SET store_check = jsonb_set(store_check, '{at}', '"2026-12-25T10:00:00.000Z"') WHERE id = $1`, [gid]);
      expect(await rescoreScoutDue(10)).toBe(0);
      expect((await scoutToScore(50)).some((x) => x.id === gid)).toBe(true);
    });

    it('az igazolt idézet a mentett értékelésből is elég (a weboldal szövegét nem mentjük); elveszett részpontnál nincs felülírás', async () => {
      const gid = await scouted();
      const g = (await scoutForChat()).games.find((x) => x.gameId === gid)!;
      const web = 'Nova Forge Studio is a team of 6 developers';
      const d = { ...dims(7, Q), csapat: { rating: 7, quote: web, note: '' } };
      expect((await ingestScout({ games: [{ ...item(gid, g.basisKey, {}, { ...good, dims: d }), sources: ['https://novaforge.example/about'] }] }, keyId)).results[0]).toMatchObject({ ok: true, dropped: 0 });
      await q(`UPDATE publisher_scores SET rubric_version = 6`);
      expect(await rescoreScoutDue(10)).toBe(1);
      const n = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores`))!.n;
      expect(await n()).toBe(2);
      // a mentett bemenetben olyan idézet, amely sehol nincs → a részpont elveszne → az app nem nyúl hozzá
      await q(`UPDATE publisher_scores SET rubric_version = 6, rescored_at = NULL, ai_input = jsonb_set(ai_input, '{dims,csapat,quote}', '"this sentence is nowhere to be found"')`);
      expect(await rescoreScoutDue(10)).toBe(0);
      expect(await n()).toBe(2);
    });
  });

  it('storeFacts: Meta-állapot → SideQuest sorrend; a hiányos (v2) tételből nem állítunk semmit; Quest nélküli tétel nem számít', () => {
    const sq = (h: HitIn) => parseSq(hit(h) as never)!;
    const sc = (...x: SqData[]) => ({ key: 'k', at: '', items: x.map((y) => ({ store: 'x', url: y.url, status: 'ok', sq: y })) }) as never;
    const soonM = sq({ id: '501', name: 'A', meta: '1234567', hw: QUEST, dev: ['Dev'], trailer: true });
    expect(storeFacts(sc(soonM))).toMatchObject({ platforms: ['vr'], storeState: { released: false, comingSoon: true, dated: false }, materials: { trailer: true, screenshot: true }, developers: ['Dev'] });
    const meta = (status: string) => ({ ok: true, metaId: '1', url: '', name: 'A', status, availability: null, fetchedAt: '2026-12-22' }) as never;
    expect(storeFacts(sc(soonM), meta('megjelent')).storeState).toMatchObject({ released: true, comingSoon: false });
    expect(storeFacts(null, meta('egyeb'))).toMatchObject({ platforms: ['vr'], storeState: null, materials: null });
    expect(storeFacts(null, { ok: false, metaId: '1', url: '', reason: 'nincs_oldal', status: 404, fetchedAt: '2026-12-22' }).platforms).toEqual([]);
    const v2 = parseSqV2({ apps_id: 7, name: 'V', supports_quest: true, image_url: 'https://cdn.sidequestvr.com/file/7/a.jpg' })!;
    expect(storeFacts(sc(v2))).toMatchObject({ platforms: ['vr'], storeState: null, materials: { trailer: null, screenshot: true }, developers: null });
    expect(storeFacts(sc(sq({ id: '9', name: 'P', native: true, hw: ['PICO (family)'] })))).toMatchObject({ platforms: [], storeState: null, materials: null });
  });

  it('visszajelzés a chatnek: a kiesett hasonló játékok okkal, amíg nincs meg a 3; ha megvan, csak a darabszám', () => {
    const used = [1, 2, 3].map((id) => ({ name: 'P' + id, store: 'steam', id: String(id) }));
    expect(peersFeedback({ peers: { used: used.slice(0, 2), skipped: [{ name: 'Régi', why: 'túl régi' }], store: 'steam' } } as never)).toEqual({ peersUsed: 2, peersNeeded: 3, peersSkipped: ['Régi: túl régi'] });
    expect(peersFeedback({ peers: { used, skipped: [{ name: 'Régi', why: 'túl régi' }], store: 'steam' } } as never)).toEqual({ peersUsed: 3 });
  });

  it('Érdekel / Nem érdekel: módosítható, szűrhető, a története megmarad, frissítés után is; levelet, levéltervet, feladatot nem hoz létre', async () => {
    const gid = await scouted();
    const before = await q1<{ todos: number; drafts: number; out: number }>(`SELECT (SELECT count(*)::int FROM todos) AS todos, (SELECT count(*)::int FROM drafts) AS drafts,
      (SELECT count(*)::int FROM mail_messages WHERE direction = 'out') AS out`);
    expect(await decideScout(gid, 'erdekel', uid)).toEqual({ ok: true, changed: true });
    expect(await decideScout(gid, 'erdekel', uid)).toEqual({ ok: true, changed: false });   // dupla kattintás: nincs új bejegyzés
    expect((await listGames({ scout: 'erdekel', stage: '' })).map((x) => x.id)).toEqual([gid]);
    expect((await listGames({ scout: 'nyitott', stage: '' })).some((x) => x.id === gid)).toBe(false);
    // az „Érdekel” játék továbbvizsgálható: a chat pontozza / kutatja
    expect((await scoutToScore(10)).some((x) => x.id === gid)).toBe(true);

    // frissítés: új bolti adat (leírás változik) – a döntés megmarad, csak újrapontozásra kerül
    soon = soon.map((h) => (h.apps_id === '501' ? { ...h, short_description: 'Orbit Dash got a brand new trailer and a demo for virtual reality players this winter.' } : h));
    const at0 = (await gameByName('Orbit Dash'))[0].store_check.at;
    await new Promise((r) => setTimeout(r, 5));
    await q(`UPDATE scout_sources SET last_run_at = now() - interval '1 day'`);   // következő nap (SideQuest naponta egyszer – 2026-12-20)
    await scoutQuestAll();
    const after = (await gameByName('Orbit Dash'))[0];
    expect(after.scout_decision).toBe('erdekel');
    expect(after.store_check.at).not.toBe(at0);
    expect(await gameByName('Orbit Dash')).toHaveLength(1);

    await decideScout(gid, 'nem_erdekel', uid);
    expect((await listGames({ scout: 'nem_erdekel', stage: '' })).map((x) => x.id)).toEqual([gid]);
    expect((await scoutToScore(10)).some((x) => x.id === gid)).toBe(false);   // a „Nem érdekel” játékot nem pontozzuk újra
    await q(`UPDATE scout_sources SET last_run_at = now() - interval '1 day'`);   // következő nap (SideQuest naponta egyszer – 2026-12-20)
    await scoutQuestAll();
    expect((await gameByName('Orbit Dash'))[0].scout_decision).toBe('nem_erdekel');
    // a játék állapota (stage) nem változik – a döntés a csapaté
    expect((await q1<{ stage: string }>(`SELECT stage FROM games WHERE id = $1`, [gid]))!.stage).toBe('felderitve');

    await decideScout(gid, null, uid);
    expect((await listGames({ scout: 'nyitott', stage: '' })).some((x) => x.id === gid)).toBe(true);
    const h = (await decisionHistory([gid])).get(gid)!;
    expect(h.map((x) => [x.decision, x.previous])).toEqual([[null, 'nem_erdekel'], ['nem_erdekel', 'erdekel'], ['erdekel', null]]);
    expect(h[0].by).toBeTruthy();

    const now = await q1<{ todos: number; drafts: number; out: number }>(`SELECT (SELECT count(*)::int FROM todos) AS todos, (SELECT count(*)::int FROM drafts) AS drafts,
      (SELECT count(*)::int FROM mail_messages WHERE direction = 'out') AS out`);
    expect(now).toEqual(before);
  });

  it('összevonásnál eltérő döntés: az „Érdekel” marad, a története átkerül', async () => {
    soon = [hit({ id: '701', name: 'Orbit Dash', meta: '444000444', hw: QUEST, dev: ['Totally Other Team'] })];
    released = [hit({ id: '601', name: 'Orbit Dash', native: true, status: 'RELEASED', hw: ['Meta Quest (family)'], dev: ['Nova Forge'], questFlag: true })];
    await enable(['sq_meta', 'sq_native']);
    await scoutSideQuest();
    const [a, b] = await gameByName('Orbit Dash');
    await decideScout(a.id, 'nem_erdekel', uid);
    await decideScout(b.id, 'erdekel', uid);
    await mergeGames(a.id, b.id, uid);
    const kept = await q1<{ scout_decision: string; n: number }>(`SELECT scout_decision, (SELECT count(*)::int FROM game_scout_decisions WHERE game_id = $1) AS n FROM games WHERE id = $1`, [a.id]);
    expect(kept).toEqual({ scout_decision: 'erdekel', n: 3 });
    expect(await linksOf(a.id)).toEqual(['quest:444000444', 'store:sidequest:601']);
  });

  it('levelezésben lévő (pitch) játékra nem lehet itt dönteni; a felderítés nem írja át', async () => {
    const gid = await scouted();
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('demo', 't-1', 'Orbit Dash pitch', $1)`, [gid]);
    await expect(decideScout(gid, 'erdekel', uid)).rejects.toThrow(/nem felderített/);
    expect((await listGames({ scout: 'osszes', stage: '' })).some((x) => x.id === gid)).toBe(false);
    // újabb felderítés: a levelezésben lévő játék bolti adata és fejlesztője nem változik (csak link kerülhet hozzá)
    await q(`UPDATE games SET developer = 'Kézzel írt', store_check = NULL WHERE id = $1`, [gid]);
    soon = soon.map((h) => (h.apps_id === '501' ? { ...h, short_description: 'Changed description so the store data would be different from before.' } : h));
    await scoutQuestAll();
    const g2 = await q1<{ developer: string; store_check: unknown }>(`SELECT developer, store_check FROM games WHERE id = $1`, [gid]);
    expect(g2).toEqual({ developer: 'Kézzel írt', store_check: null });
  });
});

it('Steam-keresés azonosítói a képből', () => {
  expect(appIdsFromSearch({ items: [{ name: 'A', logo: 'https://x/apps/7001/c.jpg' }, { name: 'A', logo: 'https://x/apps/7001/c.jpg' }, { name: 'B', logo: 'https://x/apps/7002/c.jpg' }] }))
    .toEqual([{ id: 7001, name: 'A' }, { id: 7002, name: 'B' }]);
});

describe('SideQuest-tartalék: v3 → dokumentált v2 (Dani 2026-12-17: „b”)', () => {
  // a dokumentált GET /v2/apps válaszának alakja (élő mintából, 2026-12-17)
  const v2 = (id: number, name: string, o: Record<string, unknown> = {}) => ({ apps_id: id, listing_type: 'app', name, summary: `${name} is a VR game you play with your hands in a strange world.`,
    image_url: `https://cdn.sidequestvr.com/file/${id}/icon.png`, video_url: 'https://www.youtube.com/watch?v=x', website: null, supports_quest: true, supports_link: false,
    supports_pico: false, supports_go: false, early_access: false, oculus_url: '', user_name: 'Uploader Account', created: 1797477301405, ...o });
  const V2 = [v2(65739, 'Violet VR', { early_access: true }), v2(65800, 'Pico Thing', { supports_quest: false, supports_pico: true }), v2(65801, 'Some PC Mod', { listing_type: 'pc_mod' })];
  const install = (v3: (u: string) => Response) => {
    sqUrls = [];
    setSideQuestFetchForTests((async (u: string) => {
      sqUrls.push(u);
      if (u.startsWith(SQ_API_V2)) return new Response(JSON.stringify(/skip=0\b/.test(u) ? V2 : []));
      return v3(u);
    }) as unknown as typeof fetch, 0);
  };

  it('parseSqV2: nem talál ki fejlesztőt / dátumot / műfajt; pc_mod kimarad; a Quest a supports_quest szerint', () => {
    const d = parseSqV2(V2[0])!;
    expect(d).toMatchObject({ appsId: '65739', name: 'Violet VR', native: true, quest: true, comingSoon: false, releaseDate: null, earlyAccess: true,
      developers: [], publishers: [], genres: [], trailer: null, image: 'https://cdn.sidequestvr.com/file/65739/icon.png', url: 'https://sidequestvr.com/app/65739' });
    expect(parseSqV2(V2[1])).toMatchObject({ quest: false, hardware: ['Pico'] });
    expect(parseSqV2(V2[2])).toBeNull();
    expect(parseSqV2({ apps_id: 'x', name: 'Bad' })).toBeNull();
    expect(parseSqV2(v2(1, 'Q', { oculus_url: 'https://www.oculus.com/experiences/quest/1234567890/' }))).toMatchObject({ meta: true, metaUrl: 'https://www.meta.com/experiences/1234567890/' });
  });

  it('a v3 eltűnt (404): a hamarosan megjelenők kimaradnak (jelezve), a megjelent SideQuest-játékok a v2-ből jönnek; a v3-at a futásban nem kéri újra', async () => {
    install(() => new Response('gone', { status: 404 }));
    await enable(['sq_meta', 'sq_native']);
    const r = await scoutSideQuest();
    expect(r.blocked).toBe(false);
    expect(r.note).toContain(V2_NOTE_COMING);
    expect(sqUrls.filter((u) => u.includes('/v3/apps'))).toHaveLength(1);
    const v2u = sqUrls.filter((u) => u.startsWith(SQ_API_V2));
    expect(v2u.length).toBeGreaterThanOrEqual(1);
    expect(v2u.every((u) => u.includes('supports_quest=true') && u.includes('listing_type=app') && u.includes('sortOn=created'))).toBe(true);
    expect(await gameByName('Violet VR')).toHaveLength(1);
    expect((await gameByName('Violet VR'))[0].developer ?? '').toBe('');   // a feltöltő fiók neve nem kerül be fejlesztőként
    expect((await q1<{ reason: string }>(`SELECT reason FROM scout_excluded WHERE name = 'Pico Thing'`))!.reason).toBe('nincs_quest');
    expect(await q1(`SELECT 1 FROM games WHERE name = 'Some PC Mod'`)).toBeNull();
    expect((await q1<{ last_result: string }>(`SELECT last_result FROM scout_sources WHERE key = 'sq_native'`))!.last_result).toContain('v2');
    // csak a Meta-forrás bekapcsolva → a v2 nem ad semmit, de nem áll le
    await q(`UPDATE scout_sources SET active = false WHERE key = 'sq_native'`);
    await q(`UPDATE scout_sources SET last_run_at = now() - interval '1 day'`);   // következő nap (SideQuest naponta egyszer – 2026-12-20)
    expect((await scoutSideQuest()).note).toContain(V2_NOTE_COMING);
  });

  it('a v3 más alakú választ ad (nincs „hits”): ugyanúgy a v2-re vált', async () => {
    install(() => new Response(JSON.stringify({ items: [] })));
    const p = await sqList('RELEASED', 0);
    expect(p).toMatchObject({ ok: true, via: 'v2', raw: 3 });
    expect(p.ok && p.items.map((x) => x.name)).toEqual(['Violet VR', 'Pico Thing']);
  });

  it('elutasításnál (403 / 429) NEM vált a v2-re, hanem leáll; átmeneti hibánál (500) sem vált, legközelebb újra próbál', async () => {
    for (const st of [403, 429]) {
      install(() => new Response('no', { status: st }));
      expect(await sqList('RELEASED', 0)).toEqual({ ok: false, blocked: true, status: st });
      expect(sqUrls.some((u) => u.startsWith(SQ_API_V2))).toBe(false);
    }
    install(() => new Response('oops', { status: 500 }));
    expect(await sqList('RELEASED', 0)).toEqual({ ok: false, blocked: false, status: 500 });
    expect(sqUrls.some((u) => u.startsWith(SQ_API_V2))).toBe(false);
    // a v2 is elutasít → leáll, kikapcsol
    setSideQuestFetchForTests((async (u: string) => new Response('x', { status: u.startsWith(SQ_API_V2) ? 403 : 404 })) as unknown as typeof fetch, 0);
    await enable(['sq_native']);
    const r = await scoutSideQuest();
    expect(r.blocked).toBe(true);
    expect((await q1<{ active: boolean }>(`SELECT active FROM scout_sources WHERE key = 'sq_native'`))!.active).toBe(false);
  });

  it('működő v3 mellett a v2-t nem kéri', async () => {
    await enable(['sq_meta', 'sq_native']);
    await scoutSideQuest();
    expect(sqUrls.some((u) => u.startsWith(SQ_API_V2))).toBe(false);
  });
});
