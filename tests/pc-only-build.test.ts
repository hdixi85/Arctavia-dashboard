import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { autoWaiting } from '@/lib/autonomy';
import { asksQuest, pcOnlyThreads, vrSign } from '@/lib/build-detect';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-26 (L1FE: ON THE RUN): „latszik hogy PC only jatek azaz ide felesleges beirni hogy quest build vagy key kell”. */
const LIFE = 'Our flagship project, L1FE: ON THE RUN, is an original open-world fugitive survival game designed around meaningful player choices, progression and an evolving pursuit experience. The project is in development and we are looking for funding.';
/** a ténylegesen kiment levél lényege */
const SENT = 'Hi Boyd,\n\nThank you for telling us about L1FE: ON THE RUN. Until our team has tried the game from a Steam or Meta Quest build, we are not able to discuss business questions. Once a playable version is ready, please send a Steam key or Steam Playtest access, or a Quest release channel invite, to info@arctavia.games.\n\nBest regards,\nThe Arctavia Team\narctavia.games';
const GOOD = SENT.replace('a Steam or Meta Quest build', 'a Steam build').replace(', or a Quest release channel invite,', '');
let keyId = '', t: { id: string; ptid: string; last: string };
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  keyId = (await createIngestKey((await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, 'teszt')).id;
  t = (await q1<typeof t>(`SELECT t.id, t.provider_thread_id AS ptid, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last FROM mail_threads t WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
  await q(`UPDATE mail_threads SET game_id = NULL, store_check = NULL, subject = 'L1FE: ON THE RUN' WHERE id = $1`, [t.id]);
  await say(LIFE);
}, 30000);
afterAll(closePool);
const say = (text: string) => q(`UPDATE mail_messages SET body_text = $2, attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [t.id, text]);
const pc = async () => (await pcOnlyThreads([t.id])).has(t.id);
const send = async (reply: string) => (await ingestBriefing({ items: [{ providerThreadId: t.ptid, lastInboundMessageId: t.last, priority: 'kozepes', summary: 'Pitch.', suggestedAction: 'Válasz.', needsReply: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  waitingFor: '', reply, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'build_elobb', tasks: [] } as any] }, keyId)).results[0];
const pend = async () => (await pendingForChat()).threads.find((x) => x.providerThreadId === t.ptid);

describe('felismerés', () => {
  it.each(['a VR shooter', 'runs on Meta Quest', 'Quest 3 build', 'SteamVR support', 'PCVR title', 'mixed reality', 'launching on Quest', 'for the Quest store', 'any headset'])('VR-jel: %s', (s) => expect(vrSign(s)).toBe(true));
  it.each([LIFE, 'an RPG with 40 side quests and a main quest', 'Regards, Mr. Smith', 'a turn-based tactics game for PC', 'every quest rewards you'])('nem VR-jel: %s', (s) => expect(vrSign(s)).toBe(false));
  it.each([SENT, 'Please send a Quest build.', 'a Steam key or Quest key', 'Steam- vagy Quest-kulcs'])('Questet kér: %s', (s) => expect(asksQuest(s)).toBe(true));
  it.each([GOOD, 'We liked the quest design and the side quests.'])('nem kér Questet: %s', (s) => expect(asksQuest(s)).toBe(false));
  it('levélből, bolti adatból, mellékletből; a mi idézett szövegünk nem számít', async () => {
    expect(await pc()).toBe(true);
    await say(`${LIFE}\n\nOn Fri, Dec 25, 2026 Arctavia wrote:\n> please send a Meta Quest build`);
    expect(await pc()).toBe(true);
    await say(`${LIFE} A VR version is planned.`);
    expect(await pc()).toBe(false);
    await say(LIFE);
    await q(`UPDATE mail_threads SET store_check = '{"items":[{"store":"quest","quest":{"metaId":"1"}}]}'::jsonb WHERE id = $1`, [t.id]);
    expect(await pc()).toBe(false);
  });
});

describe('a válasz', () => {
  it('a ténylegesen kiment levelet ma visszadobja, a Claude újra megkapja; a javított átmegy', async () => {
    const r = await send(SENT);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('PC-s játék');
    expect(await pend()).toMatchObject({ pcOnly: true });
    expect(await send(GOOD)).toMatchObject({ ok: true });
    expect((await q1<{ b: string }>(`SELECT body AS b FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!.b).toBe(GOOD);
  });
  it('VR-játéknál a Quest-build kérése marad', async () => {
    await say(`${LIFE} It is a VR game for Meta Quest 3.`);
    expect(await send(SENT)).toMatchObject({ ok: true });
  });
  it('a már kész, régi hibás tervezet nem mehet ki magától, és a 123-as migráció újraíratja', async () => {
    await send(GOOD);
    await q(`UPDATE drafts SET body = $2 WHERE thread_id = $1 AND status = 'aktiv'`, [t.id, SENT]);
    expect((await autoWaiting()).find((w) => w.threadId === t.id)?.reasons.map((x) => x.code)).toContain('quest_pcs');
    expect(await pend()).toBeUndefined();
    await q((await import('fs')).readFileSync('db/migrations/123_pc_only_build.sql', 'utf8'));
    expect(await pend()).toBeTruthy();
  });
});
