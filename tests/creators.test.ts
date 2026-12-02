import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addCreator, importCreatorsCsv, listCreators, recomputeStats, setBlocked } from '@/lib/creators';
import { fitScores, measure } from '@/lib/creators/util';
import { isoSeconds, setYoutubeFetchForTests } from '@/lib/creators/youtube';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const env = { ...process.env };
let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(() => { process.env = { ...env }; setYoutubeFetchForTests(null); });
afterAll(closePool);
const daysAgo = (d: number, now = new Date()) => new Date(now.getTime() - d * 86400_000);

describe('mérés', () => {
  it('formátumonként külön minta; 7 napnál frissebb és 90 napnál régebbi kimarad; hiányzó nézettség nem nulla; kiugró és kevés minta jelölve', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const v = (id: string, format: string, d: number, views: number | null) => ({ id, format, publishedAt: daysAgo(d, now), views });
    const s = measure([v('a', 'short', 10, 1000), v('b', 'short', 20, 2000), v('c', 'short', 30, 3000), v('d', 'short', 40, 50000), v('e', 'short', 3, 99999), v('f', 'short', 120, 5),
      v('g', 'short', 15, null), v('h', 'long', 12, 400), v('i', 'long', 25, 600)], now);
    const sh = s.find((x) => x.format === 'short')!, lg = s.find((x) => x.format === 'long')!;
    expect(sh.sampleN).toBe(4);
    expect(sh.avg).toBe(14000);
    expect(sh.median).toBe(2500);
    expect(sh.flags).toMatchObject({ insufficient: true, tooFresh: 1, noViews: 1, outliers: ['d'] });
    expect(lg).toMatchObject({ sampleN: 2, avg: 500, median: 500 });
    expect(isoSeconds('PT2M59S')).toBe(179);
  });
  it('fit: egy 15 ezres aktív Quest-csatorna megelőzi az 50 ezres általánost a fit-listán, a feliratkozói rendezést nem írja felül', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const base = { languages: ['en'], platform: 'youtube', format: 'long', lastVideoAt: daysAgo(5, now) };
    const f = fitScores([
      { id: 'quest', focus: ['vr', 'quest'], titles: ['Best Quest 3 shooters'], followers: 15000, medianViews: 8000, ...base },
      { id: 'general', focus: ['gaming'], titles: ['Top 10 games'], followers: 50000, medianViews: 12000, ...base },
    ], { profile: 'vr', language: 'en', now });
    const q = f.find((x) => x.id === 'quest')!, g = f.find((x) => x.id === 'general')!;
    expect(q.score!).toBeGreaterThan(g.score!);
    // hiányzó adat nem nulla: nézettség nélkül kimarad, alacsonyabb adatbiztonság
    const m = fitScores([{ id: 'x', focus: ['vr'], titles: [], followers: 1000, medianViews: null, languages: [], platform: 'tiktok', format: null, lastVideoAt: null }], { profile: 'vr' });
    expect(m[0].parts.find((p) => p.key === 'nezettseg')!.value).toBeNull();
    expect(m[0].confidence).not.toBe('magas');
  });
});

describe('creatorok az adatbázisban', () => {
  it('felvétel, duplikáció, külön platformok, CSV-videóminta, rendezések, tiltólista', async () => {
    const a = await addCreator({ url: 'https://www.tiktok.com/@questqueen', name: 'Quest Queen', followers: 15000, focus: ['vr', 'quest'], languages: ['en'] }, userId);
    await addCreator({ url: 'https://www.instagram.com/questqueen/', name: 'Quest Queen', followers: 9000, focus: ['vr'] }, userId);   // ugyanaz a creator, másik platform
    const b = await addCreator({ url: 'https://www.tiktok.com/@biggamer', name: 'Big Gamer', followers: 50000, focus: ['gaming'], languages: ['en'] }, userId);
    expect((await addCreator({ url: 'https://tiktok.com/@questqueen?lang=en', name: 'x' }, userId)).existed).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creator_channels WHERE creator_id = $1`, [a.id]))!.n).toBe(2);
    await expect(addCreator({ url: 'https://www.tiktok.com/@x1', name: 'X', businessEmail: 'x@x.example' }, userId)).rejects.toThrow(/hol tette közzé/);
    const rows = ['channel_url,video_url,published,views,format'];
    for (let i = 0; i < 6; i++) rows.push(`https://www.tiktok.com/@questqueen,https://www.tiktok.com/@questqueen/video/${i},${daysAgo(10 + i).toISOString().slice(0, 10)},${8000 + i},tiktok`);
    for (let i = 0; i < 6; i++) rows.push(`https://www.tiktok.com/@biggamer,https://www.tiktok.com/@biggamer/video/${i},${daysAgo(10 + i).toISOString().slice(0, 10)},${12000 + i},tiktok`);
    rows.push('https://www.tiktok.com/@biggamer,https://www.tiktok.com/@biggamer/video/x,2026-11-20,,tiktok');   // hiányzó nézettség
    const r = await importCreatorsCsv(rows.join('\n'), userId);
    expect(r.videos).toBe(13);
    const fit = await listCreators({ profile: 'vr' });
    expect(fit.items.map((c) => c.name)).toEqual(['Quest Queen', 'Big Gamer']);
    const subs = await listCreators({ profile: 'vr', sort: 'kovetok' });
    expect(subs.items.map((c) => c.name)).toEqual(['Big Gamer', 'Quest Queen']);
    const qq = fit.items[0];
    expect(qq.channels.map((c) => c.platform).sort()).toEqual(['instagram', 'tiktok']);          // nem összeadva
    const bigStat = (await listCreators({})).items.find((c) => c.id === b.id)!.channels[0].stats[0];
    expect(bigStat.flags.noViews).toBe(1);
    await setBlocked(b.id, true, 'leiratkozott', userId);
    expect((await listCreators({})).items.map((c) => c.id)).not.toContain(b.id);
    expect((await listCreators({ showBlocked: true })).items.map((c) => c.id)).toContain(b.id);
  });

  it('YouTube API: csatorna és videók, rövid / hosszú külön mérve (kulccsal)', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    const pub = (d: number) => daysAgo(d).toISOString();
    setYoutubeFetchForTests((async (u: string) => {
      if (u.includes('/channels?')) return new Response(JSON.stringify({ items: [{ id: 'UC12345678901234567890ab', snippet: { title: 'VR Pro', customUrl: '@vrpro', country: 'US' }, statistics: { subscriberCount: '15000' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] }));
      if (u.includes('/playlistItems?')) return new Response(JSON.stringify({ items: ['v1', 'v2', 'v3'].map((id) => ({ contentDetails: { videoId: id } })) }));
      if (u.includes('/videos?')) return new Response(JSON.stringify({ items: [
        { id: 'v1', snippet: { title: 'Quest 3 short', publishedAt: pub(10) }, statistics: { viewCount: '5000' }, contentDetails: { duration: 'PT45S' } },
        { id: 'v2', snippet: { title: 'Full review', publishedAt: pub(20) }, statistics: { viewCount: '9000' }, contentDetails: { duration: 'PT14M2S' } },
        { id: 'v3', snippet: { title: 'Hidden views', publishedAt: pub(30) }, statistics: {}, contentDetails: { duration: 'PT10M' } }] }));
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch);
    const r = await addCreator({ url: 'https://www.youtube.com/@vrpro' }, userId);
    expect(r.measured).toBe(true);
    const ch = (await q1<{ id: string; followers: number; source: string }>(`SELECT id, followers, source FROM creator_channels WHERE creator_id = $1`, [r.id]))!;
    expect(ch).toMatchObject({ followers: 15000, source: 'youtube_api' });
    const st = await q<{ format: string; sample_n: number; median_views: string }>(`SELECT format, sample_n, median_views FROM channel_stats WHERE channel_id = $1 ORDER BY format`, [ch.id]);
    expect(st.map((s) => [s.format, s.sample_n, Number(s.median_views)])).toEqual([['long', 1, 9000], ['short', 1, 5000]]);
    await recomputeStats(ch.id);
  });
});
