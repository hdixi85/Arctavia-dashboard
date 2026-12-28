import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { checkMetaPages, scoutSideQuest } from '@/lib/games/scout';
import { listGames } from '@/lib/games';
import { gameCards, releaseText } from '@/lib/game-cards';
import { fetchMetaPage, META_UA, metaStatusLine, parseMetaPage, setMetaPageFetchForTests, type MetaCheck } from '@/lib/market/meta-page';
import { setSideQuestFetchForTests } from '@/lib/market/sidequest';
import { metaLinesOf, scoutBasis, scoutForChat } from '@/lib/scout-vr';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * A felderített Quest-játékok Meta-oldalának napi ellenőrzése (Dani 2026-12-17: „Igen, építsd”): böngésző nélkül, a lap szabványos adatblokkjából
 * (állapot, ár, eszközök, kategória, kiadó, készítő); alapból KI, admin kapcsolja be; nyílt User-Agent, 401 / 403 / 429-nél leáll; a döntést nem érinti.
 * A SideQuest-dátum a kártyán „SideQuest szerint” (gyakran helykitöltő vagy elavult); ha a Meta szerint már kapható, az számít.
 */
const ld = (app: Record<string, unknown> | null, title = 'X on Meta Quest | Quest VR Games | Meta Store') =>
  `<html><head><title>${title}</title>${app ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [
    { '@type': ['Organization', 'Brand'], '@id': 'https://www.meta.com/#/schema/Organization/Meta', name: 'Meta' }, { '@type': ['SoftwareApplication', 'Product'], ...app }] })}</script>` : ''}</head><body></body></html>`;
const org = (n: string) => ({ '@id': `https://www.meta.com/#/schema/Organization/${n}` });
const PREORDER = (sku: string) => ({ sku, name: 'Orbit Dash', applicationCategory: 'Games', applicationSubCategory: ['Action', 'Shooter'], availableOnDevice: ['Quest 3', 'Quest 3S'],
  offers: { '@type': 'Offer', priceCurrency: 'USD', price: 9.99, availability: 'https://schema.org/PreOrder' }, publisher: org('Big Pub'), creator: org('Nova Forge Studio') });
const SOON = (sku: string) => ({ sku, name: 'Blade Rush', applicationCategory: 'Games', applicationSubCategory: ['Action'], availableOnDevice: ['Quest 2', 'Quest 3'], publisher: org('Edge Labs'), creator: org('Edge Labs') });
const INSTOCK = (sku: string) => ({ ...SOON(sku), offers: { '@type': 'Offer', priceCurrency: 'USD', price: 19.99, availability: 'https://schema.org/InStock' }, aggregateRating: { ratingCount: 12 } });

const QUEST = ['Meta Quest 3', 'Meta Quest 2'];
const hit = (id: string, name: string, meta: string, dev: string, releaseDate: string | null) => ({
  apps_id: id, name, platforms: { '2': { store_url: `https://www.meta.com/experiences/${meta}` } }, urls: [], release_status: 'COMING_SOON', release_date: releaseDate, is_early_access: false,
  genres: ['action'], tags: [], developer: [dev], publisher: [], resolved_hardware_platforms: QUEST.map((d) => ({ display_name: d })), legacy_supports_quest: false,
  trailer_video_url: null, hero_image_url: null, short_description: `${name} is a virtual reality game where you play with your own hands in a world full of surprises.`,
  content_website_url: null, rating: null, rating_count: 0,
});
// Orbit Dash: előrendelhető; Blade Rush: még nem kapható → később kapható; Gone Game: a Meta-oldal „Error”
const SOON_LIST = [hit('501', 'Orbit Dash', '111000111', 'Nova Forge Studio', '2027-03-31T00:00:00.000Z'), hit('502', 'Blade Rush', '222000222', 'Edge Labs', '2026-12-01T00:00:00.000Z'),
  hit('503', 'Gone Game', '333000333', 'Ghost', null)];

let pages: Record<string, { status: number; body: string; url?: string }> = {};
let metaUrls: string[] = [];
let metaAgents: string[] = [];

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  metaUrls = []; metaAgents = [];
  pages = {
    '111000111': { status: 200, body: ld(PREORDER('111000111')) },
    '222000222': { status: 200, body: ld(SOON('222000222')) },
    '333000333': { status: 200, body: ld(null, 'Error | Meta Store') },
  };
  setSideQuestFetchForTests((async (u: string) => {
    const list = u.includes('release_status=COMING_SOON') && /skip=0\b/.test(u) ? SOON_LIST : [];
    return new Response(JSON.stringify({ total: list.length, hits: list }));
  }) as unknown as typeof fetch, 0);
  setMetaPageFetchForTests((async (u: string, init?: RequestInit) => {
    metaUrls.push(u);
    metaAgents.push(String((init?.headers as Record<string, string>)?.['User-Agent'] ?? ''));
    const id = /experiences\/(\d+)\//.exec(u)?.[1] ?? '';
    const p = pages[id] ?? { status: 404, body: '' };
    const r = new Response(p.body, { status: p.status, headers: { 'content-type': 'text/html' } });
    Object.defineProperty(r, 'url', { value: p.url ?? u });
    return r;
  }) as unknown as typeof fetch, 0);
}, 30000);
afterEach(() => { setSideQuestFetchForTests(null); setMetaPageFetchForTests(null); });
afterAll(closePool);

const enable = (keys: string[]) => q(`UPDATE scout_sources SET active = true, permission_note = 'teszt' WHERE key = ANY($1)`, [keys]);
const game = (name: string) => q1<{ id: string; meta_check: MetaCheck | null; meta_checked_at: string | null; release_state: string; publisher: string; scout_decision: string | null }>(
  `SELECT id, meta_check, meta_checked_at, release_state, publisher, scout_decision FROM games WHERE name = $1 AND merged_into IS NULL`, [name]);
const seedGames = async () => { await enable(['sq_meta']); await scoutSideQuest(40); };

describe('Meta-oldal kiolvasása (szabványos adatblokk, böngésző nélkül)', () => {
  it('előrendelhető / még nem kapható / kapható; ár, eszközök, kategória, kiadó és készítő külön', () => {
    const a = parseMetaPage(ld(PREORDER('111000111')), '111000111');
    expect(a).toMatchObject({ ok: true, status: 'elorendelheto', availability: 'PreOrder', price: 9.99, currency: 'USD', category: 'Games', subCategories: ['Action', 'Shooter'],
      devices: ['Quest 3', 'Quest 3S'], publisher: 'Big Pub', creator: 'Nova Forge Studio', url: 'https://www.meta.com/experiences/111000111/' });
    expect(parseMetaPage(ld(SOON('222000222')), '222000222')).toMatchObject({ ok: true, status: 'nem_kaphato', price: null, availability: null });
    expect(parseMetaPage(ld(INSTOCK('222000222')), '222000222')).toMatchObject({ ok: true, status: 'megjelent', price: 19.99, ratingCount: 12 });
    // ingyenes app (alkalmazás kategória) – a kategória látszik
    expect(parseMetaPage(ld({ ...INSTOCK('9999999'), applicationCategory: 'Apps', offers: { price: 0, priceCurrency: 'USD', availability: 'https://schema.org/InStock' } }), '9999999'))
      .toMatchObject({ ok: true, status: 'megjelent', price: 0, category: 'Apps' });
  });
  it('„Error” oldal → nincs ilyen oldal; adatblokk nélkül → nincs adat; más játék adatblokkja (eltérő azonosító) nem számít; hibás JSON nem dönti el', () => {
    expect(parseMetaPage(ld(null, 'Error | Meta Store'), '333000333')).toMatchObject({ ok: false, reason: 'nincs_oldal' });
    expect(parseMetaPage(ld(null), '333000333')).toMatchObject({ ok: false, reason: 'nincs_adat' });
    expect(parseMetaPage(ld(PREORDER('555555555')), '111000111')).toMatchObject({ ok: false, reason: 'nincs_adat' });
    expect(parseMetaPage(ld({ ...PREORDER('111000111'), publisher: org('Bad%E0Name') }), '111000111')).toMatchObject({ ok: true, publisher: 'Bad%E0Name' });
    const broken = '<script type="application/ld+json">{not json</script>' + ld(PREORDER('111000111'));
    expect(parseMetaPage(broken, '111000111')).toMatchObject({ ok: true, status: 'elorendelheto' });
  });
  it('lekérés: nyílt User-Agent, csak meta.com; 429 → letiltva; 404 → nincs oldal; idegen helyre átirányítás → hiba; hibás azonosító → nem kér le semmit', async () => {
    expect(await fetchMetaPage('111000111')).toMatchObject({ ok: true, status: 'elorendelheto' });
    expect(metaUrls).toEqual(['https://www.meta.com/experiences/111000111/']);
    expect(metaAgents[0]).toBe(META_UA);
    expect(META_UA).toMatch(/ArctaviaDesk/);
    pages['111000111'] = { status: 429, body: '' };
    expect(await fetchMetaPage('111000111')).toMatchObject({ ok: false, reason: 'letiltva', status: 429 });
    expect(await fetchMetaPage('444000444')).toMatchObject({ ok: false, reason: 'nincs_oldal', status: 404 });
    pages['222000222'] = { status: 200, body: ld(SOON('222000222')), url: 'https://evil.example/x' };
    expect(await fetchMetaPage('222000222')).toMatchObject({ ok: false, reason: 'hiba' });
    const n = metaUrls.length;
    expect(await fetchMetaPage('../../admin')).toMatchObject({ ok: false, reason: 'hiba' });
    expect(metaUrls.length).toBe(n);
  });
  it('rövid magyar sor a kártyára; a chat számára a Meta-adat (dátum nélkül)', () => {
    const a = parseMetaPage(ld(PREORDER('111000111')), '111000111', '2026-12-17T10:00:00.000Z') as MetaCheck;
    expect(metaStatusLine(a)).toBe('Előrendelhető a Metán · 9.99 USD (Meta-oldal, ellenőrizve: 2026-12-17)');
    expect(metaStatusLine(parseMetaPage(ld(SOON('2')), '2', '2026-12-17T10:00:00.000Z') as MetaCheck)).toBe('Még nem kapható a Metán (Meta-oldal, ellenőrizve: 2026-12-17)');
    expect(metaStatusLine(parseMetaPage(ld(INSTOCK('2')), '2', '2026-12-17T10:00:00.000Z') as MetaCheck)).toBe('Megjelent – kapható a Metán · 19.99 USD (Meta-oldal, ellenőrizve: 2026-12-17)');
    expect(metaStatusLine({ ok: false, metaId: '3', url: 'u', reason: 'nincs_oldal', status: 200, fetchedAt: '2026-12-17T10:00:00.000Z' })).toMatch(/nem érhető el/);
    expect(metaStatusLine(null)).toBe('');
    const lines = metaLinesOf(a);
    expect(lines).toContain('meta.store.status=elorendelheto (PreOrder)');
    expect(lines).toContain('meta.store.publisher=Big Pub');
    expect(lines).toContain('meta.store.developer=Nova Forge Studio');
    expect(lines).not.toMatch(/release|date=/i);
  });
});

describe('megjelenés a kártyán: „SideQuest szerint”', () => {
  const today = '2026-12-17';
  it('jövőbeli dátum jelölve; elmúlt dátum „nem friss”; a Meta „kapható” felülírja; dátum nélkül előrendelhető', () => {
    expect(releaseText([{ comingSoon: true, releaseDate: '2027-03-31' }], null, today)).toBe('Hamarosan · 2027-03-31 (SideQuest szerint)');
    expect(releaseText([{ comingSoon: true, releaseDate: '2026-12-01' }], null, today)).toBe('Hamarosan – a SideQuest dátuma (2026-12-01) már elmúlt, nem friss');
    const instock = parseMetaPage(ld(INSTOCK('2')), '2') as MetaCheck;
    expect(releaseText([{ comingSoon: true, releaseDate: '2026-12-01' }], instock, today)).toBe('Megjelent (Meta-oldal szerint)');
    const pre = parseMetaPage(ld(PREORDER('1')), '1') as MetaCheck;
    expect(releaseText([{ comingSoon: true, releaseDate: null }], pre, today)).toBe('Hamarosan (előrendelhető)');
    expect(releaseText([{ comingSoon: false, releaseDate: null }], null, today)).toBe('Megjelent');
    expect(releaseText([], null, today)).toBe('');
  });
});

describe('napi Meta-oldal ellenőrzés (worker)', () => {
  it('kikapcsolva nem kér le semmit', async () => {
    await seedGames();
    const r = await checkMetaPages(20);
    expect(r.checked).toBe(0);
    expect(metaUrls).toEqual([]);
    expect((await q1<{ active: boolean }>(`SELECT active FROM scout_sources WHERE key = 'meta_pages'`))!.active).toBe(false);
  });
  it('bekapcsolva: állapot + kiadó mentve, a döntés nem változik, levél / feladat nem készül; naponta egyszer; a kártyán látszik', async () => {
    await seedGames();
    const orbit0 = (await game('Orbit Dash'))!;
    await q(`UPDATE games SET scout_decision = 'erdekel' WHERE id = $1`, [orbit0.id]);
    await q(`UPDATE games SET publisher = 'Saját Kiadó' WHERE name = 'Blade Rush'`);
    await enable(['meta_pages']);
    const cnt = async () => (await q1<{ t: number; d: number; o: number }>(`SELECT (SELECT count(*) FROM todos)::int AS t, (SELECT count(*) FROM drafts)::int AS d,
      (SELECT count(*) FROM send_jobs)::int AS o`))!;
    const before = await cnt();
    const r = await checkMetaPages(20);
    expect(r).toMatchObject({ checked: 3, gone: 1, failed: 0, remaining: 0, blocked: false });
    expect(await cnt()).toEqual(before);
    expect(metaAgents.every((a) => a === META_UA)).toBe(true);
    const orbit = (await game('Orbit Dash'))!;
    expect(orbit.meta_check).toMatchObject({ ok: true, status: 'elorendelheto', price: 9.99 });
    expect(orbit.publisher).toBe('Big Pub');            // üres volt → a Meta kiadója
    expect((await game('Blade Rush'))!.publisher).toBe('Saját Kiadó');   // a meglévőt nem írja felül
    expect(orbit.scout_decision).toBe('erdekel');       // a döntést nem érinti
    expect(orbit.release_state).toBe('hamarosan');
    expect((await game('Gone Game'))!.meta_check).toMatchObject({ ok: false, reason: 'nincs_oldal' });
    const src = (await q1<{ last_result: string }>(`SELECT last_result FROM scout_sources WHERE key = 'meta_pages'`))!;
    expect(src.last_result).toMatch(/^3 Meta-oldal ellenőrizve/);
    // ugyanazon a napon nem kér le újra
    const n = metaUrls.length;
    expect((await checkMetaPages(20)).checked).toBe(0);
    expect(metaUrls.length).toBe(n);
    // kártya: Meta-sor + „SideQuest szerint” / „nem friss” dátum
    const cards = await gameCards(await listGames({ scout: 'osszes', stage: '' }), true);
    const c = (name: string) => cards.find((x) => x.name === name)!.scout!;
    expect(c('Orbit Dash').metaLine).toMatch(/^Előrendelhető a Metán · 9\.99 USD/);
    expect(c('Orbit Dash').release).toBe('Hamarosan · 2027-03-31 (SideQuest szerint)');
    expect(c('Blade Rush').release).toMatch(/2026-12-01\) már elmúlt, nem friss/);
    expect(c('Blade Rush').metaLine).toMatch(/^Még nem kapható a Metán/);
    expect(c('Gone Game').metaLine).toMatch(/nem érhető el/);
  });
  it('másnap: a Meta szerint megjelent → „Megjelent”, bejegyzés a történetben; átmeneti hiba nem írja felül a korábbi adatot', async () => {
    await seedGames();
    await enable(['meta_pages']);
    await checkMetaPages(20);
    await q(`UPDATE games SET meta_checked_at = now() - interval '25 hours'`);
    pages['222000222'] = { status: 200, body: ld(INSTOCK('222000222')) };
    pages['111000111'] = { status: 500, body: '' };
    const r = await checkMetaPages(20);
    expect(r).toMatchObject({ checked: 3, released: 1, failed: 1 });
    const blade = (await game('Blade Rush'))!;
    expect(blade.release_state).toBe('megjelent');
    expect(blade.meta_check).toMatchObject({ ok: true, status: 'megjelent' });
    const ev = await q<{ text: string }>(`SELECT text FROM game_events WHERE game_id = $1 AND text LIKE 'Meta-oldal:%'`, [blade.id]);
    expect(ev.map((e) => e.text)).toEqual([expect.stringMatching(/^Meta-oldal: Megjelent – kapható a Metán · 19\.99 USD/)]);
    const orbit = (await game('Orbit Dash'))!;
    expect(orbit.meta_check).toMatchObject({ ok: true, status: 'elorendelheto' });   // a 500-as hiba nem törölte
    const card = (await gameCards(await listGames({ scout: 'osszes', stage: '' }), true)).find((x) => x.name === 'Blade Rush')!.scout!;
    expect(card.release).toBe('Megjelent (Meta-oldal szerint)');
    // harmadnap: a már megjelent játékot többet nem nézi (csak a hamarosan megjelenőket)
    await q(`UPDATE games SET meta_checked_at = now() - interval '25 hours'`);
    metaUrls = [];
    const r3 = await checkMetaPages(20);
    expect(r3.checked).toBe(2);
    expect(metaUrls.some((u) => u.includes('222000222'))).toBe(false);
  });
  it('csak a hamarosan megjelenőket nézi: a már megjelent (Meta-linkes) játékot nem', async () => {
    await seedGames();
    // kézzel felvett, már megjelent Quest-játék Meta-linkkel (nincs „hamarosan” bolti adata)
    const { createGame, addLink } = await import('@/lib/games');
    const id = await createGame({ name: 'Old Released', origin: 'kezi', platforms: ['Quest'], vr: true, releaseState: 'megjelent', stage: 'felderitve' });
    await addLink(id, 'https://www.meta.com/experiences/444000444/', { sourceType: 'kezi' });
    pages['444000444'] = { status: 200, body: ld(INSTOCK('444000444')) };
    await enable(['meta_pages']);
    const r = await checkMetaPages(20);
    expect(r).toMatchObject({ checked: 3, remaining: 0 });
    expect(metaUrls.some((u) => u.includes('444000444'))).toBe(false);
    expect((await game('Old Released'))!.meta_check).toBeNull();
  });
  it('a „Nem érdekel” jelölésűt nem nézi; futásonként legfeljebb a megadott számú oldal, a többi a következő futásban', async () => {
    await seedGames();
    await q(`UPDATE games SET scout_decision = 'nem_erdekel' WHERE name = 'Gone Game'`);
    await enable(['meta_pages']);
    const r1 = await checkMetaPages(1);
    expect(r1).toMatchObject({ checked: 1, remaining: 1 });
    const r2 = await checkMetaPages(5);
    expect(r2).toMatchObject({ checked: 1, remaining: 0 });
    expect(metaUrls.some((u) => u.includes('333000333'))).toBe(false);
  });
  it('ha a Meta elutasítja (403): azonnal leáll, a forrás kikapcsol „letiltva” jelzéssel, és kiírja', async () => {
    await seedGames();
    await enable(['meta_pages']);
    for (const k of Object.keys(pages)) pages[k] = { status: 403, body: '' };
    const r = await checkMetaPages(20);
    expect(r.blocked).toBe(true);
    expect(metaUrls.length).toBe(1);
    const src = (await q1<{ active: boolean; blocked_at: string | null; last_result: string }>(`SELECT active, blocked_at, last_result FROM scout_sources WHERE key = 'meta_pages'`))!;
    expect(src.active).toBe(false);
    expect(src.blocked_at).not.toBeNull();
    expect(src.last_result).toMatch(/HTTP 403.*leállt/);
    expect((await checkMetaPages(20)).checked).toBe(0);
  });
  it('a chat a Meta-adatot is megkapja; ha a Meta-állapot változik, újrapontozásra kerül (Meta-ellenőrzés nélkül a kulcs ugyanaz)', async () => {
    const base = { store_check: { key: 'sq:1', at: '2026-12-17' }, links: ['a'] };
    expect(scoutBasis({ ...base, meta_check: null })).toBe(scoutBasis(base));
    expect(scoutBasis({ ...base, meta_check: { ok: true, status: 'elorendelheto' } })).not.toBe(scoutBasis(base));
    expect(scoutBasis({ ...base, meta_check: { ok: true, status: 'megjelent' } })).not.toBe(scoutBasis({ ...base, meta_check: { ok: true, status: 'elorendelheto' } }));
    expect(scoutBasis({ ...base, meta_check: { ok: false } })).toBe(scoutBasis(base));
    await seedGames();
    await enable(['meta_pages']);
    await checkMetaPages(20);
    // videó nélkül félre lenne téve (Dani 2026-12-28, 5. tétel) – itt a Meta-adat átadását nézzük
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) SELECT id, 'trailer', 'https://www.youtube.com/watch?v=orbitdash01', 'youtube.com/orbitdash01', 'kezi' FROM games WHERE name = 'Orbit Dash'`);
    const s = await scoutForChat();
    const orbit = s.games.find((g: { name: string }) => g.name === 'Orbit Dash')!;
    expect(orbit.context).toContain('meta.store.status=elorendelheto (PreOrder)');
    expect(orbit.context).toContain('meta.store.price=9.99 USD');
  });
});
