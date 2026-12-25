import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q } from '@/lib/db';
import { listGames } from '@/lib/games';
import { normName } from '@/lib/games/util';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** A Játékok keresője (2026-12-25): szűrő nélkül hibaoldalra futott ($0 paraméter), más szűrővel a fejlesztőt rossz értékkel vetette össze. */
describe('Játékok: keresés névre és fejlesztőre', () => {
  beforeAll(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false); await seed(false);
    for (const [n, d] of [['Kereső: Próba VR', 'Tiny-Cat Studio'], ['Másik Játék', 'Big Dog']])
      await q(`INSERT INTO games (name, norm_name, platform_group, origin, stage, platforms, developer) VALUES ($1, $2, 'vr', 'scout', 'felderitve', '{Quest}', $3)`, [n, normName(n), d]);
  }, 30000);
  afterAll(closePool);
  const names = async (f: Parameters<typeof listGames>[0]) => (await listGames(f)).map((g) => g.name);

  it('szűrő nélkül és más szűrővel együtt is működik', async () => {
    expect(await names({ q: 'kereső: próba' })).toEqual(['Kereső: Próba VR']);
    expect(await names({ q: 'Kereső', scout: 'nyitott' })).toEqual(['Kereső: Próba VR']);
    expect(await names({ q: 'próba', platform: 'vr' })).toEqual(['Kereső: Próba VR']);
  });
  it('fejlesztőre is keres, írásjellel együtt; a szűrő értéke nem számít találatnak', async () => {
    expect(await names({ q: 'tiny-cat', platform: 'vr' })).toEqual(['Kereső: Próba VR']);
    expect(await names({ q: 'big dog' })).toEqual(['Másik Játék']);
    expect(await names({ q: 'nincsilyen', platform: 'vr' })).toEqual([]);
  });
});
