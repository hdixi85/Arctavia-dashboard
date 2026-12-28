import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setYoutubeFetchForTests } from '@/lib/creators/youtube';
import { addLink, createGame, mergeGames } from '@/lib/games';
import { analysisPayload, ingestAnalysis, requestAnalysis, requestWeeklyDue } from '@/lib/games/review-analysis';
import { gameWatchTick, hostOf, ingestWatch, namesGame, purgeYoutube, watchAction, watchForChat, watchOpen, watchView, WatchAction, youtubeMentions } from '@/lib/game-watch';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { GET as ingestGET, POST as ingestPOST } from '@/app/api/ingest/game-watch/route';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Játékfigyelő (Dani 2026-12-28, 8. tétel): a saját játékainkról szóló nyilvános vélemények – idézettel, ellenőrizve; semmire nem válaszol. Kitalált nevekkel. */
const env = { ...process.env };
let dani: { id: string; role: 'admin' }, keyId = '', key = '', own = '';
const PAGE = 'https://vr-magazin.example/frost-harbor-review';
const PAGE_TEXT = 'Frost Harbor review. The climbing feels fantastic and natural in every level. However, the menu crashed twice during our session.';
let fetched: string[] = [];

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  setAIProviderForTests(null); await setAiMode('kulso');
  dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  const k = await createIngestKey(dani.id, 'teszt'); keyId = k.id; key = k.key;
  own = await createGame({ name: 'Frost Harbor: Northern Lights', origin: 'kezi', developer: 'Kitalált Stúdió', vr: true, platforms: ['Quest'] });
  fetched = []; clearWebVerifyCache();
  setWebVerifyForTests(async (u) => { fetched.push(u); return u.startsWith('https://vr-magazin.example/') ? new Response(`<html><title>x</title><p>${PAGE_TEXT}</p></html>`, { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 }); }, async () => ['93.184.216.34']);
}, 30000);
afterEach(() => { process.env = { ...env }; setWebVerifyForTests(null); setYoutubeFetchForTests(null); setMarketFetchForTests(null); });
afterAll(closePool);

const watch = () => watchAction({ action: 'add', gameId: own }, dani);
const mention = (o: object = {}) => ({ url: PAGE, title: 'Frost Harbor review', quote: 'The climbing feels fantastic and natural', tone: 'pozitiv' as const, theme: 'iranyitas', summary: 'A mászást nagyon dicsérik.', ...o });
const post = (mentions: object[]) => ingestWatch({ games: [{ gameId: own, searches: 2, mentions: mentions as never }] }, keyId);

describe('felismerés', () => {
  it('a játék neve csak teljes szóként számít; a kettőspont előtti fő név is elég, a túl rövid nem', () => {
    expect(namesGame('Frost Harbor: Northern Lights', 'I love FROST HARBOR!')).toBe(true);
    expect(namesGame('Frost Harbor', 'defrost harbors')).toBe(false);
    expect(namesGame('Ice: The Game', 'ice cream')).toBe(false);
    expect(hostOf('http://a.example/x')).toBeNull();
    expect(hostOf('https://www.a.example/x')).toBe('a.example');
  });
});

describe('figyelt játékok', () => {
  it('a marketingprofillal rendelkező játék magától bekerül; amit ember leállított, az nem jön vissza', async () => {
    await q(`INSERT INTO marketing_profiles (game_id) VALUES ($1)`, [own]);
    expect((await gameWatchTick()).added).toBe(1);
    await watchAction({ action: 'stop', gameId: own }, dani);
    expect((await gameWatchTick()).added).toBe(0);
    expect((await watchView(dani)).games).toEqual([]);
    expect(await watchOpen()).toBe(0);
  });
  it('csak Admin és Csapattag; a saját eladású játékok ajánlása csak adminnak látszik', async () => {
    await expect(watchAction({ action: 'add', gameId: own }, { id: dani.id, role: 'kozremukodo' })).rejects.toThrow('Ezt csak Admin vagy Csapattag');
    await expect(watchView({ role: 'olvaso', tabs: ['jatekok'] })).rejects.toThrow();
    await addLink(own, 'https://store.steampowered.com/app/555001/', { sourceType: 'kezi' });
    await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ('2026-10-01', '2026/10/01', 'done')`);
    await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, net_units_sold) VALUES ('2026-10-01', 'a', 555001, 5)`);
    expect((await watchView(dani)).ownSold.map((g) => g.id)).toEqual([own]);
    const tag = await watchView({ role: 'csapattag' });
    expect(tag.ownSold).toEqual([]); expect(tag.pick.some((g) => g.id === own)).toBe(true);
  });
});

describe('heti webes keresés (a Claude keres, az app ellenőriz)', () => {
  it('hetente kerül sorra; üres lista is eredmény, utána nem vár újra', async () => {
    await watch();
    expect((await pendingForChat() as unknown as { gameWatch: { open: number } }).gameWatch.open).toBe(1);
    const c = await watchForChat();
    expect(c.games).toHaveLength(1); expect(c.games[0]).toMatchObject({ gameId: own, developer: 'Kitalált Stúdió' });
    expect((await post([])).results[0]).toMatchObject({ ok: true, added: 0 });
    expect(await watchOpen()).toBe(0);
    await q(`UPDATE game_watch SET last_run_at = now() - interval '2 days'`);
    expect((await post([mention()])).results[0]).toMatchObject({ ok: false });
    await q(`UPDATE game_watch SET last_run_at = now() - interval '8 days'`);
    expect(await watchOpen()).toBe(1);
  });
  it('csak az oldalon szó szerint szereplő idézet fogadható el; kitalált szám, bolti és saját oldal nem', async () => {
    await watch();
    const r = (await post([mention(), mention({ url: PAGE + '?p=2', quote: 'The worst game ever made by anyone' }), mention({ url: PAGE + '?p=3', summary: '87% ajánlja.' }),
      mention({ url: 'https://store.steampowered.com/app/1/' }), mention({ url: 'https://arctavia.games/news' }), mention({ url: 'https://elerhetetlen.example/x' }), mention()])).results[0];
    expect(r.added).toBe(1);
    expect(r.skipped.map((s) => s.reason)).toEqual([expect.stringContaining('szó szerint nincs'), expect.stringContaining('szám'), expect.stringContaining('Bolti'), expect.stringContaining('Bolti'), expect.stringContaining('nem kérhető le'), expect.stringContaining('Már ismert')]);
    expect(fetched.some((u) => /steampowered|arctavia/.test(u))).toBe(false);
    const g = (await watchView(dani)).games[0];
    expect(g.praise.mentions).toHaveLength(1); expect(g.praise.mentions[0]).toMatchObject({ verified: true, place: 'vr-magazin.example' });
    expect(g.issues.mentions).toEqual([]);
    expect(g.changes.join('|')).toContain('Új említés 7 nap alatt: 1 (dicsér 1, panasz 0)');
  });
  it('Reddit / YouTube / TikTok oldalt az app nem nyit meg: „nem ellenőrzött”, és csak ha a részlet megnevezi a játékot', async () => {
    await watch();
    const r = (await post([
      mention({ url: 'https://www.reddit.com/r/vrjatek/1', title: 'Frost Harbor crashes', quote: 'it keeps crashing on Quest 3', tone: 'negativ' }),
      mention({ url: 'https://www.youtube.com/watch?v=abc123xyz00', title: 'Some video', quote: 'a really nice climbing game' }),
    ])).results[0];
    expect(r.added).toBe(1); expect(r.skipped[0].reason).toContain('nem nevezi meg'); expect(fetched).toEqual([]);
    expect((await watchView(dani)).games[0].issues.mentions[0]).toMatchObject({ verified: false, tone: 'negativ' });
  });
  it('„Nem rólunk szól”: eltűnik, és nem jön vissza', async () => {
    await watch(); await post([mention()]);
    const id = (await watchView(dani)).games[0].praise.mentions[0].id;
    await watchAction({ action: 'hide', mentionId: id }, dani);
    expect((await post([mention()])).results[0].added).toBe(0);
    expect((await watchView(dani)).games[0].praise.mentions).toEqual([]);
  });
  it('a végpont kulcs nélkül 401, hibás adatra 400', async () => {
    const req = (k: string | null, b?: unknown) => new Request('http://x/api/ingest/game-watch', { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: b ? JSON.stringify(b) : undefined });
    expect((await ingestGET(req(null))).status).toBe(401); expect((await ingestPOST(req(null, {}))).status).toBe(401);
    expect((await ingestGET(req(key))).status).toBe(200); expect((await ingestPOST(req(key, { games: [] }))).status).toBe(400);
  });
});

describe('kézi felvétel', () => {
  it('link nélkül többször is felvehető; hibás link és ismétlődő link nem', async () => {
    await watch();
    const m = (o: object) => watchAction(WatchAction.parse({ action: 'manual', gameId: own, place: 'Meta bolt', text: 'Túl rövid a játék.', tone: 'negativ', theme: 'tartalom', ...o }), dani);
    await m({}); await m({});
    await expect(m({ url: 'nem link' })).rejects.toThrow('https');
    await m({ url: 'https://www.tiktok.com/@x/video/1' }); await expect(m({ url: 'https://www.tiktok.com/@x/video/1' })).rejects.toThrow('már szerepel');
    expect((await watchView(dani)).games[0].issues.mentions).toHaveLength(3);
  });
});

describe('YouTube (hivatalos API)', () => {
  const NOW = new Date('2026-12-28T10:00:00Z');
  let calls: string[] = [];
  const stub = () => { calls = []; setYoutubeFetchForTests((async (u: string) => { calls.push(u); return new Response(JSON.stringify(u.includes('/search?') ? { items: [
    { id: { videoId: 'vidAAA0001' }, snippet: { title: 'Frost Harbor VR first look', description: '', channelId: 'UCother', channelTitle: 'Kitalált Csatorna', publishedAt: '2026-12-26T10:00:00Z' } },
    { id: { videoId: 'vidBBB0002' }, snippet: { title: 'Harbor tour in winter', description: 'frost everywhere', channelId: 'UCx', channelTitle: 'Utazó', publishedAt: '2026-12-26T10:00:00Z' } }] }
    : { items: [{ id: 'vidAAA0001', statistics: { viewCount: '1200' } }] })); }) as unknown as typeof fetch); };
  it('kulcs nélkül nem hív; kulccsal hetente egyszer, csak a játékot megnevező videó', async () => {
    await watch(); stub(); delete process.env.YOUTUBE_API_KEY;
    expect(await youtubeMentions(NOW)).toBe(0); expect(calls).toEqual([]);
    process.env.YOUTUBE_API_KEY = 'teszt';
    expect(await youtubeMentions(NOW)).toBe(1); expect(calls.filter((c) => c.includes('/search?'))).toHaveLength(1);
    await youtubeMentions(new Date(NOW.getTime() + 3 * 86400_000)); expect(calls.filter((c) => c.includes('/search?'))).toHaveLength(1);
    expect((await watchView(dani)).games[0].videos).toMatchObject([{ title: 'Frost Harbor VR first look', views: 1200, place: 'Kitalált Csatorna' }]);
  });
  it('30 napnál régebbi YouTube-adat törlődik; az elrejtett videó szövege is, de nem jön vissza', async () => {
    await watch(); stub(); process.env.YOUTUBE_API_KEY = 'teszt'; await youtubeMentions(NOW);
    const id = (await q1<{ id: string }>(`SELECT id FROM game_mentions`))!.id;
    await watchAction({ action: 'hide', mentionId: id }, dani);
    const later = new Date(NOW.getTime() + 31 * 86400_000);
    await purgeYoutube(later);
    expect(await q1(`SELECT title, views FROM game_mentions WHERE id = $1`, [id])).toMatchObject({ title: '', views: null });
    await youtubeMentions(later); expect((await watchView(dani)).games[0].videos).toEqual([]);
    await q(`UPDATE game_mentions SET hidden_at = NULL`); expect(await purgeYoutube(later)).toBe(1);
  });
});

describe('Steam-értékelések versenytárs nélkül', () => {
  const steamOn = () => { setMarketGapForTests(0); setMarketFetchForTests((async (u: string) => {
    if (/appreviews\/555001/.test(u)) return new Response(JSON.stringify(u.includes('num_per_page=0') ? { success: 1, query_summary: { total_reviews: 40, total_positive: 30, total_negative: 10 } }
      : { success: 1, reviews: u.includes('review_type=negative') ? [{ recommendationid: 'n1', language: 'english', review: 'Crashes a lot', timestamp_created: 1760000000, voted_up: false, author: {} }]
        : u.includes('review_type=positive') ? [{ recommendationid: 'p1', language: 'english', review: 'Great climbing', timestamp_created: 1760000000, voted_up: true, author: {} }] : [] }));
    return new Response('', { status: 404 }); }) as unknown as typeof fetch); };
  it('a figyelt játék értékeléseit versenytárs nélkül is elemezteti; a dicséret és a baj külön, idézettel; „jobbak / gyengébbek” nincs', async () => {
    await addLink(own, 'https://store.steampowered.com/app/555001/', { sourceType: 'kezi' }); steamOn();
    await expect(requestAnalysis(own, dani.id)).rejects.toThrow('versenytársat');
    await watch();
    expect(await requestWeeklyDue(5)).toBe(0);   // amíg nem tudjuk, hogy van nyilvános értékelése, nem kérünk elemzést
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive_pct, fetched_at) VALUES ($1,'steam',current_date - 7, 30, 80, now()), ($1,'steam',current_date, 40, 75, now())`, [own]);
    expect(await requestWeeklyDue(5)).toBe(1);
    const id = (await q1<{ id: string }>(`SELECT id FROM competitor_analyses WHERE status = 'chatre_var'`))!.id;
    expect((await analysisPayload(id))!.games).toHaveLength(1);
    const t = (label: string, category: string, kind: string, r: string) => ({ label, category, kind, perGame: [{ gameId: own, reviewIds: [r] }] });
    expect(await ingestAnalysis({ requestId: id, summary: 'A mászás tetszik, az összeomlás zavaró.', topics: [t('Jó mászás', 'iranyitas', 'dicseret', 'p1'), t('Összeomlik', 'stabilitas', 'hiba', 'n1')], featureMatrix: [], better: ['Mindenkinél jobb'], worse: [], unmetNeeds: [], actions: [] } as never, keyId)).toMatchObject({ ok: true });
    const g = (await watchView(dani)).games[0];
    expect(g.praise.topics).toMatchObject([{ label: 'Jó mászás', mentions: 1, n: 2, quote: 'Great climbing' }]);
    expect(g.issues.topics).toMatchObject([{ label: 'Összeomlik', quote: 'Crashes a lot' }]);
    expect(g.changes[0]).toMatch(/Steam-értékelés: 40, 75% pozitív \(.* óta \+10\)/);
    expect((await q1<{ b: unknown[] }>(`SELECT result->'better' AS b FROM competitor_analyses WHERE id = $1`, [id]))!.b).toEqual([]);
  });
});

it('játék-összevonáskor a figyelés és az említések átkerülnek', async () => {
  await watch(); await post([mention()]);
  const keep = await createGame({ name: 'Frost Harbor', origin: 'kezi' });
  await mergeGames(keep, own, dani.id);
  const g = (await watchView(dani)).games;
  expect(g.map((x) => x.id)).toEqual([keep]); expect(g[0].praise.mentions).toHaveLength(1);
});
