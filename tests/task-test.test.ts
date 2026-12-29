import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { gameCards } from '@/lib/game-cards';
import { leadSql, listGames } from '@/lib/games';
import { chooseLead, undoLead } from '@/lib/lead-choice';
import { cancelAssignment, createAssignment } from '@/lib/qa';
import { closeTriedTasks, taskGames } from '@/lib/task-test';
import { flowCounts, listFlow, taskCounts, taskEvents, updateTask } from '@/lib/tasks';
import { briefForGame, statusForThreads } from '@/lib/thread-status';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Dani 2026-12-28: elakadt „Próbáld ki…” feladatból nem volt továbblépés és videó; a jobbra húzott játék ott maradt a Játékok között; egy összefoglaló mindenhol. */
let dani: { id: string; role: 'admin' }, th: string, game: string;
const todo = async (title: string, kind = 'qa', result = '') => (await q1<{ id: string }>(`INSERT INTO todos (title, kind, source, source_ref, status, blocked_reason, owner_id, owner, result, result_at, created_at)
  VALUES ($1, $2, 'level', $3, 'blokkolt', 'Embernek kell kipróbálnia.', $4, 'Dani', $5, now(), now() - interval '1 hour') RETURNING id`, [title, kind, th, dani.id, result]))!.id;
const status = async (id: string) => (await q1<{ status: string }>(`SELECT status FROM todos WHERE id = $1`, [id]))!.status;
const inList = async (stage: string, name?: string) => (await listGames({ stage, q: name, limit: 300 })).some((g) => g.id === game);

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await scoreSeedPitches();
  dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  th = (await q1<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN publisher_scores s ON s.thread_id = t.id WHERE t.is_pitch AND t.hidden_at IS NULL AND t.project_id IS NULL AND t.subject NOT LIKE '[Demó-teszt]%' ORDER BY t.subject LIMIT 1`))!.id;
  game = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('Kitalált Mélytenger', 'kitalaltmelytenger', 'pitch', 'uj_megkereses') RETURNING id`))!.id;
  await q(`UPDATE mail_threads SET game_id = $2, links = $3 WHERE id = $1`, [th, game, JSON.stringify([{ label: 'YouTube', url: 'https://youtu.be/dQw4w9WgXcQ' }])]);
  await q(`DELETE FROM briefing_items WHERE thread_id = $1`, [th]);
  await q(`UPDATE mail_threads SET recap = $2 WHERE id = $1`, [th, JSON.stringify({ text: 'A fejlesztő kulcsot küldött a játékhoz. A nyitány javítására kér segítséget.', messageId: 'x', count: 4 })]);
}, 30000);
afterAll(closePool);

describe('Elakadt „Próbáld ki a játékot” feladat', () => {
  it('videó, összefoglaló és a játék is ott van; amíg nincs kiadva, a feladat nyitott', async () => {
    const id = await todo('Próbáld ki a Kitalált Mélytengert');
    const g = (await taskGames(await listFlow('ember', dani.id))).get(id)!;
    expect(g).toMatchObject({ gameId: game, gameName: 'Kitalált Mélytenger', test: null });
    expect(g.media?.videos.length).toBe(1);
    expect(g.brief).toMatchObject({ text: 'A fejlesztő kulcsot küldött a játékhoz.', written: true });
    expect(await closeTriedTasks()).toBe(0);
    expect(await status(id)).toBe('blokkolt');
  });
  it('a kiadott teszt lezárja (naplózva); más típusú és más tárgyú feladat marad', async () => {
    const id = await todo('Próbáld ki a Kitalált Mélytengert'), key = await todo('Kérj új kulcsot a fejlesztőtől'), other = await todo('Próbáld ki az új árazást', 'feladat');
    await createAssignment({ gameId: game, testerId: dani.id }, dani);
    expect([await status(id), await status(key), await status(other)]).toEqual(['kesz', 'blokkolt', 'blokkolt']);
    expect((await taskEvents(id)).at(-1)?.note).toContain('A teszt ki van adva');
    const g = (await taskGames(await listFlow('kesz', dani.id))).get(id)!;
    expect(g.test).toMatchObject({ status: 'assigned' });
  });
  it('az előkészítő feladatot (kulcs kérése, eszköz beszerzése) nem zárja le; a kiosztás visszavonása újranyitja, amit lezárt', async () => {
    const tried = await Promise.all(['Próbáld ki a játékot a kapott kulccsal', 'Build kipróbálása: Kitalált Mélytenger', 'Kitalált Mélytenger tesztelése'].map((t) => todo(t)));
    const prep = await Promise.all(['Kérj tesztelésre kulcsot a fejlesztőtől', 'Teszteléshez headset beszerzése', 'Egyeztess időpontot a kipróbáláshoz'].map((t) => todo(t)));
    const a = await createAssignment({ gameId: game, testerId: dani.id }, dani);
    expect(await Promise.all(tried.map(status))).toEqual(['kesz', 'kesz', 'kesz']);
    expect(await Promise.all(prep.map(status))).toEqual(['blokkolt', 'blokkolt', 'blokkolt']);
    await q(`INSERT INTO todo_events (todo_id, user_id, kind, note) VALUES ($1, $2, 'megjegyzes', 'Nem kell már')`, [tried[2], dani.id]);
    await cancelAssignment(a.id, dani);
    expect(await Promise.all(tried.map(status))).toEqual(['blokkolt', 'blokkolt', 'kesz']);
  });
  it('régi, már lezárt vagy visszavont teszt nem zárja le az új feladatot; a már futó teszt pótlólag igen', async () => {
    const a = await createAssignment({ gameId: game, testerId: dani.id }, dani);
    await q(`UPDATE qa_assignments SET status = 'reviewed', created_at = now() - interval '9 days' WHERE id = $1`, [a.id]);
    const id = await todo('Teszteld az új buildet');
    expect(await closeTriedTasks()).toBe(0);
    await q(`UPDATE qa_assignments SET status = 'assigned' WHERE id = $1`, [a.id]);
    await cancelAssignment(a.id, dani);
    expect(await closeTriedTasks()).toBe(0);
    await q(`UPDATE qa_assignments SET status = 'in_progress' WHERE id = $1`, [a.id]);
    expect(await closeTriedTasks()).toBe(1);
    expect(await status(id)).toBe('kesz');
  });
});

describe('Egy összefoglaló mindenhol', () => {
  it('a levélkártya, a játékkártya, a feladat és a teszt oldala ugyanazt mutatja, a kibontható résszel; levél-jog nélkül semmit', async () => {
    const id = await todo('Próbáld ki a Kitalált Mélytengert', 'qa', 'Mit érdemes nézni: érthető-e az első jelzés. Kód: A1B2C-D3E4F-G5H6J');
    const s = (await statusForThreads([th])).get(th)!, g = (await taskGames(await listFlow('ember', dani.id))).get(id)!.brief!, b = (await briefForGame(game))!;
    const rows = await listGames({ id: game }), card = (await gameCards(rows, true))[0].mail!;
    expect(new Set([s.text, g.text, b.text, card.summary])).toEqual(new Set(['A fejlesztő kulcsot küldött a játékhoz.']));
    expect(new Set([s.more, g.more, b.more, card.more]).size).toBe(1);
    expect(s.more).toContain('A nyitány javítására kér segítséget.');
    expect(new Set([s.prepared, b.prepared, card.prepared]).size).toBe(1);
    expect(s.prepared).toContain('Mit érdemes nézni');
    expect(s.prepared).not.toContain('A1B2C-D3E4F-G5H6J');
    const tester = (await gameCards(rows, false))[0];
    expect([tester.mail, tester.lead]).toEqual([null, null]);
  });
});

describe('Húzás a Játékoknál', () => {
  it('a még el nem döntött játék a Keresőben van; jobbra húzva a Játékok közé kerül, visszavonva vissza', async () => {
    expect((await gameCards(await listGames({ id: game }), true))[0].lead).toEqual({ threadId: th, choice: null });
    expect([await inList('bejovo'), await inList('aktiv')]).toEqual([true, false]);
    await chooseLead(th, 'tovabb', dani);
    expect([await inList('bejovo'), await inList('aktiv'), await inList('tovabbvitt'), await inList('elutasitott'), await inList('aktiv', 'Mélytenger')]).toEqual([false, true, false, false, true]);
    expect((await gameCards(await listGames({ id: game }), true))[0].lead?.choice).toMatchObject({ choice: 'tovabb', undo: true });
    await undoLead(th, dani);
    expect([await inList('bejovo'), await inList('aktiv')]).toEqual([true, false]);
  });
  it('a balra húzott az „Elutasított” szűrőbe kerül; ha a levél nem ment ki, visszajön a Keresőbe; „Kell” után nem húzható', async () => {
    await chooseLead(th, 'elutasit', dani);
    expect([await inList('bejovo'), await inList('elutasitott')]).toEqual([false, true]);
    await q(`UPDATE lead_choices SET status = 'sikertelen'`);
    expect([await inList('bejovo'), await inList('elutasitott')]).toEqual([true, false]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'kell', 'Jó.', 'OK')`, [th]);
    expect((await gameCards(await listGames({ id: game }), true))[0].lead).toBeNull();
    expect(leadSql()).toContain('visszavonva');
  });
});

describe('Félretett feladat (Dani 2026-12-28: „nem tudok dönteni, mert teszt alatt van … de nem akarom, hogy addig ott legyen”)', () => {
  const task = async (title: string, kind = 'dontes_elokeszites') => (await q1<{ id: string }>(`INSERT INTO todos (title, kind, source, source_ref, status, created_at) VALUES ($1, $2, 'level', $3, 'uj', now() - interval '1 hour') RETURNING id`, [title, kind, th]))!.id;
  const flow = async (id: string) => { for (const f of ['kiosztas', 'var', 'ember', 'divizio', 'kesz'] as const) { const t = (await listFlow(f, dani.id)).find((x) => x.id === id); if (t) return t.park_why ? `${f}:${t.park_why}` : f; } return null; };
  const mail = () => q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, attachments, is_automated, sent_at, created_at)
    VALUES ($1, gen_random_uuid()::text, 'in', 'dev@melytenger.example', '', ARRAY['info@arctavia.games'], '{}', '{}', 'x', 'New build is up.', '[]', false, now() + interval '1 second', now() + interval '1 second')`, [th]);
  it('teszt alatt lévő játék döntése várakozik, nem számít a teendők közé; a beküldött teszt után visszajön; megbukott tesztnél a fejlesztő levelére', async () => {
    const id = await task('Dönts a Kitalált Mélytenger finanszírozási kéréséről'), legal = await task('Dönts a szerződés aláírásáról'), other = await task('Kérj be képernyőképeket', 'adatbekeres');
    expect(await flow(id)).toBe('kiosztas');
    const a = await createAssignment({ gameId: game, testerId: dani.id }, dani);
    expect([await flow(id), await flow(legal), await flow(other)]).toEqual(['var:teszt', 'kiosztas', 'kiosztas']);
    expect((await flowCounts()).var).toBe(1);
    const mine = (await taskCounts(dani.id)).nekem;   // a mintaadat saját feladatai
    await q(`UPDATE todos SET owner_id = $2 WHERE id = $1`, [id, dani.id]);
    expect((await taskCounts(dani.id)).nekem).toBe(mine);
    await q(`UPDATE qa_assignments SET status = 'submitted' WHERE id = $1`, [a.id]);
    expect(await flow(id)).toBe('ember');
    expect((await taskCounts(dani.id)).nekem).toBe(mine + 1);
    await q(`UPDATE qa_assignments SET status = 'retest_required', reviewed_at = now() WHERE id = $1`, [a.id]);
    expect(await flow(id)).toBe('var:build');
    await mail();
    expect(await flow(id)).toBe('ember');
  });
  it('kézzel félretéve új levélig; kézzel visszavéve az app nem teszi félre újra; kézi feladatot nem lehet', async () => {
    const id = await task('Döntsd el, érdekel-e a mobilos koncepció');
    await updateTask(id, { parked: true }, dani.id);
    expect(await flow(id)).toBe('var:kezi');
    await mail();
    expect(await flow(id)).toBe('kiosztas');
    await createAssignment({ gameId: game, testerId: dani.id }, dani);
    expect(await flow(id)).toBe('var:teszt');
    await updateTask(id, { parked: false }, dani.id);
    expect(await flow(id)).toBe('kiosztas');
    const own = (await q1<{ id: string }>(`INSERT INTO todos (title, kind, source, status) VALUES ('Kézi', 'feladat', 'kezi', 'uj') RETURNING id`))!.id;
    await expect(updateTask(own, { parked: true }, dani.id)).rejects.toThrow('Félretenni csak');
  });
});
