import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { getThread } from '@/lib/inbox';
import { chooseLead } from '@/lib/lead-choice';
import { pickStep } from '@/lib/next-step';
import { decide } from '@/lib/publisher-score';
import { createAssignment, reviewAssignment } from '@/lib/qa';
import { doneTests, waitingItems } from '@/lib/waiting';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** UX (Dani 2026-12-27: „ha van valami teendő és több lépés, akkor megfelelően végigvezet-e a rendszer” → „Mehet mind a 6”): következő lépés + „Még rád vár”. */
let dani: { id: string; role: 'admin' }, tid = '', gid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await scoreSeedPitches();
  dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  tid = (await q1<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN publisher_scores s ON s.thread_id = t.id WHERE t.is_pitch AND t.project_id IS NULL AND t.hidden_at IS NULL AND t.state = 'valaszra_var' ORDER BY t.subject LIMIT 1`))!.id;
  gid = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin, stage) VALUES ('Next Step Quest', 'next step quest', 'kezi', 'aktiv_egyuttmukodes') RETURNING id`))!.id;
  await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [tid, gid]);
  await q(`UPDATE publisher_scores SET prescreen = 'atment' WHERE thread_id = $1`, [tid]);
  await q(`DELETE FROM qa_suggestions`); await q(`DELETE FROM outreach_drafts`);
}, 30000);
afterAll(closePool);
const next = async (admin = true) => (await getThread(tid, { admin }))!.publisherScore!.next;
const submit = async (id: string, critical = false) => {
  await q(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
    VALUES ($1, $2, $3, 8,8,8,8,8,8,8, 'a', 'b', 'c', 'd', 'e', 'Quest 3', 40, '1.0', current_date, true, $4)`, [id, gid, dani.id, critical]);
  await q(`UPDATE qa_assignments SET status = 'submitted', submitted_at = now() WHERE id = $1`, [id]);
};

describe('Következő lépés', () => {
  it('végigvezet: kiosztás → fut → átnézés → döntés → Asztalra → Asztalon; levél közben nem megy ki', async () => {
    const out = async () => (await q1<{ n: string }>(`SELECT count(*) AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
    const n = await out();
    expect(await next()).toMatchObject({ key: 'kiosztas', at: 1, href: `/teszteles?game=${gid}` });
    await q(`INSERT INTO qa_suggestions (game_id, access, build_url) VALUES ($1, 'link', 'https://example.com/build')`, [gid]);
    expect(await next()).toMatchObject({ key: 'kiosztas', href: '/teszteles#javasolt' });
    const a = await createAssignment({ gameId: gid, testerId: dani.id } as never, dani as never);
    expect(await next()).toMatchObject({ key: 'fut', href: `/teszteles/${a.id}` });
    await submit(a.id);
    expect(await next()).toMatchObject({ key: 'atnezes', at: 2, href: `/teszteles/${a.id}` });
    await reviewAssignment(a.id, dani as never, 'reviewed', 'rendben');
    expect(await next()).toMatchObject({ key: 'dontes', at: 3, button: 'A döntéshez' });
    expect((await next(false)).button).toBeUndefined();   // Csapattag nem dönt
    await decide(tid, 'kell', 'teszt: mehet tovább', dani.id);
    expect(await next()).toMatchObject({ key: 'asztal', at: 4, button: 'Asztalra' });
    expect((await next(false)).button).toBeUndefined();
    const c = await chooseLead(tid, 'tovabb', dani, { desk: true });
    expect(c.status).toBe('kesz');
    const p = (await q1<{ project_id: string }>(`SELECT project_id FROM mail_threads WHERE id = $1`, [tid]))!.project_id;
    expect(await next()).toMatchObject({ key: 'asztalon', href: `/asztalon/${p}` });
    expect(await out()).toBe(n);
  });
  it('újrateszt a régi feladatra hivatkozik; kritikus hibánál a teszthez visz, a döntés nem nyílik meg', async () => {
    const a = await createAssignment({ gameId: gid, testerId: dani.id } as never, dani as never);
    await submit(a.id, true);
    await reviewAssignment(a.id, dani as never, 'retest_required', 'új build kell');
    expect(await next()).toMatchObject({ key: 'ujrateszt', href: `/teszteles?game=${gid}&retest=${a.id}&tester=${dani.id}` });
    await q(`UPDATE qa_assignments SET status = 'reviewed' WHERE id = $1`, [a.id]);
    expect(await next()).toMatchObject({ key: 'kritikus', href: `/teszteles/${a.id}` });
  });
  it('széleknél sincs téves gomb: elbukott szűrés, játék nélküli levelezés, „Nem kell”, felfüggesztett játék', () => {
    const b = { gate: 'QA' as const, prescreen: 'atment' as const, decision: null, gameId: 'g', assignments: [], suggested: false, project: null, hasDraft: true, admin: true };
    expect(pickStep({ ...b, prescreen: 'nem_ment_at' })).toMatchObject({ key: 'valasz', href: '#valasz' });
    expect(pickStep({ ...b, prescreen: 'nem_ment_at', hasDraft: false }).button).toBeUndefined();
    expect(pickStep({ ...b, gameId: null })).toMatchObject({ key: 'nincs_jatek' });
    expect(pickStep({ ...b, gameId: null }).button).toBeUndefined();
    expect(pickStep({ ...b, decision: 'nem_kell' }).button).toBeUndefined();
    expect(pickStep({ ...b, rejected: true })).toMatchObject({ key: 'kesz' });
    expect(pickStep({ ...b, gate: 'PAUSED' }).key).toBe('szunet');
    expect(pickStep({ ...b, gate: 'NEEDS_DATA', decision: 'tovabbi_adat' }).text).toContain('dönts újra');
  });
});

describe('Ma: „Még rád vár”', () => {
  it('a négy tétel a megnyíló lista számával; fejlesztő-levél csak adminnak; más szerepnek semmi', async () => {
    expect(await waitingItems(dani)).toEqual([]);
    await q(`INSERT INTO dev_outreach (game_id, status, subject, body) VALUES ($1, 'piszkozat', 's', 'b')`, [gid]);
    const cr = (await q1<{ id: string }>(`INSERT INTO creators (name, norm_name) VALUES ('Teszt Creator', 'teszt creator') RETURNING id`))!.id;
    for (const st of ['piszkozat', 'elkuldve']) await q(`INSERT INTO outreach_drafts (creator_id, game_id, goal, brand, channel, subject, body, status) VALUES ($1, $2, 'bemutatkozas', 'arctavia', 'email', 's', 'b', $3)`, [cr, gid, st]);
    await q(`INSERT INTO qa_suggestions (game_id, access, build_url) VALUES ($1, 'link', 'https://example.com/build')`, [gid]);
    const a = await createAssignment({ gameId: gid, testerId: dani.id } as never, dani as never);
    await submit(a.id); await q(`UPDATE qa_suggestions SET status = 'nyitott'`);
    expect((await waitingItems(dani)).map((x) => [x.key, x.n])).toEqual([['fejlesztok', 1], ['creatorok', 1], ['tesztre', 1]]);
    expect((await waitingItems({ id: 'x', role: 'csapattag' })).map((x) => x.key)).toEqual([]);
    expect(await waitingItems({ id: 'x', role: 'olvaso' })).toEqual([]);
    expect((await doneTests(dani)).map((x) => x.id)).toEqual([a.id]);   // a kész teszt külön, névvel (2026-12-27)
    expect(await doneTests({ role: 'olvaso' })).toEqual([]);
  });
});
