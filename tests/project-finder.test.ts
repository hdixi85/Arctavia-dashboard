import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { setYoutubeFetchForTests } from '@/lib/creators/youtube';
import { ytQuota, spendYt } from '@/lib/influencers/discovery';
import { listGames } from '@/lib/games';
import { gameCards, projInputOf } from '@/lib/game-cards';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { checkIdent, ingestProjectLeads, leadsForChat, nonQuestPlatforms, QUEST_RE, scanYoutubeProjects, webSourceOf, YT_PROJECT_QUERIES } from '@/lib/project-leads';
import { BANDS, DEFAULT_PROJ, projectScore, type ProjInput } from '@/lib/project-score';
import { getProjSettings, ProjSettingsIn, saveProjSettings } from '@/lib/project-score-db';
import { scoutForChat } from '@/lib/scout-vr';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Projektkereső (Dani 2026-12-17): YouTube (hivatalos API, alapból KI), Reddit / TikTok webkereséssel (a chat keres; az app ezeket az oldalakat nem kéri le),
 * külön Projekt-pont (100, admin állítja). Minden azonosítás szó szerinti idézettel; csak Quest-játék kerül be; levelet nem ír, döntést nem állít.
 */
let uid = '';
let keyId = '';
const env = { ...process.env };
let ytUrls: string[] = [];
let ytSearchStatus = 200;
const NOW = new Date('2026-12-17T10:00:00Z');

type Vid = { id: string; title: string; description: string; channel: string; views?: string };
let searchHits: Vid[] = [];
let videoData: Record<string, Vid> = {};

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  keyId = (await createIngestKey(uid, 'teszt')).id;
  ytUrls = []; ytSearchStatus = 200;
  searchHits = [
    { id: 'vidAAAA0001', title: 'Skyforge Arena – Official Meta Quest 3 Trailer', description: 'Skyforge Arena is coming to Meta Quest 3 in 2027. Made by Ember Pixel Studio.', channel: 'Ember Pixel', views: '12000' },
    { id: 'vidBBBB0002', title: 'Top 10 cooking recipes', description: 'Nothing about virtual worlds here.', channel: 'Chef' },
    { id: 'vidCCCC0003', title: 'My VR devlog #4', description: 'Working on Moss Hollow for PCVR (SteamVR). https://store.steampowered.com/app/7777/Moss_Hollow/', channel: 'Solo Dev', views: '900' },
  ];
  videoData = Object.fromEntries(searchHits.map((v) => [v.id, v]));
  setYoutubeFetchForTests((async (u: string) => {
    ytUrls.push(u);
    if (u.includes('/search?')) {
      if (ytSearchStatus !== 200) return new Response('{"error":{"errors":[{"reason":"quotaExceeded"}],"message":"quota"}}', { status: ytSearchStatus });
      return new Response(JSON.stringify({ items: searchHits.map((v) => ({ id: { videoId: v.id }, snippet: { title: v.title, description: v.description.slice(0, 100), channelTitle: v.channel, publishedAt: '2026-12-15T10:00:00Z' } })) }));
    }
    if (u.includes('/videos?')) {
      const ids = decodeURIComponent(/id=([^&]+)/.exec(u)?.[1] ?? '').split(',');
      return new Response(JSON.stringify({ items: ids.filter((i) => videoData[i]).map((i) => ({ id: i, snippet: { title: videoData[i].title, description: videoData[i].description, channelTitle: videoData[i].channel, publishedAt: '2026-12-15T10:00:00Z' },
        statistics: videoData[i].views ? { viewCount: videoData[i].views, likeCount: '10', commentCount: '2' } : {} })) }));
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch);
}, 30000);
afterEach(async () => { process.env = { ...env }; setYoutubeFetchForTests(null); await setAiMode('api').catch(() => {}); });
afterAll(closePool);

const enable = (keys: string[]) => q(`UPDATE scout_sources SET active = true WHERE key = ANY($1)`, [keys]);
const leadBy = (ext: string) => q1<{ id: string; status: string; game_id: string | null; reason: string; views: string | null }>(`SELECT id, status, game_id, reason, views FROM project_leads WHERE ext_id = $1`, [ext]);
const P: ProjInput = { quest: null, developer: '', publisher: '', hasStoreData: false, signals: { youtubeViews: null, sqRatings: null, metaRatings: null, steamReviews: null },
  dims: { piac: null, wishlist: null, keszultseg: null, csapat: null } };

describe('Projekt-pont (100, állítható)', () => {
  it('a hiányzó adat 0 pont; a súly szerint számol; az ajánlás a küszöbtől', () => {
    const empty = projectScore(P, DEFAULT_PROJ);
    expect(empty.total).toBe(0);
    expect(empty.missing).toBe(100);
    expect(empty.criteria.every((c) => c.points === 0 && c.note === 'nincs adat')).toBe(true);
    const full = projectScore({ quest: 'meta_store', developer: 'Ember Pixel', publisher: 'Ember Pixel', hasStoreData: true,
      signals: { youtubeViews: 150_000, sqRatings: null, metaRatings: null, steamReviews: null }, dims: { piac: 10, wishlist: null, keszultseg: 10, csapat: 10 } }, DEFAULT_PROJ);
    expect(full.total).toBe(100);
    expect(full.recommend).toBe(true);
    // 25 (VR: lead 6/10 → 15) + érdeklődés 5 000 nézés (6/10 → 12) = 27
    const mid = projectScore({ ...P, quest: 'lead', signals: { ...P.signals, youtubeViews: 5000 } }, DEFAULT_PROJ);
    expect(mid.criteria.find((c) => c.key === 'vr')).toMatchObject({ rating: 6, points: 15 });
    expect(mid.criteria.find((c) => c.key === 'erdeklodes')).toMatchObject({ rating: 6, points: 12, note: 'YouTube: 5 000 megtekintés' });
    expect(mid.total).toBe(27);
    expect(mid.recommend).toBe(false);
  });
  it('érdeklődés: a legjobb mért jel; mért szám nélkül a Publisher Score közönség-szempontja', () => {
    const r = projectScore({ ...P, signals: { youtubeViews: 900, sqRatings: 60, metaRatings: 5, steamReviews: null } }, DEFAULT_PROJ);
    expect(r.criteria.find((c) => c.key === 'erdeklodes')).toMatchObject({ rating: 8, note: 'SideQuest: 60 értékelés' });
    const w = projectScore({ ...P, dims: { ...P.dims, wishlist: 4 } }, DEFAULT_PROJ);
    expect(w.criteria.find((c) => c.key === 'erdeklodes')).toMatchObject({ rating: 4, points: 8 });
    // sávhatárok
    expect(BANDS.youtubeViews[0]).toEqual([100_000, 10]);
  });
  it('kiadó: más kiadó → 0; bolti adat szerint saját kiadás → 10; bolti adat nélkül nincs adat', () => {
    const k = (i: Partial<ProjInput>) => projectScore({ ...P, ...i }, DEFAULT_PROJ).criteria.find((c) => c.key === 'kiado')!;
    expect(k({ developer: 'Edge Labs', publisher: 'Big Pub', hasStoreData: true })).toMatchObject({ rating: 0, note: 'már van kiadója: Big Pub' });
    expect(k({ developer: 'Nova Forge Studio', publisher: 'Nova Forge', hasStoreData: true })).toMatchObject({ rating: 10 });
    expect(k({ developer: 'X', publisher: '', hasStoreData: true })).toMatchObject({ rating: 10, note: 'a boltban nincs kiadó' });
    expect(k({ developer: 'X', publisher: '', hasStoreData: false })).toMatchObject({ rating: null });
  });
  it('beállítás: csak 100-as összeg; mentés + naplózás; a pont az új súllyal számol', async () => {
    expect(ProjSettingsIn.safeParse({ weights: { ...DEFAULT_PROJ.weights, vr: 30 }, recommend: 60 }).success).toBe(false);
    const ok = ProjSettingsIn.parse({ weights: { vr: 40, erdeklodes: 20, kiado: 10, mufaj: 10, keszultseg: 10, csapat: 10 }, recommend: 50 });
    await saveProjSettings(ok, uid);
    const s = await getProjSettings();
    expect(s).toEqual(ok);
    expect(projectScore({ ...P, quest: 'meta_store' }, s).total).toBe(40);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'project_score_settings'`))!.n).toBe(1);
  });
});

describe('YouTube-keresés (hivatalos API)', () => {
  it('alapból KI: nem kérdez semmit', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    const r = await scanYoutubeProjects(NOW);
    expect(r.ran).toBe(false);
    expect(ytUrls).toHaveLength(0);
  });
  it('bekapcsolva, kulcs nélkül: kiírja, hogy kulcs kell, és nem próbálkozik újra aznap', async () => {
    delete process.env.YOUTUBE_API_KEY;
    await enable(['yt_projects']);
    const r = await scanYoutubeProjects(NOW);
    expect(r.note).toMatch(/Nincs YouTube-kulcs/);
    expect(ytUrls).toHaveLength(0);
    expect((await scanYoutubeProjects(NOW)).note).toBe('Ma már futott.');
  });
  it('bekapcsolva: keresőszavanként 1 keresés, a nem VR-es videó kimarad, a nézettség mentődik, a keret könyvelődik', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    await enable(['yt_projects']);
    const r = await scanYoutubeProjects(NOW);
    expect(r.searches).toBe(YT_PROJECT_QUERIES.length);
    expect(r.added).toBe(2);
    expect(ytUrls.filter((u) => u.includes('/search?'))).toHaveLength(YT_PROJECT_QUERIES.length);
    expect(ytUrls.every((u) => !u.includes('reddit') && !u.includes('tiktok'))).toBe(true);
    expect(await leadBy('vidBBBB0002')).toBeNull();
    expect(await leadBy('vidAAAA0001')).toMatchObject({ status: 'uj', views: '12000' });
    const qz = await ytQuota(NOW);
    expect(qz.searches).toBe(YT_PROJECT_QUERIES.length);
    expect(qz.projectSearches).toBe(YT_PROJECT_QUERIES.length);
    expect((await q1<{ last_result: string }>(`SELECT last_result FROM scout_sources WHERE key = 'yt_projects'`))!.last_result).toMatch(/2 új videó/);
    // aznap másodszor nem keres (a kézi „Átnézés most” sem lépi túl a napi keretet)
    ytUrls = [];
    expect((await scanYoutubeProjects(NOW)).ran).toBe(false);
    expect(ytUrls).toHaveLength(0);
  });
  it('a közös napi 100 keresésből nem vesz el többet: ha elfogyott, nem keres', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    await enable(['yt_projects']);
    await spendYt(NOW, { searches: 100 });
    const r = await scanYoutubeProjects(NOW);
    expect(r.searches).toBe(0);
    expect(r.note).toMatch(/keret elfogyott/);
    expect(ytUrls.filter((u) => u.includes('/search?'))).toHaveLength(0);
  });
  it('kvóta-hiba (403 quota): leáll, holnap folytatja', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    await enable(['yt_projects']);
    ytSearchStatus = 403;
    const r = await scanYoutubeProjects(NOW);
    expect(r.searches).toBe(1);
    expect(r.note).toMatch(/napi kerete elfogyott/);
  });
});

describe('Azonosítás idézettel + Quest-szabály', () => {
  const text = 'Skyforge Arena – Official Meta Quest 3 Trailer\nSkyforge Arena is coming to Meta Quest 3 in 2027. Made by Ember Pixel Studio. https://www.meta.com/experiences/1234567890/';
  it('csak szó szerinti idézet fogadható el; a Quest-említés kell; a bolti link a szövegben legyen', () => {
    const ok = checkIdent({ gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena is coming to Meta Quest 3', developer: 'Ember Pixel Studio', developerQuote: 'Made by Ember Pixel Studio',
      platformQuote: 'coming to Meta Quest 3 in 2027', storeUrl: 'https://www.meta.com/experiences/1234567890/' }, text);
    expect(ok).toEqual({ ok: true, name: 'Skyforge Arena', developer: 'Ember Pixel Studio', quest: true, storeUrl: 'https://www.meta.com/experiences/1234567890/', platforms: ['Quest'] });
    expect(checkIdent({ gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena launches on Steam', developer: '', developerQuote: '', platformQuote: '', storeUrl: '' }, text)).toMatchObject({ ok: false });
    // a név nincs benne az idézetben
    expect(checkIdent({ gameName: 'Other Game', gameQuote: 'Skyforge Arena is coming to Meta Quest 3', developer: '', developerQuote: '', platformQuote: '', storeUrl: '' }, text)).toMatchObject({ ok: false });
    // kitalált fejlesztő és kitalált bolti link kimarad (a többi marad)
    const part = checkIdent({ gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena is coming to Meta Quest 3', developer: 'Big Corp', developerQuote: 'Made by Big Corp',
      platformQuote: 'available on PCVR', storeUrl: 'https://store.steampowered.com/app/999/' }, text);
    expect(part).toMatchObject({ ok: true, developer: '', quest: false, storeUrl: null });
    expect(QUEST_RE.test('Quest 3S')).toBe(true);
    expect(QUEST_RE.test('a quest for glory')).toBe(false);
  });
  it('webes forrás: csak https reddit.com / tiktok.com', () => {
    expect(webSourceOf('https://www.reddit.com/r/OculusQuest/comments/abc/my_game/')).toBe('reddit');
    expect(webSourceOf('https://www.tiktok.com/@dev/video/123')).toBe('tiktok');
    expect(webSourceOf('http://reddit.com/r/x')).toBeNull();
    expect(webSourceOf('https://reddit.com.evil.example/r/x')).toBeNull();
    expect(webSourceOf('https://example.com/r/x')).toBeNull();
  });
});

describe('A chat feldolgozása (betöltési kulccsal)', () => {
  const scan = async () => { process.env.YOUTUBE_API_KEY = 'teszt'; await enable(['yt_projects']); await scanYoutubeProjects(NOW); };
  it('pending + GET: a nyitott videók és a webkeresés beállítása; levél / döntés nincs benne', async () => {
    await scan();
    const p = await pendingForChat();
    expect(p.projectLeads).toMatchObject({ open: 2, webSearch: false, fetch: '/api/ingest/project-leads' });
    const g = await leadsForChat();
    expect(g.leads.map((l) => l.title)).toContain('Skyforge Arena – Official Meta Quest 3 Trailer');
    expect(g.leads[0].views).toBe(12000);   // a legnézettebb elöl
    expect(g.web.active).toBe(false);
    expect(g.howTo.join(' ')).toMatch(/NE nyisd meg/);
  });
  it('„jatek” idézettel + Quest → új felderített adatlap (Quest VR, YouTube-videóval); a projektkereső kártyáján Projekt-ponttal', async () => {
    await scan();
    const a = (await leadBy('vidAAAA0001'))!;
    const before = (await q1<{ n: string }>(`SELECT (SELECT count(*) FROM mail_threads) + (SELECT count(*) FROM todos) + (SELECT count(*) FROM task_suggestions) + (SELECT count(*) FROM drafts) AS n`))!.n;
    const r = await ingestProjectLeads({ items: [{ leadId: a.id, verdict: 'jatek', reason: 'trailer', gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena is coming to Meta Quest 3',
      developer: 'Ember Pixel Studio', developerQuote: 'Made by Ember Pixel Studio', platformQuote: 'coming to Meta Quest 3 in 2027' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, status: 'jatek', created: true });
    const g = (await q1<{ id: string; origin: string; stage: string; platforms: string[]; platform_group: string; developer: string }>(
      `SELECT id, origin, stage, platforms, platform_group, developer FROM games WHERE name = 'Skyforge Arena'`))!;
    expect(g).toMatchObject({ origin: 'scout', stage: 'felderitve', platforms: ['Quest'], platform_group: 'vr', developer: 'Ember Pixel Studio' });
    expect((await leadBy('vidAAAA0001'))!.game_id).toBe(g.id);
    expect((await q<{ kind: string }>(`SELECT kind FROM game_links WHERE game_id = $1`, [g.id])).map((l) => l.kind)).toEqual(['trailer']);
    // levelet, levéltervet, feladatot nem hoz létre; döntést nem állít
    expect((await q1<{ n: string }>(`SELECT (SELECT count(*) FROM mail_threads) + (SELECT count(*) FROM todos) + (SELECT count(*) FROM task_suggestions) + (SELECT count(*) FROM drafts) AS n`))!.n).toBe(before);
    expect((await q1<{ scout_decision: string | null }>(`SELECT scout_decision FROM games WHERE id = $1`, [g.id]))!.scout_decision).toBeNull();
    // a projektkereső nézetben a kártya: Projekt-pont (VR 6/10 a szövegből, érdeklődés 12 000 nézés → 6/10 (5 000–25 000 sáv)), forrás: YouTube, videó
    const games = await listGames({ scout: 'nyitott', stage: '', limit: 300 });
    const card = (await gameCards(games, true)).find((c) => c.id === g.id)!;
    expect(card.scoreOf).toBe(100);
    expect(card.scout!.project.criteria.find((c) => c.key === 'vr')).toMatchObject({ rating: 6 });
    expect(card.scout!.project.criteria.find((c) => c.key === 'erdeklodes')).toMatchObject({ rating: 6, note: 'YouTube: 12 000 megtekintés' });
    expect(card.score).toBe(card.scout!.project.total);
    expect(card.scout!.project.total).toBe(27);   // 15 + 12, a többi nincs adat (0)
    expect(card.scout!.sources.map((x) => x.label)).toContain('YouTube');
    expect(card.scout!.leads[0]).toMatchObject({ label: 'YouTube', unverified: false, views: 12000 });
    expect(card.videos.length).toBe(1);
    // a chat pontozásához a videó szövege a kontextusban (idézhető)
    const sc = await scoutForChat();
    const ctx = sc.games.find((x) => x.gameId === g.id)!.context;
    expect(ctx).toContain('lead.youtube.title=Skyforge Arena – Official Meta Quest 3 Trailer');
    expect(ctx).toContain('not verified in a store');
  });
  it('Quest-említés nélkül is megjelenik (Dani 2026-12-18): adatlap a szövegből vett platformmal, „Quest-változat nem említve”, VR-pont 0', async () => {
    await scan();
    const c = (await leadBy('vidCCCC0003'))!;
    const r = await ingestProjectLeads({ items: [{ leadId: c.id, verdict: 'jatek', reason: 'devlog', gameName: 'Moss Hollow', gameQuote: 'Working on Moss Hollow for PCVR', platformQuote: 'Moss Hollow for PCVR (SteamVR)' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, status: 'jatek', created: true, quest: false });
    const g = (await q1<{ id: string; platforms: string[]; platform_group: string; origin: string }>(`SELECT id, platforms, platform_group, origin FROM games WHERE name = 'Moss Hollow'`))!;
    expect(g).toMatchObject({ platforms: ['PC VR'], platform_group: 'vr', origin: 'scout' });
    expect(await q1(`SELECT 1 FROM scout_excluded WHERE name = 'Moss Hollow'`)).toBeNull();
    // a projektkereső / új vizsgált játékok listájában is ott van, a kártyán jelölve
    const list = await listGames({ scout: 'nyitott' });
    expect(list.map((x) => x.name)).toContain('Moss Hollow');
    const card = (await gameCards(list.filter((x) => x.name === 'Moss Hollow'), true))[0];
    expect(card.scout!.noQuest).toBe('PC VR');
    const vr = card.scout!.project.criteria.find((x) => x.key === 'vr')!;
    expect(vr).toMatchObject({ rating: 0, points: 0 });
    expect(vr.note).toMatch(/Quest-változat nem említve/);
    // Quest-játéknál nincs jelölés
    const a = (await leadBy('vidAAAA0001'))!;
    await ingestProjectLeads({ items: [{ leadId: a.id, verdict: 'jatek', reason: 'trailer', gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena – Official Meta Quest 3 Trailer', platformQuote: 'Official Meta Quest 3 Trailer' }] }, keyId);
    const l2 = await listGames({ scout: 'nyitott' });
    const c2 = (await gameCards(l2.filter((x) => x.name === 'Skyforge Arena'), true))[0];
    expect(c2.scout!.noQuest).toBeNull();
  });
  it('Quest nélküli platform a szövegből: PC VR / PS VR2 / VR', () => {
    expect(nonQuestPlatforms('Out now on SteamVR')).toEqual(['PC VR']);
    expect(nonQuestPlatforms('Coming to PSVR2 next year')).toEqual(['PS VR2']);
    expect(nonQuestPlatforms('PC VR and PS VR2 versions')).toEqual(['PC VR', 'PS VR2']);
    expect(nonQuestPlatforms('my new VR game devlog')).toEqual(['VR']);
  });
  it('bolti link a leírásban → a meglévő adatlaphoz kerül (nem duplikál); nem igazolható idézet → nyitva marad, a sor végére', async () => {
    await scan();
    const ex = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage) VALUES ('Moss Hollow', 'moss hollow', '{Quest}', 'vr', 'scout', 'felderitve') RETURNING id`))!.id;
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/7777/', 'https://store.steampowered.com/app/7777', '7777', 'scout')`, [ex]);
    const c = (await leadBy('vidCCCC0003'))!, a = (await leadBy('vidAAAA0001'))!;
    const r = await ingestProjectLeads({ items: [
      { leadId: c.id, verdict: 'jatek', reason: 'devlog', gameName: 'Moss Hollow', gameQuote: 'Working on Moss Hollow for PCVR', storeUrl: 'https://store.steampowered.com/app/7777/Moss_Hollow/' },
      { leadId: a.id, verdict: 'jatek', reason: 'x', gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena arrives on Steam next week' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, status: 'jatek', gameId: ex, created: false });
    expect(r.results[1]).toMatchObject({ ok: false });
    expect(await leadBy('vidAAAA0001')).toMatchObject({ status: 'uj', reason: expect.stringMatching(/^Nem igazolható/) });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE name = 'Moss Hollow'`))!.n).toBe(1);
  });
  it('„nem_jatek” → lezárva, nem kerül vissza a listába', async () => {
    await scan();
    const a = (await leadBy('vidAAAA0001'))!;
    await ingestProjectLeads({ items: [{ leadId: a.id, verdict: 'nem_jatek', reason: 'toplista' }] }, keyId);
    expect(await leadBy('vidAAAA0001')).toMatchObject({ status: 'nem_jatek', reason: 'toplista' });
    expect((await leadsForChat()).leads.map((l) => l.leadId)).not.toContain(a.id);
  });
  it('Reddit / TikTok: csak bekapcsolva; az idézet a beküldött találatból; idegen host elutasítva; az app nem kér le semmit', async () => {
    const calls: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (u: string) => { calls.push(String(u)); return new Response('no', { status: 500 }); }) as unknown as typeof fetch;
    try {
      const w = { url: 'https://www.reddit.com/r/OculusQuest/comments/abc/lantern_keep/', title: 'I made Lantern Keep, a cozy castle builder for Quest 3',
        snippet: 'Lantern Keep is out on SideQuest today, built solo over two years for Meta Quest 3.', gameName: 'Lantern Keep', gameQuote: 'Lantern Keep is out on SideQuest today',
        platformQuote: 'built solo over two years for Meta Quest 3' };
      let r = await ingestProjectLeads({ web: [w] }, keyId);
      expect(r.results[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/ki van kapcsolva/) });
      await enable(['web_projects']);
      r = await ingestProjectLeads({ web: [w, { ...w, url: 'https://example.com/r/x', gameName: 'X' }, { ...w, url: 'https://www.tiktok.com/@dev/video/1', gameName: 'Fake', gameQuote: 'Fake is out on Quest' }] }, keyId);
      expect(r.results[0]).toMatchObject({ ok: true, status: 'jatek', created: true });
      expect(r.results[1]).toMatchObject({ ok: false, reason: expect.stringMatching(/reddit\.com vagy tiktok\.com/) });
      expect(r.results[2]).toMatchObject({ ok: false });
      expect(calls).toHaveLength(0);
      const g = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Keep'`))!;
      const games = await listGames({ scout: 'nyitott', stage: '', limit: 300 });
      const card = (await gameCards(games, false)).find((c) => c.id === g.id)!;
      expect(card.scout!.leads[0]).toMatchObject({ label: 'Reddit', unverified: true });
      // ugyanaz a találat újra: már ismert, nem lesz második adatlap
      r = await ingestProjectLeads({ web: [w] }, keyId);
      expect(r.results[0]).toMatchObject({ ok: true, status: 'jatek', reason: 'Már ismert találat.' });
      expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE name = 'Lantern Keep'`))!.n).toBe(1);
    } finally { globalThis.fetch = orig; }
  });
  it('azonos név, más (vagy ismeretlen) fejlesztő → új adatlap + összevonási javaslat (a Claude dönti el)', async () => {
    await scan();
    await q(`INSERT INTO games (name, norm_name, developer, platforms, platform_group, origin, stage) VALUES ('Skyforge Arena', 'skyforge arena', 'Other Team', '{PC}', 'pc', 'pitch', 'uj_megkereses')`);
    const a = (await leadBy('vidAAAA0001'))!;
    const r = await ingestProjectLeads({ items: [{ leadId: a.id, verdict: 'jatek', reason: 't', gameName: 'Skyforge Arena', gameQuote: 'Skyforge Arena is coming to Meta Quest 3',
      developer: 'Ember Pixel Studio', developerQuote: 'Made by Ember Pixel Studio', platformQuote: 'coming to Meta Quest 3 in 2027' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, created: true });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_merge_suggestions`))!.n).toBe(1);
  });
});

describe('Projekt-pont bemenete a kártya adataiból', () => {
  it('Meta-bolt / SideQuest / csak szöveg; a mért jelek a legnagyobb értékkel; a Publisher Score szempontjai', () => {
    const base = { developer: 'A', publisher: '', store_check: null, steam_reviews: null };
    expect(projInputOf(base, [{ kind: 'quest', url: 'https://www.meta.com/experiences/1/' }], [], null, [], {}).quest).toBe('meta_store');
    expect(projInputOf(base, [{ kind: 'store', url: 'https://sidequestvr.com/app/5/x' }], [], null, [], {}).quest).toBe('sidequest');
    expect(projInputOf(base, [], [], null, [{ source: 'youtube', url: 'u', title: 't', channel: 'c', views: 10 }, { source: 'youtube', url: 'v', title: 't', channel: 'c', views: 300 }], {}))
      .toMatchObject({ quest: 'lead', signals: { youtubeViews: 300 } });
    // projektkereső, Quest-változat nem említve (Dani 2026-12-18)
    expect(projInputOf({ ...base, platforms: ['PC VR'] }, [], [], null, [{ source: 'youtube', url: 'u', title: 't', channel: 'c', views: 10 }], {}).quest).toBe('nincs');
    expect(projInputOf({ ...base, platforms: ['Quest'] }, [], [], null, [{ source: 'youtube', url: 'u', title: 't', channel: 'c', views: 10 }], {}).quest).toBe('lead');
    expect(projInputOf(base, [], [{ native: true, meta: false, ratingCount: 40 }, { native: false, meta: true, ratingCount: 999 }], null, [], { piac: { rating: 7 }, csapat: { rating: null } }))
      .toMatchObject({ quest: 'meta_store', signals: { sqRatings: 40 }, dims: { piac: 7, csapat: null } });
    const meta = { ok: true, publisher: 'Big Pub', creator: 'Tiny Dev', ratingCount: 120 } as never;
    expect(projInputOf({ ...base, developer: '' }, [], [], meta, [], {})).toMatchObject({ quest: 'meta_store', developer: 'Tiny Dev', publisher: 'Big Pub', hasStoreData: true, signals: { metaRatings: 120 } });
  });
});
