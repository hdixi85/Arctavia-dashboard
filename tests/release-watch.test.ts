import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, addLink, listGames } from '@/lib/games';
import { gameCards } from '@/lib/game-cards';
import { checkPublishers, companiesOf, scoutAll, watchSteamReleased } from '@/lib/games/release-watch';
import { scoutSideQuest } from '@/lib/games/scout';
import { classifySq, parseSq, setSideQuestFetchForTests } from '@/lib/market/sidequest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { daysSince, publisherLine, publisherVerdict, steamEarlyAccess, watchKindOf, type PubStats } from '@/lib/release-watch-util';
import { verifyProfile } from '@/lib/scout-vr';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Megjelent VR- és Early Access-játékok figyelése + kiadó-ellenőrzés (Dani 2026-12-20: „nagyon kicsi” = legfeljebb 3 Steam-játék; „nagyon friss” = az első játéka
 * legfeljebb 90 napos; Steamen vagy Questen, vagy mindkettőn). Levelet nem ír, senkit nem keres meg.
 */
const TODAY = new Date('2026-12-20T10:00:00Z');
const ago = (d: number) => new Date(TODAY.getTime() - d * 86_400_000).toISOString().slice(0, 10);
const steamDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

describe('tiszta függvények', () => {
  it('watchKindOf: 90 napon belül megjelent → megjelent; régebbi Early Access → early_access; hamarosan / régi → null', () => {
    expect(watchKindOf({ comingSoon: false, releaseOn: ago(10), earlyAccess: false }, TODAY)).toBe('megjelent');
    expect(watchKindOf({ comingSoon: false, releaseOn: ago(90), earlyAccess: false }, TODAY)).toBe('megjelent');
    expect(watchKindOf({ comingSoon: false, releaseOn: ago(91), earlyAccess: false }, TODAY)).toBeNull();
    expect(watchKindOf({ comingSoon: false, releaseOn: ago(300), earlyAccess: true }, TODAY)).toBe('early_access');
    expect(watchKindOf({ comingSoon: false, releaseOn: null, earlyAccess: true }, TODAY)).toBe('early_access');
    expect(watchKindOf({ comingSoon: false, releaseOn: ago(5), earlyAccess: true }, TODAY)).toBe('megjelent');
    expect(watchKindOf({ comingSoon: true, releaseOn: null, earlyAccess: true }, TODAY)).toBeNull();
    expect(watchKindOf({ comingSoon: false, releaseOn: '2027-03-01', earlyAccess: false }, TODAY)).toBeNull();   // jövőbeli (helykitöltő) dátum
  });
  it('daysSince: érvénytelen / jövőbeli dátum → null', () => {
    expect(daysSince('2026-12-10', TODAY)).toBe(10);
    expect(daysSince('2027-01-01', TODAY)).toBeNull();
    expect(daysSince('nem dátum', TODAY)).toBeNull();
  });
  it('steamEarlyAccess: a műfajok között (azonosító 70 vagy „Early Access”)', () => {
    expect(steamEarlyAccess([{ id: '70', description: 'Early Access' }])).toBe(true);
    expect(steamEarlyAccess([{ description: 'Early Access' }])).toBe(true);
    expect(steamEarlyAccess([{ id: '1', description: 'Action' }])).toBe(false);
    expect(steamEarlyAccess(undefined)).toBe(false);
  });
  const st = (o: Partial<PubStats>): PubStats => ({ steamCount: 2, capped: false, firstRelease: ago(400), firstComplete: true, sourceUrl: 'https://store.steampowered.com/search/x', ...o });
  it('publisherVerdict: nincs kiadó / saját kiadás → valószínűleg nincs valódi kiadója', () => {
    expect(publisherVerdict([], ['Dev'], null, TODAY)).toMatchObject({ flags: ['nincs_megadva'], likelyNone: true, status: 'ok' });
    expect(publisherVerdict(['Nova Forge Ltd'], ['Nova Forge Studio'], null, TODAY)).toMatchObject({ flags: ['sajat'], likelyNone: true });
    expect(publisherVerdict(['Big Pub'], ['Nova Forge'], null, TODAY)).toMatchObject({ flags: [], likelyNone: false, status: 'ismeretlen' });
  });
  it('publisherVerdict: ≤ 3 Steam-játék → kicsi; 4 vagy „legalább 50” → nem; 0 találat → ismeretlen (nem kicsi)', () => {
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 3 }), TODAY)).toMatchObject({ flags: ['kicsi'], likelyNone: true });
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 4 }), TODAY)).toMatchObject({ flags: [], likelyNone: false, status: 'ok' });
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 50, capped: true }), TODAY).flags).toEqual([]);
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 0 }), TODAY)).toMatchObject({ flags: [], likelyNone: false, status: 'ismeretlen' });
  });
  it('publisherVerdict: az első játék ≤ 90 napos → friss (csak ha minden játékát megnéztük)', () => {
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 8, firstRelease: ago(90) }), TODAY).flags).toEqual(['friss']);
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 8, firstRelease: ago(91) }), TODAY).flags).toEqual([]);
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 8, firstRelease: ago(30), firstComplete: false }), TODAY).flags).toEqual([]);
    expect(publisherVerdict(['Pub'], ['Dev'], st({ steamCount: 2, firstRelease: ago(30) }), TODAY).flags).toEqual(['kicsi', 'friss']);
  });
  it('publisherLine: figyelmeztető szöveg forrásmegjelöléssel', () => {
    const l = publisherLine(publisherVerdict(['Tiny Pub'], ['Dev'], st({ steamCount: 2, firstRelease: ago(30) }), TODAY))!;
    expect(l.warn).toBe(true);
    expect(l.text).toContain('Valószínűleg nincs valódi kiadója: nagyon kicsi kiadó · nagyon friss kiadó');
    expect(l.text).toContain('2 Steam-játék a Steam kiadó-keresője szerint');
    expect(publisherLine(null)).toBeNull();
  });
  it('classifySq: a Meta Quest megjelent / Early Access csak a quest_released forrással; a SideQuest-saját nem tartozik ide', () => {
    const base = { apps_id: '9', name: 'X', platforms: { '2': { store_url: 'https://www.meta.com/experiences/123456789/' } }, urls: [], release_status: 'RELEASED', genres: ['action'], tags: [],
      developer: ['D'], publisher: ['P'], resolved_hardware_platforms: [{ display_name: 'Meta Quest 3' }] };
    const recent = parseSq({ ...base, release_date: `${ago(10)}T00:00:00.000Z`, is_early_access: false })!;
    const oldEa = parseSq({ ...base, release_date: `${ago(400)}T00:00:00.000Z`, is_early_access: true })!;
    const old = parseSq({ ...base, release_date: `${ago(400)}T00:00:00.000Z`, is_early_access: false })!;
    const off = { meta: true, native: false };
    expect(classifySq(recent, off, TODAY)).toEqual({ kind: 'kivul' });
    expect(classifySq(recent, { ...off, released: true }, TODAY)).toEqual({ kind: 'ok', watch: 'megjelent' });
    expect(classifySq(oldEa, { ...off, released: true }, TODAY)).toEqual({ kind: 'ok', watch: 'early_access' });
    expect(classifySq(old, { ...off, released: true }, TODAY)).toEqual({ kind: 'kivul' });
    const native = parseSq({ ...base, platforms: { '-1': { store_url: 'https://sidequestvr.com/app/9/x' } }, legacy_supports_quest: true, release_date: `${ago(5)}T00:00:00.000Z` })!;
    expect(classifySq(native, { meta: false, native: false, released: true }, TODAY)).toEqual({ kind: 'kivul' });
  });
});

// ---------------------------------------------------------------------------------------------
// Adatbázissal: Steam-figyelés, kiadó-ellenőrzés, szűrők, kártya
// ---------------------------------------------------------------------------------------------
type App = { name: string; date: string | null; soon?: boolean; ea?: boolean; dev?: string[]; pub?: string[] };
let apps: Record<number, App> = {};
let recentList: number[] = [];
let eaList: number[] = [];
let pubLists: Record<string, number[]> = {};
let steamUrls: string[] = [];
let searchStatus = 200;
const logo = (id: number) => ({ name: apps[id]?.name ?? `App ${id}`, logo: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/capsule_sm_120.jpg` });

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  steamUrls = []; searchStatus = 200;
  apps = {
    7001: { name: 'Neon Climb', date: ago(5), dev: ['Solo Dev'], pub: ['Tiny Pub'] },
    7002: { name: 'Old Shooter', date: ago(400), dev: ['A'], pub: ['B'] },
    7003: { name: 'Soon Thing', date: null, soon: true },
    7004: { name: 'Forever Beta', date: ago(300), ea: true, dev: ['Beta Works'], pub: ['Beta Works'] },
    7005: { name: 'Pitched Game', date: ago(3), dev: ['Mail Dev'], pub: ['Mail Pub'] },
    // a Tiny Pub másik játéka (a kiadó-ellenőrzéshez)
    7101: { name: 'Tiny Other', date: ago(40) },
    7201: { name: 'Big One', date: ago(2000) },
  };
  recentList = [7001, 7002, 7003]; eaList = [7004];
  pubLists = { 'Tiny Pub': [7001, 7101], 'Real Pub': [7201, 7202, 7203, 7204, 7205] };
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    steamUrls.push(u);
    if (u.includes('/search/results/')) {
      if (searchStatus !== 200) return new Response('no', { status: searchStatus });
      const start = Number(/start=(\d+)/.exec(u)?.[1] ?? 0);
      const pub = /publisher=([^&]+)/.exec(u);
      if (pub) return new Response(JSON.stringify({ items: (pubLists[decodeURIComponent(pub[1])] ?? []).map(logo) }));
      const list = u.includes('tags=493') ? eaList : recentList;
      return new Response(JSON.stringify({ items: start === 0 ? list.map(logo) : [] }));
    }
    const m = /appids=(\d+)/.exec(u);
    if (m) {
      const a = apps[Number(m[1])];
      if (!a) return new Response(JSON.stringify({ [m[1]]: { success: false } }));
      const rd = { date: a.soon ? 'Coming soon' : a.date ? steamDate(a.date) : 'TBA', coming_soon: !!a.soon };
      if (u.includes('filters=release_date')) return new Response(JSON.stringify({ [m[1]]: { success: true, data: { release_date: rd } } }));
      return new Response(JSON.stringify({ [m[1]]: { success: true, data: { name: a.name, is_free: false, developers: a.dev ?? [], publishers: a.pub ?? [], short_description: `${a.name} in VR.`,
        release_date: rd, genres: [{ id: '1', description: 'Action' }, ...(a.ea ? [{ id: '70', description: 'Early Access' }] : [])], categories: [{ description: 'VR Only' }] } } }));
    }
    if (/appreviews\/\d+/.test(u)) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 12, total_positive: 10, total_negative: 2 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
}, 30000);
afterEach(() => { setMarketFetchForTests(null); setSideQuestFetchForTests(null); setWebVerifyForTests(null); });
afterAll(closePool);

const enable = (keys: string[]) => q(`UPDATE scout_sources SET active = true, permission_note = 'teszt' WHERE key = ANY($1)`, [keys]);
const game = (name: string) => q1<{ id: string; platforms: string[]; release_watch: string | null; release_watch_on: string | null; release_watch_ea: boolean; publisher: string; origin: string;
  publisher_check: { flags: string[]; likelyNone: boolean; status: string } | null }>(
  `SELECT id, platforms, release_watch, release_watch_on::text, release_watch_ea, publisher, origin, publisher_check FROM games WHERE name = $1 AND merged_into IS NULL`, [name]);
const details = () => steamUrls.filter((u) => u.includes('/api/appdetails') && !u.includes('filters=')).length;

describe('Steam: megjelent / Early Access figyelés', () => {
  it('kikapcsolva semmit nem kér le', async () => {
    const r = await watchSteamReleased({ today: TODAY });
    expect(r.note).toContain('ki van kapcsolva');
    expect(steamUrls).toHaveLength(0);
  });

  it('90 napon belül megjelent és Early Access játék bekerül (Quest-változat nélkül is); régi / hamarosan nem; levelezésben lévőt nem ír át', async () => {
    const pitched = await createGame({ name: 'Pitched Game', origin: 'pitch', platforms: ['PC VR'], vr: true });
    await addLink(pitched, 'https://store.steampowered.com/app/7005/', { sourceType: 'email' });
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('gmail', 't-rw-1', 'Pitch', $1)`, [pitched]);
    recentList = [7001, 7005, 7002, 7003];
    await enable(['steam_released']);
    const r = await watchSteamReleased({ today: TODAY });
    expect(r.added).toBe(2);
    const a = (await game('Neon Climb'))!;
    expect(a).toMatchObject({ platforms: ['PC VR'], release_watch: 'megjelent', release_watch_on: ago(5), release_watch_ea: false, publisher: 'Tiny Pub', origin: 'scout' });
    const d = (await game('Forever Beta'))!;
    expect(d).toMatchObject({ release_watch: 'early_access', release_watch_ea: true });
    expect(await game('Old Shooter')).toBeNull();
    expect(await game('Soon Thing')).toBeNull();
    const seen = await q<{ ext_id: string; verdict: string }>(`SELECT ext_id, verdict FROM release_watch_seen ORDER BY ext_id`);
    expect(seen).toEqual([{ ext_id: '7002', verdict: 'regi' }, { ext_id: '7003', verdict: 'hamarosan' }]);
    // a levelezésben lévő játékot nem érinti
    expect((await game('Pitched Game'))!.release_watch).toBeNull();
    expect(steamUrls.some((u) => /appids=7005/.test(u))).toBe(false);
    const ev = await q1<{ text: string }>(`SELECT text FROM game_events WHERE game_id = $1 AND kind = 'felderites'`, [a.id]);
    expect(ev!.text).toContain('Felderítve: Steam – Megjelent (90 napon belül)');
    const src = await q1<{ last_result: string }>(`SELECT last_result FROM scout_sources WHERE key = 'steam_released'`);
    expect(src!.last_result).toContain('2 új adatlap');
  });

  it('másodszor a már megnézett (régi / hamarosan) tételt és a ma frissítettet nem kéri le újra', async () => {
    await enable(['steam_released']);
    await watchSteamReleased({ today: TODAY });
    const first = details();
    steamUrls = [];
    await watchSteamReleased({ today: TODAY });
    expect(details()).toBe(0);
    expect(first).toBeGreaterThan(0);
  });

  it('napi keret: új adatlapból legfeljebb `adds`', async () => {
    await enable(['steam_released']);
    const r = await watchSteamReleased({ today: TODAY, adds: 1 });
    expect(r.added).toBe(1);
    expect(r.note).toContain('keret');
  });

  it('elutasító válasz (429) → a forrás leáll, LETILTVA', async () => {
    await enable(['steam_released']);
    searchStatus = 429;
    const r = await watchSteamReleased({ today: TODAY });
    expect(r.blocked).toBe(true);
    const s = await q1<{ active: boolean; blocked_at: string | null; last_result: string }>(`SELECT active, blocked_at, last_result FROM scout_sources WHERE key = 'steam_released'`);
    expect(s!.active).toBe(false);
    expect(s!.blocked_at).not.toBeNull();
    expect(s!.last_result).toContain('HTTP 429');
  });
});

describe('kiadó-ellenőrzés', () => {
  it('kicsi + friss kiadó (2 Steam-játék, az első 40 napos) → valószínűleg nincs kiadója; saját kiadásnál nincs Steam-lekérés', async () => {
    await enable(['steam_released']);
    await watchSteamReleased({ today: TODAY });
    steamUrls = [];
    const r = await checkPublishers(10, TODAY);
    expect(r.checked).toBe(2);
    const a = (await game('Neon Climb'))!;
    expect(a.publisher_check).toMatchObject({ flags: ['kicsi', 'friss'], likelyNone: true, status: 'ok' });
    const d = (await game('Forever Beta'))!;
    expect(d.publisher_check).toMatchObject({ flags: ['sajat'], likelyNone: true });
    expect(steamUrls.filter((u) => u.includes('publisher='))).toHaveLength(1);   // csak a Tiny Pub-ot kereste
    // 30 napon belül nem nézi újra; a kiadó statisztikája is el van téve
    steamUrls = [];
    expect((await checkPublishers(10, TODAY)).checked).toBe(0);
    expect((await q1<{ steam_count: number; first_release: string }>(`SELECT steam_count, first_release::text FROM steam_publisher_stats WHERE norm = 'tiny pub'`))).toEqual({ steam_count: 2, first_release: ago(40) });
  });

  it('valódi kiadó (5 játék, régi) → nem jelez; 0 találat → nem eldönthető (nem „kicsi”)', async () => {
    apps[7001] = { ...apps[7001], pub: ['Real Pub'] };
    apps[7004] = { ...apps[7004], pub: ['Ghost Pub'] };
    await enable(['steam_released']);
    await watchSteamReleased({ today: TODAY });
    await checkPublishers(10, TODAY);
    expect((await game('Neon Climb'))!.publisher_check).toMatchObject({ flags: [], likelyNone: false, status: 'ok' });
    expect((await game('Forever Beta'))!.publisher_check).toMatchObject({ flags: [], likelyNone: false, status: 'ismeretlen' });
  });

  it('companiesOf: a bolti adat (Steam, majd SideQuest) előbbre való, mint az adatlap', () => {
    expect(companiesOf({ publisher: 'X', developer: 'Y', store_check: null })).toEqual({ publishers: ['X'], developers: ['Y'] });
    expect(companiesOf({ publisher: '', developer: '', store_check: null })).toEqual({ publishers: [], developers: [] });
  });
});

describe('szűrők és kártya', () => {
  it('Projektkereső: a Steam-only figyelt játék is megjelenik; szűrők: megjelent / Early Access / nincs kiadója', async () => {
    await enable(['steam_released']);
    await scoutAll();   // figyelés + 5 kiadó-ellenőrzés
    const names = async (watch?: 'megjelent' | 'early_access' | 'nincs_kiado' | 'hamarosan') => (await listGames({ scout: 'nyitott', watch, stage: '', limit: 50 })).map((g) => g.name).sort();
    expect(await names()).toEqual(['Forever Beta', 'Neon Climb']);
    expect(await names('megjelent')).toEqual(['Neon Climb']);
    expect(await names('early_access')).toEqual(['Forever Beta']);
    expect(await names('nincs_kiado')).toEqual(['Forever Beta', 'Neon Climb']);
    expect(await names('hamarosan')).toEqual([]);
    const cards = await gameCards(await listGames({ scout: 'nyitott', stage: '', limit: 50 }), true);
    const c = cards.find((x) => x.name === 'Neon Climb')!;
    expect(c.scout!.watch).toEqual({ label: 'Megjelent (90 napon belül)', earlyAccess: false, releaseOn: ago(5) });
    expect(c.scout!.noQuest).toBe('PC VR');
    expect(c.scout!.pubCheck!.warn).toBe(true);
    expect(c.scout!.pubCheck!.url).toContain('publisher=Tiny%20Pub');
    expect(c.scout!.release).toBe(`Megjelent: ${ago(5)}`);
    const e = cards.find((x) => x.name === 'Forever Beta')!;
    expect(e.scout!.watch!.label).toBe('Early Access');
    expect(e.scout!.release).toContain('Early Access');
  });
});

describe('Meta Quest megjelent / Early Access (SideQuest-adat)', () => {
  it('quest_released bekapcsolva: a 90 napon belül megjelent Meta-játék bekerül, a régi nem', async () => {
    const hit = (id: string, name: string, date: string, ea = false) => ({ apps_id: id, name, platforms: { '2': { store_url: `https://www.meta.com/experiences/${id}000111/` } }, urls: [],
      release_status: 'RELEASED', release_date: `${date}T00:00:00.000Z`, is_early_access: ea, genres: ['action'], tags: [], developer: ['QDev'], publisher: ['QPub'],
      resolved_hardware_platforms: [{ display_name: 'Meta Quest 3' }] });
    // a SideQuest-dátum a valódi mai naphoz képest (a scoutSideQuest a mai napot használja)
    const real = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    setSideQuestFetchForTests((async (u: string) => {
      const skip = Number(/skip=(\d+)/.exec(u)?.[1] ?? 0);
      if (u.includes('COMING_SOON')) return new Response(JSON.stringify({ total: 0, hits: [] }));
      return new Response(JSON.stringify({ total: 2, hits: skip === 0 ? [hit('801', 'Quest Fresh', real(12)), hit('802', 'Quest Old', real(500))] : [] }));
    }) as unknown as typeof fetch, 0);
    await enable(['quest_released']);
    const r = await scoutSideQuest(40);
    expect(r.note).toContain('megjelent / Early Access Meta Quest-játék: 1');
    expect((await game('Quest Fresh'))!).toMatchObject({ release_watch: 'megjelent', release_watch_on: real(12) });
    expect(await game('Quest Old')).toBeNull();
  });
});

describe('Claude kiadó-megállapítása: csak szó szerinti forrással', () => {
  it('igazolt idézet → megmarad; forrás nélkül / nem egyező idézettel → kimarad', async () => {
    clearWebVerifyCache();
    setWebVerifyForTests((async (u: string) => (u === 'https://tinypub.example/about'
      ? new Response('<p>Tiny Pub was founded in October 2026 and has published two games so far.</p>', { headers: { 'content-type': 'text/html' } })
      : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }))) as unknown as typeof fetch, async () => ['93.184.216.34']);
    const P = { developerType: 'ismeretlen' as const, developerName: '', typeEvidence: null, website: null, prevGames: [], publishers: [], studioFacts: [], potential: '', contact: null };
    const ok = await verifyProfile({ ...P, publisherCheck: { kind: 'friss', evidence: { text: 'A kiadót 2026 októberében alapították.', url: 'https://tinypub.example/about', quote: 'Tiny Pub was founded in October 2026' } } }, '');
    expect(ok.publisherCheck).toMatchObject({ kind: 'friss', evidence: { url: 'https://tinypub.example/about' } });
    const bad = await verifyProfile({ ...P, publisherCheck: { kind: 'kicsi', evidence: { text: 'Egy játékuk van.', url: 'https://tinypub.example/about', quote: 'Tiny Pub has one game' } } }, '');
    expect(bad.publisherCheck).toBeNull();
    expect(bad.dropped).toBe(1);
    const none = await verifyProfile({ ...P, publisherCheck: { kind: 'van', evidence: null } }, '');
    expect(none.publisherCheck).toBeNull();
    const unk = await verifyProfile({ ...P, publisherCheck: { kind: 'ismeretlen', evidence: null } }, '');
    expect(unk.publisherCheck).toBeNull();
    expect(unk.dropped).toBe(0);
  });
});
