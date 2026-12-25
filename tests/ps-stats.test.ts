import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createIngestKey } from '@/lib/ingest';
import { RUBRIC_VERSION } from '@/lib/publisher-score';
import { scoreStats } from '@/lib/ps-stats';
import { GET } from '@/app/api/ingest/scores/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Pontozási statisztika (2026-12-24): név nélkül, csak admin kulcsával; mindig a legutóbbi pont számít. */
const uidOf = async (email: string) => (await q1<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]))!.id;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);
const get = (key: string, qs = '?stat=1') => GET(new Request(`http://x/api/ingest/scores${qs}`, { headers: { authorization: `Bearer ${key}` } }));

describe('Pontozási statisztika', () => {
  it('részpontonként ismeretlen / nulla / ismert; a legutóbbi pont; név és bizalmas mérce nélkül', async () => {
    const t = (await q1<{ id: string }>(`UPDATE mail_threads SET is_pitch = true WHERE id = (SELECT id FROM mail_threads WHERE hidden_at IS NULL AND NOT internal AND category = 'normal' LIMIT 1) RETURNING id`))!.id;
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Titkos Játék', 'titkos jatek') RETURNING id`))!.id;
    const dims = (a: number | null, b: number | null) => JSON.stringify({ piac: { rating: a, subs: [{ key: 'hasonlok_ertekeles', points: 7, rating: a }, { key: 'trend', points: 4, rating: b }] } });
    const facts = JSON.stringify({ piac: { derived: true, peerMedianReviews: 42, why: 'titkos ok' }, stage: { stage: 1 }, own: { anchors: { reviewsSteam: 98765 } } });
    const ins = (col: string, id: string, d: string, rubric: number, ago: string, pre: string) => q(
      `INSERT INTO publisher_scores (${col}, basis_key, game_name, dims, score_min, score_max, trust, prescreen, facts, rubric_version, created_at) VALUES ($1, 'k', 'Titkos Játék', $2, 0, 50, 0, $3, $4, $5, now() - $6::interval)`, [id, d, pre, facts, rubric, ago]);
    await ins('thread_id', t, dims(9, 9), RUBRIC_VERSION - 1, '1 day', 'atment');
    await ins('thread_id', t, dims(0, null), RUBRIC_VERSION, '1 hour', 'adat_kell');
    await ins('game_id', g, dims(4, 6), RUBRIC_VERSION, '1 hour', 'nem_ment_at');

    const key = await createIngestKey(await uidOf('dani@arctavia.games'), 'admin');
    const res = await get(key.key);
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const secret of ['Titkos', 'titkos ok', '98765', t, g]) expect(text).not.toContain(secret);
    const s = JSON.parse(text) as Awaited<ReturnType<typeof scoreStats>>;
    expect(s.level).toMatchObject({ db: 1, szabalyverzio: { [RUBRIC_VERSION]: 1 }, eloszures: { adat_kell: 1 } });
    expect(s.level.subs['piac.hasonlok_ertekeles']).toEqual({ ismeretlen: 0, nulla: 1, ismert: 1, atlag: 0 });
    expect(s.level.subs['piac.trend']).toEqual({ ismeretlen: 1, nulla: 0, ismert: 0, atlag: null });
    expect(s.felderitett.subs['piac.trend']).toEqual({ ismeretlen: 0, nulla: 0, ismert: 1, atlag: 6 });
    expect(s.rows).toHaveLength(2);
    expect(s.rows.find((r) => r.kind === 'level')).toEqual({ kind: 'level', rubric: RUBRIC_VERSION, prescreen: 'adat_kell', stage: 1, peerMedianReviews: 42, subs: { 'piac.hasonlok_ertekeles': 0, 'piac.trend': null } });
  });

  it('nem admin kulcsával 403; a rendes lekérés változatlan', async () => {
    const other = (await q1<{ id: string }>(`UPDATE users SET role = 'csapattag' WHERE id = (SELECT id FROM users WHERE active AND email <> 'dani@arctavia.games' LIMIT 1) RETURNING id`))!.id;
    const key = await createIngestKey(other, 'csapattag');
    expect((await get(key.key)).status).toBe(403);
    const normal = await get(key.key, '');
    expect(normal.status).toBe(200);
    expect(await normal.json()).toMatchObject({ rubricVersion: RUBRIC_VERSION });
  });
});
