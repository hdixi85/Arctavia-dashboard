import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { closePool, pool, q, q1 } from '../src/lib/db';
import { createAssignment, qaInbox, reportProblems, reviewAssignment, setStory, submitReport, type ReportInput } from '../src/lib/qa';
import { gameOfCode, looksLikePromo } from '../src/lib/qa-code-hint';
import { mergedDraft, threadState } from '../src/lib/qa-thread';
import { parseNote } from '../src/lib/qa-thread-parse';
import { qaFor } from '../src/lib/publisher-score';
import { accessReply, draftFromState, formModal, threadIntro } from '../src/lib/slack/messages';
import { doneTests } from '../src/lib/waiting';

/** A tesztelő visszajelzése (2026-12-27): 0 pont, történet, kész teszt láthatósága, rövid Meta-kód; és a tesztkapu újrateszt után. Kitalált nevek. */
type U = { id: string; role: 'admin' | 'csapattag' | 'tesztelo'; tabs: [] };
let admin: U, tester: U, games: { id: string; name: string }[];
const rep = (n: number, x: Partial<ReportInput> = {}): ReportInput => ({ s_gameplay: n, s_visual: n, s_technical: n, s_vr: n, s_unique: n, s_replay: n, s_commercial: n, strengths: '', weaknesses: '', bugs: 'Nem indul el.', suggestions: '',
  overall: 'Nem lehetett játszani vele.', device: 'Quest 3', playtimeMin: 5, build: '1.0', testedOn: '2026-12-01', confirmed: true, critical: false, ...x });
beforeAll(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
  admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, role: 'admin', tabs: [] };
  tester = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id, role: 'tesztelo', tabs: [] };
  games = await q(`INSERT INTO games (name, norm_name) VALUES ('Alfa Teszt', 'alfateszt'), ('Beta Teszt', 'betateszt'), ('Gamma Teszt', 'gammateszt') RETURNING id, name`);
});
afterAll(closePool);

describe('0 pont = játszhatatlan', () => {
  it('a 0 érvényes, a hiányzó pont nem lesz 0', () => {
    expect(reportProblems(rep(0))).toEqual([]);
    expect(reportProblems(rep(11))).toHaveLength(7); expect(reportProblems(rep(-1))).toHaveLength(7); expect(reportProblems(rep(0.5))).toHaveLength(7);
    expect(parseNote('1. 0\n2. 0/10', '2026-12-27').answers).toMatchObject({ s_gameplay: { value: 0 }, s_visual: { value: 0 } });
    expect(parseNote('0, 0, 0, 0, 0, 0, 0', '2026-12-27').answers.s_commercial?.value).toBe(0);
    const st = { s_gameplay: { v: { type: 'x', selected_option: { value: '0' } } }, s_visual: { v: { type: 'x', selected_option: null } } };
    expect(draftFromState(st)).toMatchObject({ s_gameplay: 0 }); expect(draftFromState(st)).not.toHaveProperty('s_visual');
    const m = JSON.stringify(formModal({ assignmentId: 'a', gameName: 'X', build: '', platform: '', today: '2026-12-27' }, { s_gameplay: 0 }));
    expect(m).toContain('"initial_option":{"text":{"type":"plain_text","text":"0 – játszhatatlan"},"value":"0"}'); expect(m).not.toContain('s_story');
  });
  it('beküldve látszik a csapatnak: Ma oldal és a Tesztelés teteje, ponttal és összbenyomással; más nem kapja meg', async () => {
    const a = await createAssignment({ gameId: games[0].id, testerId: tester.id }, admin);
    await submitReport(a.id, tester, rep(0, { critical: true }));
    expect(await doneTests(admin)).toEqual([{ id: a.id, game: games[0].name, tester: 'Teszt Elek', score: 0, critical: true }]);
    expect(await doneTests(tester)).toEqual([]);
    expect((await qaInbox(admin)).find((x) => x.id === a.id)).toMatchObject({ status: 'submitted', score: 0, overall: 'Nem lehetett játszani vele.' });
    await expect(q(`UPDATE qa_reports SET s_gameplay = 5`)).rejects.toThrow(/nem módosítható/);
  });
});

describe('a tesztkapu újrateszt után', () => {
  it('az „Átnézve” jelölt kritikus tesztet a beküldött újrateszt leváltja; addig zárva tart', async () => {
    const old = (await doneTests(admin))[0].id;
    await reviewAssignment(old, admin, 'reviewed', 'Átnézve, újratesztet kérek.');
    const re = await createAssignment({ gameId: games[0].id, testerId: tester.id, retestOf: old }, admin);
    expect(await qaFor(games[0].id)).toEqual({ reports: 1, scoreMedian: 0, critical: 1 });
    await submitReport(re.id, tester, rep(8, { bugs: '' }));
    expect(await qaFor(games[0].id)).toEqual({ reports: 1, scoreMedian: 80, critical: 0 });
    await reviewAssignment(re.id, admin, 'retest_required', 'Még egyszer kell.');
    expect((await qaFor(games[0].id))!.critical).toBe(1);
  });
});

describe('újrateszt a sima űrlapról is', () => {
  it('kritikus, átnézett teszt után az új feladat magától újrateszt, a jó eredmény nyitja a kaput; hibátlan teszt után nem', async () => {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Delta Teszt', 'deltateszt') RETURNING id`))!.id;
    const a = await createAssignment({ gameId: g, testerId: tester.id }, admin);
    await submitReport(a.id, tester, rep(0, { critical: true })); await reviewAssignment(a.id, admin, 'reviewed', 'Átnézve, kritikus hiba.');
    const b = await createAssignment({ gameId: g, testerId: tester.id }, admin);
    expect(await q1(`SELECT retest_of FROM qa_assignments WHERE id = $1`, [b.id])).toEqual({ retest_of: a.id });
    await submitReport(b.id, tester, rep(8, { bugs: '' }));
    expect(await qaFor(g)).toEqual({ reports: 1, scoreMedian: 80, critical: 0 });
    await reviewAssignment(b.id, admin, 'reviewed', '');
    const c = await createAssignment({ gameId: g, testerId: admin.id }, admin);
    expect(await q1(`SELECT retest_of FROM qa_assignments WHERE id = $1`, [c.id])).toEqual({ retest_of: null });
  });
});

describe('történet', () => {
  it('csak bekapcsolva kérjük; külön pont, a tesztpont nem változik tőle; az újrateszt örökli', async () => {
    const a = await createAssignment({ gameId: games[1].id, testerId: tester.id, hasStory: true }, admin);
    await expect(submitReport(a.id, tester, rep(6))).rejects.toThrow(/Történet/);
    await submitReport(a.id, tester, rep(6, { s_story: 10 }));
    expect(await q1(`SELECT s_story FROM qa_reports WHERE assignment_id = $1`, [a.id])).toEqual({ s_story: 10 });
    expect((await qaInbox(admin)).find((x) => x.id === a.id)!.score).toBe(60);
    await expect(q(`UPDATE qa_reports SET s_story = 1 WHERE assignment_id = $1`, [a.id])).rejects.toThrow(/nem módosítható/);
    const re = await createAssignment({ gameId: games[1].id, testerId: tester.id, retestOf: a.id }, admin);
    expect(await q1(`SELECT has_story FROM qa_assignments WHERE id = $1`, [re.id])).toEqual({ has_story: true });
    await setStory(re.id, false, admin);
    await submitReport(re.id, tester, rep(6, { s_story: 9 }));
    expect(await q1(`SELECT s_story FROM qa_reports WHERE assignment_id = $1`, [re.id])).toEqual({ s_story: null });
    await expect(setStory(re.id, true, admin)).rejects.toThrow(/nyitott/);
    await expect(setStory(re.id, true, tester)).rejects.toThrow(/jogosultság/);
  });
  it('Slack: 18. kérdés csak történetes játéknál; a válasz csak ott számít', async () => {
    const d = { assignmentId: 'a', testerSlack: null, testerName: 'T', appUrl: '' };
    expect(JSON.stringify(threadIntro({ ...d, story: true }))).toContain('*18.* Történet'); expect(JSON.stringify(threadIntro(d))).not.toContain('Történet');
    const a = await createAssignment({ gameId: games[2].id, testerId: tester.id }, admin);
    await q(`INSERT INTO qa_thread_notes (assignment_id, slack_user, user_id, is_tester, text, ts) VALUES ($1, 'U1', $2, true, $3, '1.1')`, [a.id, tester.id, '1. 0\n18. 7']);
    let s = await threadState(a.id);
    expect(s.fields.s_gameplay!.value).toBe(0); expect(s.missing).not.toContain('s_gameplay'); expect(s.fields.s_story).toBeUndefined(); expect(s.missing).not.toContain('s_story');
    await setStory(a.id, true, admin);
    s = await threadState(a.id); expect(s.fields.s_story!.value).toBe(7);
    expect((await mergedDraft(a.id)).data).toMatchObject({ s_gameplay: 0, s_story: 7 });
  });
});

describe('rövid Meta-kód', () => {
  it.each([['PITCH-A1B2C3', 'meta_quest', true], ['ABCDE-12345-FGHJ7-KLMN8-PQRS9', 'meta_quest', false], ['ABCD-1234-EFGH-5678', 'meta_quest', false], ['PITCH-A1B2C3', 'steam', false]])('%s (%s) → %s', (k, p, r) => expect(looksLikePromo(k, p)).toBe(r));
  it('melyik játékhoz szól a kód – csak egyértelmű névnél', () => {
    const f = (t: string) => gameOfCode(t, 'PITCH-A1B2C3');
    expect(f('Use the Meta Store promo code *PITCH-A1B2C3* to try Sample Beats, our rhythm game.')).toBe('Sample Beats');
    expect(f('promo code PITCH-A1B2C3 for Sample Beats 2.')).toBe('Sample Beats 2');
    expect(f('promo code PITCH-A1B2C3 to try it out.')).toBeNull(); expect(f('promo code PITCH-A1B2C3 for Meta Quest 3.')).toBeNull(); expect(f('nincs benne')).toBeNull();
  });
  it('a tesztelő privát válaszában ott a teendő és a játék neve, a platform olvasható névvel', () => {
    const b = { gameName: 'X', platform: 'meta_quest', expiresOn: null, expired: false, buildUrl: null, build: '', appUrl: '', assignmentId: 'a' };
    const t = accessReply({ ...b, key: 'PITCH-A1B2C3', forGame: 'Sample Beats' }).text;
    expect(t).toContain('Kulcs (Meta Quest)'); expect(t).toContain('promóciós kód'); expect(t).toContain('*Sample Beats*');
    expect(accessReply({ ...b, key: 'ABCDE-12345-FGHJ7-KLMN8-PQRS9' }).text).not.toContain('promóciós');
  });
});
