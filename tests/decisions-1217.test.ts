import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createFollowUps } from '@/lib/followup';
import { markThreadUnread, syncInbox, threadAction } from '@/lib/inbox';
import { approveAndSend, preview, resetSendAsCache } from '@/lib/send';
import { autoReadTick, setAutoRead } from '@/lib/auto-read';
import { legalTerms } from '@/lib/draft-tags';
import { activateCategory, autoWaiting, setDryRun, setThresholds } from '@/lib/autonomy';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { stageMini, stageText } from '@/lib/ps-subs';
import { KPI_SQL } from '@/lib/overview';
import { chatThreadActions, spamToDecide } from '@/lib/chat-thread-actions';
import { earlierReply } from './_earlier-reply';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * Dani döntései, 2026-12-17: 1A (átírt tervezet – tests/ai.test.ts), 2A nincs emlékeztető elutasítás / köszönő után, 3A a lezárt levelezés új
 * válaszra újranyílik, 4A lépés-pont a szám mellett, 5A szerződés / NDA / kizárólagosság → ember dönt, 6A „Kell” döntés után nincs elutasítás,
 * 7A a kézi „olvasatlan” marad, 8A a „kiemelt lehetőség” csempe a Publisher Score szerint; és a spamek a chattel (Dani utasítására).
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
});
afterAll(closePool);

const thr = async (like: string) => (await q1<{ id: string; provider_thread_id: string; state: string; unread: boolean; last_inbound: string }>(
  `SELECT t.id, t.provider_thread_id, t.state, t.unread, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound
     FROM mail_threads t WHERE t.subject ILIKE $1`, [`%${like}%`]))!;
const inbound = async (ptid: string, id: string, body: string) => {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
    VALUES ($2, $1, 'in', 'mira@lantern.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: x', $3, '{}', now(), true)`, [ptid, id, body]);
  await syncInbox();
};
const REPLY = 'Hi Mira,\n\nThank you for the materials. We will review them and get back to you.\n\nBest regards,\nThe Arctavia Team';

/** a Lantern tervezetét elküldi a megadott témával; utána 10 nappal később fut az emlékeztető-készítés */
async function sendLanternAndFollowUp(cat: string | null) {
  const t = await thr('Publishing pitch: Lantern');
  const d = (await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!;
  await q(`UPDATE drafts SET auto_category = $2, body = $3, tags = '{}' WHERE id = $1`, [d.id, cat, REPLY]);
  const v = (await q1<{ version: number }>(`SELECT version FROM drafts WHERE id = $1`, [d.id]))!.version;
  const pv = (await preview(d.id))!;
  const r = await approveAndSend({ userId: dani.id, draftId: d.id, version: v, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: `fu${(cat ?? 'none').padEnd(22, 'x')}`, mode: 'egyedi' });
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  await syncInbox();
  return (await createFollowUps(new Date(Date.now() + 10 * 864e5))).created;
}

describe('2A: emlékeztető', () => {
  it('köszönő / elutasító levél után nincs emlékeztető', async () => {
    expect(await sendLanternAndFollowUp('koszono')).toBe(0);
  });
  it('elutasítás után sincs', async () => {
    expect(await sendLanternAndFollowUp('elutasitas')).toBe(0);
  });
  it('más levél (pl. anyagbekérés) után továbbra is van', async () => {
    expect(await sendLanternAndFollowUp(null)).toBeGreaterThanOrEqual(1);
  });
});

describe('3A: kézzel lezárt levelezés', () => {
  it('új, választ igénylő levélre újranyílik', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await threadAction(t.id, { type: 'nem_igenyel' }, dani.id);
    expect((await thr('Publishing pitch: Lantern')).state).toBe('nem_igenyel');
    await inbound(t.provider_thread_id, 'reopen-1', 'Hi, could you tell us when you can review our build? We have a question about the next steps.');
    expect((await thr('Publishing pitch: Lantern')).state).toBe('valaszra_var');
  });
});

describe('4A: lépés-pont', () => {
  it('az első és a félúti lépésnél a lépés pontja és a küszöb', () => {
    expect(stageText({ stage: 1, stageMin: 30, stageMax: 36, available: 83, threshold: 40 })).toBe('Első szűrés: 33 / 83, küszöb 40');
    expect(stageText({ stage: 2, stageMin: 61, stageMax: 61, available: 97, threshold: 60 })).toBe('Félúti ellenőrzés: 61 / 97, küszöb 60');
    expect(stageText(null)).toBe('');
    expect(stageMini({ stage: 1, stageMin: 30, stageMax: 36, available: 83, threshold: 40 })).toBe('szűrés 33/83');
    expect(stageMini({ stage: 2, stageMin: 61, stageMax: 61, available: 97, threshold: 60 })).toBe('félút 61/97');
  });
});

describe('5A: szerződés / NDA / kizárólagosság', () => {
  it('teljes szóként ismeri fel; a hasonló szavakat nem', () => {
    for (const s of ['Please send us the contract.', 'We can sign an NDA first.', 'We are looking for an exclusive publishing deal.', 'Exclusivity is important to us.',
      'Küldjük a szerződést.', 'Titoktartási nyilatkozat kell.', 'Kizárólagos jogot kérünk.', 'Attached is our term sheet.', 'the agreement'])
      expect(legalTerms(s), s).toBe(true);
    for (const s of ['We hired a contractor for the art.', 'Available exclusively on Quest.', 'Thanks for the feedback!', 'We agree, sounds good.'])
      expect(legalTerms(s), s).toBe(false);
  });
  it('a bejövő levélben lévő szerződés-kérés megállítja az önálló küldést („jogi”)', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await scoreSeedPitches();
    await activateCategory('koszono', dani);
    await setDryRun('koszono', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET auto_category = 'koszono', body = $2, tags = '{}', updated_at = now() - interval '1 hour' WHERE thread_id = $1 AND status = 'aktiv'`, [t.id, REPLY]);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === t.id)?.reasons.map((r) => r.code) ?? null;
    expect(await why()).toEqual([]);
    await q(`UPDATE mail_messages SET body_text = body_text || E'\n\nCould you send us your standard publishing contract?' WHERE id = (SELECT last_inbound_id FROM mail_threads WHERE id = $1)`, [t.id]);
    expect(await why()).toEqual([]);                    // az első levelünk semleges választ kap (Dani 2026-12-30)
    await earlierReply(t.id);
    expect(await why()).toEqual(['jogi']);
  });
});

describe('6A: „Kell” döntés', () => {
  it('a chat megkapja; elutasítást nem fogadunk el (a régi tervezet elavul, a szál a chatre vár)', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status, against_gate, reason, snapshot, created_by) VALUES ($1, 'kell', 'atment', false, 'teszt', '{}', $2)`, [t.id, dani.id]);
    const p = (await pendingForChat()).threads.find((x) => x.providerThreadId === t.provider_thread_id) as { publisherDecision?: string } | undefined;
    expect(p?.publisherDecision).toBe('kell');
    const { id: keyId } = await createIngestKey(dani.id, 'teszt');
    const r = await ingestBriefing({ items: [{ providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes', summary: 'Pitch.', suggestedAction: 'x',
      needsReply: true, waitingFor: '', reply: 'Hi Mira,\n\nThank you, but this is not a fit for our portfolio right now. Best of luck!\n\nBest regards,\nThe Arctavia Team', replyLang: 'en',
      isNewGame: false, metrics: [], warnings: [], autoCategory: 'elutasitas' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: false });
    expect(r.results[0].reason).toMatch(/Kell/);
    expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).toBeNull();
    expect((await q1<{ ai_pending_reason: string }>(`SELECT ai_pending_reason FROM mail_threads WHERE id = $1`, [t.id]))!.ai_pending_reason).toBe('kell_dontes');
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.provider_thread_id)).toBe(true);
  });
});

describe('7A: kézi „olvasatlan”', () => {
  it('az automatikus olvasottság nem írja felül, amíg nem jön új levél', async () => {
    await setAutoRead('nem_kell', dani.id);
    const t = await thr('Publishing pitch: Lantern');
    await threadAction(t.id, { type: 'nem_igenyel' }, dani.id);
    await autoReadTick();
    expect((await thr('Publishing pitch: Lantern')).unread).toBe(false);
    await markThreadUnread(t.id);
    await autoReadTick();
    expect((await thr('Publishing pitch: Lantern')).unread).toBe(true);
  });
});

describe('8A: „kiemelt lehetőség” csempe', () => {
  it('a Publisher Score szerint: van pont, és az előszűrés nem bukott el', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const ids = async () => (await q<{ id: string }>(KPI_SQL.lehetoseg)).map((r) => r.id);
    await q(`UPDATE mail_threads SET store_check = '{"verdict":"erdemes"}'::jsonb WHERE id = $1`, [t.id]);
    expect(await ids()).not.toContain(t.id);                                     // a régi bolti „érdemes” már nem elég
    const ins = (pre: string) => q(`INSERT INTO publisher_scores (thread_id, basis_key, rubric_version, game_name, dims, score_min, score_max, trust, prescreen, facts)
      VALUES ($1, $2, 4, 'Lantern', '{}', 50, 70, 50, $3, '{}')`, [t.id, `k-${pre}`, pre]);
    await ins('atment');
    expect(await ids()).toContain(t.id);
    await ins('nem_ment_at');
    expect(await ids()).not.toContain(t.id);
  });
});

describe('Spam a chattel (Dani utasítására)', () => {
  it('lista + döntés: a Spam mappából vissza a Beérkezőbe / valóban spam; beérkezett gyanú téves', async () => {
    const { id: keyId } = await createIngestKey(dani.id, 'teszt');
    const ok = (await q1<{ id: string }>(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, subject, legit, reason) VALUES ('demo', 'sp-ok', 'dev@studio.example', 'Our VR game', true, 'Játékbeküldés.') RETURNING id`))!.id;
    const bad = (await q1<{ id: string }>(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, subject, legit) VALUES ('demo', 'sp-bad', 'win@lottery.example', 'You won', false) RETURNING id`))!.id;
    const t = await thr('Publishing pitch: Lantern');
    await q(`UPDATE mail_threads SET spam_verdict = 'ketes', spam_reason = 'teszt', spam_suggested_at = now() WHERE id = $1`, [t.id]);
    const list = await spamToDecide(keyId);
    expect(list.spamFolder.map((x) => x.id).sort()).toEqual([ok, bad].sort());
    expect(list.inboxSuspects.map((x) => x.providerThreadId)).toEqual([t.provider_thread_id]);
    const r = await chatThreadActions({ actions: [{ providerThreadId: t.provider_thread_id, action: 'nem_spam', reason: 'Valódi pitch.' }],
      spamFolder: [{ id: ok, legit: true, reason: 'Valódi játékbeküldés.' }, { id: bad, legit: false, reason: 'Nyereményes átverés.' }] }, keyId);
    expect(r.results.map((x) => x.ok)).toEqual([true]);
    expect(r.spamFolder.map((x) => x.ok)).toEqual([true, true]);
    expect((await q<{ status: string }>(`SELECT status FROM spam_candidates WHERE id = ANY($1) ORDER BY provider_thread_id`, [[ok, bad]])).map((x) => x.status)).toEqual(['spam', 'kimentve']);
    expect((await q1<{ spam_decided: string; spam_verdict: string | null }>(`SELECT spam_decided, spam_verdict FROM mail_threads WHERE id = $1`, [t.id]))).toMatchObject({ spam_decided: 'nem_spam', spam_verdict: null });
    expect((await spamToDecide(keyId)).spamFolder).toEqual([]);
  });
  it('csak admin kulcsával', async () => {
    const team = (await q1<{ id: string }>(`INSERT INTO users (email, name, role, password_hash, active) VALUES ('csapat@arctavia.games', 'Csapat', 'csapattag', 'x', true) RETURNING id`))!.id;
    const { id: teamKey } = await createIngestKey(team, 'teszt');
    await expect(spamToDecide(teamKey)).rejects.toThrow(/admin/);
  });
});
