import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { deskNext, deskTidyView, tidyDesk, untidy } from '@/lib/desk-tidy';
import { gameCards } from '@/lib/game-cards';
import { listGames } from '@/lib/games';
import { madeForText } from '@/lib/made-for';
import { chooseLead } from '@/lib/lead-choice';
import { createAssignment } from '@/lib/qa';
import { testerGames } from '@/lib/qa-game';
import { mainMessage } from '@/lib/slack/messages';
import { isDecisionTask } from '@/lib/decision-task';
import { createTask, updateTask } from '@/lib/tasks';
import { topicSuggestions } from '@/lib/topics';
import { readFileSync } from 'node:fs';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Dani 2026-12-29: „ez a projektek fül nem világos, az Asztalon miért van 40 db” – a játék útja: Kereső → Játékok → teszt → Projektek; a tesztelő lássa, mire készült a játék. */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, th: string, game: string, tester: string;
const project = async (name: string, auto = true, gameId: string | null = null) => (await q1<{ id: string }>(`INSERT INTO projects (name, kind, status, auto_created, game_id) VALUES ($1, 'asztalon', 'aktiv', $2, $3) RETURNING id`, [name, auto, gameId]))!.id;
const mkGame = async (name: string, f: { origin?: string; stage?: string } = {}) => (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin, stage) VALUES ($1, lower($1), $2, $3) RETURNING id`, [name, f.origin ?? 'pitch', f.stage ?? 'uj_megkereses']))!.id;
const where = async (id: string) => { const o: string[] = []; for (const s of ['bejovo', 'aktiv', 'tovabbvitt', 'elutasitott']) if ((await listGames({ stage: s, limit: 300 })).some((g) => g.id === id)) o.push(s); return o; };
const status = async (id: string) => (await q1<{ status: string }>(`SELECT status FROM projects WHERE id = $1`, [id]))!.status;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await scoreSeedPitches();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  tester = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('teszter@pelda.example', 'Próba Tesztelő', 'x', 'tesztelo') RETURNING id`))!.id;
  th = (await q1<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN publisher_scores s ON s.thread_id = t.id WHERE t.is_pitch AND t.hidden_at IS NULL AND t.project_id IS NULL AND t.subject NOT LIKE '[Demó-teszt]%' ORDER BY t.subject LIMIT 1`))!.id;
  game = await mkGame('Kitalált Holdkő');
  await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [th, game]);
}, 30000);
afterAll(closePool);

describe('egy játék egyszerre egy helyen van', () => {
  it('a listák játékonkénti kereséseihez van index (nélküle 1000 játéknál 6 mp volt a számlálók ideje)', async () => {
    const idx = (await q<{ d: string }>(`SELECT indexdef AS d FROM pg_indexes WHERE tablename IN ('mail_threads', 'projects')`)).map((x) => x.d).join('\n');
    expect(idx).toMatch(/mail_threads USING btree \(game_id\)/); expect(idx).toMatch(/projects USING btree \(game_id\)/);
  });
  it('Kereső → Játékok → Projektek → elutasított', async () => {
    await q(`UPDATE publisher_scores SET prescreen = 'adat_kell' WHERE thread_id = $1`, [th]);
    expect(await where(game)).toEqual(['bejovo']);
    await q(`UPDATE publisher_scores SET prescreen = 'atment' WHERE thread_id = $1`, [th]);
    expect(await where(game)).toEqual(['aktiv']);      // a szűrőn átment: húzás nélkül a Játékok közé
    const p = await project('Kitalált Holdkő', false, game);
    expect(await where(game)).toEqual(['tovabbvitt']);
    await q(`UPDATE projects SET status = 'elvetett' WHERE id = $1`, [p]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'nem_kell', 'Nem illik.', 'OK')`, [th]);
    expect(await where(game)).toEqual(['elutasitott']);
  });
  it('a tesztre adott, a kézzel felvett és az általunk keresett, érdekes játék a Játékok között van; amire nemet mondtunk, de ír, a Keresőben', async () => {
    await q(`UPDATE publisher_scores SET prescreen = 'adat_kell' WHERE thread_id = $1`, [th]);
    await createAssignment({ gameId: game, testerId: tester } as never, dani as never);
    expect(await where(game)).toEqual(['aktiv']);
    expect(await where(await mkGame('Kézi Játék', { origin: 'kezi' }))).toEqual(['aktiv']);
    const f = await mkGame('Talált Játék');
    await q(`UPDATE games SET scout_decision = 'erdekel' WHERE id = $1`, [f]);
    expect(await where(f)).toEqual(['aktiv']);
    await q(`UPDATE games SET scout_decision = 'nem_erdekel' WHERE id = $1`, [f]);
    expect(await where(f)).toEqual(['bejovo']);
    expect((await listGames({ stage: 'bejovo', who: 'mi' })).map((g) => g.id)).toEqual([f]);
    expect((await listGames({ stage: 'bejovo', who: 'ok', limit: 300 })).some((g) => g.id === f)).toBe(false);
  });
  it('a talált, még levelezés nélküli játék „Érdekel” után a Játékok közé kerül, és látszik, hol találtuk', async () => {
    const f = await mkGame('Talált Questes', { origin: 'scout', stage: 'felderitve' });
    await q(`UPDATE games SET platform_group = 'vr', platforms = '{Quest}' WHERE id = $1`, [f]);
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) VALUES ($1, 'quest', 'https://www.meta.com/experiences/1234567890/', 'meta.com/1234567890', 'scout')`, [f]);
    expect(await where(f)).toEqual([]);                                  // a Kereső „Mi kerestük” része külön lista
    expect((await listGames({ scout: 'nyitott', limit: 300 })).some((g) => g.id === f)).toBe(true);
    await q(`UPDATE games SET scout_decision = 'erdekel' WHERE id = $1`, [f]);
    expect(await where(f)).toEqual(['aktiv']);
    const cards = await gameCards(await listGames({ stage: 'aktiv', limit: 300 }), true);
    expect(cards.find((c) => c.id === f)!.came).toBe('Mi kerestük: Meta Quest');
    expect((await gameCards(await listGames({ id: game }), true))[0].came).toBe('Minket kerestek');
  });
});

describe('elutasított játékok egy helyen (Dani 2026-12-29)', () => {
  const card = async () => (await gameCards(await listGames({ stage: 'elutasitott', limit: 300 }), true)).find((c) => c.id === game);
  it('a ki nem ment levél visszavonható; a kiment is visszahozható; levél egyikből sem megy', async () => {
    await q(`UPDATE publisher_scores SET prescreen = 'adat_kell' WHERE thread_id = $1`, [th]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'nem_kell', 'Nem illik.', 'OK')`, [th]);
    await q(`DELETE FROM mail_messages WHERE thread_id = $1 AND direction = 'out'`, [th]);
    expect(await card()).toMatchObject({ letter: 'nem', lead: { threadId: th, choice: { again: true, undo: false, text: 'Elutasítva – elutasító levél nem ment ki' } } });
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, body_text, sent_at) VALUES ($1, 'teszt-ki', 'out', 'info@arctavia.games', 'Re', 'Not a fit.', now())`, [th]);
    expect((await card())!.letter).toBe('nem_tudni');
    await q(`UPDATE mail_messages SET sent_kind = 'elutasitas' WHERE provider_message_id = 'teszt-ki'`);
    expect((await card())!.letter).toBe('igen');
    await q(`UPDATE games SET stage = 'elutasitott' WHERE id = $1`, [game]);
    const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM send_jobs`))!.n;
    await chooseLead(th, 'tovabb', dani);
    expect([await where(game), (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM send_jobs`))!.n]).toEqual([['aktiv'], n]);
  });
  it('a „Nem érdekel” jelölésű talált játék is itt van; pont nélküli elutasított is visszahozható', async () => {
    const f = await mkGame('Nem Kellett Talált', { origin: 'scout', stage: 'felderitve' });
    await q(`UPDATE games SET platform_group = 'vr', platforms = '{Quest}', scout_decision = 'nem_erdekel' WHERE id = $1`, [f]);
    expect(await where(f)).toEqual(['elutasitott']);
    await q(`DELETE FROM publisher_scores WHERE thread_id = $1`, [th]); await q(`UPDATE games SET stage = 'elutasitott' WHERE id = $1`, [game]);
    expect((await card())!.lead).toMatchObject({ threadId: th });
    await chooseLead(th, 'tovabb', dani);
    expect(await where(game)).toEqual(['aktiv']);
  });
});

describe('az Asztal rendezése', () => {
  it('csak az app által odatett, el nem döntött játék kerül le, admin gombjára; visszatehető, és utána marad', async () => {
    await q(`UPDATE publisher_scores SET prescreen = 'adat_kell' WHERE thread_id = $1`, [th]);
    const a = await project('Kitalált Holdkő'), mine = await project('Kézzel Felvett', false), worked = await project('Dolgoztunk Rajta'), none = await project('Adatlap Nélküli');
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [th, a]);
    await q(`INSERT INTO project_events (project_id, user_id, kind, text) VALUES ($1, $2, 'jegyzet', 'Felhívtam őket')`, [worked, dani.id]);
    const v = await deskTidyView(), go = new Map(v.go.map((x) => [x.id, x.to])), keep = new Map(v.keep.map((x) => [x.id, x.keep]));
    expect([go.get(a), go.get(none), keep.get(mine), keep.get(worked)]).toEqual(['kereso', null, 'ti vettétek fel', 'dolgoztatok rajta']);
    expect(await status(a)).toBe('aktiv');                                // megnézni nem mozdít semmit
    await expect(tidyDesk([a], { ...dani, role: 'csapattag' })).rejects.toThrow('csak Admin');
    expect(await tidyDesk([a, mine, worked], dani)).toEqual({ moved: 1, skipped: 2 });
    expect([await status(a), await status(mine), await status(worked)]).toEqual(['archivalt', 'aktiv', 'aktiv']);
    expect(await where(game)).toEqual(['bejovo']);
    expect((await deskTidyView()).back.map((x) => x.id)).toEqual([a]);
    await untidy(a, dani);
    expect((await q1<{ p: string }>(`SELECT project_id AS p FROM mail_threads WHERE id = $1`, [th]))!.p).toBe(a);
    const w = await deskTidyView();
    expect([w.back.length, w.keep.find((x) => x.id === a)?.keep]).toEqual([0, 'dolgoztatok rajta']);
    await expect(untidy(a, dani)).rejects.toThrow('nincs a visszatehetők');
  });
  it('amiről közben „Kell” döntés született, vagy teendő van rajta, az marad', async () => {
    const a = await project('Kitalált Holdkő'), b = await project('Teendős');
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [th, a]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'kell', 'Jó.', 'OK')`, [th]);
    await q(`INSERT INTO todos (project_id, title, source) VALUES ($1, 'Hívd vissza', 'projekt')`, [b]);
    expect(await tidyDesk([a, b], dani)).toEqual({ moved: 0, skipped: 2 });
  });
  it('a kártyán a következő lépés: teszt fut / kész teszt', async () => {
    const p = await project('Kitalált Holdkő', false, game);
    expect((await deskNext([p]))[p].text).toContain('még nincs kipróbálva');
    const a = await createAssignment({ gameId: game, testerId: tester } as never, dani as never);
    expect((await deskNext([p]))[p]).toMatchObject({ href: `/teszteles/${a.id}`, text: expect.stringContaining('Próba Tesztelő teszteli') });
    await q(`UPDATE qa_assignments SET status = 'submitted' WHERE id = $1`, [a.id]);
    expect((await deskNext([p]))[p].text).toContain('kész a teszt');
  });
  it('javaslat levélből: csak az, aminek nincs játék-adatlapja', async () => {
    const all = await topicSuggestions(), rest = await topicSuggestions({ withoutGames: true });
    const withGame = new Set((await q<{ id: string }>(`SELECT id FROM mail_threads WHERE game_id IS NOT NULL`)).map((x) => x.id));
    expect(all.some((s) => s.thread_ids.includes(th))).toBe(true);
    expect(rest.flatMap((s) => s.thread_ids).some((id) => withGame.has(id))).toBe(false);
  });
});

describe('a tesztelő', () => {
  it('látja, mire készült a játék – ha nem tudjuk, azt is; Slackben is', async () => {
    await q(`UPDATE games SET platform_group = 'vr', platforms = '{Quest}' WHERE id = $1`, [game]);
    const u = await mkGame('Ismeretlen Platformú');
    const m = await testerGames([game, u]);
    expect(m.get(game)!.madeFor).toContain('Quest');
    expect(m.get(u)!.madeFor).toBeNull();
    const base = { gameName: 'Kitalált Holdkő', testerName: 'Próba', testerSlack: null, dueOn: '2027-01-04', platform: 'Quest 3', build: '', status: 'assigned' };
    expect(JSON.stringify(mainMessage({ ...base, madeFor: 'Quest' } as never))).toMatch(/Erre készült: Quest.*Ezen teszteld: Quest 3/);
    expect(JSON.stringify(mainMessage({ ...base, madeFor: null } as never))).toContain(madeForText(null));
  });
  it('levélből lett döntést nem kaphat; kézzel írt feladatot igen', async () => {
    expect([isDecisionTask({ title: 'Döntsd el, érdekel-e a mobilos koncepció', source: 'level' }), isDecisionTask({ title: 'Döntsd el, melyik kontroller jobb', source: 'kezi' }), isDecisionTask({ title: 'Próbáld ki a buildet', source: 'level' })]).toEqual([true, false, false]);
    const id = (await q1<{ id: string }>(`INSERT INTO todos (title, kind, source, source_ref, status) VALUES ('Döntsd el, érdekel-e a mobilos koncepció', 'dontes_elokeszites', 'level', $1, 'uj') RETURNING id`, [th]))!.id;
    await expect(updateTask(id, { ownerId: tester } as never, dani.id)).rejects.toThrow('nem a Tesztelőé');
    await updateTask(id, { ownerId: dani.id } as never, dani.id);
    await createTask({ title: 'Döntsd el, melyik kontroller jobb', ownerId: tester } as never, dani.id);
  });
  it('a nála lévő ilyen feladat visszakerül a csapathoz (migráció 142), a többi marad', async () => {
    const ins = async (title: string, source: string, st = 'uj') => (await q1<{ id: string }>(`INSERT INTO todos (title, source, status, owner_id, owner) VALUES ($1, $2, $3, $4, 'Próba Tesztelő') RETURNING id`, [title, source, st, tester]))!.id;
    const bad = await ins('Döntsd el, érdekel-e a mobilos koncepció', 'level', 'folyamatban'), own = await ins('Döntsd el, melyik jobb', 'kezi'), test = await ins('Próbáld ki', 'level');
    await pool().query(readFileSync('db/migrations/142_tester_decisions.sql', 'utf8'));
    const o = async (id: string) => (await q1<{ owner_id: string | null; status: string }>(`SELECT owner_id, status FROM todos WHERE id = $1`, [id]))!;
    expect([await o(bad), (await o(own)).owner_id, (await o(test)).owner_id]).toEqual([{ owner_id: null, status: 'uj' }, tester, tester]);
    expect(await q1(`SELECT 1 FROM todo_events WHERE todo_id = $1 AND kind = 'felelos'`, [bad])).not.toBeNull();
  });
});
