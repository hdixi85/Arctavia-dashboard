import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { contentAnalytics, median, viewsAt } from '@/lib/content/analytics';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Tartalmak kimutatás (leírás 14.): csak mért számokból, a nem mért „nincs adat”; heti növekmény becslés nélkül. */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

async function post(platform: string, ext: string, publishedAt: string | null, gameId: string | null = null, title: string | null = null) {
  return (await q1<{ id: string }>(`INSERT INTO content_posts (platform, url, external_id, game_id, title, published_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [platform, `https://example.com/${ext}`, ext, gameId, title, publishedAt]))!.id;
}
async function snap(id: string, at: string, views: number | null, likes: number | null = null) {
  await q(`INSERT INTO content_metrics (post_id, measured_at, measured_on, views, likes, source) VALUES ($1, $2, ($2::timestamptz AT TIME ZONE 'Europe/Budapest')::date, $3, $4, 'kezi')`, [id, at, views, likes]);
}

describe('Tartalmak kimutatás', () => {
  it('segédfüggvények: medián, utolsó mérés egy időpontig (a null nézés kimarad)', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(3); // (2 + 3) / 2 = 2,5 → kerekítve 3
    const s = [{ measured_at: '2026-12-01T10:00:00Z', views: 10 }, { measured_at: '2026-12-02T10:00:00Z', views: null }, { measured_at: '2026-12-03T10:00:00Z', views: 30 }] as never;
    expect(viewsAt(s, Date.parse('2026-11-30T00:00:00Z'))).toBeNull();
    expect(viewsAt(s, Date.parse('2026-12-02T12:00:00Z'))).toBe(10);
    expect(viewsAt(s, Date.parse('2026-12-04T00:00:00Z'))).toBe(30);
  });

  it('összesítő, platformonként, játékonként, heti növekmény, legnézettebbek – csak mért számokból', async () => {
    const game = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage) VALUES ('Tart Teszt', 'tart teszt', '{Quest}', 'vr', 'kezi', 'uj_megkereses') RETURNING id`))!.id;
    const a = await post('youtube', 'A', '2026-12-01T10:00:00Z', null, 'A videó');
    await snap(a, '2026-12-02T10:00:00Z', 100, 5); await snap(a, '2026-12-09T10:00:00Z', 300, 9); await snap(a, '2026-12-16T10:00:00Z', 450, 12);
    const b = await post('tiktok', 'B', '2026-11-01T10:00:00Z');
    await snap(b, '2026-12-10T10:00:00Z', 50);
    const game2 = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage) VALUES ('Mérés Nélkül', 'meres nelkul', '{PC}', 'pc', 'kezi', 'uj_megkereses') RETURNING id`))!.id;
    await post('instagram', 'C', '2026-12-05T10:00:00Z', game2);                // soha nem mért
    const d = await post('youtube', 'D', '2026-12-15T10:00:00Z', game, 'D videó');
    await snap(d, '2026-12-16T10:00:00Z', 1000);
    const r = await contentAnalytics({ now: new Date('2026-12-17T12:00:00Z'), weeks: 3 });

    expect(r.totals).toEqual({ posts: 4, measured: 3, views: 1500 });
    const yt = r.platforms.find((p) => p.platform === 'youtube')!;
    expect(yt).toMatchObject({ posts: 2, measured: 2, views: 1450, likes: 12, median7: 300, median7n: 1, best: { id: d, views: 1000 } });
    const ig = r.platforms.find((p) => p.platform === 'instagram')!;
    expect(ig).toMatchObject({ posts: 1, measured: 0, views: null, median7: null, best: null }); // nem mért → „nincs adat”, nem 0
    expect(r.platforms.some((p) => p.platform === 'x')).toBe(false);                           // amin nincs tartalom, nem jelenik meg

    expect(r.weeks.map((w) => w.start)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    const [w1, w2, w3] = r.weeks;
    expect(w1).toMatchObject({ views: 100, published: 2, unknown: 1 });                        // A (0-ról) és C a héten jelent meg; B-nek még nincs mérése
    expect(w2).toMatchObject({ views: 200, unknown: 1, counted: 1 });                          // B: a hét előtt nem volt mérés → kimarad, jelezve
    expect(w3).toMatchObject({ views: 1150, published: 1, counted: 3, unknown: 0, byPlatform: { youtube: 1150, tiktok: 0 } });

    expect(r.top.map((t) => [t.id, t.views, t.views7])).toEqual([[d, 1000, null], [a, 450, 300], [b, 50, null]]);
    expect(r.games[0]).toMatchObject({ gameId: game, game: 'Tart Teszt', posts: 1, views: 1000 });
    expect(r.games[1]).toMatchObject({ gameId: null, game: 'Játék nélkül', posts: 2, measured: 2, views: 500 });
    expect(r.games[2]).toMatchObject({ gameId: game2, posts: 1, measured: 0, views: null });   // nem mért → „nincs adat”, nem 0
  });

  it('a hét határa budapesti éjfél: a vasárnap 23:30 UTC-s mérés (hétfő 0:30 Budapesten) már a következő hétbe tartozik', async () => {
    const a = await post('youtube', 'E', '2026-11-20T10:00:00Z');
    await snap(a, '2026-12-05T10:00:00Z', 100);
    await snap(a, '2026-12-06T23:30:00Z', 160);   // Budapesten 12-07 0:30
    await snap(a, '2026-12-13T10:00:00Z', 200);
    const r = await contentAnalytics({ now: new Date('2026-12-14T08:00:00Z'), weeks: 2 });
    expect(r.weeks.map((w) => [w.start, w.views])).toEqual([['2026-12-07', 100], ['2026-12-14', 0]]);
  });

  it('üres adatbázis: nulla tartalom, üres listák, a heti sorokban „nincs adat”', async () => {
    const r = await contentAnalytics({ now: new Date('2026-12-17T12:00:00Z') });
    expect(r.totals).toEqual({ posts: 0, measured: 0, views: null });
    expect(r.platforms).toEqual([]);
    expect(r.weeks).toHaveLength(8);
    expect(r.weeks.every((w) => w.views === null)).toBe(true);
  });
});
