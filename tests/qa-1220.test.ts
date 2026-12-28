import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { autoWaiting } from '@/lib/autonomy';
import { approveAndSend, preview, resetSendAsCache, retryJob } from '@/lib/send';
import { threadAction } from '@/lib/inbox';
import { answeredReadTick } from '@/lib/auto-read';
import { moneyOffer } from '@/lib/draft-tags';
import { incompleteParts } from '@/lib/placeholders';
import { setStop, getStops } from '@/lib/stops';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** 2026-12-20 (Dani: „teljes teszt bugfix az egész global agentre”): az átnézés javításai. */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, n = 0;
const key = () => `qa1220key${Date.now()}${n++}`;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
});
afterAll(closePool);
const thr = async (like: string) => (await q1<{ id: string; provider_thread_id: string }>(`SELECT id, provider_thread_id FROM mail_threads WHERE subject ILIKE $1`, [`%${like}%`]))!;
const draft = async (threadId: string) => (await q1<{ id: string; version: number }>(`SELECT id, version FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]))!;
const why = async (threadId: string) => (await autoWaiting()).find((w) => w.threadId === threadId)?.reasons.map((r) => r.code) ?? null;

describe('Küldés-biztonság', () => {
  it('Újrapróbálás: átírt tervezetre, vagy ha egy újabb jóváhagyás már elküldte, nem küld újra', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d = await draft(t.id);
    const pv = (await preview(d.id))!;
    const r = await approveAndSend({ userId: dani.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key(), mode: 'egyedi' });
    expect(r.status).toBe('elkuldve');
    // az első küldést „sikertelennek” állítjuk, a tervezetet újra aktívvá és átírttá – az újrapróbálás nem mehet
    await q(`UPDATE send_jobs SET status = 'sikertelen'`);
    await q(`UPDATE mail_threads SET last_message_id = (SELECT thread_last_message_id FROM send_approvals LIMIT 1) WHERE id = $1`, [t.id]);
    await q(`UPDATE drafts SET status = 'aktiv', version = version + 1 WHERE id = $1`, [d.id]);
    const job = (await q1<{ id: string }>(`SELECT id FROM send_jobs`))!.id;
    expect((await retryJob(job, dani.id)).code).toBe('DRAFT_CHANGED');
    // ugyanaz a verzió, de egy másik (újabb) jóváhagyás már elment → nem küldi kétszer
    await q(`UPDATE drafts SET version = version - 1 WHERE id = $1`, [d.id]);
    const a = (await q1<{ id: string }>(`SELECT approval_id AS id FROM send_jobs`))!.id;
    const a2 = (await q1<{ id: string }>(`INSERT INTO send_approvals (draft_id, draft_version, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256, approved_by, idempotency_key, draft_edited, queue_seconds)
      SELECT draft_id, draft_version + 100, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256, approved_by, 'other', false, 0 FROM send_approvals WHERE id = $1 RETURNING id`, [a]))!.id;
    await q(`INSERT INTO send_jobs (approval_id, marker, status) VALUES ($1, 'other-marker', 'elkuldve')`, [a2]);
    expect((await retryJob(job, dani.id)).code).toBe('PENDING_SEND');
  });

  it('kézzel visszanyitott levelezés („Visszasorolom”) a chat átírása után sem megy ki magától; a „Későbbre” tett levél felébredve szintén emberre vár', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d = await draft(t.id);
    await q(`UPDATE drafts SET auto_category = 'store_link', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id]);
    await threadAction(t.id, { type: 'nem_igenyel' } as never, dani.id);
    await threadAction(t.id, { type: 'visszasorol' } as never, dani.id);
    const d2 = await draft(t.id);
    await q(`UPDATE drafts SET auto_category = 'store_link', source = 'ai', updated_at = now() - interval '1 hour' WHERE id = $1`, [d2.id]);   // mintha a chat átírta volna
    expect(await why(t.id)).toContain('visszanyitva');
    // Későbbre → felébred: ember tette félre, ő dönt (2026-12-28, működési átnézés; előtte ébredéskor magától kiment)
    await q(`UPDATE mail_threads SET state = 'kesobbre', state_overridden = true, snooze_until = now() - interval '1 minute' WHERE id = $1`, [t.id]);
    const { wakeSnoozed } = await import('@/lib/inbox');
    await wakeSnoozed();
    expect((await q1<{ o: boolean }>(`SELECT state_overridden AS o FROM mail_threads WHERE id = $1`, [t.id]))!.o).toBe(true);
  });

  it('kitöltendő és összeg: „<Name>”, „[díj]” kitöltendő; a „[$5,000]” összeg (pénzügy)', () => {
    expect(incompleteParts('Hi <Name>,\n\nThanks.')).toEqual(['<Name>']);
    expect(incompleteParts('Az ajánlatunk: [díj].')).toEqual(['[díj]']);
    expect(moneyOffer('We can offer [$5,000] upfront.')).toBe(true);
    expect(moneyOffer('Thanks for sending [Game Title] – we will review it.')).toBe(false);
  });

  it('a csak csapatnak szóló belső továbbítás után a levelezés olvasatlan marad', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await q(`UPDATE mail_threads SET unread = true, state = 'valaszra_var' WHERE id = $1`, [t.id]);
    const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, cc_addrs, subject, body_text, sent_at)
      VALUES ($1, 'fwd-1', 'out', 'info@arctavia.games', '{mark.ablonczy@arctavia.games}', '{}', 'Fwd: x', 'FYI', now()) RETURNING id`, [t.id]))!.id;
    await q(`UPDATE mail_threads SET last_message_id = $2 WHERE id = $1`, [t.id, m]);
    await answeredReadTick();
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [t.id]))!.unread).toBe(true);
  });

  it('két vészleállító kapcsoló egymás után: egyik sem veszik el', async () => {
    await setStop('email', true, dani, 'teszt');
    await setStop('workers', true, dani, 'teszt');
    const s = await getStops();
    expect(s.email.on).toBe(true);
    expect(s.workers.on).toBe(true);
  });
});
