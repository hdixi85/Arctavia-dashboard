import { afterAll, beforeEach, expect, it } from 'vitest';
import '../scripts/env';
import { setBlocked } from '@/lib/creators';
import { closePool, pool, q, q1 } from '@/lib/db';
import { linkThreadsPending } from '@/lib/games';
import { insertOutreachDraft, updateOutreach } from '@/lib/outreach';
import { outreachAutoTick, scheduleOutreachAuto, setOutreachAuto, stopOutreachAuto } from '@/lib/outreach-auto';
import type { Goal } from '@/lib/outreach-goals';
import { setStop } from '@/lib/stops';
import { waitingItems } from '@/lib/waiting';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Creator-megkeresés 12 óra után magától (Dani 2026-12-30): csak érintetlen, ellenőrzött levél; fizetett / embargós anyagot ember küld. */
let uid = '', gameId = '';
const later = (h = 13) => new Date(Date.now() + h * 3_600_000);
const BODY = 'Hi,\n\nWe are Arctavia, an indie publisher, and we think Lantern Drift could be a great fit for your channel.\n\nBest regards,\nThe Arctavia Team';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await linkThreadsPending(50);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
  await q(`DELETE FROM outreach_drafts`);
});
afterAll(closePool);
async function letter(n: number, goal: Goal = 'bemutatkozas', body = BODY, email: string | null = `biz${n}@csatorna.example`) {
  const c = (await q1<{ id: string }>(`INSERT INTO creators (name, norm_name, business_email) VALUES ($1, lower($1), $2) RETURNING id`, [`Próba Csatorna ${n}`, email]))!.id;
  const id = await insertOutreachDraft({ cid: c, gameId, goal, brand: 'arctavia', embargo: null, userId: uid, channel: 'email', toContact: null, contactUrl: null, cc: [], templateId: null, mode: 'ai', subject: 'Lantern Drift', body, ex: null });
  return { id, c, auto: await scheduleOutreachAuto(id) };
}
const st = async (id: string) => (await q1<{ status: string; auto_send_at: string | null; auto_queued_at: string | null; last_error: string | null; approved_by: string | null }>(`SELECT status, auto_send_at, auto_queued_at, last_error, approved_by FROM outreach_drafts WHERE id = $1`, [id]))!;

it('12 óra előtt nem, utána sorba áll; addig nem számít „rád vár”-nak; ember neve nem kerül a jóváhagyásra', async () => {
  const a = await letter(1); expect(a.auto).toBe(true);
  const u = { id: uid, role: 'admin' } as never;
  expect(JSON.stringify(await waitingItems(u))).not.toContain('/kreatorok/megkeresesek');
  expect(await outreachAutoTick(later(11))).toEqual({ queued: 0, skipped: 0, capped: 0 });
  expect(await outreachAutoTick(later())).toEqual({ queued: 1, skipped: 0, capped: 0 });
  expect(await st(a.id)).toMatchObject({ status: 'sorban', auto_send_at: null, approved_by: null });
  expect(await outreachAutoTick(later())).toEqual({ queued: 0, skipped: 0, capped: 0 });
});

it('fizetett, embargós és cím nélküli levél nem kap határidőt; kikapcsolva semmi', async () => {
  expect((await letter(1, 'fizetett')).auto).toBe(false);
  expect((await letter(2, 'embargo')).auto).toBe(false);
  expect((await letter(3, 'bemutatkozas', BODY, null)).auto).toBe(false);
  const d = await letter(4);
  await setOutreachAuto({ enabled: false }, uid);
  expect((await st(d.id)).auto_send_at).toBeNull();
  expect((await letter(5)).auto).toBe(false);
});

it('átírás és „Ne küldd magától” megállítja', async () => {
  const a = await letter(1), b = await letter(2);
  await updateOutreach(a.id, 1, { body: BODY + '\nPS.' }, uid);
  await stopOutreachAuto(b.id, uid);
  await expect(stopOutreachAuto(b.id, uid)).rejects.toThrow(/már nem megy ki magától/);
  expect(await outreachAutoTick(later())).toEqual({ queued: 0, skipped: 0, capped: 0 });
});

it('vészleállítás megállítja; napi határ felett másnapra marad', async () => {
  await setOutreachAuto({ dailyMax: 1 }, uid);
  const a = await letter(1), b = await letter(2);
  await setStop('email', true, { id: uid, role: 'admin' } as never, 'próba');
  expect((await outreachAutoTick(later())).queued).toBe(0);
  await setStop('email', false, { id: uid, role: 'admin' } as never, 'próba');
  expect(await outreachAutoTick(later())).toEqual({ queued: 1, skipped: 0, capped: 1 });
  expect([(await st(a.id)).status, (await st(b.id)).status].sort()).toEqual(['piszkozat', 'sorban']);
  expect((await outreachAutoTick(later(37))).queued).toBe(1);
});

it('közben tiltólistára került, ár van benne, vagy 30 napon belül írtunk neki → nem megy ki, kiírja, miért', async () => {
  const a = await letter(1), b = await letter(2, 'bemutatkozas', BODY.replace('We are', 'We pay $200. We are')), c = await letter(3);
  await setBlocked(a.c, true, 'teszt', uid);
  await q(`INSERT INTO outreach_drafts (creator_id, game_id, goal, brand, to_email, status, sent_at) VALUES ($1, $2, 'bemutatkozas', 'arctavia', 'biz3@csatorna.example', 'elkuldve', now())`, [c.c, gameId]);
  expect(await outreachAutoTick(later())).toEqual({ queued: 0, skipped: 3, capped: 0 });
  for (const [x, re] of [[a, /tiltólistán/], [b, /ár vagy díj/], [c, /30 napon belül/]] as const) {
    expect((await st(x.id)).last_error).toMatch(re);
    expect((await st(x.id)).auto_queued_at).toBeNull();
  }
});
