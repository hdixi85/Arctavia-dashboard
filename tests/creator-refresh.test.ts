import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addCreator, creatorRefreshState, remeasurePending, requestCreatorRefresh } from '@/lib/creators';
import { setYoutubeFetchForTests } from '@/lib/creators/youtube';
import { apiArea, apiDenied } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const env = { ...process.env };
let userId = '';
let calls = 0;
let fail = false;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  process.env.YOUTUBE_API_KEY = 'teszt';
  calls = 0; fail = false;
  setYoutubeFetchForTests((async (u: string) => {
    if (u.includes('/channels?')) {
      calls++;
      if (fail) return new Response('{}', { status: 500 });
      const id = new URL(u).searchParams.get('id') ?? 'UC12345678901234567890ab';
      return new Response(JSON.stringify({ items: [{ id, snippet: { title: 'VR Pro', customUrl: '@vrpro' }, statistics: { subscriberCount: '15000' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] }));
    }
    if (u.includes('/playlistItems?')) return new Response(JSON.stringify({ items: [] }));
    if (u.includes('/videos?')) return new Response(JSON.stringify({ items: [] }));
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch);
});
afterEach(() => { process.env = { ...env }; setYoutubeFetchForTests(null); });
afterAll(closePool);

async function oneChannel() {
  const r = await addCreator({ url: 'https://www.youtube.com/@vrpro' }, userId);
  return (await q1<{ id: string }>(`SELECT id FROM creator_channels WHERE creator_id = $1`, [r.id]))!.id;
}
const setMeasured = (id: string, sql: string) => q(`UPDATE creator_channels SET measured_at = ${sql}, measure_attempt_at = NULL WHERE id = $1`, [id]);

describe('Creatorlista: havi frissítés (V1.4: havonta egyszer, nem hetente) + kézi gomb', () => {
  it('a hónapban már mért csatornát nem méri újra (a régi heti újramérés megszűnt)', async () => {
    const ch = await oneChannel();
    // a hónap elején mérve – akár 8+ napja is: nincs újramérés ebben a hónapban
    await q(`UPDATE creator_channels SET measured_at = date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest' + interval '1 minute' WHERE id = $1`, [ch]);
    calls = 0;
    expect(await remeasurePending(5)).toBe(0);
    expect(calls).toBe(0);
  });

  it('az előző hónapban mért csatorna: újramérve, a „teljes frissítés” dátuma beíródik', async () => {
    const ch = await oneChannel();
    await setMeasured(ch, `date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest' - interval '1 day'`);
    expect((await creatorRefreshState()).pending).toBeGreaterThanOrEqual(1);
    calls = 0;
    expect(await remeasurePending(50)).toBeGreaterThanOrEqual(1);
    expect(calls).toBeGreaterThanOrEqual(1);
    const st = await creatorRefreshState();
    expect(st.pending).toBe(0);
    expect(st.lastSuccessAt).not.toBeNull();
    expect(st.requestedAt).toBeNull();
  });

  it('sikertelen mérés: a dátum nem íródik be, és 6 órán belül nem próbálja újra (kvótakímélés)', async () => {
    const ch = await oneChannel();
    await setMeasured(ch, `now() - interval '40 days'`);
    await q(`DELETE FROM app_settings WHERE key = 'creators.refresh'`);
    fail = true; calls = 0;
    await remeasurePending(50);
    expect(calls).toBe(1);
    const st = await creatorRefreshState();
    expect(st.pending).toBe(1);
    expect(st.lastSuccessAt).toBeNull();                       // a hibás kör nem számít teljes frissítésnek
    expect(await remeasurePending(50)).toBe(0);                // most nem próbálja újra
    expect(calls).toBe(1);
    fail = false;
    await requestCreatorRefresh(userId);                       // a kézi gomb viszont azonnal újrapróbálja
    expect(await remeasurePending(50)).toBe(1);
    expect(calls).toBe(2);
    expect((await creatorRefreshState()).lastSuccessAt).not.toBeNull();
  });

  it('kézi „Kreatorlista frissítése”: a ma mért csatornát is újraméri, naplózva', async () => {
    const ch = await oneChannel();
    await setMeasured(ch, `now() - interval '1 minute'`);
    calls = 0;
    expect(await remeasurePending(50)).toBe(0);
    await requestCreatorRefresh(userId);
    const st = await creatorRefreshState();
    expect(st.requestedAt).not.toBeNull();
    expect(st.pending).toBeGreaterThanOrEqual(1);
    expect(await remeasurePending(50)).toBeGreaterThanOrEqual(1);
    expect(calls).toBeGreaterThanOrEqual(1);
    const after = await creatorRefreshState();
    expect(after.pending).toBe(0);
    expect(after.requestedAt).toBeNull();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'creator_refresh_requested'`))!.n).toBe(1);
  });

  it('kulcs nélkül nem mér', async () => {
    const ch = await oneChannel();
    await setMeasured(ch, `now() - interval '40 days'`);
    delete process.env.YOUTUBE_API_KEY;
    calls = 0;
    expect(await remeasurePending(50)).toBe(0);
    expect(calls).toBe(0);
  });

  it('jogosultság: a kézi frissítést Admin és Csapattag indíthatja, Közreműködő és Olvasó nem', () => {
    expect(apiArea('/api/creators/refresh')).toBe('kreatorok');
    expect(apiDenied({ role: 'admin' } as never, 'POST', '/api/creators/refresh')).toBeNull();
    expect(apiDenied({ role: 'csapattag' } as never, 'POST', '/api/creators/refresh')).toBeNull();
    expect(apiDenied({ role: 'kozremukodo' } as never, 'POST', '/api/creators/refresh')).not.toBeNull();
    expect(apiDenied({ role: 'olvaso' } as never, 'POST', '/api/creators/refresh')).not.toBeNull();
  });
});
