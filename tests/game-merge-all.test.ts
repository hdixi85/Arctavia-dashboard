import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, mergeGames } from '@/lib/games';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** 2026-12-20 (átnézés): összevonáskor MINDEN játékhoz kötött adat átkerül (eddig pl. a marketing és a pénzügy a megszűnő adatlapon maradt). */
let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
}, 30000);
afterAll(closePool);

describe('Játék-adatlapok összevonása', () => {
  it('marketing, projektkereső, bolti ellenőrzés, social és megjelenés-figyelés átkerül; ütköző havi keret a régi adatlapon marad, az idővonal jelzi', async () => {
    const kid = await createGame({ name: 'Merge Keep VR', origin: 'kezi' });
    const did = await createGame({ name: 'Merge Drop VR', origin: 'kezi' });
    await q(`INSERT INTO marketing_entries (game_id, month, status, platform, amount, currency, amount_huf, fx_rate_to_huf) VALUES ($1, '2026-12-01', 'tervezett', 'youtube', 10, 'EUR', 4000, 400)`, [did]);
    await q(`INSERT INTO marketing_budgets (game_id, month, amount_huf) VALUES ($1, '2026-12-01', 1000), ($1, '2027-01-01', 2000), ($2, '2026-12-01', 500)`, [did, kid]);
    await q(`INSERT INTO project_leads (source, ext_id, url, game_id) VALUES ('youtube', 'vid1', 'https://youtube.com/watch?v=vid1', $1)`, [did]);
    await q(`INSERT INTO game_store_checks (game_id, store, last_try_at) VALUES ($1, 'steam', now())`, [did]);
    await q(`UPDATE games SET release_watch = 'megjelent', release_watch_on = '2026-11-01', trailer = '{"url":"x"}' WHERE id = $1`, [did]);

    await mergeGames(kid, did, userId);

    const at = async (sql: string) => (await q1<{ n: number }>(sql, [kid]))!.n;
    expect(await at(`SELECT count(*)::int AS n FROM marketing_entries WHERE game_id = $1`)).toBe(1);
    expect(await at(`SELECT count(*)::int AS n FROM marketing_budgets WHERE game_id = $1`)).toBe(2);              // 2027-01 átjött, 2026-12 ütközött (a megtartotté marad)
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM marketing_budgets WHERE game_id = $1`, [did]))!.n).toBe(1);   // nem veszett el
    expect(await at(`SELECT count(*)::int AS n FROM project_leads WHERE game_id = $1`)).toBe(1);
    expect(await at(`SELECT count(*)::int AS n FROM game_store_checks WHERE game_id = $1`)).toBe(1);
    const g = (await q1<{ release_watch: string | null; release_watch_on: string | null; trailer: unknown; merged: string | null }>(
      `SELECT k.release_watch, k.release_watch_on, k.trailer, d.merged_into AS merged FROM games k, games d WHERE k.id = $1 AND d.id = $2`, [kid, did]))!;
    expect(g).toMatchObject({ release_watch: 'megjelent', release_watch_on: '2026-11-01', trailer: { url: 'x' }, merged: kid });
    expect((await q1<{ text: string }>(`SELECT text FROM game_events WHERE game_id = $1 AND text LIKE '%ütközés%'`, [kid]))!.text).toContain('marketing_budgets (1)');
  });
});
