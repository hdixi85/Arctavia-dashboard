import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoSendTick, autoWaiting, setDryRun, setThresholds } from '@/lib/autonomy';
import { humanDecisions } from '@/lib/decisions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * 2026-12-20: a chat egy futáson belül előbb írja meg a választ, és csak utána pontoz. Az első pitch-válasz ezért
 * a Publisher Score előtt kimehetett magától (anyagbekérés olyan játéknak, amelyet utána elutasítunk).
 * Most: új játékbeküldésre (még nem írtunk nekik), pont nélkül nem megy ki magától („pont_var”), de nem is emberi döntés.
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U;
const REPLY = 'Hi Mira,\n\nThank you for the materials. We will review them and get back to you.\n\nBest regards,\nThe Arctavia Team';
const why = async (threadId: string) => (await autoWaiting()).find((w) => w.threadId === threadId)?.reasons.map((r) => r.code) ?? null;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  await activateCategory('koszono', dani);
  await setDryRun('koszono', true, dani);
  await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
});
afterAll(closePool);

describe('Első pitch-válasz csak Publisher Score után megy ki magától', () => {
  it('pont nélkül „pont_var” (nem megy ki, de nem is a te döntésed); a pont után kimehet', async () => {
    const d = (await q1<{ id: string; thread_id: string }>(`SELECT d.id, d.thread_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
      WHERE d.status = 'aktiv' AND t.subject ILIKE '%Lantern%'`))!;
    await q(`UPDATE mail_threads SET is_pitch = true WHERE id = $1`, [d.thread_id]);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_messages WHERE thread_id = $1 AND direction = 'out'`, [d.thread_id]))!.n).toBe(0);
    await q(`UPDATE drafts SET auto_category = 'koszono', body = $2, tags = '{}', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, REPLY]);

    expect(await why(d.thread_id)).toEqual(['pont_var']);
    expect((await humanDecisions()).has(d.thread_id)).toBe(false);          // a Claude még dolgozik rajta – nem kerül a „Döntésre vár” közé
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });

    await q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen) VALUES ($1, 'k', 'Lantern', '{}', 50, 70, 50, 'atment')`, [d.thread_id]);
    expect(await why(d.thread_id)).toEqual([]);
    expect((await autoSendTick()).dry).toBe(1);                                // próbaüzemben rögzíti
  });

  it('ha már írtunk nekik (nem az első válasz), a hiányzó pont nem tartja vissza; nem játékbeküldésnél sem', async () => {
    const d = (await q1<{ id: string; thread_id: string; provider_thread_id: string }>(`SELECT d.id, d.thread_id, t.provider_thread_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
      WHERE d.status = 'aktiv' AND t.subject ILIKE '%Lantern%'`))!;
    await q(`UPDATE drafts SET auto_category = 'koszono', body = $2, tags = '{}', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, REPLY]);
    await q(`UPDATE mail_threads SET is_pitch = false WHERE id = $1`, [d.thread_id]);
    expect(await why(d.thread_id)).toEqual([]);
    await q(`UPDATE mail_threads SET is_pitch = true WHERE id = $1`, [d.thread_id]);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, cc_addrs, subject, body_text, sent_at)
             VALUES ($1, 'out-1', 'out', 'info@arctavia.games', '{mira@example.com}', '{}', 'Re: x', 'Thanks!', now() - interval '2 days')`, [d.thread_id]);
    expect(await why(d.thread_id)).toEqual([]);
  });
});
