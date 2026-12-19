import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { syncInbox } from '@/lib/inbox';
import { preview } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * 2026-12-15 (Battle Chicks): a tervezet a régi levélre és régi címzettekre szólt, közben új partnerlevél jött →
 * a küldés „A szálba a tervezet óta új levél érkezett” miatt tiltva, és a szál nem került vissza a chathez.
 */
let uid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
}, 30000);
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const SUBJ = 'New game pitch – Rustwood%';
type D = { id: string; status: string; reply_to_message_id: string; to_addrs: string[]; cc_addrs: string[]; body: string; edited: boolean };
const draft = async (id: string) => (await q1<D>(`SELECT id, status, reply_to_message_id, to_addrs, cc_addrs, body, edited FROM drafts WHERE id = $1`, [id]))!;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;

/** Elavult tervezet: a szál régi (Theo) levelére szól, közben Lena (ugyanattól a stúdiótól) új levelet írt. */
async function makeStale(opts: { edited?: boolean; source?: string } = {}) {
  const t = (await q1<{ id: string; provider_thread_id: string; last_inbound_id: string }>(`SELECT id, provider_thread_id, last_inbound_id FROM mail_threads WHERE subject LIKE $1`, [SUBJ]))!;
  const oldIn = t.last_inbound_id;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at)
    VALUES ('stale-new', $1, 'in', 'lena@quietfox.example', 'Lena', '{info@arctavia.games}', '{}', 'Re: New game pitch – Rustwood Tactics', 'Here is our Steam page too.', '{}', now())`, [t.provider_thread_id]);
  await syncInbox();
  const newIn = (await q1<{ last_inbound_id: string }>(`SELECT last_inbound_id FROM mail_threads WHERE id = $1`, [t.id]))!.last_inbound_id;
  expect(newIn).not.toBe(oldIn);
  await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id = $1`, [t.id]);
  const d = (await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, source, tags, edited)
    VALUES ($1, $2, 'en', 'régi', 'Re: New game pitch – Rustwood Tactics', 'Hi Theo,\n\nOld draft.\n\nBest,\nDani', '{theo@quietfox.example,old@other.example}', '{}', false, $3, '{}', $4) RETURNING id`,
    [t.id, oldIn, opts.source ?? 'ai', !!opts.edited]))!.id;
  await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', state_overridden = false WHERE id = $1`, [t.id]);
  return { threadId: t.id, providerThreadId: t.provider_thread_id, oldIn, newIn, newInProvider: 'stale-new', draftId: d };
}

const item = (providerThreadId: string, lastInboundMessageId: string, over: Record<string, unknown> = {}) => ({
  providerThreadId, lastInboundMessageId, priority: 'kozepes' as const, summary: 'Lena elküldte a Steam-oldalt.', suggestedAction: 'Válaszolj.',
  needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Lena,\n\nThank you for the Steam page, we will review it this week.\n\nBest,\nDani', replyLang: 'en',
  isNewGame: false, metrics: [], warnings: [], ...over,
});

describe('Elavult tervezet (közben új partnerlevél jött)', () => {
  it('a chat sorába kerül; az átírt tervezet a legutolsó levélre és annak küldőjének szól, és küldhető lesz – levél nem megy ki', async () => {
    const s = await makeStale();
    expect((await preview(s.draftId))!.individualReasons).toContain('frissult_szal');       // ez volt Dani hibája: nem küldhető
    const p = await pendingForChat();
    const th = p.threads.find((x) => x.providerThreadId === s.providerThreadId);
    expect(th).toBeTruthy();                                                                 // visszakerül a chathez
    expect(th!.lastInboundMessageId).toBe(s.newInProvider);
    const out0 = await outCount();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const r = await ingestBriefing({ items: [item(s.providerThreadId, s.newInProvider)] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true });
    const d = await draft(s.draftId);
    expect(d.status).toBe('aktiv');
    expect(d.reply_to_message_id).toBe(s.newIn);
    expect(d.to_addrs).toEqual(['lena@quietfox.example']);                                  // a régi, kézzel nem választott címzettek lecserélve
    expect(d.body).toContain('Hi Lena');
    expect((await preview(s.draftId))!.individualReasons).not.toContain('frissult_szal');   // küldhető
    expect((await q1<{ to_addrs: string[] }>(`SELECT to_addrs FROM draft_versions WHERE draft_id = $1 ORDER BY version DESC LIMIT 1`, [s.draftId]))!.to_addrs).toEqual(['lena@quietfox.example']);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'draft_retargeted' AND entity_id = $1`, [s.draftId]))!.n).toBe(1);
    expect(await outCount()).toBe(out0);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === s.providerThreadId)).toBe(false);   // nem kerül vissza újra
  });

  it('2026-12-19: új levélre átírt tervezetről lekerül a régi levél kockázati jelölése és határideje; ugyanarra a levélre írt szövegnél megmarad', async () => {
    const s = await makeStale();
    const risky = `UPDATE drafts SET risk_flags = '{szerzodes}', risk_note = 'régi levél', decision_deadline = '2026-12-31' WHERE id = $1`;
    const flags = async () => (await q1<{ risk_flags: string[]; risk_note: string; decision_deadline: string | null }>(`SELECT risk_flags, risk_note, decision_deadline FROM drafts WHERE id = $1`, [s.draftId]))!;
    await q(risky, [s.draftId]);
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [item(s.providerThreadId, s.newInProvider)] }, keyId);
    expect((await draft(s.draftId)).reply_to_message_id).toBe(s.newIn);
    expect(await flags()).toEqual({ risk_flags: [], risk_note: '', decision_deadline: null });
    // ugyanarra (a legutolsó) levélre: a jelölés a partner leveléről szól → marad
    await q(risky, [s.draftId]);
    await q(`DELETE FROM briefing_items WHERE thread_id = $1`, [s.threadId]);
    const r = await ingestBriefing({ items: [item(s.providerThreadId, s.newInProvider, { reply: 'Hi Lena,\n\nThanks again, we are reviewing the page.\n\nBest,\nDani' })] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true });
    expect((await draft(s.draftId)).body).toContain('Thanks again');
    expect(await flags()).toEqual({ risk_flags: ['szerzodes'], risk_note: 'régi levél', decision_deadline: '2026-12-31' });
  });

  it('beragadt eset (Battle Chicks): az összefoglaló már megvan a legutolsó levélhez, de a tervezet elavult → mégis a chat sorába kerül', async () => {
    const s = await makeStale();
    const lm = (await q1<{ last_message_id: string }>(`SELECT last_message_id FROM mail_threads WHERE id = $1`, [s.threadId]))!.last_message_id;
    await q(`INSERT INTO briefing_items (thread_id, last_message_id, data, draft_id, source) VALUES ($1, $2, '{}', $3, 'chat')`, [s.threadId, lm, s.draftId]);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === s.providerThreadId)).toBe(true);
    await q(`UPDATE drafts SET edited = true WHERE id = $1`, [s.draftId]);                     // kézzel szerkesztett → nem kerül vissza
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === s.providerThreadId)).toBe(false);
  });

  it('kézzel szerkesztett tervezethez nem nyúl (címzett, szöveg, „melyik levélre” marad), és összefoglalás után nem kerül vissza a chat sorába', async () => {
    const s = await makeStale({ edited: true });
    const before = await draft(s.draftId);
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [item(s.providerThreadId, s.newInProvider)] }, keyId);
    const d = await draft(s.draftId);
    expect(d).toEqual(before);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === s.providerThreadId)).toBe(false);
  });

  it('utánkövetés-tervezet címzettje és alapja nem változik', async () => {
    const s = await makeStale({ source: 'utankovetes' });
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [item(s.providerThreadId, s.newInProvider)] }, keyId);
    const d = await draft(s.draftId);
    expect(d.reply_to_message_id).toBe(s.oldIn);
    expect(d.to_addrs).toEqual(['theo@quietfox.example', 'old@other.example']);
  });

  it('ha a chat szerint nem kell válasz: az elavult tervezet elavult lesz, a szál „Nem igényel választ” javaslat', async () => {
    const s = await makeStale();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const r = await ingestBriefing({ items: [item(s.providerThreadId, s.newInProvider, { needsReply: false, reply: '' })] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, noReply: true });
    expect((await draft(s.draftId)).status).toBe('elavult');
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [s.threadId]))!.state).toBe('nem_igenyel');
  });
});
