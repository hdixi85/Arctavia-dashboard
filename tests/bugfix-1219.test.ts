import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { isTeamAddress, teamDomains } from '@/lib/email';
import { processThread } from '@/lib/inbox';
import { knownThreadSpam } from '@/lib/spam';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Hibajavítás 2026-12-19 (Dani: „Igen, kezdd el”): Battle Chicks (belső továbbítás) és DUSTWIRE (spambe került válasz). */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

const thr = async () => (await q1<{ id: string; provider_thread_id: string; subject: string }>(`SELECT id, provider_thread_id, subject FROM mail_threads WHERE subject ILIKE '%Publishing pitch: Lantern%'`))!;
const addOut = async (threadId: string, to: string[], id: string) => {
  const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, sent_at)
    VALUES ($1, $2, 'out', 'info@arctavia.games', 'Arctavia', $3, '{}', 'Fwd', 'FYI', now()) RETURNING id`, [threadId, id, to]))!;
  await q(`UPDATE mail_threads SET last_message_id = $2, last_message_at = now() WHERE id = $1`, [threadId, m.id]);
};

describe('Battle Chicks: a saját cég címei a csapaté; a belső továbbítás nem válasz', () => {
  it('az xrealgames.com és az xreal.games is saját cím (az arctavia.games mellett)', () => {
    expect(teamDomains()).toEqual(expect.arrayContaining(['arctavia.games', 'xrealgames.com', 'xreal.games']));
    expect(isTeamAddress('kolléga@xrealgames.com'.replace('é', 'e'))).toBe(true);
    expect(isTeamAddress('partner@example.com')).toBe(false);
  });

  it('a kollégáknak továbbított levél után a levelezés nem „megválaszolt” (a partnernek még nem írtunk)', async () => {
    const t = await thr();
    await addOut(t.id, ['marketing@xrealgames.com'], 'fwd-1');
    await processThread(t.id);
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [t.id]))!.state).not.toBe('megvalaszolva');
  });

  it('a partnernek írt valódi válasz továbbra is „megválaszolt”', async () => {
    const t = await thr();
    await addOut(t.id, ['mira@brightmoth.example'], 'reply-1');
    await processThread(t.id);
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [t.id]))!.state).toBe('megvalaszolva');
  });
});

describe('DUSTWIRE: ismert levelezésbe érkezett, spambe került levél', () => {
  it('a spam-listára kerül „valószínűleg valódi” jelöléssel, az emlékeztető elavul és nem készül új, értesítés megy; ismeretlen szálat nem érint; egyszer', async () => {
    const t = await thr();
    await q(`UPDATE drafts SET source = 'utankovetes' WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
    const item = (id: string) => ({ providerThreadId: id, from: 'mira@brightmoth.example', fromName: 'Mira', to: ['info@arctavia.games'], cc: [], subject: 'Re: pitch', bodyText: 'Here is the build.', sentAt: new Date(), bulk: false, attachments: [] });
    const r = await knownThreadSpam('demo', [item(t.provider_thread_id), item('ismeretlen-szal')]);
    expect([...r]).toEqual([t.provider_thread_id]);
    expect((await q1<{ legit: boolean }>(`SELECT legit FROM spam_candidates WHERE provider_thread_id = $1`, [t.provider_thread_id]))!.legit).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!.n).toBe(0);
    const th = (await q1<{ f: string | null; l: string | null }>(`SELECT followup_for_message_id AS f, last_message_id AS l FROM mail_threads WHERE id = $1`, [t.id]))!;
    expect(th.f).toBe(th.l);
    const notes = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title = 'Válasz került a spambe'`))!.n;
    expect(notes).toBeGreaterThan(0);
    await knownThreadSpam('demo', [item(t.provider_thread_id)]);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title = 'Válasz került a spambe'`))!.n).toBe(notes);   // egyszer
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM spam_candidates WHERE provider_thread_id = 'ismeretlen-szal'`))!.n).toBe(0);
  });
  it('2026-12-20: ugyanabba a levelezésbe a második spambe került partner-levél is jelez (levélenként), ugyanaz a levél csak egyszer', async () => {
    const t = await thr();
    const item = (mid: string) => ({ providerThreadId: t.provider_thread_id, messageId: mid, from: 'mira@brightmoth.example', fromName: 'Mira', to: ['info@arctavia.games'], cc: [],
      subject: 'Re: pitch', bodyText: 'Here is the build.', sentAt: new Date(), bulk: false, attachments: [] });
    const notes = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title = 'Válasz került a spambe'`))!.n;
    await knownThreadSpam('demo', [item('m1')]);
    const n1 = await notes();
    expect(n1).toBeGreaterThan(0);
    await q(`UPDATE spam_candidates SET status = 'kimentve' WHERE provider_thread_id = $1`, [t.provider_thread_id]);   // ember visszatette
    await knownThreadSpam('demo', [item('m1')]);
    expect(await notes()).toBe(n1);                                                         // ugyanaz a levél: nincs új jelzés
    await knownThreadSpam('demo', [item('m2')]);
    expect(await notes()).toBeGreaterThan(n1);                                              // új levél a spamben: újra jelez
    expect((await q1<{ status: string; message_id: string }>(`SELECT status, message_id FROM spam_candidates WHERE provider_thread_id = $1`, [t.provider_thread_id]))).toEqual({ status: 'uj', message_id: 'm2' });
  });
});
