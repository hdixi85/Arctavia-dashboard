import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createIngestKey } from '@/lib/ingest';
import { historyForChat } from '@/lib/history-learning';
import { GET } from '@/app/api/ingest/history/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let uid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

const thread = async (s: string) => (await q1<{ id: string; provider_thread_id: string; last_message_id: string }>(
  `SELECT id, provider_thread_id, last_message_id FROM mail_threads WHERE subject LIKE $1`, [`${s}%`]))!;

/** Kimenő levél + (ha kell) az appban jóváhagyott küldés hozzá. */
async function outbound(threadSubject: string, body: string, opts: { app?: { edited: boolean; auto?: string; aiBody?: string } } = {}) {
  const t = await thread(threadSubject);
  const pmid = `out-${Math.random().toString(36).slice(2)}`;
  await q(`INSERT INTO mail_messages (thread_id, provider_message_id, rfc822_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, sent_at)
           VALUES ($1, $2, $3, 'out', 'info@arctavia.games', 'Arctavia', '{dev@example.com}', '{}', '{}', 'Re: x', $4, now())`, [t.id, pmid, `<${pmid}@t>`, body]);
  if (opts.app) {
    const reply = (await q1<{ id: string }>(`SELECT id FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC LIMIT 1`, [t.id]))!.id;
    const d = (await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, status, version, body, source, edited) VALUES ($1, $2, 'elkuldve', 2, $3, 'ai', $4) RETURNING id`,
      [t.id, reply, body, opts.app.edited]))!.id;
    await q(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1, 1, $2, '{}', '{}', false)`, [d, opts.app.aiBody ?? body]);
    await q(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all, edited_by) VALUES ($1, 2, $2, '{}', '{}', false, $3)`, [d, body, opts.app.edited ? uid : null]);
    const a = (await q1<{ id: string }>(`INSERT INTO send_approvals (draft_id, draft_version, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256,
        approved_by, idempotency_key, draft_edited, queue_seconds, auto_category)
      VALUES ($1, 2, $2, $3, 'info@arctavia.games', '{dev@example.com}', '{}', '{}', 'Re: x', 'x', $4, $5, $6, 0, $7) RETURNING id`,
      [d, t.id, t.last_message_id, uid, `k-${pmid}`, opts.app.edited, opts.app.auto ?? null]))!.id;
    await q(`INSERT INTO send_jobs (approval_id, marker, status, provider_message_id) VALUES ($1, $2, 'elkuldve', $3)`, [a, `m-${pmid}`, pmid]);
  }
  return t;
}

const counts = async () => (await q1<{ m: number; d: number; j: number; r: number; o: number }>(
  `SELECT (SELECT count(*) FROM mail_messages)::int AS m, (SELECT count(*) FROM drafts)::int AS d, (SELECT count(*) FROM send_jobs)::int AS j,
          (SELECT count(*) FROM reply_rules)::int AS r, (SELECT count(*) FROM demo_mailbox WHERE direction = 'out')::int AS o`))!;

describe('Tanulás a régi levelezésből – csak olvasó végpont (Dani 2026-12-14, 46A (2))', () => {
  it('csak olyan levelezést ad, amelyben van bejövő levél ÉS emberi (nem AUTO) válaszunk; a rejtett, belső és tájékoztató kimarad', async () => {
    await outbound('Publishing pitch: Lantern', 'Thanks, please send a Quest build.');
    await outbound('New game pitch – Rustwood', 'Auto thanks.', { app: { edited: false, auto: 'koszono' } });
    await outbound('Question about your review process', 'Hidden one.');
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE subject LIKE 'Question about your review process%'`);
    await outbound('Free Steam key for my channel?', 'Internal one.');
    await q(`UPDATE mail_threads SET internal = true WHERE subject LIKE 'Free Steam key%'`);
    await outbound('VR Weekly #212', 'Newsletter reply.');
    const r = await historyForChat();
    const subjects = r.items.map((i) => i.subject);
    expect(subjects.some((s) => s.startsWith('Publishing pitch: Lantern'))).toBe(true);
    expect(subjects.some((s) => s.startsWith('Hollow Keep VR'))).toBe(true); // a seedben eleve van válaszunk
    expect(subjects.some((s) => s.startsWith('New game pitch – Rustwood'))).toBe(false); // csak AUTO válasz
    expect(subjects.some((s) => s.startsWith('Question about your review'))).toBe(false);
    expect(subjects.some((s) => s.startsWith('Free Steam key'))).toBe(false);
    expect(subjects.some((s) => s.startsWith('VR Weekly'))).toBe(false);
    expect(r.total).toBe(r.items.length);
    expect(r.howTo.join(' ')).toMatch(/CSAK OLVASÁS/);
  });

  it('sentBy: app (átírva → aiDraft a gép javaslatával) / kivulrol / auto; a kulcs kitakarva', async () => {
    await outbound('Publishing pitch: Lantern', 'Hi, we will look at it. Steam key: LDR7K-9QX2M-4TZ8P', { app: { edited: true, aiBody: 'Hi, we decline.' } });
    await outbound('Publishing pitch: Lantern', 'Auto follow-up.', { app: { edited: false, auto: 'utankovetes' } });
    const lantern = (await historyForChat()).items.find((i) => i.subject.startsWith('Publishing pitch: Lantern'))!;
    const outs = lantern.messages.filter((m) => m.direction === 'out');
    const app = outs.find((m) => m.sentBy === 'app')!;
    expect(app).toMatchObject({ editedBeforeSend: true, aiDraft: 'Hi, we decline.' });
    expect(app.body).not.toContain('LDR7K-9QX2M-4TZ8P');
    expect(outs.find((m) => m.sentBy === 'auto')).toBeTruthy();
    expect(lantern.messages.filter((m) => m.direction === 'in').every((m) => !('sentBy' in m))).toBe(true);
    const hollow = (await historyForChat()).items.find((i) => i.subject.startsWith('Hollow Keep VR'))!;
    expect(hollow.messages.find((m) => m.direction === 'out')!.sentBy).toBe('kivulrol');
  });

  it('változtatás nélkül jóváhagyott küldésnél nincs aiDraft', async () => {
    await outbound('Publishing pitch: Lantern', 'Thanks!', { app: { edited: false } });
    const out = (await historyForChat()).items.find((i) => i.subject.startsWith('Publishing pitch: Lantern'))!.messages.find((m) => m.sentBy === 'app')!;
    expect(out.editedBeforeSend).toBe(false);
    expect('aiDraft' in out).toBe(false);
  });

  it('lapozás: limit + next (régebbi oldal), átfedés nélkül', async () => {
    await outbound('Publishing pitch: Lantern', 'a');
    await outbound('Pixel Fair 2027', 'b');
    await outbound('Agreement draft', 'c');
    const all = await historyForChat({ limit: 30 });
    expect(all.items.length).toBeGreaterThanOrEqual(4);
    const p1 = await historyForChat({ limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.next).toMatch(/^\/api\/ingest\/history\?before=/);
    const before = decodeURIComponent(p1.next!.split('before=')[1]);
    const p2 = await historyForChat({ limit: 2, before });
    const ids1 = p1.items.map((i) => i.providerThreadId);
    expect(p2.items.every((i) => !ids1.includes(i.providerThreadId))).toBe(true);
  });

  it('végpont: kulcs nélkül 401; kulccsal 200, és semmit nem ír (levél, tervezet, küldés, szabály)', async () => {
    await outbound('Publishing pitch: Lantern', 'Thanks.');
    expect((await GET(new Request('http://x/api/ingest/history'))).status).toBe(401);
    const { key: token } = await createIngestKey(uid, 'teszt');
    const c0 = await counts();
    const res = await GET(new Request('http://x/api/ingest/history?limit=5', { headers: { authorization: `Bearer ${token}` } }));
    expect(res.status).toBe(200);
    const body = await res.json() as { items: unknown[]; total: number };
    expect(body.items.length).toBeGreaterThan(0);
    expect(await counts()).toEqual(c0);
  });
});
