import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { apiArea, apiDenied, pageArea } from '@/lib/permissions';
import {
  addManualMetrics, addPost, deletePost, discoverDue, discoverYoutubeUploads, listPosts, milestoneOf, parsePostUrl, setContentYoutubeFetchForTests, setYoutubeChannels,
  syncYoutubeStats, updatePost, youtubeStatsDue, type Snapshot,
} from '@/lib/content';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 14.1 – posztnapló, kézi mérés, YouTube napi letöltés (hamis YouTube-szerverrel, valódi hívás nélkül). */
let userId = '';
let calls: string[] = [];
let yt: { videos: Record<string, Record<string, unknown>>; status?: number; uploads?: string[] };

function fake(url: string) {
  calls.push(url);
  const u = new URL(url);
  const ok = (body: unknown) => Promise.resolve({ status: yt.status ?? 200, json: async () => body });
  if (yt.status) return ok({});
  if (u.pathname.endsWith('/videos')) return ok({ items: u.searchParams.get('id')!.split(',').filter((id) => yt.videos[id]).map((id) => ({ id, ...yt.videos[id] })) });
  if (u.pathname.endsWith('/channels')) return ok({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'UUxyz' } } }] });
  if (u.pathname.endsWith('/playlistItems')) return ok({ items: (yt.uploads ?? []).map((v) => ({ contentDetails: { videoId: v } })) });
  return ok({});
}
const VID = 'dQw4w9WgXcQ', VID2 = 'aaaaaaaaaaa';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  calls = [];
  yt = { videos: {} };
});
afterEach(() => setContentYoutubeFetchForTests(null));
afterAll(closePool);

describe('link felismerése', () => {
  it('YouTube: watch / youtu.be / shorts / live → egységes link, követőkód nélkül', () => {
    for (const l of [`https://www.youtube.com/watch?v=${VID}&si=abc&t=10`, `https://youtu.be/${VID}?si=x`, `https://youtube.com/shorts/${VID}`, `https://m.youtube.com/live/${VID}`])
      expect(parsePostUrl(l)).toEqual({ platform: 'youtube', externalId: VID, url: `https://www.youtube.com/watch?v=${VID}` });
    expect(parsePostUrl('https://www.youtube.com/@arctavia')).toMatchObject({ platform: 'youtube', externalId: null });
  });
  it('TikTok, Instagram, Facebook, Reddit, X, Discord, egyéb', () => {
    expect(parsePostUrl('https://www.tiktok.com/@arctavia/video/7301234567890123456?is_from_webapp=1&_r=1')).toEqual({ platform: 'tiktok', externalId: '7301234567890123456', url: 'https://www.tiktok.com/@arctavia/video/7301234567890123456' });
    expect(parsePostUrl('https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=xyz')).toEqual({ platform: 'instagram', externalId: 'C1a2B3c4D5e', url: 'https://www.instagram.com/p/C1a2B3c4D5e/' });
    expect(parsePostUrl('https://www.facebook.com/arctavia/posts/pfbid02abc?fbclid=1')).toMatchObject({ platform: 'facebook', externalId: 'pfbid02abc', url: 'https://facebook.com/arctavia/posts/pfbid02abc' });
    expect(parsePostUrl('https://www.reddit.com/r/vrgaming/comments/1abcde2/my_title/?utm_source=share')).toEqual({ platform: 'reddit', externalId: '1abcde2', url: 'https://www.reddit.com/comments/1abcde2' });
    expect(parsePostUrl('https://twitter.com/arctavia/status/1866000000000000000?s=20')).toEqual({ platform: 'x', externalId: '1866000000000000000', url: 'https://x.com/arctavia/status/1866000000000000000' });
    expect(parsePostUrl('https://discord.com/channels/1/2/3')).toMatchObject({ platform: 'discord', externalId: '3' });
    expect(parsePostUrl('https://arctavia.games/blog/hello?utm_source=x')).toEqual({ platform: 'egyeb', externalId: null, url: 'https://arctavia.games/blog/hello' });
  });
  it('rossz link: hibaüzenet', () => {
    expect(parsePostUrl('nem link')).toHaveProperty('error');
    expect(parsePostUrl('javascript:alert(1)')).toHaveProperty('error');
    expect(parsePostUrl('ftp://x.com/a')).toHaveProperty('error');
  });
});

describe('jogosultság', () => {
  it('a Tartalmak a játékok területe (Közreműködő is), olvasó nem írhat', () => {
    expect(apiArea('/api/content')).toBe('jatekok');
    expect(pageArea('/tartalmak')).toBe('jatekok');
    expect(apiDenied({ role: 'csapattag' } as never, 'POST', '/api/content')).toBeNull();
    expect(apiDenied({ role: 'olvaso' } as never, 'POST', '/api/content')).not.toBeNull();
  });
});

describe('posztnapló', () => {
  it('felvétel, ismétlés tiltva, jövőbeli dátum tiltva, ismeretlen játék tiltva; törlés után újra felvehető', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await addPost({ url: `https://youtu.be/${VID}`, gameId: g }, userId);
    expect(a).toMatchObject({ platform: 'youtube', externalId: VID });
    await expect(addPost({ url: `https://www.youtube.com/watch?v=${VID}&si=1` }, userId)).rejects.toThrow(/már szerepel/);
    await expect(addPost({ url: 'https://www.tiktok.com/@a/video/123456789012', publishedAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }, userId)).rejects.toThrow(/jövőbeli/);
    await expect(addPost({ url: 'https://www.tiktok.com/@a/video/123456789012', gameId: '00000000-0000-0000-0000-000000000000' }, userId)).rejects.toThrow(/Nincs ilyen játék/);
    await deletePost(a.id, userId);
    expect(await listPosts()).toHaveLength(0);
    await addPost({ url: `https://youtu.be/${VID}` }, userId);
    expect(await listPosts()).toHaveLength(1);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'content_post_added'`))?.n).toBe(2);
  });
  it('kézi mérés: legalább egy szám; negatív/tört tiltva; üres = null (nem 0); a megjelenés előtti mérés tiltva', async () => {
    const pub = new Date(Date.now() - 10 * 86_400_000);
    const a = await addPost({ url: 'https://www.tiktok.com/@a/video/123456789012', publishedAt: pub.toISOString() }, userId);
    await expect(addManualMetrics(a.id, {}, userId)).rejects.toThrow(/Legalább egy/);
    await expect(addManualMetrics(a.id, { views: -1 }, userId)).rejects.toThrow(/nemnegatív/);
    await expect(addManualMetrics(a.id, { views: 1.5 }, userId)).rejects.toThrow(/nemnegatív/);
    await expect(addManualMetrics(a.id, { views: 5 }, userId, new Date(pub.getTime() - 86_400_000).toISOString())).rejects.toThrow(/megjelenés előtt/);
    await expect(addManualMetrics(a.id, { views: 5 }, userId, new Date(Date.now() + 2 * 3600_000).toISOString())).rejects.toThrow(/jövőbeli/);
    await addManualMetrics(a.id, { views: 1200, likes: 80 }, userId);
    const m = (await q1<{ views: string; likes: string; shares: string | null; source: string }>(`SELECT views, likes, shares, source FROM content_metrics WHERE post_id = $1`, [a.id]))!;
    expect(m).toMatchObject({ views: '1200', likes: '80', shares: null, source: 'kezi' });
    const [row] = await listPosts();
    expect(row.latest?.views).toBe('1200');
  });
  it('módosítás: játék, cím, dátum; a YouTube által adott dátum kézzel nem írható át', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await addPost({ url: 'https://www.tiktok.com/@a/video/123456789012' }, userId);
    await updatePost(a.id, { gameId: g, title: '  Első klip  ', publishedAt: '2026-11-01T12:00:00Z' }, userId);
    expect(await q1(`SELECT game_id, title, published_source FROM content_posts WHERE id = $1`, [a.id])).toEqual({ game_id: g, title: 'Első klip', published_source: 'kezi' });
    await q(`UPDATE content_posts SET published_source = 'youtube_api' WHERE id = $1`, [a.id]);
    await expect(updatePost(a.id, { publishedAt: '2026-11-02T12:00:00Z' }, userId)).rejects.toThrow(/platform adja/);
  });
  it('mérföldkő: az N. nap utáni első mérés, legfeljebb N/2+1 nap késéssel; különben nincs adat', () => {
    const pub = new Date('2026-11-01T10:00:00Z');
    const s = (iso: string, views: number): Snapshot => ({ measured_at: iso, views, likes: null, comments: null, shares: null, saves: null, reach: null, source: 'kezi' });
    const snaps = [s('2026-11-01T20:00:00Z', 10), s('2026-11-02T11:00:00Z', 50), s('2026-11-09T10:00:00Z', 300), s('2026-12-20T10:00:00Z', 900)];
    expect(milestoneOf(pub, snaps, 1)?.views).toBe(50);
    expect(milestoneOf(pub, snaps, 3)).toBeNull();          // 11-04 … 11-06.5 között nincs mérés
    expect(milestoneOf(pub, snaps, 7)?.views).toBe(300);   // 11-08 … 11-12.5
    expect(milestoneOf(pub, snaps, 30)).toBeNull();        // 12-01 … 12-17 – a 12-20-i mérés már túl késő
    expect(milestoneOf(null, snaps, 1)).toBeNull();
  });
});

describe('YouTube napi letöltés', () => {
  it('kulcs nélkül nem fut; hamis szerverrel: cím, formátum, megjelenés a YouTube-tól; napi egy mérés; rejtett lájk = null', async () => {
    delete process.env.YOUTUBE_API_KEY;
    await addPost({ url: `https://youtu.be/${VID}`, publishedAt: '2026-11-01T12:00:00Z' }, userId);
    await addPost({ url: `https://youtu.be/${VID2}` }, userId);
    expect(await youtubeStatsDue()).toBe(false);
    setContentYoutubeFetchForTests(fake);
    yt.videos[VID] = { snippet: { title: 'Frost Arena trailer', publishedAt: '2026-11-03T15:00:00Z' }, statistics: { viewCount: '1234', likeCount: '56', commentCount: '7' }, contentDetails: { duration: 'PT45S' } };
    yt.videos[VID2] = { snippet: { title: 'Devlog', publishedAt: '2026-10-01T15:00:00Z' }, statistics: { viewCount: '99', commentCount: '0' }, contentDetails: { duration: 'PT12M3S' } };
    expect(await youtubeStatsDue()).toBe(true);
    const r = await syncYoutubeStats();
    expect(r).toMatchObject({ ok: true, calls: 1, measured: 2, missing: 0 });
    expect(calls[0]).toContain(`id=${VID},${VID2}`);
    const p = (await q1<{ title: string; format: string; published_at: Date; published_source: string }>(`SELECT title, format, published_at, published_source FROM content_posts WHERE external_id = $1`, [VID]))!;
    expect(p).toMatchObject({ title: 'Frost Arena trailer', format: 'short', published_source: 'youtube_api' });
    expect(p.published_at.toISOString()).toBe('2026-11-03T15:00:00.000Z');
    expect(await q1(`SELECT format FROM content_posts WHERE external_id = $1`, [VID2])).toEqual({ format: 'long' });
    const m2 = await q1(`SELECT views, likes, comments, shares FROM content_metrics WHERE post_id = (SELECT id FROM content_posts WHERE external_id = $1)`, [VID2]);
    expect(m2).toEqual({ views: '99', likes: null, comments: '0', shares: null });
    // ugyanazon a napon nem kér újra
    expect(await youtubeStatsDue()).toBe(false);
    expect((await syncYoutubeStats()).calls).toBe(0);
    // másnap (6 órán túl): új mérés, nem írja felül a tegnapit
    const tomorrow = new Date(Date.now() + 86_400_000);
    yt.videos[VID].statistics = { viewCount: '2000', likeCount: '60', commentCount: '9' };
    expect(await youtubeStatsDue(tomorrow)).toBe(true);
    await syncYoutubeStats({ now: tomorrow });
    expect((await q<{ views: string }>(`SELECT views FROM content_metrics WHERE post_id = (SELECT id FROM content_posts WHERE external_id = $1) ORDER BY measured_at`, [VID])).map((x) => x.views)).toEqual(['1234', '2000']);
  });
  it('a kézi cím megmarad; a nem található videó hibát kap; 403 → érthető hiba, kulcs nélkül a szövegben', async () => {
    setContentYoutubeFetchForTests(fake);
    process.env.YOUTUBE_API_KEY = 'TITKOS-KULCS-123';
    try {
      await addPost({ url: `https://youtu.be/${VID}`, title: 'Saját cím' }, userId);
      await addPost({ url: `https://youtu.be/${VID2}` }, userId);
      yt.videos[VID] = { snippet: { title: 'YouTube cím' }, statistics: { viewCount: '5' } };
      const r = await syncYoutubeStats();
      expect(r).toMatchObject({ ok: true, measured: 1, missing: 1 });
      expect(await q1(`SELECT title FROM content_posts WHERE external_id = $1`, [VID])).toEqual({ title: 'Saját cím' });
      expect((await q1<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts WHERE external_id = $1`, [VID2]))?.last_fetch_error).toMatch(/nem adta vissza/);
      const later = new Date(Date.now() + 86_400_000);
      yt.status = 403;
      const r2 = await syncYoutubeStats({ now: later });
      expect(r2.ok).toBe(false);
      expect(r2.error).toMatch(/403/);
      const errs = await q<{ last_fetch_error: string }>(`SELECT last_fetch_error FROM content_posts`);
      for (const e of errs) { expect(e.last_fetch_error).toMatch(/403/); expect(e.last_fetch_error).not.toContain('TITKOS'); }
    } finally { delete process.env.YOUTUBE_API_KEY; }
  });
  it('saját csatorna: új feltöltések felvétele játék nélkül; a törölt nem jön vissza; csatorna-formátum ellenőrzés', async () => {
    setContentYoutubeFetchForTests(fake);
    await expect(setYoutubeChannels(['arctavia'], userId)).rejects.toThrow(/Érvénytelen csatorna/);
    expect(await discoverDue()).toBe(false);   // nincs csatorna
    await setYoutubeChannels(['@arctavia', '@arctavia'], userId);
    expect(await discoverDue()).toBe(true);
    yt.uploads = [VID, VID2, 'rossz'];
    expect(await discoverYoutubeUploads()).toEqual({ added: 2 });
    expect(calls.some((c) => c.includes('forHandle=%40arctavia'))).toBe(true);
    const posts = await listPosts();
    expect(posts.map((p) => p.source)).toEqual(['youtube_csatorna', 'youtube_csatorna']);
    expect(posts.every((p) => p.game_id === null)).toBe(true);
    expect(await discoverDue()).toBe(false);   // 20 órán belül nem újra
    expect(await discoverDue(new Date(Date.now() + 21 * 3600_000))).toBe(true);
    await deletePost(posts.find((p) => p.external_id === VID)!.id, userId);
    expect(await discoverYoutubeUploads()).toEqual({ added: 0 });
    expect(await listPosts()).toHaveLength(1);
  });
  it('csatorna-hiba után sem próbálja percenként: 3 óra szünet, a hiba látszik', async () => {
    setContentYoutubeFetchForTests(fake);
    await setYoutubeChannels(['@arctavia'], userId);
    yt.status = 403;
    const r = await discoverYoutubeUploads();
    expect(r.error).toMatch(/403/);
    expect(await discoverDue()).toBe(false);
    expect(await discoverDue(new Date(Date.now() + 4 * 3600_000))).toBe(true);
    expect(await discoverDue(new Date(Date.now() + 2 * 3600_000))).toBe(false);
  });
});
