import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { autoBlockNow } from '@/lib/autonomy';
import { isInternalOut } from '@/lib/internal-out';
import { approveAndSend, preview } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Dani 2026-12-26 (Body Mind Games): „Nem tudok itt tovabb menni es nem erkezett erre uj email csak en tovabbitottam”.
 * A partner levele után csak egy belső továbbítás (info@ → xrealgames.com) volt, mégis „új levél érkezett”, és a küldés gomb szürke maradt.
 */
beforeEach(async () => { await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false); });
afterAll(closePool);

const SUBJ = 'Publishing pitch: Lantern Drift (PC/VR co-op)';
async function base() {
  const t = (await q1<{ id: string; draft: string; version: number; last: string }>(`SELECT t.id, d.id AS draft, d.version, t.last_message_id AS last
    FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE t.subject = $1`, [SUBJ]))!;
  await q(`UPDATE drafts SET risk_flags = '{}' WHERE id = $1`, [t.draft]);
  const uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  return { ...t, uid };
}
let n = 0;
async function add(threadId: string, dir: 'in' | 'out', from: string, to: string[], cc: string[] = [], bcc: string[] = []) {
  const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, sent_at)
    VALUES ($1, $2, $3, $4, 'X', $5, $6, $7, 'Fwd', 'FYI', now() + make_interval(secs => $8)) RETURNING id`, [threadId, `ifs-${++n}`, dir, from, to, cc, bcc, n]))!;
  await q(`UPDATE mail_threads SET last_message_id = $2, last_message_at = now(), last_inbound_id = CASE WHEN $3 = 'in' THEN $2 ELSE last_inbound_id END WHERE id = $1`, [threadId, m.id, dir]);
  return m.id;
}
const forward = (id: string) => add(id, 'out', 'info@arctavia.games', ['kollega@xrealgames.com']);
const send = (b: Awaited<ReturnType<typeof base>>, expected: string) =>
  approveAndSend({ userId: b.uid, draftId: b.draft, version: b.version, expectedLastMessageId: expected, idempotencyKey: randomUUID(), mode: 'egyedi' });

describe('belső továbbítás után a válasz elküldhető', () => {
  it('egy (vagy több) belső továbbítás nem avultatja el a tervezetet; a jóváhagyott levél kimegy', async () => {
    const b = await base();
    await forward(b.id); await forward(b.id);
    const pv = (await preview(b.draft))!;
    expect(pv.individualReasons).not.toContain('frissult_szal');
    const r = await send(b, pv.expectedLastMessageId);
    expect(r).toMatchObject({ ok: true, status: 'elkuldve' });
  });

  it('ha a továbbítás az előnézet megnyitása után történt, az sem tilt', async () => {
    const b = await base();
    const pv = (await preview(b.draft))!;
    await forward(b.id);
    expect(await send(b, pv.expectedLastMessageId)).toMatchObject({ ok: true });
  });

  it('valódi új partnerlevél továbbra is tilt – a továbbítás előtt, után, és az előnézet megnyitása után is', async () => {
    const b = await base();
    const opened = (await preview(b.draft))!.expectedLastMessageId;
    await add(b.id, 'in', 'mira@brightmoth.example', ['info@arctavia.games']);
    await forward(b.id);
    const pv = (await preview(b.draft))!;
    expect(pv.individualReasons).toContain('frissult_szal');
    expect(await send(b, pv.expectedLastMessageId)).toMatchObject({ ok: false, code: 'THREAD_UPDATED' });
    expect(await send(b, opened)).toMatchObject({ ok: false, code: 'THREAD_UPDATED' });
    expect(await send(b, 'nincs-ilyen')).toMatchObject({ ok: false, code: 'THREAD_UPDATED' });
  });

  it('partnernek küldött válasz (másolatban vagy titkos másolatban is) és csapattag saját címéről írt levél továbbra is tilt', async () => {
    for (const [from, to, cc, bcc] of [['info@arctavia.games', ['mira@brightmoth.example'], [], []], ['info@arctavia.games', ['kollega@xrealgames.com'], ['mira@brightmoth.example'], []],
      ['info@arctavia.games', ['kollega@xrealgames.com'], [], ['mira@brightmoth.example']], ['kollega@xrealgames.com', ['info@arctavia.games'], [], []]] as [string, string[], string[], string[]][]) {
      expect(isInternalOut({ direction: 'out', from_addr: from, to_addrs: to, cc_addrs: cc, bcc_addrs: bcc }, 'info@arctavia.games')).toBe(false);
      const b = await base();
      const id = await add(b.id, 'out', from, to, cc, bcc);
      expect((await preview(b.draft))!.individualReasons, `${from} → ${to}`).toContain('frissult_szal');
      await q(`UPDATE mail_threads SET last_message_id = $2 WHERE id = $1`, [b.id, b.last]); await q(`DELETE FROM mail_messages WHERE id = $1`, [id]);
    }
  });

  it('a továbbított levelezés válasza magától nem megy ki – ember küldi', async () => {
    const b = await base();
    expect(await autoBlockNow(b.draft)).not.toContain('belso_tovabbitas');
    await forward(b.id);
    expect(await autoBlockNow(b.draft)).toContain('belso_tovabbitas');
  });
});
