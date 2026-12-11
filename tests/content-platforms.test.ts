import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addPost, contentStatus, updatePost } from '@/lib/content';
import { checkMeta, GRAPH, platformConfigured, setPlatformFetchForTests, syncAllPlatforms, syncDiscord, syncFacebook, syncInstagram, syncX } from '@/lib/content/platforms';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 14.1 – Discord / X / Facebook / Instagram automatikus számok, hamis szerverekkel (valódi hívás nélkül). */
let userId = '';
let calls: { url: string; headers: Record<string, string> }[] = [];
let routes: Record<string, { status?: number; body: unknown }> = {};
const ENV = ['DISCORD_BOT_TOKEN', 'X_BEARER_TOKEN', 'META_ACCESS_TOKEN', 'META_PAGE_ID', 'META_IG_ACCESS_TOKEN', 'X_DAILY_MAX_POSTS'];

function fake(url: string, init: { headers: Record<string, string> }) {
  calls.push({ url, headers: init.headers });
  const u = new URL(url);
  const key = `${u.origin}${u.pathname}`;
  const r = routes[key] ?? routes[`${key}?${u.searchParams.get('metric') ?? ''}`] ?? { status: 404, body: { message: 'Unknown' } };
  return Promise.resolve({ status: r.status ?? 200, json: async () => r.body });
}
const metric = (rows: Record<string, unknown>) => ({ data: Object.entries(rows).map(([name, value]) => ({ name, period: 'lifetime', values: [{ value }] })) });
const count = async (source: string) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM content_metrics WHERE source = $1`, [source]))!.n;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  calls = []; routes = {};
  for (const k of ENV) delete process.env[k];
});
afterEach(() => { setPlatformFetchForTests(null); for (const k of ENV) delete process.env[k]; });
afterAll(closePool);

describe('beállítás', () => {
  it('kulcs nélkül semmi nem fut, nincs hívás; a felület „kézi”-t mutat', async () => {
    expect(platformConfigured()).toEqual({ discord: false, x: false, facebook: false, instagram: false });
    await addPost({ url: 'https://discord.com/channels/1/22/333' }, userId);
    expect(await syncAllPlatforms()).toEqual({});
    expect(calls).toHaveLength(0);
    expect((await contentStatus()).configured).toMatchObject({ discord: false, x: false, facebook: false, instagram: false, tiktok: false, reddit: false });
    process.env.META_ACCESS_TOKEN = 'abc'; process.env.META_PAGE_ID = 'nem-szam';
    expect(platformConfigured().facebook).toBe(false);   // hibás oldal-azonosító
    process.env.META_PAGE_ID = '123';
    expect(platformConfigured()).toMatchObject({ facebook: true, instagram: true });
  });
});

describe('Discord', () => {
  it('reakciók összege, a szál válaszai; szál nélkül a válasz null; Bot-fejléc; megjelenés a Discordtól', async () => {
    process.env.DISCORD_BOT_TOKEN = 'DISCORD-TITOK-123456';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://discord.com/channels/1/22/333' }, userId);
    await addPost({ url: 'https://discord.com/channels/1/22/444' }, userId);
    routes['https://discord.com/api/v10/channels/22/messages/333'] = { body: { id: '333', timestamp: '2026-12-01T10:00:00.000000+00:00', reactions: [{ count: 5 }, { count: 2, count_details: { burst: 1, normal: 1 } }], thread: { message_count: 7 } } };
    routes['https://discord.com/api/v10/channels/22/messages/444'] = { body: { id: '444', reactions: [] } };
    const r = await syncDiscord();
    expect(r).toMatchObject({ ok: true, measured: 2, failed: 0, calls: 2 });
    expect(calls[0].headers.Authorization).toBe('Bot DISCORD-TITOK-123456');
    const m = await q<{ likes: string; comments: string | null; views: string | null }>(`SELECT m.likes, m.comments, m.views FROM content_metrics m JOIN content_posts p ON p.id = m.post_id ORDER BY p.external_id`);
    expect(m).toEqual([{ likes: '7', comments: '7', views: null }, { likes: '0', comments: null, views: null }]);
    const p = (await q1<{ published_at: Date; published_source: string }>(`SELECT published_at, published_source FROM content_posts WHERE external_id = '333'`))!;
    expect(p.published_source).toBe('discord_api');
    expect(p.published_at.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    await expect(updatePost((await q1<{ id: string }>(`SELECT id FROM content_posts WHERE external_id = '333'`))!.id, { publishedAt: '2026-11-01T00:00:00Z' }, userId)).rejects.toThrow(/platform adja/);
    // ugyanazon a napon nem kér újra
    expect((await syncDiscord()).calls).toBe(0);
    // ugyanazon a budapesti napon 7 óra múlva sem (a 6 órás szünet már lejárt, de ma már van mérés)
    await q(`DELETE FROM content_metrics`); await q(`UPDATE content_posts SET last_fetch_at = NULL`);
    const early = new Date('2026-12-19T23:30:00Z');   // Budapest: 12-20 0:30
    expect((await syncDiscord({ now: early })).calls).toBe(2);
    expect((await syncDiscord({ now: new Date(early.getTime() + 7 * 3600_000) })).calls).toBe(0);
  });
  it('403/404 posztonként; 401 és 429 megállítja a futást; a kulcs nem kerül hibaüzenetbe', async () => {
    process.env.DISCORD_BOT_TOKEN = 'DISCORD-TITOK-123456';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://discord.com/channels/1/22/333' }, userId);
    await addPost({ url: 'https://discord.com/channels/1/22/444' }, userId);
    routes['https://discord.com/api/v10/channels/22/messages/333'] = { status: 403, body: {} };
    routes['https://discord.com/api/v10/channels/22/messages/444'] = { status: 404, body: {} };
    expect(await syncDiscord()).toMatchObject({ ok: true, measured: 0, failed: 2 });
    const errs = await q<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts ORDER BY external_id`);
    expect(errs[0].last_fetch_error).toMatch(/nincs joga/);
    expect(errs[1].last_fetch_error).toMatch(/nem találja/);
    const later = new Date(Date.now() + 86_400_000);
    routes['https://discord.com/api/v10/channels/22/messages/333'] = { status: 401, body: {} };
    const r = await syncDiscord({ now: later });
    expect(r).toMatchObject({ ok: false, calls: 1, error: expect.stringMatching(/401/) });
    for (const e of await q<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts`)) { expect(e.last_fetch_error).toMatch(/401/); expect(e.last_fetch_error).not.toContain('TITOK'); }
  });
});

describe('X', () => {
  it('public_metrics → nézés/lájk/válasz/újraposztolás/könyvjelző; Bearer; 100-as csomag; hiányzó poszt hibát kap', async () => {
    process.env.X_BEARER_TOKEN = 'X-TITOK-999999';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://x.com/arctavia/status/1866000000000000001' }, userId);
    await addPost({ url: 'https://x.com/arctavia/status/1866000000000000002' }, userId);
    routes['https://api.x.com/2/tweets'] = { body: { data: [{ id: '1866000000000000001', created_at: '2026-12-05T08:00:00.000Z', public_metrics: { impression_count: 1500, like_count: 40, reply_count: 3, retweet_count: 5, quote_count: 1, bookmark_count: 2 } }] } };
    const r = await syncX();
    expect(r).toMatchObject({ ok: true, measured: 1, failed: 1, calls: 1 });
    expect(calls[0].headers.Authorization).toBe('Bearer X-TITOK-999999');
    expect(calls[0].url).toContain('ids=1866000000000000001,1866000000000000002');
    expect(calls[0].url).toContain('tweet.fields=public_metrics,created_at');
    expect(await q1(`SELECT views, likes, comments, shares, saves, reach FROM content_metrics`)).toEqual({ views: '1500', likes: '40', comments: '3', shares: '5', saves: '2', reach: null });
    expect((await q1<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts WHERE external_id = '1866000000000000002'`))?.last_fetch_error).toMatch(/nem adta vissza/);
  });
  it('költségkorlát: naponta legfeljebb X_DAILY_MAX_POSTS poszt; 90 napnál régebbi nem', async () => {
    process.env.X_BEARER_TOKEN = 'x';
    process.env.X_DAILY_MAX_POSTS = '1';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://x.com/a/status/1866000000000000001' }, userId);
    await addPost({ url: 'https://x.com/a/status/1866000000000000002' }, userId);
    await addPost({ url: 'https://x.com/a/status/1866000000000000003', publishedAt: new Date(Date.now() - 120 * 86_400_000).toISOString() }, userId);
    routes['https://api.x.com/2/tweets'] = { body: { data: ['1', '2', '3'].map((d) => ({ id: `186600000000000000${d}`, public_metrics: { like_count: 1 } })) } };
    expect((await syncX()).measured).toBe(1);
    expect(calls[0].url).toContain('ids=1866000000000000001&');
    expect((await syncX()).calls).toBe(0);   // a mai keret elfogyott
    expect(await count('x_api')).toBe(1);
    // másnap nagyobb kerettel: a 90 napnál régebbi továbbra sem
    process.env.X_DAILY_MAX_POSTS = '10';
    calls = [];
    expect((await syncX({ now: new Date(Date.now() + 86_400_000) })).measured).toBe(2);
    expect(calls[0].url).not.toContain('1866000000000000003');
  });
});

describe('X – a napi keret körbejár', () => {
  it('kerettel: a soha nem mért poszt előbb jön, mint a tegnap mért; a 31 napnál fiatalabb előre', async () => {
    process.env.X_BEARER_TOKEN = 'x'; process.env.X_DAILY_MAX_POSTS = '1';
    setPlatformFetchForTests(fake);
    routes['https://api.x.com/2/tweets'] = { body: { data: ['1', '2', '3'].map((d) => ({ id: `186600000000000000${d}`, public_metrics: { like_count: 1 } })) } };
    await addPost({ url: 'https://x.com/a/status/1866000000000000001', publishedAt: new Date(Date.now() - 60 * 86_400_000).toISOString() }, userId);   // régi
    await addPost({ url: 'https://x.com/a/status/1866000000000000002' }, userId);
    await addPost({ url: 'https://x.com/a/status/1866000000000000003' }, userId);
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    const measured = async (n: number) => { calls = []; await syncX({ now: day(n) }); return new URL(calls[0].url).searchParams.get('ids'); };
    expect(await measured(0)).toBe('1866000000000000002');   // fiatal, soha nem mért
    expect(await measured(1)).toBe('1866000000000000003');   // fiatal, soha nem mért (a 2-es tegnap volt)
    expect(await measured(2)).toBe('1866000000000000002');   // fiatalok közül a legrégebben mért
  });
});

describe('Facebook', () => {
  it('a permalinkkel párosít; reakció, komment (stream), megosztás, nézés, egyedi nézők; hiányzó megosztás null', async () => {
    process.env.META_ACCESS_TOKEN = 'META-TITOK-777777'; process.env.META_PAGE_ID = '123';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://www.facebook.com/arctavia/posts/pfbid0AAA?fbclid=x' }, userId);
    await addPost({ url: 'https://www.facebook.com/arctavia/posts/pfbid0BBB' }, userId);
    await addPost({ url: 'https://www.facebook.com/masik/posts/pfbid0ZZZ' }, userId);
    routes[`${GRAPH}/123/published_posts`] = { body: { data: [
      { id: '123_1', permalink_url: 'https://www.facebook.com/arctavia/posts/pfbid0AAA', created_time: '2026-12-03T09:00:00+0000', shares: { count: 4 }, reactions: { data: [], summary: { total_count: 31 } } },
      { id: '123_2', permalink_url: 'https://www.facebook.com/permalink.php?story_fbid=pfbid0BBB&id=123', created_time: '2026-12-04T09:00:00+0000', reactions: { data: [], summary: { total_count: 2 } } },
    ], paging: { cursors: { after: 'x' } } } };
    routes[`${GRAPH}/123_1/comments`] = { body: { data: [], summary: { total_count: 9 } } };
    routes[`${GRAPH}/123_2/comments`] = { body: { data: [], summary: { total_count: 0 } } };
    routes[`${GRAPH}/123_1/insights`] = { body: metric({ post_media_view: 2500, post_total_media_view_unique: 1800 }) };
    routes[`${GRAPH}/123_2/insights`] = { status: 400, body: { error: { message: 'Missing permission read_insights', code: 10 } } };
    const r = await syncFacebook();
    expect(r).toMatchObject({ ok: true, measured: 2, failed: 1 });
    const rows = await q<{ external_id: string; views: string | null; reach: string | null; likes: string; comments: string; shares: string | null; api_id: string; last_fetch_error: string | null }>(
      `SELECT p.external_id, m.views, m.reach, m.likes, m.comments, m.shares, p.api_id, p.last_fetch_error FROM content_posts p JOIN content_metrics m ON m.post_id = p.id ORDER BY p.external_id`);
    expect(rows).toEqual([
      { external_id: 'pfbid0AAA', views: '2500', reach: '1800', likes: '31', comments: '9', shares: '4', api_id: '123_1', last_fetch_error: null },
      { external_id: 'pfbid0BBB', views: null, reach: null, likes: '2', comments: '0', shares: null, api_id: '123_2', last_fetch_error: expect.stringMatching(/read_insights/) },
    ]);
    expect((await q1<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts WHERE external_id = 'pfbid0ZZZ'`))?.last_fetch_error).toMatch(/Nem találom/);
    const c = calls.find((x) => x.url.includes('/comments'))!.url;
    expect(c).toContain('summary=1&filter=stream');
    expect(calls[0].url).toContain('reactions.limit(0).summary(total_count)');
  });
  it('a listázás hibája minden posztra rákerül, a kulcs kitakarva', async () => {
    process.env.META_ACCESS_TOKEN = 'META-TITOK-777777'; process.env.META_PAGE_ID = '123';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://www.facebook.com/arctavia/posts/pfbid0AAA' }, userId);
    routes[`${GRAPH}/123/published_posts`] = { status: 400, body: { error: { message: 'Invalid OAuth access token - Cannot parse access token META-TITOK-777777', code: 190 } } };
    const r = await syncFacebook();
    expect(r.ok).toBe(false);
    const e = (await q1<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts`))!.last_fetch_error;
    expect(e).toMatch(/kód 190/);
    expect(e).not.toContain('META-TITOK');
    expect(r.error).not.toContain('META-TITOK');
  });
});

describe('Instagram', () => {
  it('oldal → üzleti fiók → média (shortcode) → insights; ha az insights nem megy: a média saját lájk/komment száma', async () => {
    process.env.META_ACCESS_TOKEN = 'm'; process.env.META_PAGE_ID = '123';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=1' }, userId);
    await addPost({ url: 'https://www.instagram.com/p/C9z8Y7x6W5v/' }, userId);
    routes[`${GRAPH}/123`] = { body: { instagram_business_account: { id: '1784' }, id: '123' } };
    routes[`${GRAPH}/1784/media`] = { body: { data: [
      { id: 'm1', shortcode: 'C1a2B3c4D5e', timestamp: '2026-12-02T12:00:00+0000', media_type: 'VIDEO', media_product_type: 'REELS', like_count: 50, comments_count: 4 },
      { id: 'm2', shortcode: 'C9z8Y7x6W5v', timestamp: '2026-12-03T12:00:00+0000', media_type: 'CAROUSEL_ALBUM', media_product_type: 'FEED', like_count: 12, comments_count: 1 },
    ] } };
    routes[`${GRAPH}/m1/insights`] = { body: metric({ views: 4200, reach: 3100, likes: 51, comments: 4, shares: 6, saved: 9 }) };
    routes[`${GRAPH}/m2/insights`] = { status: 400, body: { error: { message: 'not supported', code: 100 } } };
    const r = await syncInstagram();
    expect(r).toMatchObject({ ok: true, measured: 2, failed: 0 });
    const rows = await q(`SELECT p.external_id, p.format, p.api_id, m.views, m.reach, m.likes, m.comments, m.shares, m.saves FROM content_posts p JOIN content_metrics m ON m.post_id = p.id ORDER BY p.external_id`);
    expect(rows).toEqual([
      { external_id: 'C1a2B3c4D5e', format: 'reel', api_id: 'm1', views: '4200', reach: '3100', likes: '51', comments: '4', shares: '6', saves: '9' },
      { external_id: 'C9z8Y7x6W5v', format: 'album', api_id: 'm2', views: null, reach: null, likes: '12', comments: '1', shares: null, saves: null },
    ]);
    expect(calls.find((c) => c.url.includes('/m1/insights'))!.url).toContain('metric=views,reach,likes,comments,shares,saved');
    expect((await q1<{ value: { igUserId: string } }>(`SELECT value FROM app_settings WHERE key = 'content.meta'`))?.value.igUserId).toBe('1784');
  });
  it('ha az oldalhoz nincs üzleti Instagram: érthető hiba', async () => {
    process.env.META_ACCESS_TOKEN = 'm'; process.env.META_PAGE_ID = '123';
    setPlatformFetchForTests(fake);
    await addPost({ url: 'https://www.instagram.com/p/C9z8Y7x6W5v/' }, userId);
    routes[`${GRAPH}/123`] = { body: { id: '123' } };
    expect((await syncInstagram()).error).toMatch(/nincs üzleti Instagram/);
  });
  it('Meta-kapcsolat ellenőrzése: lépésenként, semmit nem ment', async () => {
    process.env.META_ACCESS_TOKEN = 'm'; process.env.META_PAGE_ID = '123';
    setPlatformFetchForTests(fake);
    routes[`${GRAPH}/123/published_posts`] = { body: { data: [{ id: '123_1' }] } };
    routes[`${GRAPH}/123_1/insights`] = { body: metric({ post_media_view: 1 }) };
    routes[`${GRAPH}/123`] = { body: { instagram_business_account: { id: '1784' } } };
    routes[`${GRAPH}/1784/media`] = { status: 403, body: { error: { message: 'Requires instagram_basic', code: 10 } } };
    const r = await checkMeta();
    expect(r.steps.map((s) => [s.name, s.ok])).toEqual([['Facebook-oldal bejegyzései', true], ['Facebook nézésszám (insights)', true], ['Instagram üzleti fiók', true], ['Instagram posztok', false]]);
    expect(r.steps[3].detail).toMatch(/instagram_basic/);
    expect(await count('meta_api')).toBe(0);
  });
});
