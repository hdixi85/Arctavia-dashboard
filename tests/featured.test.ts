import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { featuredCount, featuredGames, fillMissingTrailers, mainStoreOf, videoFromUrl } from '@/lib/featured';
import { steamTrailer, vrdbTrailer } from '@/lib/market/sources';
import { overview } from '@/lib/overview';
import { syncInbox } from '@/lib/inbox';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Kiemelt lehetőségek a Ma oldalon (Dani 2026-12-16): Publisher Score, legjobb 5 + „Összes”, videó magától. */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await syncInbox();
});
afterEach(() => vi.unstubAllGlobals());
afterAll(closePool);

const ps = (id: string, min: number, max: number, pre: string, name: string) =>
  q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, pros, risks) VALUES ($1, 'k', $5, '{}', $2, $3, 64, $4, '["jó"]', '["kockázat"]')`, [id, min, max, pre, name]);
const threads = async (n: number) => (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE hidden_at IS NULL ORDER BY created_at LIMIT ${n}`)).map((r) => r.id);

describe('videó a linkből', () => {
  it('YouTube (watch, youtu.be, shorts) és Vimeo → hang nélkül induló beágyazás; más link nem', () => {
    const y = videoFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3');
    expect(y).toMatchObject({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(y && 'src' in y && y.src).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&playsinline=1');
    expect(videoFromUrl('https://youtu.be/dQw4w9WgXcQ')).toMatchObject({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(videoFromUrl('https://youtube.com/shorts/dQw4w9WgXcQ')).toMatchObject({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(videoFromUrl('https://vimeo.com/123456789')).toMatchObject({ kind: 'vimeo', id: '123456789' });
    expect(videoFromUrl('https://vimeo.com/123456789')).toMatchObject({ src: expect.stringContaining('muted=1') });
    expect(videoFromUrl('https://www.youtube.com/watch?v=rovid')).toBeNull();             // nem 11 jeles azonosító
    expect(videoFromUrl('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoFromUrl('https://evil.example/video/123456789')).toBeNull();               // csak a vimeo.com számazonosítója
    expect(videoFromUrl('javascript:alert(1)')).toBeNull();
    expect(videoFromUrl('nem link')).toBeNull();
  });

  it('Steam-trailer: a mai formátum (HLS) is, a kiemelt elöl; csak a Steam CDN-jéről, https-en', () => {
    const cdn = 'https://video.akamai.steamstatic.com/store_trailers/1/2/abc';
    expect(steamTrailer([{ thumbnail: 'https://shared.akamai.steamstatic.com/t1.jpg', hls_h264: `${cdn}/a.m3u8` }, { hls_h264: `${cdn}/b.m3u8`, highlight: true }]))
      .toEqual({ hls: `${cdn}/b.m3u8`, mp4: null, webm: null, poster: null });
    expect(steamTrailer([{ thumbnail: 'https://shared.akamai.steamstatic.com/t.jpg', mp4: { '480': `${cdn}/m.mp4`, max: `${cdn}/x.mp4` } }]))
      .toEqual({ hls: null, mp4: `${cdn}/m.mp4`, webm: null, poster: 'https://shared.akamai.steamstatic.com/t.jpg' });
    expect(steamTrailer([{ hls_h264: 'http://video.akamai.steamstatic.com/a.m3u8' }])).toBeNull();      // nem https
    expect(steamTrailer([{ hls_h264: 'https://steamstatic.com.evil.example/a.m3u8' }])).toBeNull();   // nem a Steam CDN-je
    expect(steamTrailer(undefined)).toBeNull();
  });
});

describe('kiemelt játékok', () => {
  it('Publisher Score szerint (egy szám: a várható pont – Dani 2026-12-16); a Ma sáv legfeljebb 5, az elbukott nem kiemelt; az „Összes” mindet mutatja, az elbukottat a végén', async () => {
    const ids = await threads(7);
    await ps(ids[0], 50, 90, 'adat_kell', 'A');
    await ps(ids[1], 70, 75, 'atment', 'B');
    await ps(ids[2], 70, 80, 'atment', 'C');
    await ps(ids[3], 45, 55, 'nem_ment_at', 'D');                                     // a pontja magasabb, mint G alsó határa – mégis a végén
    await ps(ids[4], 61, 61, 'atment', 'E');
    await ps(ids[5], 62, 70, 'atment', 'F');
    await ps(ids[6], 30, 85, 'adat_kell', 'G');
    await ps(ids[1], 10, 30, 'nem_ment_at', 'B-régi');                                  // régebbi sor nem számít…
    await q(`UPDATE publisher_scores SET created_at = now() - interval '1 day' WHERE game_name = 'B-régi'`);
    const top = await featuredGames({ limit: 5, kiemelt: true });
    expect(top.map((g) => g.name)).toEqual(['C', 'B', 'A', 'F', 'E']);   // várható pont: C 75, B 72,5, A 70, F 66, E 61
    const all = await featuredGames();
    expect(all.map((g) => g.name)).toEqual(['C', 'B', 'A', 'F', 'E', 'G', 'D']);
    expect(await featuredCount()).toBe(7);
    expect((await featuredGames({ kiemelt: true })).map((g) => g.name)).toEqual(['C', 'B', 'A', 'F', 'E', 'G']);   // korlát nélkül sem kiemelt az elbukott
    expect(top[0]).toMatchObject({ scoreMin: 70, scoreMax: 80, score: 75, prescreen: 'atment', trust: 64, pros: ['jó'], risks: ['kockázat'] });
    const o = await overview();
    expect(o.featured.map((g) => g.name)).toEqual(['C', 'B', 'A', 'F', 'E']);
    expect(o.featuredTotal).toBe(7);
  });

  it('a rejtett, a 45 napnál régebben mozgott és a törölt projekthez tartozó levelezés nem jelenik meg a Ma sávban; a régebbi az „Összes” oldalon igen', async () => {
    const [a, b, c, d] = await threads(4);
    for (const [i, id] of [a, b, c, d].entries()) await ps(id, 70 - i, 80, 'atment', `J${i}`);
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [b]);
    await q(`UPDATE mail_threads SET last_message_at = now() - interval '46 days' WHERE id = $1`, [c]);
    const p = await q1<{ id: string }>(`INSERT INTO projects (name, kind, status) VALUES ('Törölt', 'asztalon', 'aktiv') RETURNING id`);
    await q(`UPDATE projects SET deleted_at = now() WHERE id = $1`, [p!.id]);
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [d, p!.id]);
    expect((await featuredGames()).map((g) => g.name)).toEqual(['J0']);
    expect(await featuredCount()).toBe(1);
    // Dani 2026-12-16: az „Összes játék” a régebben mozgott játékokat is mutatja (a rejtett és a törölt projekthez tartozó ott sem)
    expect((await featuredGames({ all: true })).map((g) => g.name)).toEqual(['J0', 'J2']);
    expect(await featuredCount({ all: true })).toBe(2);
  });

  it('videó: a Steam-trailer elöl, különben YouTube-link a levélből; kép a bolti adatból; linkek címkézve', async () => {
    const [a, b] = await threads(2);
    await ps(a, 70, 80, 'atment', 'Steames');
    await ps(b, 60, 70, 'atment', 'Ytos');
    const steam = { appId: 1079800, name: 'Pistol Whip', url: 'https://store.steampowered.com/app/1079800/', genres: ['Action'], vr: true, price: '$24.99',
      screenshot: 'https://shared.akamai.steamstatic.com/s.600x338.jpg', reviews: { total: 1000, pct: 95 },
      trailer: { hls: 'https://video.akamai.steamstatic.com/x/hls.m3u8', mp4: null, webm: null, poster: null } };
    await q(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [a, JSON.stringify({ key: 'k', at: '', verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'steam', url: steam.url, steam }] }),
      JSON.stringify([{ label: 'Steam', url: steam.url }, { label: 'Videó', url: 'https://youtu.be/dQw4w9WgXcQ' }])]);
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [b, JSON.stringify([{ label: 'Videó', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, { label: 'Weboldal', url: 'https://x.example' }])]);
    const [s, y] = await featuredGames();
    expect(s.video).toEqual({ kind: 'store', store: 'steam', hls: steam.trailer.hls, mp4: null, webm: null, poster: null, page: steam.url });
    expect(s.videos.map((v) => v.kind)).toEqual(['store', 'youtube']);                 // ha a Steam-trailer itt nem játszható, jön a YouTube
    expect(s.mainStore).toBe('steam');
    expect(s).toMatchObject({ image: steam.screenshot, vr: true, genres: ['Action'], price: '$24.99', reviews: '95% · 1000 értékelés' });
    expect(s.links).toEqual([{ label: 'Steam', url: steam.url }, { label: 'Trailer', url: 'https://youtu.be/dQw4w9WgXcQ' }]);
    expect(y.video).toMatchObject({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(y.links).toEqual([{ label: 'Trailer', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }]);   // a weboldal nem kerül a kártyára
  });

  it('fő platform: a levélben előbb linkelt bolt; ha csak egy van, az; ha nem dönthető el, VR-nél a Quest', () => {
    const S = { label: 'Steam', url: 's' }, Q = { label: 'Quest store', url: 'q' }, V = { label: 'Videó', url: 'v' };
    expect(mainStoreOf([V, Q, S], true, true, true)).toBe('quest');
    expect(mainStoreOf([S, Q], true, true, true)).toBe('steam');
    expect(mainStoreOf([], true, false, true)).toBe('steam');
    expect(mainStoreOf([S], false, true, false)).toBe('quest');                        // csak Quest-adat van
    expect(mainStoreOf([V], true, true, true)).toBe('quest');                          // nem dönthető el → VR: Quest
    expect(mainStoreOf([V], true, true, false)).toBe('steam');
    expect(mainStoreOf([], false, false, false)).toBeNull();
  });

  it('Quest-trailer: a vrdb.app oldal első videója (csak a vrdb tárhelyéről, https-en); a fő platform videója jön elsőként, a kép is onnan', async () => {
    const html = `<div><video controls muted poster="https://static2.vrdb.app/images/p.webp"><source src="https://static2.vrdb.app/videos/1afcdcab-b950-4d2d-bcca-2281d54a57ac.mp4" type="video/mp4"/></video></div>`
      + `<video><source src="https://static2.vrdb.app/videos/masodik.mp4"/></video>`;
    expect(vrdbTrailer(html)).toEqual({ mp4: 'https://static2.vrdb.app/videos/1afcdcab-b950-4d2d-bcca-2281d54a57ac.mp4', poster: 'https://static2.vrdb.app/images/p.webp' });
    expect(vrdbTrailer('<video><source src="https://evil.example/videos/a.mp4"></video>')).toBeNull();
    expect(vrdbTrailer('<video><source src="http://static2.vrdb.app/videos/a.mp4"></video>')).toBeNull();
    expect(vrdbTrailer('<div>nincs videó</div>')).toBeNull();

    const [a] = await threads(1);
    await ps(a, 70, 80, 'atment', 'Kettős');
    const steam = { appId: 1, name: 'K', url: 'https://store.steampowered.com/app/1/', genres: [], vr: true, screenshot: 'https://shared.akamai.steamstatic.com/s.jpg',
      trailer: { hls: 'https://video.akamai.steamstatic.com/k/hls.m3u8', mp4: null, webm: null, poster: null } };
    const quest = { metaId: '123456789', vrdbUrl: 'https://vrdb.app/game/k/123456789', metaUrl: 'https://www.meta.com/experiences/123456789/', image: 'https://static2.vrdb.app/images/q.webp',
      trailer: { mp4: 'https://static2.vrdb.app/videos/q.mp4', poster: null } };
    const sc = JSON.stringify({ key: 'k', at: '', verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'steam', url: steam.url, steam }, { store: 'quest', url: quest.metaUrl, quest }] });
    await q(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [a, sc, JSON.stringify([{ label: 'Quest store', url: quest.metaUrl }, { label: 'Steam', url: steam.url }])]);
    let [g] = await featuredGames();
    expect(g.mainStore).toBe('quest');
    expect(g.videos.map((v) => (v.kind === 'store' ? v.store : v.kind))).toEqual(['quest', 'steam']);
    expect(g.video).toEqual({ kind: 'store', store: 'quest', hls: null, mp4: quest.trailer.mp4, webm: null, poster: null, page: quest.metaUrl });
    expect(g.image).toBe(quest.image);
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [a, JSON.stringify([{ label: 'Steam', url: steam.url }, { label: 'Quest store', url: quest.metaUrl }])]);
    [g] = await featuredGames();
    expect(g.videos.map((v) => (v.kind === 'store' ? v.store : v.kind))).toEqual(['steam', 'quest']);
    expect(g.image).toBe(steam.screenshot);
  });

  it('trailer-pótlás Questnél: a vrdb játékoldalról; idegen címet nem kér le', async () => {
    const [a, b] = await threads(2);
    await ps(a, 70, 80, 'atment', 'A'); await ps(b, 70, 80, 'atment', 'B');
    const sc = (vrdbUrl: string) => JSON.stringify({ key: 'k', at: '', verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'quest', url: 'q', quest: { metaId: '1', vrdbUrl, metaUrl: 'm' } }] });
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [a, sc('https://vrdb.app/game/abc/1234567')]);
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [b, sc('https://evil.example/game/abc/1234567')]);
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(String(u)); return new Response('<video poster="https://static2.vrdb.app/images/p.webp"><source src="https://static2.vrdb.app/videos/abc.mp4"></video>'); });
    expect(await fillMissingTrailers(5)).toBe(2);
    expect(calls).toEqual(['https://vrdb.app/game/abc/1234567']);
    const t = async (id: string) => (await q1<{ t: unknown }>(`SELECT store_check->'items'->0->'quest'->'trailer' AS t FROM mail_threads WHERE id = $1`, [id]))!.t;
    expect(await t(a)).toEqual({ mp4: 'https://static2.vrdb.app/videos/abc.mp4', poster: 'https://static2.vrdb.app/images/p.webp' });
    expect(await t(b)).toBeNull();                                                                       // idegen cím: nem kér le, „nincs trailer”
  });

  it('trailer-pótlás: csak a pontozott, trailer-mező nélküli Steam-adatnál; a „nincs trailer” is mentődik; Steam-hiba esetén nem ír', async () => {
    const [a, b, c] = await threads(3);
    await ps(a, 70, 80, 'atment', 'A'); await ps(c, 70, 80, 'atment', 'C');
    const sc = (appId: number, extra: object = {}) => JSON.stringify({ key: 'k', at: '', verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'web', url: 'https://x.example' }, { store: 'steam', url: `https://store.steampowered.com/app/${appId}/`, steam: { appId, name: 'X', url: '', genres: [], vr: true, ...extra } }] });
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [a, sc(111)]);
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [b, sc(222)]);                          // nincs pontszám → kimarad
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [c, sc(333, { trailer: null, trailerAt: new Date().toISOString() })]);   // most nézve → kimarad
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push(String(u));
      return new Response(JSON.stringify({ 111: { success: true, data: { movies: [{ hls_h264: 'https://video.akamai.steamstatic.com/t/hls.m3u8' }] } } }));
    });
    expect(await fillMissingTrailers(5)).toBe(1);
    expect(calls).toEqual(['https://store.steampowered.com/api/appdetails?appids=111&filters=movies']);
    const got = await q1<{ sc: { items: { steam?: { trailer?: unknown; name?: string } }[] } }>(`SELECT store_check AS sc FROM mail_threads WHERE id = $1`, [a]);
    expect(got!.sc.items[1].steam).toMatchObject({ name: 'X', trailer: { hls: 'https://video.akamai.steamstatic.com/t/hls.m3u8', mp4: null, webm: null, poster: null } });
    expect(got!.sc.items[0]).toEqual({ store: 'web', url: 'https://x.example' });
    expect(Date.now() - Date.parse((got!.sc.items[1].steam as { trailerAt: string }).trailerAt)).toBeLessThan(60_000);   // mikor néztük
    expect(await fillMissingTrailers(5)).toBe(0);                                                          // nem kérdez újra

    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [a, sc(111)]);
    vi.stubGlobal('fetch', async () => new Response('hiba', { status: 500 }));
    expect(await fillMissingTrailers(5)).toBe(0);
    const still = await q1<{ has: boolean }>(`SELECT store_check->'items'->1->'steam' ? 'trailer' AS has FROM mail_threads WHERE id = $1`, [a]);
    expect(still!.has).toBe(false);                                                                       // legközelebb újra próbálja

    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ 111: { success: true, data: [] } })));
    expect(await fillMissingTrailers(5)).toBe(1);
    const none = await q1<{ t: unknown }>(`SELECT store_check->'items'->1->'steam'->'trailer' AS t FROM mail_threads WHERE id = $1`, [a]);
    expect(none!.t).toBeNull();
  });

  it('trailer: hetente újranézi (a fejlesztő cserélhette); előbb a hiányzót, a régi mentést (időpont nélkül) egyszer', async () => {
    const [a, b, c] = await threads(3);
    for (const [id, n] of [[a, 'A'], [b, 'B'], [c, 'C']] as const) await ps(id, 70, 80, 'atment', n);
    const sc = (appId: number, extra: object = {}) => JSON.stringify({ key: 'k', at: '', verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'steam', url: '', steam: { appId, name: 'X', url: '', genres: [], vr: true, ...extra } }] });
    const old = new Date(Date.now() - 8 * 864e5).toISOString(), fresh = new Date(Date.now() - 6 * 864e5).toISOString();
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [a, sc(111, { trailer: { hls: 'https://video.akamai.steamstatic.com/regi.m3u8', mp4: null, webm: null, poster: null }, trailerAt: old })]);
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [b, sc(222, { trailer: null, trailerAt: fresh })]);      // 6 napja nézve → kimarad
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [c, sc(333)]);                                      // hiányzik → első
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      calls.push(String(u));
      const id = /appids=(\d+)/.exec(String(u))![1];
      return new Response(JSON.stringify({ [id]: { success: true, data: { movies: [{ hls_h264: `https://video.akamai.steamstatic.com/uj${id}.m3u8` }] } } }));
    });
    expect(await fillMissingTrailers(1)).toBe(1);
    expect(calls).toEqual(['https://store.steampowered.com/api/appdetails?appids=333&filters=movies']);           // a hiányzó elöl
    expect(await fillMissingTrailers(5)).toBe(1);
    expect(calls[1]).toBe('https://store.steampowered.com/api/appdetails?appids=111&filters=movies');              // a 8 napos újranézve
    const t = await q1<{ t: { hls: string } }>(`SELECT store_check->'items'->0->'steam'->'trailer' AS t FROM mail_threads WHERE id = $1`, [a]);
    expect(t!.t.hls).toBe('https://video.akamai.steamstatic.com/uj111.m3u8');
    expect(await fillMissingTrailers(5)).toBe(0);                                                               // most mind friss
    expect(calls).toHaveLength(2);
  });
});
