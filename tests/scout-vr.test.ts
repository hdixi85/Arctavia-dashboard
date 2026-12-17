import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { addGameByLink, appIdsFromSearch, scoutSteamVr } from '@/lib/games/scout';
import { listGames } from '@/lib/games';
import { gameCards } from '@/lib/game-cards';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { setMarketFetchForTests, setMarketGapForTests } from '@/lib/market/sources';
import { CHAT_DIM_KEYS } from '@/lib/publisher-score';
import { decideScout, ingestScout, potentialOf, saveOutreach, scoutForChat, scoutToScore, verifyProfile } from '@/lib/scout-vr';
import { clearWebVerifyCache, privateIp, safeUrl, setWebVerifyForTests } from '@/lib/web-verify';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Új vizsgált VR-játékok (Dani 2026-12-17): Steam VR felderítés (VR Only + VR Supported), levelezés nélküli Publisher Score, a fejlesztő / stúdió
 * forrással igazolt leírása, „Érdekel” (feladat + levélterv, nem megy ki) / „Nem érdekel” (lekerül). Meta / SideQuest oldalt az app nem nyit meg.
 */
let uid = '';
let keyId = '';
const APPS: Record<string, { name: string; cats: string[]; dev: string; soon?: boolean; desc?: string }> = {
  '7001': { name: 'Frost Climb VR', cats: ['Single-player', 'VR Only'], dev: 'Icebit Studio', soon: true, desc: 'Climb frozen peaks with your own hands in VR.' },
  '7002': { name: 'Desk Racer', cats: ['Single-player', 'VR Supported'], dev: 'Solo Dev Anna' },
  '7003': { name: 'Flat Strategy', cats: ['Single-player'], dev: 'Nobody' },
};
const PAGES: Record<string, string> = {
  'https://icebit.example/about': '<html><body><h1>About</h1><p>Icebit Studio is a team of 6 developers based in Oslo, founded in 2019.</p><p>Contact us: hello@icebit.example</p></body></html>',
  'https://icebit.example/games': '<p>Our previous game Snow Drift sold on Steam and Quest.</p>',
};
const search = (ids: string[]) => JSON.stringify({ items: ids.map((id) => ({ name: APPS[id].name, logo: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/capsule_sm_120.jpg?t=1` })) });
let urls: string[] = [];

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  keyId = (await createIngestKey(uid, 'teszt')).id;
  urls = [];
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    urls.push(u);
    if (u.includes('/search/results/')) {
      if (u.includes('filter=comingsoon')) return new Response(search(['7001']));
      if (/start=0\b/.test(u)) return new Response(search(['7002', '7003']));
      return new Response(JSON.stringify({ items: [] }));
    }
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app && APPS[app]) return new Response(JSON.stringify({ [app]: { success: true, data: { name: APPS[app].name, is_free: false, developers: [APPS[app].dev], short_description: APPS[app].desc ?? '', header_image: `https://cdn.example/${app}-header.jpg`,
      release_date: { date: APPS[app].soon ? 'Coming soon' : '1 Dec, 2026', coming_soon: !!APPS[app].soon }, genres: [{ description: 'Action' }], categories: APPS[app].cats.map((d) => ({ description: d })) } } }));
    if (/appreviews\/(\d+)/.test(u)) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 0, total_positive: 0, total_negative: 0 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
  clearWebVerifyCache();
  setWebVerifyForTests((async (u: string) => {
    const page = PAGES[u];
    return page ? new Response(page, { headers: { 'content-type': 'text/html' } }) : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
  }) as unknown as typeof fetch, async (host: string) => (host.startsWith('intranet.') ? ['93.184.216.34', '10.0.0.5'] : ['93.184.216.34']));
}, 30000);
afterEach(async () => { setMarketFetchForTests(null); setWebVerifyForTests(null); await setAiMode('api').catch(() => {}); });
afterAll(closePool);

type DimIn = { rating: number | null; quote: string; note: string };
const dims = (r: number | null, quote = ''): Record<string, DimIn> => Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: r, quote, note: '' }]));
type Prof = { developerType: 'egyeni' | 'studio' | 'ismeretlen' } & Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const item = (gameId: string, basisKey: string, profile: Prof, extra: Record<string, unknown> = {}): any => ({ gameId, basisKey, gameName: 'Frost Climb VR', dims: dims(null), profile, ...extra });

describe('Steam VR felderítés', () => {
  it('csak VR-játék kerül be (VR Only és VR Supported), a VR-jelleggel és bolti adattal; ismertet nem vesz fel újra', async () => {
    expect(appIdsFromSearch(JSON.parse(search(['7001', '7001', '7002'])))).toEqual([{ id: 7001, name: 'Frost Climb VR' }, { id: 7002, name: 'Desk Racer' }]);
    const r = await scoutSteamVr(30);
    expect(r.added).toBe(2);
    const g = await q<{ name: string; scout_vr: string; origin: string; stage: string; store_check: { key: string } | null }>(`SELECT name, scout_vr, origin, stage, store_check FROM games WHERE origin = 'scout' ORDER BY name`);
    expect(g.map((x) => [x.name, x.scout_vr, x.stage])).toEqual([['Desk Racer', 'vr_supported', 'felderitve'], ['Frost Climb VR', 'vr_only', 'felderitve']]);
    expect(g.every((x) => x.store_check?.key.startsWith('steam:'))).toBe(true);
    expect(await q1(`SELECT 1 FROM games WHERE name = 'Flat Strategy'`)).toBeNull();
    // csak a VR-szűrős Steam-keresés (vrsupport=402)
    expect(urls.filter((u) => u.includes('/search/results/')).every((u) => u.includes('vrsupport=402'))).toBe(true);
    const again = await scoutSteamVr(30);
    expect(again.added).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE origin = 'scout'`))!.n).toBe(2);
  });

  it('a régi Steam-lista forrás kikapcsolva, a VR-forrás aktív', async () => {
    const s = await q<{ key: string; active: boolean }>(`SELECT key, active FROM scout_sources WHERE key IN ('steam_lists', 'steam_vr') ORDER BY key`);
    expect(s).toEqual([{ key: 'steam_lists', active: false }, { key: 'steam_vr', active: true }]);
  });

  it('Meta Quest / SideQuest link: felvesszük VR-ként, de az oldalt nem nyitjuk meg', async () => {
    const r = await addGameByLink('https://sidequestvr.com/app/12345/some-game', 'Some Game', uid);
    const r2 = await addGameByLink('https://www.meta.com/experiences/1234567890/', 'Quest Game', uid);
    const g = await q<{ platform_group: string; stage: string }>(`SELECT platform_group, stage FROM games WHERE id = ANY($1)`, [[r.id, r2.id]]);
    expect(g.every((x) => x.platform_group === 'vr' && x.stage === 'felderitve')).toBe(true);
    expect(urls.some((u) => /sidequestvr|meta\.com|oculus/.test(u))).toBe(false);
    expect((await scoutToScore(10)).map((x) => x.id)).toEqual(expect.arrayContaining([r.id, r2.id]));
  });
});

describe('forrás-ellenőrzés (web-verify)', () => {
  it('tiltott és belső címeket nem nyit meg', async () => {
    for (const u of ['http://icebit.example/about', 'https://www.facebook.com/x', 'https://sidequestvr.com/app/1', 'https://www.meta.com/x', 'https://steamdb.info/app/1',
      'https://127.0.0.1/', 'https://user:pw@icebit.example/', 'https://icebit.example:8080/', 'https://box.internal/', 'https://printer.local/', 'https://intranet.example/'])
      expect(await safeUrl(u), u).toBeNull();
    expect(await safeUrl('https://icebit.example/about')).not.toBeNull();
    expect(await safeUrl('https://cdn.facebook.com.example/x')).not.toBeNull();   // csak a valódi tiltott domain és aldomainjei
    expect(await safeUrl('https://m.facebook.com/x')).toBeNull();
    expect(privateIp('192.168.1.10')).toBe(true);
    expect(privateIp('::1')).toBe(true);
    expect(privateIp('93.184.216.34')).toBe(false);
  });

  it('a stúdió-állítás csak szó szerinti idézettel marad; típus forrás nélkül „ismeretlen”; e-mail csak ha az idézetben van', async () => {
    const p = await verifyProfile({
      developerType: 'studio', developerName: 'Icebit Studio',
      typeEvidence: { text: 'Stúdió, 6 fős csapat.', url: 'https://icebit.example/about', quote: 'Icebit Studio is a team of 6 developers' },
      studioFacts: [
        { text: 'Osló székhelyű, 2019-ben alapították.', url: 'https://icebit.example/about', quote: 'based in Oslo, founded in 2019' },
        { text: '50 fős stúdió.', url: 'https://icebit.example/about', quote: 'a team of 50 developers' },
        { text: 'Tiltott forrás.', url: 'https://www.facebook.com/icebit', quote: 'Icebit Studio is a team of 6 developers' },
      ],
      potential: 'Nagy potenciál, 300 000 eladás várható.',
      contact: { email: 'hello@icebit.example', url: 'https://icebit.example/about', quote: 'Contact us: hello@icebit.example' },
    }, 'store=Steam; name=Frost Climb VR');
    expect(p.developerType).toBe('studio');
    expect(p.developerName).toBe('Icebit Studio');
    expect(p.studioFacts.map((f) => f.text)).toEqual(['Osló székhelyű, 2019-ben alapították.']);
    expect(p.dropped).toBe(2);
    expect(p.potential).not.toMatch(/300/);
    expect(p.contact).toEqual({ email: 'hello@icebit.example', url: 'https://icebit.example/about' });

    const q2 = await verifyProfile({ developerType: 'egyeni', developerName: 'Kitalált Kft', typeEvidence: { text: 'x', url: 'https://icebit.example/about', quote: 'a solo developer from Oslo' },
      studioFacts: [], potential: '', contact: { email: 'boss@icebit.example', url: 'https://icebit.example/about', quote: 'Contact us: hello@icebit.example' } }, 'store=Steam');
    expect(q2.developerType).toBe('ismeretlen');
    expect(q2.developerName).toBe('');
    expect(q2.contact).toEqual({ email: null, url: 'https://icebit.example/about' });
  });
});

describe('pontozás és döntés', () => {
  async function scouted() {
    await scoutSteamVr(30);
    return (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Frost Climb VR'`))!.id;
  }

  it('a chat levelezés nélkül pontoz; a pont a kártyán, a profil forrással; utána nem kéri újra', async () => {
    const gid = await scouted();
    const forChat = await scoutForChat();
    const g = forChat.games.find((x) => x.gameId === gid)!;
    expect(g.context).toMatch(/VR Only/);
    expect(g.context).toMatch(/Climb frozen peaks/);
    expect(forChat.blockedHosts).toContain('sidequestvr.com');
    expect((await pendingForChat()).scoutGames.open).toBeGreaterThanOrEqual(2);

    const bad = await ingestScout({ games: [item(gid, 'rossz-kulcs', { developerType: 'ismeretlen' })] }, keyId);
    expect(bad.results[0]).toMatchObject({ ok: false });

    const r = await ingestScout({ games: [item(gid, g.basisKey, { developerType: 'studio', developerName: 'Icebit Studio',
      typeEvidence: { text: 'Stúdió.', url: 'https://icebit.example/about', quote: 'Icebit Studio is a team of 6 developers' }, potential: 'Erős VR-hook.' },
    { dims: { ...dims(null), marketing: { rating: 7, quote: 'Climb frozen peaks with your own hands in VR.', note: 'egyedi mozgás' } } })] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, dropped: 0, profileDropped: 0 });
    const row = await q1<{ thread_id: string | null; game_id: string; dims: Record<string, { rating: number | null }> }>(`SELECT thread_id, game_id, dims FROM publisher_scores WHERE game_id = $1`, [gid]);
    expect(row!.thread_id).toBeNull();
    expect((await scoutToScore(10)).some((x) => x.id === gid)).toBe(false);

    const games = await listGames({ scout: true, stage: '' });
    expect(games.map((x) => x.name)).toEqual(expect.arrayContaining(['Frost Climb VR', 'Desk Racer']));
    const card = (await gameCards(games, true)).find((c) => c.id === gid)!;
    expect(card.score).not.toBeNull();
    expect(card.scout).toMatchObject({ vr: 'vr_only', devType: 'studio', devName: 'Icebit Studio', open: true, researched: true });
    expect(card.image).toBe('https://cdn.example/7001-header.jpg');   // a felderített játék bolti képe (levelezés nélkül is)
    expect(card.scout!.potential).toBe(potentialOf(Number((await q1<{ score_min: string }>(`SELECT score_min FROM publisher_scores WHERE game_id = $1`, [gid]))!.score_min),
      Number((await q1<{ score_max: string }>(`SELECT score_max FROM publisher_scores WHERE game_id = $1`, [gid]))!.score_max)));
    // a fő listán (aktív folyamatok) nem jelenik meg
    expect((await listGames({ stage: 'aktiv' })).some((x) => x.id === gid)).toBe(false);
  });

  it('potenciál-sávok: 65 felett nagy, 45–64 közepes, alatta kicsi', () => {
    expect(potentialOf(60, 70)).toBe('nagy');
    expect(potentialOf(40, 50)).toBe('kozepes');
    expect(potentialOf(20, 40)).toBe('kicsi');
  });

  it('Érdekel → feladat + a chat levéltervet kér; a levélterv nem lehet hiányos, árat nem ígérhet, címzett csak igazolt cím', async () => {
    const gid = await scouted();
    await q(`UPDATE games SET scout_profile = $2 WHERE id = $1`, [gid, JSON.stringify({ developerType: 'studio', developerName: 'Icebit Studio', typeEvidence: null, studioFacts: [], potential: '',
      contact: { email: 'hello@icebit.example', url: 'https://icebit.example/about' }, dropped: 0 })]);
    const d = await decideScout(gid, 'erdekel', uid);
    const task = await q1<{ title: string; source: string; source_ref: string; owner_id: string }>(`SELECT title, source, source_ref, owner_id FROM todos WHERE id = $1`, [d.taskId]);
    expect(task).toEqual({ title: 'Fejlesztő megkeresése: Frost Climb VR', source: 'jatek', source_ref: gid, owner_id: uid });
    await expect(decideScout(gid, 'nem_erdekel', uid)).rejects.toThrow(/már döntöttetek/);
    expect((await listGames({ scout: true, stage: '' })).some((x) => x.id === gid)).toBe(false);
    expect((await scoutForChat()).outreach.map((o) => o.gameId)).toEqual([gid]);
    expect((await pendingForChat()).scoutGames.outreachOpen).toBe(1);

    const body = 'Hi,\n\nWe came across Frost Climb VR on Steam and love the hand-climbing idea. We are Arctavia, a VR publisher, and would like to learn more about your plans.\n\nBest regards,\nThe Arctavia Team';
    expect(await saveOutreach({ gameId: gid, to: null, subject: 'Frost Climb VR', body: body.replace('Hi,', 'Hi [name],') })).toMatchObject({ ok: false });
    expect(await saveOutreach({ gameId: gid, to: null, subject: 'Frost Climb VR', body: body.replace('your plans', 'a $20,000 advance') })).toMatchObject({ ok: false });
    expect(await saveOutreach({ gameId: gid, to: null, subject: 'Frost Climb VR', body: body.replace('your plans', 'a 70% share') })).toMatchObject({ ok: false });
    expect(await saveOutreach({ gameId: gid, to: null, subject: 'Frost Climb VR', body: body.replace('your plans', 'a revenue share deal') })).toMatchObject({ ok: false, reason: expect.stringMatching(/ár, összeg/) });
    expect(await saveOutreach({ gameId: gid, to: 'ceo@other.example', subject: 'Frost Climb VR – publishing', body })).toEqual({ ok: true });
    const o = (await q1<{ scout_outreach: { to: string | null; body: string } }>(`SELECT scout_outreach FROM games WHERE id = $1`, [gid]))!.scout_outreach;
    expect(o.to).toBeNull();               // nem az igazolt cím → üres
    expect(o.body).toBe(body);
    expect(await saveOutreach({ gameId: gid, to: null, subject: 'x x x', body })).toMatchObject({ ok: false, reason: 'Már van levélterv.' });
    // levél nem ment ki
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_messages WHERE direction = 'out' AND body_text LIKE '%Frost Climb%'`))!.n).toBe(0);
    // a levélterv csak levél-joggal látszik a kártyán
    const g = await listGames({ stage: '' });
    expect((await gameCards(g, true)).find((c) => c.id === gid)!.scout!.outreach).not.toBeNull();
    expect((await gameCards(g, false)).find((c) => c.id === gid)!.scout!.outreach).toBeNull();
  });

  it('Nem érdekel → lekerül, nem jön vissza (újabb felderítés sem hozza vissza); döntés nélküli játékra nincs levélterv', async () => {
    const gid = await scouted();
    expect(await saveOutreach({ gameId: gid, to: null, subject: 'Frost', body: 'Hi,\n\nHello there friends of VR.\n\nBest regards,\nThe Arctavia Team' })).toMatchObject({ ok: false });
    await decideScout(gid, 'nem_erdekel', uid);
    expect((await q1<{ stage: string }>(`SELECT stage FROM games WHERE id = $1`, [gid]))!.stage).toBe('elutasitott');
    await scoutSteamVr(30);
    expect((await listGames({ scout: true, stage: '' })).some((x) => x.id === gid)).toBe(false);
    // akkor sem jön vissza, ha valaki kézzel visszaállítja a felderített állapotot
    await q(`UPDATE games SET stage = 'felderitve' WHERE id = $1`, [gid]);
    expect((await listGames({ scout: true, stage: '' })).some((x) => x.id === gid)).toBe(false);
    expect((await scoutToScore(10)).some((x) => x.id === gid)).toBe(false);
    expect((await ingestScout({ games: [item(gid, 'x'.repeat(16), { developerType: 'ismeretlen' })] }, keyId)).results[0]).toMatchObject({ ok: false });
  });
});
