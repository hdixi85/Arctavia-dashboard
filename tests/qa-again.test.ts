import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { chatQaAssign } from '@/lib/chat-qa-assign';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createIngestKey } from '@/lib/ingest';
import { createAssignment } from '@/lib/qa';
import { reassignTest } from '@/lib/qa-again';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-29: „ki kellene osztani újra … legyen is egy ilyen gomb hogy tesztelés újra kiosztása” – a tesztelőnél el sem indult a játék (0 pont, kritikus). */
let dani: { id: string; role: 'admin' }, tester: string, other: string, game: string, first: string;
const URL1 = 'https://drive.google.com/drive/folders/kitalalt-build-1', URL2 = 'https://drive.google.com/drive/folders/kitalalt-build-2';
const st = async (id: string) => (await q1<{ status: string }>(`SELECT status FROM qa_assignments WHERE id = $1`, [id]))!.status;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  const u = async (e: string) => (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $1, 'x', 'tesztelo') RETURNING id`, [e]))!.id;
  tester = await u('egy@pelda.example'); other = await u('ketto@pelda.example');
  game = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin, stage, platforms, platform_group) VALUES ('Kitalált Homokhajó', 'kitalalthomokhajo', 'pitch', 'uj_megkereses', '{PC}', 'pc') RETURNING id`))!.id;
  first = (await createAssignment({ gameId: game, testerId: tester, buildUrl: URL1, build: '0.9', brief: 'Nézd a harcot.' }, dani as never)).id;
}, 30000);
afterAll(closePool);
const submit = async () => {
  await q(`INSERT INTO qa_reports (assignment_id, tester_id, game_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, overall, bugs, critical, device, playtime_min, build, tested_on, confirmed)
    VALUES ($1, $2, $3, 0, 0, 0, 0, 0, 0, 0, 'Nem indult el.', 'Azonnal kilép.', true, 'PC', 1, '0.9', current_date, true)`, [first, tester, game]);
  await q(`UPDATE qa_assignments SET status = 'submitted', submitted_at = now() WHERE id = $1`, [first]);
};

describe('Teszt újra kiosztása', () => {
  it('kész, át nem nézett teszt: új feladat ugyanannak, ugyanazzal a builddel; a régi eredmény megmarad, levél nem készül', async () => {
    await submit();
    const n = await q1(`SELECT (SELECT count(*) FROM coach_requests) AS c, (SELECT count(*) FROM send_jobs) AS s`);
    const r = await reassignTest(first, { force: true }, dani as never);
    expect(await q1(`SELECT tester_id, build_url, build, brief, retest_of, status FROM qa_assignments WHERE id = $1`, [r.id])).toEqual({ tester_id: tester, build_url: URL1, build: '0.9', brief: 'Nézd a harcot.', retest_of: first, status: 'assigned' });
    expect(await st(first)).toBe('retest_required');
    expect(await q1(`SELECT 1 FROM qa_reports WHERE assignment_id = $1`, [first])).not.toBeNull();
    expect(await q1(`SELECT (SELECT count(*) FROM coach_requests) AS c, (SELECT count(*) FROM send_jobs) AS s`)).toEqual(n);
    await expect(reassignTest(first, { force: true }, dani as never)).rejects.toThrow('most is teszteli');
  });
  it('más tesztelő, új build, üzenet; lezárt tesztnél is megy; figyelmeztetésnél előbb kérdez', async () => {
    await q(`UPDATE qa_assignments SET status = 'reviewed' WHERE id = $1`, [first]);
    const w = await reassignTest(first, { buildUrl: '' }, dani as never);
    expect([w.id, w.warnings.length > 0]).toEqual([undefined, true]);                    // nincs mit elindítani: szól, és nem oszt ki
    expect(await q1(`SELECT count(*)::int AS n FROM qa_assignments`)).toEqual({ n: 1 });
    const r = await reassignTest(first, { testerId: other, buildUrl: URL2, note: 'Most a legújabb builddel.', force: true }, dani as never);
    expect(await q1(`SELECT tester_id, build_url, build, brief FROM qa_assignments WHERE id = $1`, [r.id])).toEqual({ tester_id: other, build_url: URL2, build: '', brief: 'Most a legújabb builddel.' });
    expect(await st(first)).toBe('reviewed');
  });
  it('futó tesztnél nem lehet, tesztelő nem oszthat ki; a chatből „again” jelöléssel megy', async () => {
    await expect(reassignTest(first, { force: true }, dani as never)).rejects.toThrow('most is teszteli');
    await submit();
    await expect(reassignTest(first, { force: true }, { id: tester, role: 'tesztelo' } as never)).rejects.toThrow('jogosultság');
    const key = (await createIngestKey(dani.id, 'teszt')).id, item = { gameId: game, reason: 'Dani kérte a chatben' };
    expect((await chatQaAssign({ testerId: tester, items: [item] }, key)).results[0]).toMatchObject({ ok: false, error: 'Kész teszt vár átnézésre.' });
    expect((await chatQaAssign({ testerId: tester, items: [{ ...item, again: true, note: 'Próbáld újra.' }] }, key)).results[0]).toMatchObject({ ok: true, name: 'Kitalált Homokhajó' });
  });
});
