import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { DemoAI } from '@/lib/ai/demo-ai';
import { counts, syncInbox } from '@/lib/inbox';
import { incompleteParts } from '@/lib/placeholders';
import { approveAndSend, batchApprove, batchPrepare, preview } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * V1.8 (22.3) regressziós tesztek: a 2026-12-10-i képernyőn látott hiba – kitöltendő részt tartalmazó tartalék-tervezetek
 * ([date], [add the concrete answer …], [add your answer …]) – nem kerülhet jóváhagyható listába vagy a küldésbe.
 */
let userId = '';
let n = 0;
const key = () => `v18key${Date.now()}${n++}`;

async function inbound(th: string, from: string, name: string, subject: string, body: string) {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at)
           VALUES ($1,$2,'in',$3,$4,'{info@arctavia.games}','{}',$5,$6,'{}', now())`, [`v18-${th}-${n++}`, th, from, name, subject, body]);
  await syncInbox();
  return (await q1<{ id: string; last_inbound_id: string; last_message_id: string }>(`SELECT id, last_inbound_id, last_message_id FROM mail_threads WHERE subject = $1`, [subject]))!;
}
/** A régi (hibás) tartalék-tervezet visszaállítása egy szálra – mintha a javítás előtt készült volna. */
async function legacyDraft(threadId: string, replyTo: string, to: string, body: string) {
  await q(`UPDATE drafts SET status = 'elavult' WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
  const d = await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, source, ai_fallback)
    VALUES ($1,$2,'en','Tisztázó válasz','Re: x',$3,$4,'{}','ai',true) RETURNING id`, [threadId, replyTo, body, [to]]);
  await q(`UPDATE mail_threads SET ai_pending_at = NULL WHERE id = $1`, [threadId]);
  return d!.id;
}
const BAD = {
  act: 'Hi Leo,\n\nThank you for your message. We will review the contractual points internally before we respond in detail.\n\n[add the concrete answer or a clarifying question here]\n\nWe will get back to you by [date].\n\nBest regards,\nThe Arctavia Team',
  arcade: 'Hi Sam,\n\nThank you for your message. [add your answer to their question here]\n\nBest regards,\nThe Arctavia Team',
  hansan: 'Hi Min,\n\nThanks! We will get back to you by [date].\n\nBest regards,\nThe Arctavia Team',
};

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('V1.8 – a 2026-12-10-i regresszió három fiktív szálon', () => {
  async function fixtures() {
    const act = await inbound('v18-act', 'leo@ironforge.example', 'Leo', 'ACT II: WAR MACHINES – publishing terms', 'Could you confirm the revenue share you would offer for ACT II: WAR MACHINES?');
    const arc = await inbound('v18-arc', 'sam@neonbit.example', 'Sam', 'Arcade Heroes – question', 'Do you also handle console ports for Arcade Heroes?');
    const han = await inbound('v18-han', 'min@seaturtle.example', 'Min', 'Hansan: The War Diary', 'When can we expect your feedback on Hansan: The War Diary?');
    // a javítás után egyikhez sem készül kitöltendő sablon: AI-feldolgozásra várnak, nem döntésként számolódnak
    for (const t of [act, arc, han]) {
      expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).toBeNull();
      expect((await q1<{ ai_pending_at: string | null }>(`SELECT ai_pending_at FROM mail_threads WHERE id = $1`, [t.id]))!.ai_pending_at).not.toBeNull();
    }
    return { act, arc, han };
  }

  it('új levélre nem készül kitöltendő tartalék; a technikai állapot nem döntés', async () => {
    const c0 = await counts();
    await fixtures();
    const c1 = await counts();
    expect(c1.ai_pending).toBe(c0.ai_pending + 3);
    expect(c1.dontes).toBe(c0.dontes);
  });

  it('a régi hibás tervezetek se egyenként, se kötegben nem küldhetők; az egy érvényes elmegy', async () => {
    const { act, arc, han } = await fixtures();
    const bad = [
      await legacyDraft(act.id, act.last_inbound_id, 'leo@ironforge.example', BAD.act),
      await legacyDraft(arc.id, arc.last_inbound_id, 'sam@neonbit.example', BAD.arcade),
      await legacyDraft(han.id, han.last_inbound_id, 'min@seaturtle.example', BAD.hansan),
    ];
    const good = (await q1<{ id: string }>(`SELECT d.id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject LIKE 'Publishing pitch: Lantern%'`))!.id;
    const before = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%'`))!.n;

    // egyenként: a szerver blokkol
    for (const id of bad) {
      const pv = (await preview(id))!;
      expect(pv.blockers.join(' ')).toMatch(/Kitöltetlen sablonrész/);
      const r = await approveAndSend({ userId, draftId: id, version: pv.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key(), mode: 'egyedi' });
      expect(r.code).toBe('BLOCKED');
    }
    // „OK mindegyik”: 3 hibás + 1 érvényes → csak 1 jóváhagyható
    const items = await batchPrepare([...bad, good]);
    expect(items.filter((i) => i.eligible).map((i) => i.draftId)).toEqual([good]);
    // még ha a kliens be is küldi mind a négyet, a szerver csak az érvényeset küldi el
    const res = await batchApprove({ userId, batchKey: key(), items: items.map((i) => ({ draftId: i.draftId, version: i.version, expectedLastMessageId: i.expectedLastMessageId })) });
    expect(res.results.filter((x) => x.status === 'elkuldve').map((x) => x.draftId)).toEqual([good]);
    for (const id of bad) expect(res.results.find((x) => x.draftId === id)!.status).toBe('elutasitva');
    const after = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%'`))!.n;
    expect(after - before).toBe(1);
  });

  it('nulla érvényes tervezetnél nincs küldés', async () => {
    const { act, arc } = await fixtures();
    const bad = [await legacyDraft(act.id, act.last_inbound_id, 'leo@ironforge.example', BAD.act), await legacyDraft(arc.id, arc.last_inbound_id, 'sam@neonbit.example', BAD.arcade)];
    const items = await batchPrepare(bad);
    expect(items.filter((i) => i.eligible)).toHaveLength(0);
    const res = await batchApprove({ userId, batchKey: key(), items: items.map((i) => ({ draftId: i.draftId, version: i.version, expectedLastMessageId: i.expectedLastMessageId })) });
    expect(res.results.every((x) => x.status === 'elutasitva')).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%'`))!.n).toBe(0);
  });

  it('a 026-os migráció takarítása: a régi, nem szerkesztett hibás tervezet elavul, a szál AI-feldolgozásra vár', async () => {
    const { act, arc } = await fixtures();
    const badId = await legacyDraft(act.id, act.last_inbound_id, 'leo@ironforge.example', BAD.act);
    const editedId = await legacyDraft(arc.id, arc.last_inbound_id, 'sam@neonbit.example', BAD.arcade);
    await q(`UPDATE drafts SET edited = true WHERE id = $1`, [editedId]);       // kézzel szerkesztettet nem bántunk (küldéskor úgyis blokkol)
    const sql = readFileSync(path.join(__dirname, '..', 'db', 'migrations', '026_ai_pending.sql'), 'utf8');
    await q(sql.slice(sql.indexOf('WITH bad AS')));
    expect((await q1<{ status: string }>(`SELECT status FROM drafts WHERE id = $1`, [badId]))!.status).toBe('elavult');
    expect((await q1<{ status: string }>(`SELECT status FROM drafts WHERE id = $1`, [editedId]))!.status).toBe('aktiv');
    expect((await q1<{ ai_pending_at: string | null }>(`SELECT ai_pending_at FROM mail_threads WHERE id = $1`, [act.id]))!.ai_pending_at).not.toBeNull();
  });
});

describe('V1.8 – teljes válasz első megkeresésre', () => {
  it('ismeretlen név, hiányzó store/demó: „Hi,”, az adatot a partnertől kéri, nincs dátum, nincs kitöltendő rész', async () => {
    const t = await inbound('v18-pitch', 'contact@studio.example', 'Contact', 'Publishing pitch: Frost Lantern', 'Hello, we are a small team looking for a publisher for our new game Frost Lantern.');
    const d = await q1<{ body: string }>(`SELECT body FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
    expect(d!.body.startsWith('Hi,\n')).toBe(true);                        // általános feladónév („Contact”) nem megszólítás
    expect(d!.body).toMatch(/playable build/);                              // a partnertől kérjük
    expect(incompleteParts(d!.body)).toEqual([]);
    expect(d!.body).not.toMatch(/\[|\{\{|TODO|by \d|until/);               // nincs kitöltendő rész, nincs határidő-ígéret
    expect((await preview((await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!.id))!.blockers).toEqual([]);
  });

  it('a megszólítás: valódi keresztnév igen, e-mail-cím / általános név / kisbetűs név nem', async () => {
    const ai = new DemoAI();
    const greet = async (fromName: string, from = 'x@y.example') => (await ai.triage({
      subject: 'Pitch: Test', ourAddress: 'info@arctavia.games', today: '2026-12-10', projects: [],
      messages: [{ direction: 'in', from, fromName, sentAt: new Date(), bodyText: 'We are a small team looking for a publisher for our game.', isAutomated: false, attachments: [] }],
    })).draftBody.split('\n')[0];
    expect(await greet('Mira Kovacs')).toBe('Hi Mira,');
    expect(await greet('')).toBe('Hi,');
    expect(await greet('info@studio.example')).toBe('Hi,');
    expect(await greet('Support Team')).toBe('Hi,');
    expect(await greet('nightowl')).toBe('Hi,');
  });

  it('a pitch-only és a no-reply szabály marad: köszönő levélre nincs tervezet', async () => {
    const t = await inbound('v18-ack', 'mira@brightmoth.example', 'Mira', 'Re: Lantern Drift build', 'Thanks, got it!');
    expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).toBeNull();
    expect((await q1<{ state: string; ai_pending_at: string | null }>(`SELECT state, ai_pending_at FROM mail_threads WHERE id = $1`, [t.id]))).toMatchObject({ state: 'nem_igenyel', ai_pending_at: null });
  });
});

describe('V1.8 – validátor', () => {
  it('legitim szögletes zárójeles játékszöveget nem blokkol', async () => {
    for (const ok of ['Our game is on [Meta Quest] and [PC VR].', 'Re: [Pitch] Lantern Drift', '[EXTERNAL] Hello', 'Patch notes [1.2.0]', 'Join our [Early Access]!'])
      expect(incompleteParts(ok), ok).toEqual([]);
    const d = (await q1<{ id: string; version: number }>(`SELECT d.id, d.version FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject LIKE '%Rustwood%'`))!;
    await q(`UPDATE drafts SET body = 'Hi Theo,\n\nWe looked at the [Meta Quest] build of Rustwood Tactics.\n\nBest regards,\nThe Arctavia Team' WHERE id = $1`, [d.id]);
    expect((await preview(d.id))!.blockers).toEqual([]);
  });
  it('kitöltetlen sablon minden formában blokkol', () => {
    for (const bad of ['[date]', '[name]', '[add your answer here]', '[add the concrete answer or a clarifying question here]', '[insert information]', '{{variable}}', '{first_name}', '<<date>>', 'TODO', 'TBD', '[amount]', '[összeg]', '[ide írd a választ]'])
      expect(incompleteParts(`Hi,\n\n${bad}\n\nBest`), bad).not.toEqual([]);
    expect(incompleteParts('   ')).toEqual(['(üres szöveg)']);
  });
});
