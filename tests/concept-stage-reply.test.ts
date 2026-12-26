import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import '../scripts/env';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { closePool, pool, q, q1 } from '@/lib/db';
import { asksFinishedGameData, buildUntested, mentionsBuild, NO_BUILD_ERROR, noBuildThreads, saysNoBuild } from '@/lib/build-detect';
import { processThread } from '@/lib/inbox';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { threadProof } from '@/lib/ps-proof';
import { CHAT_DIM_KEYS, ingestScores, scoresForChat } from '@/lib/publisher-score';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-26: „onallo developer es csak concept van neki de mi a valaszban azt irjuk h kene eladas gamplay video csapat meret …
 *  jo lenne a levelet ertelmezni es ugy megirni a valaszt”. A partner neve és szövege átírva (nyilvános repó). */
const CONCEPT = `Hello,\r\n\r\nI am a solo creator with a co-op Meta Quest idea called Moss Lantern. The design document and the pitch deck are done, but\r\nthere is no playable build yet.\r\n\r\nI am looking for a partner studio. Could you introduce me to one, and would you work with me as a publisher or as a paid adviser?\r\n\r\nBest,\r\nRobin`;
/** az app sablonja, amit Dani kapott */
const TEMPLATE = 'Hi Robin,\n\nThank you for reaching out about your project. To evaluate it properly, could you please also send:\n- a gameplay video\n- a short description of the controls\n- key business data (team size, budget needs, wishlists or sales so far)\n\nOnce we have these, we will review the project and get back to you.\n\nBest regards,\nThe Arctavia Team';
const GOOD = 'Hi Robin,\n\nThank you for telling us about Moss Lantern. We are a publisher, so our involvement would be through a publishing partnership. We evaluate projects from a playable build, so at the concept stage we cannot commit to an introduction to a studio.\n\nYou can already send us your pitch deck. Once there is a playable Meta Quest build and a gameplay video, please write to us again.\n\nBest regards,\nThe Arctavia Team\narctavia.games';
const prev = process.env.AI_PROVIDER;
let keyId = '', t: { id: string; ptid: string; last: string };
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  setAIProviderForTests(null);
  process.env.AI_PROVIDER = 'anthropic';
  await setAiMode('kulso');
  keyId = (await createIngestKey((await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, 'teszt')).id;
  t = (await q1<typeof t>(`SELECT t.id, t.provider_thread_id AS ptid, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last FROM mail_threads t WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
  await q(`UPDATE mail_messages SET body_text = $2, attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [t.id, CONCEPT]);
  await q(`DELETE FROM mail_messages WHERE thread_id = $1 AND direction = 'out'`, [t.id]);
  await q(`UPDATE drafts SET status = 'elavult' WHERE thread_id = $1`, [t.id]);
}, 30000);
afterEach(async () => { process.env.AI_PROVIDER = prev; await setAiMode('api').catch(() => {}); });
afterAll(closePool);
const draft = () => q1<{ id: string; body: string }>(`SELECT id, body FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
const th = async () => (await q1<{ state: string; w: boolean }>(`SELECT state, ai_pending_at IS NOT NULL AS w FROM mail_threads WHERE id = $1`, [t.id]))!;
const pend = async () => (await pendingForChat()).threads.find((x) => x.providerThreadId === t.ptid);
const send = async (reply: string) => (await ingestBriefing({ items: [{ providerThreadId: t.ptid, lastInboundMessageId: t.last, priority: 'kozepes', summary: 'Pitch.', suggestedAction: 'Válasz.', needsReply: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  waitingFor: '', reply, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: null, tasks: [] } as any] }, keyId)).results[0];
const template = async () => q(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, source) SELECT id, last_inbound_id, 'en', '', 'Re: x', $2, '{a@example.com}', '{}', 'ai' FROM mail_threads WHERE id = $1`, [t.id, TEMPLATE]);
const migrate125 = () => q(readFileSync('db/migrations/125_template_drafts.sql', 'utf8'));

describe('felismerés', () => {
  it.each([CONCEPT, 'We do not have a playable demo yet.', "I don't have a build yet", 'There is no public Steam build available.', 'The prototype is not ready yet.', 'Még nincs játszható build.'])('nincs build: %s', (s) => {
    expect(saysNoBuild(s)).toBe(true); expect(mentionsBuild(s)).toBe(false);
  });
  it.each(['There is no Steam build yet, but here is a download link for the PC build.', 'No playable build yet, we will send a demo next week.', 'A playable build is attached.', 'We have a playable demo, no build issues so far.', 'no demo video yet, but the Steam key is below'])('küldött vagy ígért build marad: %s', (s) => {
    expect(mentionsBuild(s)).toBe(true); expect(saysNoBuild(s)).toBe(false);
  });
  it('ha a levélben kulcs vagy promókód van, a „nincs build” mondat ellenére sem ötlet-szakasz', () => {
    const s = 'There is no playable build of our second game yet. Meta Store promo code for the first one: QX7RT-ASD9G-ZXC3B';
    expect(saysNoBuild(s)).toBe(false); expect(mentionsBuild(s)).toBe(true);
  });
  it('kész játékra való kérés: a sablon igen, a feltételes mondat nem', () => {
    expect(asksFinishedGameData(TEMPLATE)).toBe(true);
    expect(asksFinishedGameData('Please share your wishlist numbers.')).toBe(true);
    expect(asksFinishedGameData(GOOD)).toBe(false);
    expect(asksFinishedGameData('Once there is a playable build, please send:\n- a Steam key\n- a gameplay video')).toBe(false);
  });
  it('később küldött build után már nem ötlet-szakasz', async () => {
    expect((await noBuildThreads([t.id])).has(t.id)).toBe(true);
    expect((await buildUntested([t.id])).has(t.id)).toBe(false);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at) VALUES ($1, 'm-later', 'in', 'robin@example.com', 'Robin', '{info@arctavia.games}', 'x', 'The playable build is ready, a Steam key is on its way.', now() + interval '1 hour')`, [t.id]);
    expect((await noBuildThreads([t.id])).has(t.id)).toBe(false);
    expect((await buildUntested([t.id])).has(t.id)).toBe(true);
  });
});

describe('a válasz', () => {
  it('külső módban a sablon nem kerül elénk: a levelezés a Claude-ra vár', async () => {
    expect((await processThread(t.id, { ignoreHistory: true })).draftCreated).toBe(false);
    expect(await draft()).toBeNull();
    expect(await th()).toEqual({ state: 'valaszra_var', w: true });
    expect(await pend()).toMatchObject({ waitingForCompleteReply: true, noBuildYet: true, buildUntested: false });
  });
  it('kész játékot küldő partnernél sem sablon készül külső módban', async () => {
    await q(`UPDATE mail_messages SET body_text = 'Hi, we are looking for a publisher for our game. Trailer: https://youtu.be/abcdefghijk' WHERE thread_id = $1 AND direction = 'in'`, [t.id]);
    expect((await processThread(t.id, { ignoreHistory: true })).draftCreated).toBe(false);
    expect((await th()).w).toBe(true);
  });
  it('API / demó módban az ötlet-szakaszra nem készül anyagbekérő sablon', async () => {
    process.env.AI_PROVIDER = 'demo';
    expect((await processThread(t.id, { ignoreHistory: true })).draftCreated).toBe(false);
    expect((await th()).w).toBe(true);
  });
  it('a hibás kérést az app visszadobja a Claude-nak is; a levélre írt válasz átmegy', async () => {
    await processThread(t.id, { ignoreHistory: true });
    const r = await send(TEMPLATE);
    expect(r.ok).toBe(false); expect(r.reason).toContain(NO_BUILD_ERROR);
    expect(await pend()).toBeTruthy();
    expect(await send(GOOD)).toMatchObject({ ok: true });
    expect((await draft())!.body).toBe(GOOD);
    expect((await th()).w).toBe(false);
  });
  it('a „videó vagy build kell” jelzés ötlet-szakaszban nem megy át a Claude-nak; amint van build szó, igen', async () => {
    await q(`UPDATE mail_threads SET is_pitch = true, store_check = NULL, links = '[]' WHERE id = $1`, [t.id]);
    const x = (await scoresForChat()).threads.find((y) => y.threadId === t.id)!;
    expect((await ingestScores({ scores: [{ providerThreadId: x.providerThreadId, basisKey: x.basisKey, gameName: 'Moss Lantern',
      dims: Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: 5, quote: 'a co-op Meta Quest idea', note: '' }])) } as never] }, keyId)).results[0]).toMatchObject({ ok: true });
    const ps = async () => (await pend())!.publisherScore!;
    expect(await threadProof(t.id)).toBe('nincs');
    expect((await ps()).needsProof).toBeUndefined();
    await q(`UPDATE mail_messages SET body_text = 'Hi, we are looking for a publisher for our game.' WHERE thread_id = $1 AND direction = 'in'`, [t.id]);
    expect((await ps()).needsProof).toBe(true);
    expect((await pendingForChat()).rules.join('\n')).toContain('Ha noBuildYet = true, videót és buildet ne kérj');
  });
  it('125-ös migráció: a régi sablon-tervezet a Claude-hoz kerül; a kézzel átírt és a Claude-é marad', async () => {
    await template(); await migrate125();
    expect(await draft()).toBeNull(); expect(await pend()).toMatchObject({ waitingForCompleteReply: true });
    await template(); await q(`UPDATE drafts SET edited = true WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]); await migrate125();
    expect(await draft()).toBeTruthy();
    await q(`UPDATE drafts SET status = 'elavult' WHERE thread_id = $1`, [t.id]);
    await q(`UPDATE mail_messages SET body_text = 'We have a playable build.' WHERE thread_id = $1`, [t.id]);
    await send(TEMPLATE); await migrate125();
    expect((await draft())!.body).toBe(TEMPLATE);
  });
  it('125-ös migráció API módban semmihez nem nyúl', async () => {
    await template(); await setAiMode('api'); await migrate125();
    expect(await draft()).toBeTruthy();
  });
});
