import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { gameWatchTick } from '@/lib/game-watch';
import { addLink, createGame, mergeGames, SCOUT_BASE_SQL } from '@/lib/games';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { pendingForChat } from '@/lib/ingest';
import {
  addAsset, addEvent, addItem, addProfile, activationMissing, canonical, composePost, gameMarketing, ingestMarketing, ItemFields, itemAction, itemProblems, manifestHash, marketingForChat, MarketingIngest, marketingOpen, marketingOverview,
  marketingTick, packageAction, packageProblems, pilotTick, refreshStoreFacts, requestPackage, studioTick, trackedLink, unsourced, updateAsset, updateProfile, weekBounds, weekOf, type CheckCtx, type CheckItem,
} from '@/lib/marketing-plan';
import { apiDenied, hasArea, pageArea } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Heti marketingcsomag (V1.8 12., 12.1; Dani 2026-12-22: COVR, „ott még emberi jóváhagyásokkal”) – az app semmit nem publikál. */
const NOW = new Date('2026-12-10T09:00:00+01:00');   // csütörtök
const WEEK = '2026-12-14';
const at = (d: string) => `2026-12-${d}:00+01:00`;

describe('tiszta szabályok', () => {
  const ctx = (o: Partial<CheckCtx> = {}): CheckCtx => ({ confirmed: ['Orbit Dash', 'Up to 4 players in co-op'], store: ['A tactical shooter with 12 weapons. Coming in 2026.'], avoidTerms: ['secret boss'], channels: ['youtube', 'instagram', 'reddit', 'x'], languages: ['en'],
    embargoUntil: null, rightsOk: true, profileStatus: 'aktiv', weekStart: weekBounds(WEEK).from, weekEnd: weekBounds(WEEK).to, now: NOW, ...o });
  const item = (o: Partial<CheckItem> = {}): CheckItem => ({ channel: 'youtube', place: '', language: 'en', hook: '', title: 'Breach the room', body: 'Clear every corner with up to 4 friends.', cta: 'Wishlist it on Steam.', hashtags: ['VR'], link: 'https://store.steampowered.com/app/1/',
    scheduledAt: new Date(at('15T18:00')), asset: { kind: 'video', rightsOk: true, archived: false }, ...o });
  const codes = (i: CheckItem, c = ctx()) => itemProblems(i, c).map((p) => p.code);

  it('hét: hétfőtől hétfőig, budapesti idő szerint (óraátállításnál is)', () => {
    expect(weekOf(NOW)).toBe('2026-12-07');
    expect(weekOf(NOW, 1)).toBe(WEEK);
    expect(weekOf(new Date('2026-12-13T23:30:00+01:00'))).toBe('2026-12-07');
    expect(weekOf(new Date('2026-12-14T00:10:00+01:00'))).toBe(WEEK);
    expect(weekBounds(WEEK).from.toISOString()).toBe('2026-12-13T23:00:00.000Z');
    const dst = weekBounds('2027-03-22');
    expect((dst.to.getTime() - dst.from.getTime()) / 3_600_000).toBe(167);
  });
  it('szám és dátum csak forrásból: a bolti szövegből szám igen, évszám / hónap / negyedév nem', () => {
    expect(unsourced('12 weapons, 4 players', ['Up to 4 players'], ['with 12 weapons'])).toEqual([]);
    expect(unsourced('Coming in 2026', [], ['Coming in 2026.'])).toEqual(['2026']);
    expect(unsourced('Out in Q1 2027', ['Launching Q1 2027'], [])).toEqual([]);
    expect(unsourced('Out in Q2 2027', ['Launching Q1 2027'], [])).toEqual(['Q2']);
    expect(unsourced('30 weapons this January', ['4 players'], ['12 weapons'])).toEqual(['30', 'January']);
    expect(unsourced('You may march in together', [], [])).toEqual([]);      // ige, nem hónap
    expect(unsourced('Playable in May', [], [])).toEqual(['in May']);
  });
  it('poszt-ellenőrzés: jó poszt hibátlan; minden szabály külön megfogja', () => {
    expect(itemProblems(item(), ctx())).toEqual([]);
    expect(codes(item({ body: '' }))).toEqual(['szoveg']);
    expect(codes(item({ title: '' }))).toEqual(['szoveg']);
    expect(codes(item({ body: 'Hi {{name}}' }))).toContain('szoveg');
    expect(codes(item({ body: 'See https://x.example now' }))).toContain('szoveg');
    expect(codes(item({ body: 'Over 90 weapons.' }))).toEqual(['teny']);
    expect(codes(item({ body: 'Now on sale.' }))).toEqual(['teny']);
    expect(codes(item({ body: 'Now on sale.' }), ctx({ confirmed: ['On sale until Sunday'] }))).toEqual([]);
    expect(codes(item({ body: 'Meet the Secret Boss.' }))).toEqual(['embargo']);
    expect(codes(item(), ctx({ embargoUntil: at('16T00:00') }))).toEqual(['embargo']);
    expect(codes(item(), ctx({ embargoUntil: at('15T17:00') }))).toEqual([]);
    expect(codes(item(), ctx({ rightsOk: false }))).toEqual(['jog']);
    expect(codes(item(), ctx({ profileStatus: 'szunetel' }))).toEqual(['profil']);
    expect(codes(item({ language: 'de' }))).toEqual(['profil']);
    expect(codes(item({ channel: 'tiktok' }))).toEqual(['profil']);
    expect(codes(item({ asset: null }))).toEqual(['anyag']);
    expect(codes(item({ asset: { kind: 'kep', rightsOk: true, archived: false } }))).toEqual(['anyag']);
    expect(codes(item({ asset: { kind: 'video', rightsOk: false, archived: false } }))).toEqual(['anyag']);
    expect(codes(item({ asset: { kind: 'video', rightsOk: true, archived: true } }))).toEqual(['anyag']);
    expect(codes(item({ scheduledAt: new Date(at('21T00:00')) }))).toEqual(['ido']);
    expect(codes(item(), ctx({ now: new Date(at('15T18:00')) }))).toEqual(['ido']);
    expect(codes(item({ channel: 'reddit', place: '' }))).toEqual(['szoveg']);
    expect(codes(item({ channel: 'reddit', place: 'r/oculus' }))).toEqual([]);
    expect(codes(item({ channel: 'x', title: '', body: 'a'.repeat(300), asset: null }))).toEqual(['szoveg']);
    expect(codes(item({ hashtags: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toEqual(['szoveg']);
  });
  it('csomag: heti darabszám, csatornánként naponta egy, ismételt és korábban használt szöveg', () => {
    const p = (channel: 'youtube' | 'reddit', day: string, body: string, place = '') => ({ channel, place, day, body });
    expect(packageProblems([p('youtube', '2026-12-14', 'a'), p('youtube', '2026-12-15', 'b')], 2)).toEqual([]);
    expect(packageProblems([p('youtube', '2026-12-14', 'a'), p('youtube', '2026-12-15', 'b')], 1)).toHaveLength(1);
    expect(packageProblems([p('youtube', '2026-12-14', 'a'), p('youtube', '2026-12-14', 'b')], 5)).toHaveLength(1);
    expect(packageProblems([p('reddit', '2026-12-14', 'a', 'r/a1'), p('reddit', '2026-12-14', 'b', 'r/b1')], 5)).toEqual([]);
    expect(packageProblems([p('youtube', '2026-12-14', 'Go now!'), p('youtube', '2026-12-15', 'go NOW')], 5)).toHaveLength(1);
    expect(packageProblems([p('youtube', '2026-12-14', 'Go now!')], 5, [{ channel: 'youtube', body: 'go now' }])).toHaveLength(1);
    expect(packageProblems([p('youtube', '2026-12-14', 'Go now!')], 5, [{ channel: 'reddit', body: 'go now' }])).toEqual([]);
  });
  it('bolti link forrás-jelöléssel; Instagramon a link nem kerül a szövegbe; a jegyzék ujjlenyomata sorrendfüggetlen', () => {
    expect(trackedLink('https://store.steampowered.com/app/1/', 'tiktok', 'week-x')).toBe('https://store.steampowered.com/app/1/?utm_source=tiktok&utm_medium=social&utm_campaign=week-x');
    expect(trackedLink('http://store.steampowered.com/app/1/', 'tiktok', 'w')).toBe('');
    expect(composePost(item({ hashtags: ['#VR', 'vr shooter'] }))).toBe('Clear every corner with up to 4 friends.\n\nWishlist it on Steam.\n\nhttps://store.steampowered.com/app/1/\n\n#VR #vrshooter');
    expect(composePost(item({ channel: 'instagram' }))).not.toContain('https://');
    expect(canonical({ b: 1, a: [{ d: null, c: 'x' }] })).toBe('{"a":[{"c":"x","d":null}],"b":1}');
    expect(manifestHash({ a: 1, b: 2 })).toBe(manifestHash({ b: 2, a: 1 }));
  });
  it('jogosultság: csak Admin és Csapattag', () => {
    const who = (role: string) => ({ id: 'x', role, areas: null }) as never;
    expect(apiDenied(who('csapattag'), 'POST', '/api/marketing/packages/abc')).toBeNull();
    for (const r of ['kozremukodo', 'olvaso', 'tesztelo']) {
      expect(apiDenied(who(r), 'POST', '/api/marketing/packages/abc'), r).not.toBeNull();
      expect(hasArea(who(r), pageArea('/marketing')!), r).toBe(false);
    }
  });
});

describe('adatbázis', () => {
  let admin = { id: '', role: 'admin' }, team = { id: '', role: 'csapattag' }, game = '', video = '';
  const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { code?: string; message: string }; } };
  const n = async (sql: string, p: unknown[] = []) => Number((await q1<{ n: string }>(sql, p))!.n);
  const steamData = { name: 'COVR', is_free: false, developers: ['XREAL Games'], publishers: ['XREAL Games'], short_description: 'A tactical VR shooter with 12 weapons. Coming in 2026.', header_image: 'https://cdn.example/h.jpg',
    release_date: { date: 'Q1 2027', coming_soon: true }, genres: [{ description: 'Action' }], categories: [{ description: 'VR Only' }], movies: [{ name: 'Reveal', thumbnail: 'https://shared.akamai.steamstatic.com/t.jpg', hls_h264: 'https://video.akamai.steamstatic.com/store_trailers/1/hls_264_master.m3u8?t=1', highlight: true }] };
  let steamDown = false, steamCalls = 0;
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    team = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'csapattag' LIMIT 1`))!.id, role: 'csapattag' };
    steamDown = false; steamCalls = 0;
    setMarketGapForTests(0);
    setMarketFetchForTests((async (u: string) => {
      steamCalls++;
      if (steamDown) return new Response('', { status: 500 });
      if (/appids=4541330/.test(u)) return new Response(JSON.stringify({ 4541330: { success: true, data: steamData } }));
      if (/GetNewsForApp/.test(u)) return new Response(JSON.stringify({ appnews: { newsitems: [{ gid: '1', title: 'Welcome to COVR', url: 'https://store.example/n1', date: 1765200000, feedname: 'steam_community_announcements' }] } }));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch);
    game = await createGame({ name: 'Orbit Dash', origin: 'kezi' });
  }, 30000);
  afterEach(() => setMarketFetchForTests(null));
  afterAll(async () => { await closePool(); });

  /** aktív profil: 2 elfogadott állítás, engedélyezett videó, YouTube + Reddit, heti 3 poszt */
  const ready = async (o: Record<string, unknown> = {}) => {
    await addProfile({ gameId: game, steamUrl: '' }, admin);
    await q(`UPDATE marketing_profiles SET ai_pending = false, store_facts = $2 WHERE game_id = $1`, [game, JSON.stringify({ url: 'https://store.steampowered.com/app/77/', name: 'Orbit Dash', description: 'Fast arena shooter.', genres: ['Action'], releaseText: null, comingSoon: true, news: [] })]);
    await updateProfile(game, { audience: 'VR-játékosok', tone: 'lendületes', usp: 'gyors', channels: ['youtube', 'reddit'], postsPerWeek: 3, rightsOk: true, claims: [{ text: 'Up to 4 players in co-op', ok: true }], ...o }, admin);
    video = await addAsset(game, { kind: 'video', title: 'Klip', url: 'https://www.youtube.com/watch?v=abcdefghijk', note: '', rightsOk: true }, admin);
    await updateProfile(game, { status: 'aktiv' }, admin);
  };
  const post = (o: Record<string, unknown> = {}) => ItemFields.parse({ channel: 'youtube', scheduledAt: at('15T18:00'), title: 'Breach the room', body: 'Clear every corner with up to 4 friends.', cta: 'Wishlist it on Steam.', hashtags: ['VR'], assetId: video, summary: 'Rövid harci klip.', ...o });
  const pkgIn = (id: string, items: unknown[], o: Record<string, unknown> = {}) => MarketingIngest.parse({ packages: [{ id, goal: 'Kívánságlista', summary: 'Két rövid poszt a co-op játékról.', market: 'angol', learnings: 'Még nincs mért adat.', items, ...o }] });
  const reddit = (o: Record<string, unknown> = {}) => post({ channel: 'reddit', place: 'r/oculus', scheduledAt: at('16T18:00'), title: 'We are building a co-op shooter', body: 'We are the developers. Ask us anything about co-op.', assetId: null, ...o });
  const written = async (items = [post(), reddit()]) => { const id = await requestPackage(game, WEEK, '', team, NOW); const r = await ingestMarketing(pkgIn(id, items), NOW); expect(r.rejected).toEqual([]); return id; };
  const items = async (pid: string) => q<{ id: string; status: string; version: number; channel: string; link: string; approval_id: string | null }>(`SELECT id, status, version, channel, link, approval_id FROM marketing_items WHERE package_id = $1 ORDER BY scheduled_at`, [pid]);
  const seen = async (pid: string) => Object.fromEntries((await items(pid)).filter((i) => i.status === 'tervezet').map((i) => [i.id, i.version]));
  const approve = async (pid: string, who = admin, o: { skipProblems?: boolean; now?: Date } = {}) => packageAction(pid, { action: 'approve', versions: await seen(pid), skipProblems: !!o.skipProblems }, who, o.now ?? NOW);

  it('pilot: a COVR egyszer, a hivatalos Steam-oldalról jön létre, vázlatként; Steam-hibánál óránként próbálja', async () => {
    steamDown = true;
    expect(await pilotTick()).toBe(false);
    const c = steamCalls;
    expect(await pilotTick()).toBe(false);
    expect(steamCalls).toBe(c);           // egy órán belül nem kérdez újra
    steamDown = false;
    await q(`UPDATE app_settings SET value = value - 'triedAt' WHERE key = 'marketing.pilot'`);
    expect(await pilotTick()).toBe(true);
    expect(await pilotTick()).toBe(false);
    const p = await q1<{ game_id: string; status: string; ai_pending: boolean; rights_ok: boolean; facts: { name: string; news: { title: string }[] } }>(`SELECT p.game_id, p.status, p.ai_pending, p.rights_ok, p.store_facts AS facts FROM marketing_profiles p JOIN games g ON g.id = p.game_id WHERE g.name = 'COVR'`);
    expect(p).toMatchObject({ status: 'uj', ai_pending: true, rights_ok: false, facts: { name: 'COVR', news: [{ title: 'Welcome to COVR' }] } });
    expect(await q1(`SELECT source, rights_ok, kind FROM marketing_assets WHERE game_id = $1`, [p!.game_id])).toEqual({ source: 'steam', rights_ok: false, kind: 'video' });
    // a levett trailer a következő bolti frissítéskor sem jön vissza
    const aid = (await q1<{ id: string }>(`SELECT id FROM marketing_assets WHERE game_id = $1`, [p!.game_id]))!.id;
    await updateAsset(p!.game_id, aid, { archive: true }, admin);
    steamData.movies[0].hls_h264 = steamData.movies[0].hls_h264.replace('t=1', 't=2');
    expect(await refreshStoreFacts(p!.game_id)).toBe(true);
    expect(await n(`SELECT count(*) AS n FROM marketing_assets`)).toBe(1);
    expect(await n(`SELECT count(*) AS n FROM games WHERE name = 'COVR'`)).toBe(1);
  });

  const STEAM: Record<string, string> = { 2719740: 'Zero Caliber 2 Remastered', 877200: 'Zero Caliber VR', 578210: 'A-Tech Cybernetic VR', 1736120: 'Gambit!', 4541330: 'COVR' };
  const QUEST: Record<string, string> = { '6072194326150034': 'Zero Caliber 2', '3591949650852844': 'Zero Caliber: Reloaded', '28977152765262966': 'Zero Caliber: Shooting Range', '34514476308197715': 'Zero Caliber: Frostbite', '8056825784439685': 'Battle Chicks' };
  const SOON = ['34514476308197715', '8056825784439685'];
  const vrdbPage = (id: string, name: string) => `<link rel="canonical" href="https://vrdb.app/game/own-game/${id}"/><div>Release Date: ${SOON.includes(id) ? 'Coming Soon' : 'May 1, 2025'} Developer: Own</div>
    <script type="application/ld+json">{"@type":"BreadcrumbList"}</script><script type="application/ld+json">${JSON.stringify({ '@type': ['VideoGame', 'SoftwareApplication'], name, genre: ['Shooter', 'Action'], author: { name: 'XREAL Games' }, publisher: { name: 'XREAL Games' } })}</script>
    <script>x={internet_connection:"Not required",description:"# ABOUT\\n\\nA *free* range with 40 guns. Don't \\"blink\\"."}</script>`;
  const studioStores = (down: string[] = []) => setMarketFetchForTests((async (u: string) => {
    const s = /appids=(\d+)/.exec(u)?.[1] ?? '', v = /vrdb\.app\/game\/x\/(\d+)/.exec(u)?.[1] ?? '';
    if (down.includes(s || v)) return new Response('', { status: 500 });
    if (STEAM[s]) return new Response(JSON.stringify({ [s]: { success: true, data: { ...steamData, name: STEAM[s], movies: [] } } }));
    return QUEST[v] ? new Response(vrdbPage(v, QUEST[v])) : new Response('', { status: 404 });
  }) as unknown as typeof fetch);
  const again = () => q(`UPDATE app_settings SET value = value - 'triedAt' WHERE key = 'marketing.studio'`);

  it('a stúdió játékai a listában: egyik sem indul el magától, a ZC2 elöl, a meglévő profil érintetlen, semmi nem duplázódik (Dani 2026-12-28)', async () => {
    studioStores(['1736120', '6072194326150034']);
    await pilotTick();
    const covr = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'COVR'`))!.id;
    // egy játék már megvan kézzel, link nélkül; egy versenytársként, egy „talált” játékként, a bolti linkjével; egy pedig levélből
    const old = await createGame({ name: 'Zero Caliber VR', origin: 'csv' });
    const comp = await createGame({ name: 'A-Tech Cybernetic VR', origin: 'versenytars' });
    await addLink(comp, 'https://store.steampowered.com/app/578210/', { sourceType: 'kezi' });
    const found = await createGame({ name: 'Zero Caliber: Frostbite', origin: 'scout', stage: 'felderitve', platforms: ['Quest'], vr: true });
    await addLink(found, 'https://www.meta.com/experiences/34514476308197715/', { sourceType: 'scout' });
    const mail = await createGame({ name: 'Battle Chicks', origin: 'pitch' });
    expect(await studioTick()).toBe(7);                      // a Gambit! és a Quest-es ZC2 boltja hibás → később; a COVR már megvan
    expect(await studioTick()).toBe(0);                      // óránként egy próbálkozás
    studioStores();
    await again();
    expect(await studioTick()).toBe(2);
    await again();
    expect(await studioTick()).toBe(0);                      // kész, többször nem fut
    const o = await marketingOverview(NOW), row = (name: string) => o.find((x) => x.name === name)!;
    // a sorrend: a két ZC2, a megjelentek, a készülők; csoporton belül az ábécé az adatbázis nyelvétől függ
    expect(o.slice(0, 2).map((x) => x.name)).toEqual(['Zero Caliber 2 Remastered', 'Zero Caliber 2']);
    expect(o.slice(2, 7).map((x) => x.name).sort()).toEqual(['A-Tech Cybernetic VR', 'Gambit!', 'Zero Caliber VR', 'Zero Caliber: Reloaded', 'Zero Caliber: Shooting Range']);
    expect(o.slice(7).map((x) => x.name).sort()).toEqual(['Battle Chicks', 'COVR', 'Zero Caliber: Frostbite']);
    expect(o.filter((x) => x.started || x.writing).map((x) => x.name)).toEqual(['COVR']);
    expect([row('Zero Caliber VR').gameId, row('A-Tech Cybernetic VR').gameId, row('Zero Caliber: Frostbite').gameId, row('Battle Chicks').gameId, row('COVR').gameId]).toEqual([old, comp, found, mail, covr]);
    expect(row('Gambit!').platforms.sort()).toEqual(['PC VR', 'Quest']);
    expect(row('Zero Caliber: Reloaded').platforms).toEqual(['Quest', 'PS VR']);
    expect(row('Zero Caliber: Shooting Range').state).toBe('megjelent');
    expect(o[0].missing).toContain('célközönség');
    expect((await q<{ origin: string; stage: string }>(`SELECT origin, stage FROM games WHERE id = ANY($1) ORDER BY name`, [[comp, found]])).map((x) => x.origin)).toEqual(['kezi', 'kezi']);
    expect(await n(`SELECT count(*) AS n FROM games WHERE id = '${found}' AND ${SCOUT_BASE_SQL.replace(/g\./g, 'games.')}`)).toBe(0);   // a saját játék nem „talált” játék
    expect(await n(`SELECT count(*) AS n FROM games WHERE name = ANY('{"Zero Caliber VR","A-Tech Cybernetic VR","Gambit!","Battle Chicks","COVR","Zero Caliber: Frostbite"}')`)).toBe(6);
    // a csak Questen lévő játék bolti szövege is megvan, a formázás nélkül
    const facts = (await q1<{ f: { url: string; description: string; comingSoon: boolean } }>(`SELECT store_facts AS f FROM marketing_profiles WHERE game_id = $1`, [found]))!.f;
    expect(facts).toMatchObject({ url: 'https://www.meta.com/experiences/34514476308197715/', description: 'ABOUT A free range with 40 guns. Don\'t "blink".', comingSoon: true });
    // a Claude és a Játékfigyelő csak az elindítottat kapja meg; saját játék nem kerül a tesztkiosztási vagy pontozási sorba
    expect((await marketingForChat(NOW)).profiles.map((x) => x.game)).toEqual(['COVR']);
    await gameWatchTick(NOW);
    expect((await q<{ name: string }>(`SELECT g.name FROM game_watch w JOIN games g ON g.id = w.game_id`)).map((x) => x.name)).toEqual(['COVR']);
    expect(await n(`SELECT count(*) AS n FROM publisher_scores s JOIN marketing_profiles p ON p.game_id = s.game_id`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM qa_suggestions s JOIN marketing_profiles p ON p.game_id = s.game_id`)).toBe(0);
    // indítani csak admin tud; indítás után a Claude megkapja, de aktív és jogosult ettől nem lesz
    const zc2 = o[0].gameId;
    expect((await err(updateProfile(zc2, { askAi: true }, team)))?.message).toBeTruthy();
    await updateProfile(zc2, { tone: 'katonás' }, team);
    expect((await marketingOverview(NOW))[0].started).toBe(false);
    await updateProfile(zc2, { askAi: true }, admin);
    expect((await marketingOverview(NOW))[0]).toMatchObject({ started: true, status: 'uj', writing: 1 });
    expect((await marketingForChat(NOW)).profiles.map((x) => x.game).sort()).toEqual(['COVR', 'Zero Caliber 2 Remastered']);
    expect(await n(`SELECT count(*) AS n FROM marketing_profiles WHERE status = 'aktiv' OR rights_ok`)).toBe(0);
  });

  it('stúdió-lista: ha a bolti azonosító egy más nevű adatlapon van, vagy két játékunk egy adatlapon, nem találgat, hanem szól', async () => {
    studioStores();
    await pilotTick();
    const other = await createGame({ name: 'Moon Cargo', origin: 'pitch' });
    await addLink(other, 'https://store.steampowered.com/app/877200/', { sourceType: 'kezi' });
    const both = await createGame({ name: 'Zero Caliber 2', origin: 'kezi' });
    await addLink(both, 'https://store.steampowered.com/app/2719740/', { sourceType: 'kezi' });
    await addLink(both, 'https://www.meta.com/experiences/6072194326150034/', { sourceType: 'kezi' });
    expect(await studioTick()).toBe(7);
    expect(await n(`SELECT count(*) AS n FROM marketing_profiles WHERE game_id = $1`, [other])).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM notifications WHERE title LIKE '%: Zero Caliber VR'`)).toBeGreaterThan(0);
    expect(await n(`SELECT count(*) AS n FROM notifications WHERE title LIKE '%: Zero Caliber 2'`)).toBeGreaterThan(0);
  });

  it('a Claude profil-javaslata: idézet nélküli állítás és forrás nélküli szám kiesik, ember szövegét nem írja felül, semmi nem lesz magától elfogadva', async () => {
    await pilotTick();
    const g = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'COVR'`))!.id;
    await updateProfile(g, { tone: 'katonás' }, team);
    const f = await marketingForChat(NOW);
    expect(f.profiles).toMatchObject([{ gameId: g, alreadyFilled: { tone: 'katonás' } }]);
    const bad = await ingestMarketing(MarketingIngest.parse({ profiles: [{ gameId: g, audience: '500 ezer játékos' }] }), NOW);
    expect(bad).toMatchObject({ saved: { profiles: 0 }, rejected: [{ id: g }] });
    const r = await ingestMarketing(MarketingIngest.parse({ profiles: [{ gameId: g, audience: 'VR-lövöldözősök', tone: 'vicces', usp: 'taktikus', claims: [{ text: 'A tactical VR shooter', quote: 'A tactical VR shooter with 12 weapons' }, { text: 'Best VR game ever', quote: 'Best VR game ever' }, { text: 'Coming in 2026', quote: 'Coming in 2026' }] }] }), NOW);
    expect(r.saved.profiles).toBe(1);
    expect(r.rejected[0].reasons).toHaveLength(2);
    const p = await q1<{ audience: string; tone: string; ai_pending: boolean; claims: { text: string; ok: boolean }[] }>(`SELECT audience, tone, ai_pending, claims FROM marketing_profiles WHERE game_id = $1`, [g]);
    expect(p).toMatchObject({ audience: 'VR-lövöldözősök', tone: 'katonás', ai_pending: false, claims: [{ text: 'A tactical VR shooter', ok: false }] });
    expect((await ingestMarketing(MarketingIngest.parse({ profiles: [{ gameId: g, audience: 'x' }] }), NOW)).saved.profiles).toBe(0);   // már nem vár rá
  });

  it('aktiválás: hiányos profil nem indul; jogot és felelőst csak admin állít; állítást csak jóváhagyó fogad el', async () => {
    expect((await err(addProfile({ gameId: game, steamUrl: '' }, team)))?.code).toBe('FORBIDDEN');
    await addProfile({ gameId: game, steamUrl: '' }, admin);
    expect((await err(addProfile({ gameId: game, steamUrl: '' }, admin)))?.code).toBe('EXISTS');
    expect((await err(updateProfile(game, { status: 'aktiv' }, admin)))?.code).toBe('INCOMPLETE');
    expect((await err(updateProfile(game, { rightsOk: true }, team)))?.code).toBe('FORBIDDEN');
    expect((await err(updateProfile(game, { ownerId: team.id }, team)))?.code).toBe('FORBIDDEN');
    expect((await err(updateProfile(game, { claims: [{ text: 'Best game', ok: true }] }, team)))?.code).toBe('FORBIDDEN');
    expect((await err(updateProfile(game, { embargoUntil: null }, team)))?.code).toBe('FORBIDDEN');
    expect((await err(requestPackage(game, WEEK, '', admin, NOW)))?.code).toBe('INACTIVE');
    await updateProfile(game, { ownerId: team.id }, admin);
    await updateProfile(game, { claims: [{ text: 'Co-op shooter', ok: true }], audience: 'a', tone: 'b', usp: 'c' }, team);    // a felelős már elfogadhat
    expect(activationMissing((await gameMarketing(game, NOW))!.profile)).toEqual(['publikálási jog rögzítése (admin)']);
    await updateProfile(game, { rightsOk: true }, admin);
    await updateProfile(game, { status: 'aktiv' }, team);
    await updateProfile(game, { rightsOk: false }, admin);     // a visszavont jog megállítja
    expect((await q1<{ status: string }>(`SELECT status FROM marketing_profiles WHERE game_id = $1`, [game]))!.status).toBe('szunetel');
  });

  it('heti csomag: kérés → a Claude megírja → jóváhagyásra vár, értesítéssel; a linket az app teszi bele', async () => {
    await ready();
    expect((await err(requestPackage(game, '2026-12-21', '', admin, NOW)))?.code).toBe('INVALID');
    const id = await requestPackage(game, WEEK, 'Co-op legyen a téma', team, NOW);
    expect((await err(requestPackage(game, WEEK, '', admin, NOW)))?.code).toBe('EXISTS');
    expect(await marketingOpen(NOW)).toBe(1);
    const f = await marketingForChat(NOW);
    expect(f.packages).toMatchObject([{ id, request: 'Co-op legyen a téma', profile: { approvedClaims: ['Up to 4 players in co-op'], assets: [{ id: video }] } }]);
    const r = await ingestMarketing(pkgIn(id, [post({ link: 'https://evil.example/' }), reddit()]), NOW);
    expect(r).toEqual({ saved: { profiles: 0, packages: 1, items: 0 }, rejected: [] });
    const it = await items(id);
    expect(it.map((i) => i.status)).toEqual(['tervezet', 'tervezet']);
    expect(it[0].link).toBe('https://store.steampowered.com/app/77/?utm_source=youtube&utm_medium=social&utm_campaign=week-2026-12-14');
    expect(await n(`SELECT count(*) AS n FROM notifications WHERE title LIKE '%Kész a heti marketingcsomag%' AND user_id = $1`, [admin.id])).toBe(1);
    expect(await marketingOpen(NOW)).toBe(0);
    expect((await marketingOverview(NOW)).find((x) => x.gameId === game)).toMatchObject({ waiting: 2, due: 0, writing: 0 });
  });

  it('szabálysértő csomagból semmi nem kerül be, az ok látszik; javítva ugyanazzal az azonosítóval mehet', async () => {
    await ready();
    const id = await requestPackage(game, WEEK, '', admin, NOW);
    for (const [bad, re] of [
      [[post({ body: 'Over 90 weapons to try.' })], /90/], [[post({ scheduledAt: at('22T18:00') })], /nem erre a hétre/], [[post({ channel: 'tiktok' })], /nincs a profil csatornái/],
      [[post({ assetId: null })], /assetBrief/], [[post({ summary: '' })], /összefoglaló/], [[post(), post({ body: 'Other text.', title: 'B' })], /egy napon/],
      [[post(), reddit(), reddit({ scheduledAt: at('17T18:00'), body: 'Third.' }), reddit({ scheduledAt: at('18T18:00'), body: 'Fourth.' })], /legfeljebb 3/],
    ] as [unknown[], RegExp][]) {
      const r = await ingestMarketing(pkgIn(id, bad), NOW);
      expect(r.saved.packages, String(re)).toBe(0);
      expect(r.rejected[0].reasons.join(' '), String(re)).toMatch(re);
      expect((await items(id)).length).toBe(0);
    }
    expect((await ingestMarketing(pkgIn(id, [post()], { learnings: 'A videó 5000 megtekintést hozott.' }), NOW)).rejected[0].reasons.join()).toContain('5000');
    expect((await gameMarketing(game, NOW))!.packages[0]).toMatchObject({ status: 'claude_irja', ai_error: expect.stringContaining('5000') });
    const ok = await ingestMarketing(pkgIn(id, [post(), reddit(), post({ scheduledAt: at('17T18:00'), title: 'Sound', body: 'Hear the breach.', assetId: null, assetBrief: 'Rövid klip az ajtóbetörésről.' })]), NOW);
    expect(ok.saved.packages).toBe(1);                                                          // hiányzó videó leírással bekerül…
    expect((await err(approve(id)))?.code).toBe('PROBLEMS');                                     // …de jóváhagyni így nem lehet
    expect(await approve(id, admin, { skipProblems: true })).toMatchObject({ approved: 2, waiting: 1 });
    expect((await items(id)).map((i) => i.status)).toEqual(['jovahagyva', 'jovahagyva', 'tervezet']);
  });

  it('jóváhagyás: csak admin vagy a felelős, pontosan a látott tartalomra; a jegyzék nem írható át', async () => {
    await ready();
    const id = await written();
    expect((await err(approve(id, team)))?.code).toBe('FORBIDDEN');
    const old = await seen(id), first = (await items(id))[0];
    await itemAction(first.id, { action: 'edit', version: 1, fields: post({ title: 'New title' }) }, team, NOW);
    expect((await err(packageAction(id, { action: 'approve', versions: old, skipProblems: false }, admin, NOW)))?.code).toBe('CHANGED');
    expect((await err(packageAction(id, { action: 'approve', versions: {}, skipProblems: false }, admin, NOW)))?.code).toBe('CHANGED');
    await updateProfile(game, { ownerId: team.id }, admin);
    expect(await approve(id, team)).toMatchObject({ status: 'jovahagyva', approved: 2, waiting: 0 });
    const a = (await q1<{ id: string; manifest: { items: { title: string; asset: { url: string } | null }[]; publishing: string }; manifest_hash: string; approved_by: string }>(`SELECT * FROM marketing_approvals`))!;
    expect(a.manifest.items.map((i) => i.title)).toEqual(['New title', 'We are building a co-op shooter']);
    expect(a.manifest.items[0].asset!.url).toContain('abcdefghijk');
    expect(manifestHash(a.manifest)).toBe(a.manifest_hash);
    expect(a.approved_by).toBe(team.id);
    await expect(q(`UPDATE marketing_approvals SET manifest = '{}' WHERE id = $1`, [a.id])).rejects.toThrow(/nem módosítható/);
    expect((await err(packageAction(id, { action: 'reject', reason: 'mégsem', again: false }, admin, NOW)))?.code).toBe('STATE');
  });

  it('jóváhagyás után: az átírt poszt elveszti a jóváhagyást, a többié megmarad; csak a változott megy újra; azonos mentés nem változtat', async () => {
    await ready();
    const id = await written();
    await approve(id);
    const [a, b] = await items(id);
    expect(await itemAction(a.id, { action: 'edit', version: a.version, fields: post({ link: a.link }) }, team, NOW)).toEqual({ status: 'jovahagyva', needsApproval: false });
    expect(await itemAction(a.id, { action: 'edit', version: a.version, fields: post({ link: a.link, body: 'Hold the corner.' }) }, team, NOW)).toEqual({ status: 'tervezet', needsApproval: true });
    expect((await err(itemAction(a.id, { action: 'edit', version: a.version, fields: post() }, team, NOW)))?.code).toBe('CHANGED');
    expect((await err(itemAction(a.id, { action: 'posted', url: 'https://www.youtube.com/watch?v=zzzzzzzzzzz', publishedAt: null }, admin, NOW)))?.code).toBe('NOT_APPROVED');
    expect((await items(id))[1]).toMatchObject({ id: b.id, status: 'jovahagyva', approval_id: b.approval_id });
    expect(await q1(`SELECT approval_id, approved_version FROM marketing_items WHERE id = $1`, [a.id])).toEqual({ approval_id: null, approved_version: null });
    // ha a tartalom bármi más úton változna meg, a jóváhagyott verzió eltérése akkor is megállítja
    await q(`UPDATE marketing_items SET version = version + 1 WHERE id = $1`, [b.id]);
    expect((await err(itemAction(b.id, { action: 'posted', url: 'https://www.reddit.com/r/oculus/comments/1abcde/x/', publishedAt: null }, admin, NOW)))?.code).toBe('NOT_APPROVED');
    await q(`UPDATE marketing_items SET version = version - 1 WHERE id = $1`, [b.id]);
    expect(await approve(id)).toMatchObject({ approved: 1 });
    expect(await n(`SELECT count(*) AS n FROM marketing_approvals`)).toBe(2);
    // hozzáadott saját poszt is külön jóváhagyás; a heti keret a jóváhagyottakkal együtt számít
    await addItem(id, reddit({ scheduledAt: at('17T18:00'), body: 'Third post.' }), team);
    await addItem(id, reddit({ scheduledAt: at('18T18:00'), body: 'Fourth post.' }), team);
    expect((await err(approve(id)))?.message).toMatch(/legfeljebb 3/);
  });

  it('kihagyás, visszavétel, javítás kérése: a kért posztot a Claude átírja, és újra jóváhagyásra vár', async () => {
    await ready();
    const id = await written();
    const [a, b] = await items(id);
    expect(await itemAction(a.id, { action: 'exclude' }, team, NOW)).toEqual({ status: 'kizarva' });
    expect(await approve(id)).toMatchObject({ approved: 1 });
    expect(await itemAction(a.id, { action: 'restore' }, team, NOW)).toEqual({ status: 'tervezet' });
    await itemAction(b.id, { action: 'fix', note: 'Legyen személyesebb' }, team, NOW);
    expect((await marketingForChat(NOW)).fixes).toMatchObject([{ id: b.id, instruction: 'Legyen személyesebb' }]);
    expect((await ingestMarketing(MarketingIngest.parse({ items: [{ id: b.id, ...reddit({ body: 'We sold 9000 copies.' }) }] }), NOW)).saved.items).toBe(0);
    expect((await ingestMarketing(MarketingIngest.parse({ items: [{ id: b.id, ...reddit({ body: 'I am the lead developer. Ask me anything.' }) }] }), NOW)).saved.items).toBe(1);
    expect((await items(id)).find((i) => i.id === b.id)).toMatchObject({ status: 'tervezet', version: 2, approval_id: null });
    expect((await ingestMarketing(MarketingIngest.parse({ items: [{ id: a.id, ...post() }] }), NOW)).saved.items).toBe(0);   // nem kértük
  });

  it('elutasítás: indokkal, „újat kérek” ugyanarra a hétre; a régi csomag posztja nem kezelhető', async () => {
    await ready();
    const id = await written();
    const r = await packageAction(id, { action: 'reject', reason: 'Túl általános', again: true }, admin, NOW);
    expect(r.status).toBe('elutasitva');
    expect((await marketingForChat(NOW)).packages).toMatchObject([{ id: r.newPackageId, request: 'Túl általános' }]);
    expect((await err(itemAction((await items(id))[0].id, { action: 'exclude' }, admin, NOW)))?.code).toBe('CLOSED');
  });

  it('esedékes poszt: egy értesítés; ha közben gond lett, „Ne tedd ki”; 48 óra után elmaradt; az app semmit nem küld', async () => {
    await ready();
    const id = await written();
    await approve(id);
    const count = (t: string) => n(`SELECT count(*) AS n FROM notifications WHERE title LIKE $1`, [t]);
    expect((await marketingTick(new Date(at('15T17:59')))).due).toBe(0);
    expect((await marketingTick(new Date(at('15T18:01')))).due).toBe(1);
    expect((await marketingTick(new Date(at('15T18:02')))).due).toBe(0);
    expect(await count('%Ki kell tenni: YouTube%')).toBe(1);
    await updateProfile(game, { avoidTerms: ['co-op'] }, admin);
    expect((await marketingTick(new Date(at('16T18:01')))).due).toBe(1);
    expect(await count('✋ Ne tedd ki: Reddit%')).toBe(1);
    expect((await marketingTick(new Date(at('17T18:01')))).missed).toBe(1);
    const [a] = await items(id);
    expect(a.status).toBe('elmaradt');
    expect(await n(`SELECT count(*) AS n FROM send_jobs`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM content_posts`)).toBe(0);
    // utólag is jelölhető, ha mégis kiment
    expect((await itemAction(a.id, { action: 'posted', url: 'https://www.youtube.com/watch?v=zzzzzzzzzzz', publishedAt: null }, team, new Date(at('17T18:30')))).status).toBe('kiteve');
  });

  it('„Kitettem”: a link platformja egyezzen; a poszt a Tartalmakba kerül a játékhoz; egy link csak egyszer; utána nem írható át', async () => {
    await ready();
    const id = await written();
    await approve(id);
    const [a, b] = await items(id);
    const posted = (i: string, url: string) => itemAction(i, { action: 'posted', url, publishedAt: null }, team, new Date(at('15T19:00')));
    expect((await err(posted(a.id, 'https://www.tiktok.com/@x/video/7300000000000000000')))?.message).toMatch(/nem YouTube-link/);
    expect((await err(posted(a.id, 'nem link')))?.code).toBe('INVALID');
    // előre felvett (pl. a YouTube-csatornából automatikusan jött), játékhoz nem kötött bejegyzéshez kapcsol, nem hoz létre másodikat
    await q(`INSERT INTO content_posts (platform, url, external_id) VALUES ('youtube', 'https://www.youtube.com/watch?v=zzzzzzzzzzz', 'zzzzzzzzzzz')`);
    expect((await posted(a.id, 'https://youtu.be/zzzzzzzzzzz')).status).toBe('kiteve');
    expect(await q1(`SELECT count(*)::int AS n, max(game_id::text) AS g FROM content_posts`)).toEqual({ n: 1, g: game });
    expect((await err(itemAction(a.id, { action: 'exclude' }, admin, NOW)))?.code).toBe('POSTED');
    expect((await err(posted(b.id, 'https://www.youtube.com/watch?v=zzzzzzzzzzz')))?.code).toBe('INVALID');
    expect((await posted(b.id, 'https://www.reddit.com/r/oculus/comments/1abcde/we_are_building/')).status).toBe('kiteve');
    const v = (await gameMarketing(game, NOW))!.packages[0].items;
    expect(v[0].post?.milestones.map((m) => m.day)).toEqual([1, 3, 7, 14, 30]);
  });

  it('a mért számok a következő csomaghoz: a Claude megkapja, és a tanulságban csak ezek lehetnek; a tavalyi szöveg nem ismételhető', async () => {
    await ready();
    const id = await written();
    await approve(id);
    const pid = (await q1<{ id: string }>(`INSERT INTO content_posts (platform, url, external_id, game_id, title, published_at) VALUES ('youtube', 'https://www.youtube.com/watch?v=yyyyyyyyyyy', 'yyyyyyyyyyy', $1, 'Reveal', '2026-12-01T10:00:00Z') RETURNING id`, [game]))!.id;
    await q(`INSERT INTO content_metrics (post_id, measured_at, measured_on, source, views, likes) VALUES ($1, '2026-12-02T10:00:00Z', '2026-12-02', 'kezi', 1234, 56)`, [pid]);
    const NEXT = new Date('2026-12-17T09:00:00+01:00');
    const id2 = await requestPackage(game, '2026-12-21', '', admin, NEXT);
    const f = await marketingForChat(NEXT);
    expect(f.packages[0].results).toMatchObject([{ title: 'Reveal', after: { '1 nap': { views: 1234, likes: 56 } } }]);
    expect(f.packages[0].recentTexts).toHaveLength(2);
    const next = { scheduledAt: '2026-12-22T18:00:00+01:00' };
    expect((await ingestMarketing(pkgIn(id2, [post(next)]), NEXT)).rejected[0].reasons.join()).toMatch(/megelőző hetekben már volt/);
    expect((await ingestMarketing(pkgIn(id2, [post({ ...next, body: 'Fresh angle.' })], { learnings: 'A Reveal 1 nap alatt 1234 megtekintést kapott.' }), NEXT)).saved.packages).toBe(1);
  });

  it('automatikus kérés: csütörtök 7-től, aktív játékhoz, hetente egyszer; elutasított hétre magától nem kér újat; vasárnap este egy emlékeztető', async () => {
    await ready();
    expect((await marketingTick(new Date('2026-12-10T06:59:00+01:00'))).requested).toBe(0);
    expect((await marketingTick(new Date('2026-12-10T07:00:00+01:00'))).requested).toBe(1);
    expect((await marketingTick(new Date('2026-12-11T07:00:00+01:00'))).requested).toBe(0);
    const id = (await q1<{ id: string }>(`SELECT id FROM marketing_packages WHERE week_start = $1`, [WEEK]))!.id;
    await ingestMarketing(pkgIn(id, [post()]), NOW);
    await q(`UPDATE marketing_packages SET updated_at = $1`, [NOW]);
    expect((await marketingTick(new Date(at('13T17:59')))).reminded).toBe(0);
    expect((await marketingTick(new Date(at('13T18:01')))).reminded).toBe(1);
    expect((await marketingTick(new Date(at('13T19:01')))).reminded).toBe(0);
    await packageAction(id, { action: 'reject', reason: 'nem kell', again: false }, admin, NOW);
    expect((await marketingTick(new Date(at('13T20:00')))).requested).toBe(0);
    await updateProfile(game, { status: 'szunetel' }, admin);
    expect((await marketingTick(new Date('2026-12-17T08:00:00+01:00'))).requested).toBe(0);
  });

  it('anyag és naptár: visszavont jog megállítja a posztot; belső dátum nem írható ki, nyilvános igen; jóváhagyás nélkül nem tehető nyilvánossá', async () => {
    await ready();
    const id = await written();
    await approve(id);
    await updateAsset(game, video, { rightsOk: false }, team);
    expect((await gameMarketing(game, NOW))!.packages[0].items[0].problems.map((p) => p.code)).toEqual(['anyag']);
    expect((await marketingForChat(NOW)).packages).toEqual([]);
    expect((await err(addEvent(game, { kind: 'demo', title: 'Demó', startsOn: '2027-02-05', endsOn: null, note: '', publicOk: true }, team)))?.code).toBe('FORBIDDEN');
    expect((await err(addEvent(game, { kind: 'demo', title: 'Demó', startsOn: '2027-02-31', endsOn: null, note: '', publicOk: false }, team)))?.code).toBe('INVALID');
    await addEvent(game, { kind: 'demo', title: 'Demó', startsOn: '2027-02-05', endsOn: null, note: '', publicOk: false }, team);
    await updateAsset(game, video, { rightsOk: true }, team);
    const a = (await items(id))[0], text = post({ link: a.link, body: 'The demo lands on February 5.' });
    await itemAction(a.id, { action: 'edit', version: 1, fields: text }, team, NOW);
    expect((await err(approve(id)))?.code).toBe('PROBLEMS');
    await addEvent(game, { kind: 'demo', title: 'Demo', startsOn: '2027-02-05', endsOn: null, note: '', publicOk: true }, admin);
    expect(await approve(id)).toMatchObject({ approved: 1 });
  });

  it('a pendingben ott a jelzés és a szabály; játék-összevonáskor a marketing átkerül', async () => {
    await ready();
    const id = await requestPackage(game, weekOf(new Date(), 1), '', admin);
    const p = await pendingForChat() as { marketingPackages: { open: number; submit: string }; rules: string[] };
    expect(p.marketingPackages).toMatchObject({ open: 1, submit: '/api/ingest/marketing' });
    expect(p.rules.some((r) => r.includes('marketingPackages') && r.includes('Semmit nem teszel ki'))).toBe(true);
    const keep = await createGame({ name: 'Orbit Dash VR', origin: 'kezi' });
    await mergeGames(keep, game, admin.id);
    expect((await gameMarketing(keep))!.packages.map((x) => x.id)).toEqual([id]);
    expect(await gameMarketing(game)).toBeNull();
  });
});
