import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q } from '@/lib/db';
import { listCards } from '@/lib/inbox';
import { items } from '@/lib/overview';
import { smallImage } from '@/components/EvaluationPanel';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

describe('mobil betöltés', () => {
  it('a Steam teljes méretű képe helyett a kicsi változat; más kép változatlan', () => {
    expect(smallImage('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_abc.1920x1080.jpg?t=1')).toBe('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_abc.600x338.jpg?t=1');
    expect(smallImage('https://vrdb.app/img/x.jpg')).toBe('https://vrdb.app/img/x.jpg');
  });
  it('a levéllista lapozva tölt; a Ma oldal legfeljebb 20 teendőt és rövidített szöveget küld', async () => {
    await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', hidden_at = NULL`);
    expect((await listCards('dontes', 3)).length).toBe(3);
    const it = await items();
    expect(it.length).toBeLessThanOrEqual(20);
    expect(Math.max(...it.map((x) => x.last_in_body?.length ?? 0))).toBeLessThanOrEqual(2500);
  });
});
