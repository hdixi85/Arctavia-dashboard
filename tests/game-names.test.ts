import { afterAll, beforeEach, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { DemoAI } from '@/lib/ai/demo-ai';
import { gameNamesForChat, gameNamesOpen, ingestGameNames, nameFound, renameGame } from '@/lib/game-names';
import { createGame, linkThread } from '@/lib/games';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { setSlackSettings } from '@/lib/slack/settings';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// Dani 2026-12-28: a tesztelő egy MÁSIK levelezés tárgyát látta a játék neveként. Kitalált nevek.
const WRONG = 'Minta Kiadó | Északi indie projekt';
let admin = '', keyId = '', game = '', th = '';
const mail = async (thread: string, body: string, n: string, from = 'dev@pelda.example') => {
  const id = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at) VALUES ($1, $2, 'in', $3, 'Jon', '{info@arctavia.games}', 'x', $4, now()) RETURNING id`, [thread, n, from, body]))!.id;
  await q(`UPDATE mail_threads SET last_message_id = $2, last_inbound_id = $2, last_message_at = now() WHERE id = $1`, [thread, id]);
};
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
  admin = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  ({ id: keyId } = await createIngestKey(admin, 'teszt'));
  await q(`UPDATE games SET name_checked_at = now()`);
  game = await createGame({ name: WRONG, origin: 'pitch', platforms: ['VR'] });
  th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, topic, game_id, state, is_pitch, category) VALUES ('demo', 'gn-1', 'Szélvihar Kupa | Racing across PC and VR', $2, $1, 'megvalaszolva', true, 'normal') RETURNING id`, [game, WRONG]))!.id;
  await mail(th, 'Hi, I am the developer of Szélvihar Kupa, a VR racing game with a playable build. Our key: ABCDE-12345-FGHJ7', 'gn-m1');
});
afterAll(closePool);

it('a valódi név a levélből: adatlap, téma, pontszám, tesztelő Slack-üzenete; a rossz név nem marad másik névként', async () => {
  await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, game_name) VALUES ($1, 'k', '{}', 30, 70, 50, 'adat_kell', $2)`, [th, WRONG]);
  const a = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, due_on) VALUES ($1, $2, $2, current_date + 3) RETURNING id`, [game, admin]))!.id;
  await q(`INSERT INTO slack_outbox (kind, assignment_id, dedupe, status) VALUES ('qa_main', $1, $2, 'sent')`, [a, `qa_main:${a}`]);
  await setSlackSettings({ channelId: 'C0PROBA01', teamId: 'T0PROBA01', live: true, channelCheck: 'ok', appUrl: 'https://desk.example' } as never, admin);
  const p = await pendingForChat() as unknown as { gameNames: { open: number }; rules: string[] };
  expect(p.gameNames.open).toBe(1); expect(p.rules.some((r) => r.startsWith('Játéknevek'))).toBe(true);
  const g = await gameNamesForChat();
  expect(g.items[0]).toMatchObject({ gameId: game, currentName: WRONG, subjects: ['Szélvihar Kupa | Racing across PC and VR'] });
  expect(JSON.stringify(g)).not.toContain('ABCDE-12345');
  expect((await ingestGameNames({ items: [{ gameId: game, name: 'Szélvihar Kupa' }] }, keyId)).results[0]).toEqual({ gameId: game, ok: true, name: 'Szélvihar Kupa' });
  expect(await q1(`SELECT name, aliases, name_by FROM games WHERE id = $1`, [game])).toEqual({ name: 'Szélvihar Kupa', aliases: [], name_by: 'claude' });
  expect(await q1(`SELECT topic FROM mail_threads WHERE id = $1`, [th])).toEqual({ topic: 'Szélvihar Kupa' });
  expect(await q1(`SELECT game_name FROM publisher_scores WHERE thread_id = $1`, [th])).toEqual({ game_name: 'Szélvihar Kupa' });
  expect((await q(`SELECT 1 FROM game_events WHERE game_id = $1 AND text LIKE 'Átnevezve%'`, [game])).length).toBe(1);
  expect(await q(`SELECT status FROM slack_outbox WHERE kind = 'qa_status' AND assignment_id = $1`, [a])).toEqual([{ status: 'pending' }]);   // a kint lévő üzenet neve is frissül
  expect(await gameNamesOpen()).toBe(0);
});
it('kitalált, általános vagy egész tárgy nem lehet név; név nélküli ötletnél marad a régi, és nem kérdezzük újra', async () => {
  const bad = await ingestGameNames({ items: [{ gameId: game, name: 'Viharlovas' }] }, keyId);
  expect(bad.results[0].reason).toMatch(/nem szerepel/);
  for (const name of ['VR game', 'Publishing pitch', 'Szélvihar Kupa | Racing across PC and VR']) expect((await ingestGameNames({ items: [{ gameId: game, name }] }, keyId)).results[0].ok).toBe(false);
  expect(await gameNamesOpen()).toBe(1);
  expect((await ingestGameNames({ items: [{ gameId: game, name: null, reason: 'nincs neve' }] }, keyId)).results[0].ok).toBe(true);
  expect(await q1(`SELECT name FROM games WHERE id = $1`, [game])).toEqual({ name: WRONG });
  expect(await gameNamesOpen()).toBe(0);
  expect(nameFound('Kupa', ['Szélvihar Kupák'])).toBe(false);
});
it('amit ember írt, azt a Claude nem írja felül; azonos névnél összevonási javaslat', async () => {
  const other = await createGame({ name: 'Szélvihar Kupa', origin: 'pitch' });
  expect(await renameGame(game, '  Szélvihar   Kupa ', { by: 'kezi', userId: admin })).toEqual({ name: 'Szélvihar Kupa', changed: true });
  expect((await q(`SELECT 1 FROM game_merge_suggestions WHERE (game_a = $1 AND game_b = $2) OR (game_a = $2 AND game_b = $1)`, [game, other])).length).toBe(1);
  expect((await ingestGameNames({ items: [{ gameId: game, name: 'Racing' }] }, keyId)).results[0].ok).toBe(false);
});
it('átnevezés után új levél jön: a levelezés ennél a játéknál marad, nem lesz belőle új, rossz nevű adatlap', async () => {
  await ingestGameNames({ items: [{ gameId: game, name: 'Szélvihar Kupa' }] }, keyId);
  await q(`UPDATE mail_threads SET topic = 'Racing across PC and VR' WHERE id = $1`, [th]);
  await mail(th, 'Here is our new playable build for the VR game.', 'gn-m2');
  const n = (await q(`SELECT 1 FROM games`)).length;
  expect(await linkThread(th)).toBe(game);
  expect((await q(`SELECT 1 FROM games`)).length).toBe(n);
});
it('gyökérok: kulcsszó-egyezésnél a levelezés témája nem lehet egy másik projekt neve; partner-domainnél igen', async () => {
  const run = (partnerDomains: string[]) => new DemoAI().triage({ subject: 'Szélvihar Kupa – VR racing', ourAddress: 'info@arctavia.games', today: '2026-12-28',
    messages: [{ direction: 'in', from: 'dev@pelda.example', fromName: 'Jon', sentAt: new Date(), bodyText: 'Hi Arctavia team, please see our playable build.', isAutomated: false, attachments: [] }],
    projects: [{ id: '00000000-0000-4000-8000-000000000001', name: WRONG, partner: null, keywords: ['Arctavia'], partnerDomains }], linkedProject: null } as never);
  expect((await run([])).topic).not.toBe(WRONG);
  expect((await run(['pelda.example'])).topic).toBe(WRONG);
});
