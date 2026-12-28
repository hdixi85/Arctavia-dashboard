import { afterAll, beforeEach, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { addKeys, addWorkdays, myAssignments } from '@/lib/qa';
import { saveProfile } from '@/lib/qa-auto';
import { chatQaAssign, linksIn } from '@/lib/chat-qa-assign';
import { budapestDay } from '@/lib/time';
import { GET, POST } from '@/app/api/ingest/qa-assign/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// Dani 2026-12-28: „szeretnem ha a bejovo Vr jatekok teszteleset fontossagi sorrendben kiosztanad Tamasnak” – kitalált nevekkel
const LINK = 'https://proba-build.example/jatek';
const RAW = 'CHATQ-ABCDE-12345';
let admin = '', tester = '', keyId = '', key = '', a = '', b = '', c = '';
const today = () => budapestDay(new Date());
const outs = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM send_jobs`))!.n;
const call = (body: unknown, k = key) => POST(new Request('http://x/api/ingest/qa-assign', { method: 'POST', headers: { authorization: `Bearer ${k}` }, body: JSON.stringify(body) }));

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  admin = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  tester = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id;
  const u = { id: admin, role: 'admin' as const, tabs: [] };
  await saveProfile(tester, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 2 }, u);
  ({ id: keyId, key } = await createIngestKey(admin, 'teszt'));
  a = await createGame({ name: 'Hógolyó Aréna', origin: 'pitch', platforms: ['Quest'], vr: true });
  b = await createGame({ name: 'Légpárnás Kupa', origin: 'pitch', platforms: ['Quest'], vr: true });
  c = await createGame({ name: 'Mélytenger', origin: 'pitch', platforms: ['Quest'], vr: true });
  await addKeys({ gameId: a, platform: 'meta_quest', keys: RAW, expiresOn: null }, u);
  const ids = await q<{ id: string }>(`SELECT DISTINCT t.id FROM mail_threads t JOIN mail_messages m ON m.thread_id = t.id AND m.direction = 'in' WHERE NOT t.internal AND t.hidden_at IS NULL LIMIT 3`);
  for (const [i, g] of [a, b, c].entries()) await q(`UPDATE mail_threads SET game_id = $2, category = 'normal' WHERE id = $1`, [ids[i].id, g]);
  await q(`UPDATE mail_messages SET body_text = $2 WHERE thread_id = $1 AND direction = 'in'`, [ids[1].id, `Open this link in the Quest Browser: ${LINK}. Thanks!`]);
  await q(`UPDATE mail_messages SET body_text = 'We will send a key later.' WHERE thread_id = $1 AND direction = 'in'`, [ids[2].id]);
});
afterAll(closePool);

it('sorrendben kiosztja: a tesztelő listája ugyanaz a sorrend; a kulcs kiadva, naplózva; levél nem megy, nyers kulcs nincs a válaszban', async () => {
  const before = await outs();
  const r = await call({ testerId: tester, items: [{ gameId: b, buildUrl: LINK, reason: 'elsőként' }, { gameId: a, reason: 'másodikként' }] });
  const j = await r.json();
  expect(r.status).toBe(200);
  expect(j.results.map((x: { ok: boolean }) => x.ok)).toEqual([true, true]);
  expect(j.results[0].dueOn).toBe(addWorkdays(today(), 2));
  expect(j.results[1].dueOn > j.results[0].dueOn).toBe(true);
  expect(j.results[1].instant.key).toBe('kiadva');
  expect(JSON.stringify(j)).not.toContain(RAW);
  const mine = await myAssignments({ id: tester, role: 'tesztelo', tabs: [] });
  expect(mine.map((m) => m.game_name)).toEqual(['Légpárnás Kupa', 'Hógolyó Aréna']);
  expect((await q1<{ build_url: string; platform: string }>(`SELECT build_url, platform FROM qa_assignments WHERE game_id = $1`, [b]))).toEqual({ build_url: LINK, platform: 'Meta Quest 3' });
  expect((await q(`SELECT 1 FROM audit_log WHERE action = 'chat_qa_assign'`)).length).toBe(2);
  expect(await outs()).toBe(before);
});
it('hozzáférés nélkül, idegen linkkel, már kiosztva: nem osztja ki, a többi megy', async () => {
  await chatQaAssign({ testerId: tester, items: [{ gameId: a, reason: 'teszt' }] }, keyId);
  const r = await chatQaAssign({ testerId: tester, items: [{ gameId: a, reason: 'újra' }, { gameId: c, reason: 'nincs kulcs' }, { gameId: b, buildUrl: LINK, reason: 'jó' }] }, keyId);
  expect(r.results.map((x) => x.error ?? 'ok')).toEqual(['Már ki van osztva.', 'Nincs hozzá szabad kulcs vagy build-link.', 'ok']);
  const bad = await chatQaAssign({ testerId: tester, items: [{ gameId: c, buildUrl: 'https://mashol.example/x', reason: 'idegen link' }] }, keyId);
  expect(bad.results[0].error).toMatch(/nincs benne/);
});
it('hibás sorrendű vagy múltbeli határidőnél semmi nem kerül ki', async () => {
  const d = addWorkdays(today(), 5);
  expect((await call({ testerId: tester, items: [{ gameId: a, dueOn: d, reason: 'egy' }, { gameId: b, buildUrl: LINK, dueOn: d, reason: 'kettő' }] })).status).toBe(409);
  expect((await call({ testerId: tester, items: [{ gameId: a, dueOn: '2020-01-01', reason: 'múlt' }] })).status).toBe(409);
  expect((await q(`SELECT 1 FROM qa_assignments WHERE tester_id = $1`, [tester])).length).toBe(0);
});
it('csak admin kulcsával; kulcs nélkül 401; üres kérés 400; a pendingben nincs benne', async () => {
  const team = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('cs@example.com', 'Csapat', 'x', 'csapattag') RETURNING id`))!.id;
  const tk = (await createIngestKey(team, 'teszt')).key;
  expect((await call({ testerId: tester, items: [{ gameId: a, reason: 'teszt' }] }, tk)).status).toBe(403);
  expect((await GET(new Request('http://x', { headers: { authorization: `Bearer ${tk}` } }))).status).toBe(403);
  expect((await GET(new Request('http://x'))).status).toBe(401);
  expect((await call({ testerId: tester, items: [] })).status).toBe(400);
  expect(JSON.stringify(await pendingForChat())).not.toContain('qa-assign');
});
it('áttekintés: tesztelő eszközzel, a kipróbálható játék elöl, a levél linkje benne, nyers kulcs nélkül', async () => {
  const j = await (await GET(new Request('http://x', { headers: { authorization: `Bearer ${key}` } }))).json();
  expect(j.testers.find((t: { id: string }) => t.id === tester)).toMatchObject({ name: 'Teszt Elek', devices: ['Meta Quest 3'], open: 0 });
  expect(j.games[0]).toMatchObject({ name: 'Hógolyó Aréna', freeKey: true });
  expect(j.games.find((g: { gameId: string }) => g.gameId === b).mailLinks).toContain(LINK);
  expect(JSON.stringify(j)).not.toContain(RAW);
  expect(linksIn('a https://x.example/a. b https://x.example/a')).toEqual(['https://x.example/a']);
});
