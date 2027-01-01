import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { setMarketGapForTests, type SteamData } from '@/lib/market/sources';
import { checkPublisherProfiles, gameInfo } from '@/lib/publisher-info';
import { foundAtText, gameCount, isoDay, publisherView, releasesOf, sizeClass, type Companies, type PubProfile } from '@/lib/publisher-info-util';
import { pubLimits, saveStudioLimit } from '@/lib/studio-size';
import type { StudioGame } from '@/lib/studio-size-util';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const L = { usd: 1_000_000, games: 10 };
const g = (i: number, x: Partial<StudioGame> = {}): StudioGame => ({ store: 'steam', id: String(i), name: `Játék ${i}`, reviews: 100, priceUsd: 10, free: false, ...x });
const P = (games: StudioGame[], mid: number | null, x: Partial<PubProfile> = {}): PubProfile => ({ key: 'k', name: 'K', games, counted: mid === null ? 0 : games.length, min: mid ?? 0, mid: mid ?? 0, max: mid ?? 0, status: mid === null ? 'ismeretlen' : 'ismert', more: false, sources: [], at: '2027-01-01T00:00:00Z', steamTotal: games.filter((y) => y.store === 'steam').length, ...x });
const C = (publishers: string[], developers: string[], x: Partial<Companies> = {}): Companies => ({ publishers, developers, emptyField: false, provenSelf: false, ...x });

describe('kiadó színe', () => {
  it('zöld: a fejlesztő maga adja ki, akkor is, ha a cégforma vagy az írásmód eltér', () => {
    expect(publisherView(C(['Holdfény Games Ltd.'], ['HOLDFÉNY GAMES']), P([g(1)], 50_000), L)).toMatchObject({ kind: 'sajat', color: 'zold', word: 'saját' });
    expect(publisherView(C([], ['Holdfény'], { emptyField: true }), null, L).color).toBe('zold');
    expect(publisherView(C(['Más Név'], ['Holdfény'], { provenSelf: true }), null, L).color).toBe('zold');
  });
  it('zöld, de szól, ha maga a fejlesztő nagy', () => {
    expect(publisherView(C(['Óriás'], ['Óriás']), P([g(1)], 9_000_000), L)).toMatchObject({ color: 'zold', forUs: expect.stringContaining('nagy cég') });
  });
  it('narancs: legfeljebb 10 játék és 1 millió USD alatt; 11 játék vagy 1 millió már piros', () => {
    const v = (p: PubProfile) => publisherView(C(['Kis Kiadó'], ['Holdfény']), p, L).color, ten = Array.from({ length: 10 }, (_, i) => g(i));
    expect(v(P(ten, 999_999))).toBe('narancs');
    expect(v(P([...ten, g(11)], 999_999))).toBe('piros');
    expect(v(P([g(1)], 1_000_000))).toBe('piros');
  });
  it('szürke, nem találgatás: nincs adat, nincs játék, ismeretlen fejlesztő, nagy ingyenes játék, hiányzó értékelésszám', () => {
    expect(publisherView(C([], ['Holdfény']), null, L).color).toBe('szurke');
    expect(publisherView(C(['Kis Kiadó'], ['Holdfény']), null, L)).toMatchObject({ color: 'szurke', lines: expect.arrayContaining([expect.stringContaining('még nem néztük meg')]) });
    expect(sizeClass(P([], null), L)).toBe('ismeretlen');
    expect(publisherView(C(['Kis Kiadó'], []), P([g(1)], 5000), L).color).toBe('szurke');
    expect(publisherView(C(['Óriás'], []), P([g(1)], 5_000_000), L).color).toBe('piros');
    expect(sizeClass(P([g(1), g(2, { free: true, reviews: 90_000, priceUsd: null })], 5000), L)).toBe('ismeretlen');
    expect(sizeClass(P([g(1, { reviews: null })], null), L)).toBe('ismeretlen');
    expect(sizeClass(P([g(1, { reviews: 3, priceUsd: null })], null), L)).toBe('kicsi');
  });
  it('hivatalos bevétel erősebb a becslésnél; a két boltban lévő játék egynek számít; 50 találat = legalább 50', () => {
    expect(sizeClass(P([g(1)], 5000), L, 3_000_000)).toBe('nagy');
    expect(gameCount(P([g(1), g(1, { store: 'quest', id: 'q' })], 1))).toEqual({ n: 1, atLeast: false });
    expect(gameCount(P([g(1)], 1, { steamTotal: 50 }))).toEqual({ n: 50, atLeast: true });
  });
});

describe('mikor, hol jelent meg, hol találtuk', () => {
  const steam = (x: Partial<SteamData>) => ({ store: 'steam', url: 's', steam: { appId: 1, name: 'X', url: 's', fetchedAt: '', price: null, free: false, releaseDate: null, comingSoon: false, genres: [], vr: true, reviews: null, ...x } as SteamData });
  const sq = (x: object) => ({ store: 'quest', url: 'q', sq: { native: false, meta: true, metaUrl: 'm', url: 'q', comingSoon: false, releaseStatus: 'RELEASED', releaseDate: null, earlyAccess: false, genres: [], ...x } as never });
  const T = '2027-01-01', rel = (items: never[] | object[], meta: never | null = null, n: { releaseOn: string; url: string } | null = null) => releasesOf({ items } as never, meta, n, T).map((r) => `${r.platform}: ${r.text}`);
  it('platformonként külön, napra pontosan; a két bolt eltérhet', () => {
    expect(rel([steam({ releaseOn: '2026-11-12', releaseDate: 'Nov 12, 2026' }), sq({ comingSoon: true, releaseStatus: 'COMING_SOON', releaseDate: '2027-03-05' })])).toEqual(['Steam: megjelent 2026. nov. 12.', 'Meta Quest: hamarosan (2027. márc. 5., a SideQuest szerint)']);
    expect(rel([steam({ releaseOn: '2026-11-12', earlyAccess: true })])).toEqual(['Steam: Early Access: 2026. nov. 12.']);
    expect(rel([sq({ meta: false, releaseDate: '2026-05-01' })])).toEqual(['SideQuest: megjelent 2026. máj. 1.']);
  });
  it('elmúlt „hamarosan” dátumot és bizonytalan napot nem ír ki tényként', () => {
    expect(rel([sq({ comingSoon: true, releaseStatus: 'COMING_SOON', releaseDate: '2026-02-01' })])).toEqual(['Meta Quest: hamarosan']);
    expect(rel([steam({ releaseDate: '2026' })])).toEqual(['Steam: megjelent (a napja nem ismert)']);
    expect(rel([])).toEqual([]);
    expect([isoDay('November 12, 2026'), isoDay('Q3 2026'), isoDay(null)]).toEqual(['2026-11-12', null, null]);
  });
  it('a vrdb.app napja számít a Meta Questnél; a Meta saját oldala felülírja, ha ott még nem kapható', () => {
    const n = { releaseOn: '2026-12-20', url: 'v' };
    expect(rel([sq({})], null, n)).toEqual(['Meta Quest: megjelent 2026. dec. 20.']);
    expect(rel([sq({})], { ok: true, status: 'elorendelheto', url: 'm' } as never, n)).toEqual(['Meta Quest: hamarosan (előrendelhető)']);
  });
  it('hol találtuk', () => {
    const f = { found: true, origin: 'scout', sidequest: false, vrdb: false, steam: false, leads: [], links: [] };
    expect(foundAtText({ ...f, sidequest: true, vrdb: true })).toBe('SideQuest, Meta Quest bolt (a vrdb.app listájából)');
    expect(foundAtText({ ...f, found: false, origin: 'pitch', sidequest: true })).toBe('levélben kerestek minket');
    expect(foundAtText(f)).toBe('nem ismert');
  });
});

describe('kiadói profil – működés', () => {
  let urls: string[] = [], search: () => Response = () => new Response('{"items":[]}');
  beforeAll(async () => {
    setMarketGapForTests(0); await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
    await q(`UPDATE games SET publisher_target = '', publisher_target_at = now()`);
    setMarketFetchForTests((async (u: string) => { urls.push(String(u)); return /search\/results/.test(String(u)) ? search() : /vrdb\.app\/studios/.test(String(u)) ? new Response('<html></html>') : new Response('', { status: 404 }); }) as unknown as typeof fetch);
  });
  afterEach(() => { urls = []; search = () => new Response('{"items":[]}'); });
  afterAll(async () => { setMarketFetchForTests(null); setMarketGapForTests(400); await closePool(); });
  const add = (name: string, developer: string, publisher: string) => createGame({ name, origin: 'scout', developer, publisher, platforms: ['Quest'], vr: true, stage: 'felderitve' });

  it('cégenként egyszer kérdez, a kiadó-keresőt; a második játéknál nincs új lekérés; a 11 játékos kiadó piros', async () => {
    search = () => new Response(JSON.stringify({ items: Array.from({ length: 11 }, (_, i) => ({ name: `Torony ${i}`, logo: `https://cdn/steam/apps/${900 + i}/x.jpg` })) }));
    const a = await add('Köd Torony', 'Holdfény', 'Nagy Híd'), b = await add('Köd Torony 2', 'Holdfény', 'Nagy Híd');
    expect(await checkPublisherProfiles(5)).toMatchObject({ checked: 1, failed: 0 });
    expect(urls.some((u) => /publisher=Nagy%20H/.test(u))).toBe(true); expect(urls.some((u) => /developer=/.test(u))).toBe(false);
    urls = []; expect(await checkPublisherProfiles(5)).toMatchObject({ checked: 0 }); expect(urls).toEqual([]);
    const i = await gameInfo([a, b], { full: true });
    expect([i.get(a)!.publisher.color, i.get(b)!.publisher.color]).toEqual(['piros', 'piros']);
  });
  it('a határok átállíthatók, és az összeg mentése nem törli a játékszámot', async () => {
    const u = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, id = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Köd Torony'`))!.id;
    await saveStudioLimit(2_000_000, u, 20); await saveStudioLimit(1_500_000, u);
    expect(await pubLimits()).toEqual({ usd: 1_500_000, games: 20 });
    expect((await gameInfo([id], { full: true })).get(id)!.publisher.color).not.toBe('piros');
  });
  it('ha a forrás nem válaszol, a régi adat marad; elutasításnál leáll', async () => {
    await add('Hajnal', 'Holdfény', 'Kis Part'); search = () => new Response('', { status: 500 });
    expect(await checkPublisherProfiles(5)).toMatchObject({ failed: 1, checked: 0 });
    await add('Alkony', 'Holdfény', 'Más Part'); search = () => new Response('', { status: 429 });
    expect((await checkPublisherProfiles(5)).blocked).toBe(true);
  });
  it('levél-jog nélkül nincs becsült eladás és cégadat, a szín igen', async () => {
    await q(`INSERT INTO publisher_profiles (key, name, size) VALUES ('part kiado', 'Part Kiadó', $1) ON CONFLICT (key) DO UPDATE SET size = EXCLUDED.size`, [JSON.stringify(P([g(1)], 40_000))]);
    const id = await add('Dél', 'Holdfény', 'Part Kiadó'), no = (await gameInfo([id], { full: false })).get(id)!.publisher, yes = (await gameInfo([id], { full: true })).get(id)!.publisher;
    expect([no.color, yes.color]).toEqual(['narancs', 'narancs']);
    expect(no.lines.join()).not.toMatch(/USD|eladása/); expect(yes.lines.join()).toMatch(/becslésünk/);
  });
});
