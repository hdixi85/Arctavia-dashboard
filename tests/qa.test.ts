import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, mergeGames } from '@/lib/games';
import { apiDenied, areasOf, homeOf, pageArea, type Role } from '@/lib/permissions';
import {
  addKeys, addWorkdays, approveKeyRelease, attachKey, cancelAssignment, createAssignment, gameQa, listKeys, median, qaInbox, qaScore, reportProblems,
  revealKey, reviewAssignment, runQaReminders, stageWarning, submitReport, type ReportInput,
} from '@/lib/qa';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 8. QA & Playtesting – D1 (Slack nélkül). */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A, tester2: A;
const KEY = 'ABCDE-FGHIJ-KLMNO';

async function mkUser(email: string, name: string, role: Role): Promise<A> {
  const id = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, 'x', $3) RETURNING id`, [email, name, role]))!.id;
  return { id, role, tabs: [] };
}
const report = (over: Partial<ReportInput> = {}): ReportInput => ({
  s_gameplay: 7, s_visual: 6, s_technical: 8, s_vr: 7, s_unique: 5, s_replay: 6, s_commercial: 7,
  strengths: 'Jó mozgás.', weaknesses: 'Rövid.', bugs: '', suggestions: 'Több pálya.', overall: 'Ígéretes.',
  device: 'Quest 3', playtimeMin: 45, build: '0.9.1', testedOn: '2026-12-01', confirmed: true, critical: false, ...over,
});

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = await mkUser('teszt1@example.com', 'Teszt Elek', 'tesztelo');
  tester2 = await mkUser('teszt2@example.com', 'Próba Panna', 'tesztelo');
});
afterAll(closePool);

describe('Tesztelő szerep – jogosultság', () => {
  it('csak a Tesztelés fület látja; levél, játék, pénzügy, beállítás API tiltott', () => {
    expect(areasOf(tester)).toEqual(['teszteles']);
    expect(homeOf(tester)).toBe('/teszteles');
    expect(pageArea('/teszteles/abc')).toBe('teszteles');
    expect(apiDenied(tester, 'GET', '/api/qa')).toBeNull();
    expect(apiDenied(tester, 'POST', '/api/qa/x')).toBeNull();
    for (const p of ['/api/threads', '/api/games/x', '/api/projects', '/api/own-data', '/api/settings/x', '/api/creators']) expect(apiDenied(tester, 'GET', p)).not.toBeNull();
    expect(apiDenied({ role: 'kozremukodo' }, 'GET', '/api/qa')).not.toBeNull();
    expect(apiDenied({ role: 'olvaso', tabs: ['jatekok'] }, 'GET', '/api/qa')).not.toBeNull();
    expect(areasOf(mark)).toContain('teszteles');
  });
});

describe('kiosztás, kulcstár, jóváhagyás gombbal', () => {
  it('a kulcs titkosítva; csak jóváhagyás után és csak a kijelölt tesztelő látja; naplóba, értesítésbe nem kerül', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await createAssignment({ gameId: g, testerId: tester.id, build: '0.9.1' }, mark);
    expect(a.dueOn > '2000-01-01').toBe(true);
    await expect(createAssignment({ gameId: g, testerId: tester.id }, mark)).rejects.toThrow(/már van nyitott/);
    await expect(createAssignment({ gameId: g, testerId: tester.id }, tester)).rejects.toThrow(/Admin vagy Csapattag/);

    // kulcstár: Admin és Csapattag (Dani döntése, 2026-12-11); tesztelő nem
    await expect(addKeys({ gameId: g, platform: 'steam', keys: KEY }, tester)).rejects.toThrow(/Admin vagy Csapattag/);
    expect(await addKeys({ gameId: g, platform: 'steam', keys: `${KEY}\n${KEY}\nZZZZZ-YYYYY-XXXXX\n` }, mark)).toEqual({ added: 2, duplicates: 1 });
    expect(await addKeys({ gameId: g, platform: 'steam', keys: KEY }, admin)).toEqual({ added: 0, duplicates: 1 });
    await expect(listKeys(tester, g)).rejects.toThrow(/Admin vagy Csapattag/);
    expect(JSON.stringify(await listKeys(mark, g))).not.toContain(KEY);   // Márk is csak az utolsó 4 karaktert látja
    const keys = await listKeys(admin, g);
    expect(keys.map((k) => k.hint).sort()).toEqual(['••••LMNO', '••••XXXX']);
    expect(JSON.stringify(keys)).not.toContain(KEY);
    const raw = await q1<{ key_box: string }>(`SELECT key_box FROM game_keys WHERE key_hint = 'LMNO'`);
    expect(raw!.key_box).not.toContain(KEY);   // titkosítva

    const keyId = keys.find((k) => k.hint.endsWith('LMNO'))!.id;
    await expect(attachKey(a.id, keyId, tester)).rejects.toThrow(/Admin vagy Csapattag/);
    await attachKey(a.id, keyId, mark);
    await expect(revealKey(a.id, tester)).rejects.toThrow(/még nem hagyták jóvá/);
    await expect(approveKeyRelease(a.id, mark)).rejects.toThrow(/csak Admin/);
    expect(await approveKeyRelease(a.id, admin)).toEqual({ approved: true, slack: false });
    expect(await approveKeyRelease(a.id, admin)).toEqual({ approved: false, slack: false });   // ismételt kattintás: nincs második kiadás

    await expect(revealKey(a.id, tester2)).rejects.toThrow(/Nincs ilyen feladatod/);
    await expect(revealKey(a.id, admin)).rejects.toThrow(/Nincs ilyen feladatod/);
    const r = await revealKey(a.id, tester);
    expect(r.key).toBe(KEY);
    expect((await q1<{ status: string }>(`SELECT status FROM qa_assignments WHERE id = $1`, [a.id]))!.status).toBe('in_progress');

    const logs = JSON.stringify(await q(`SELECT * FROM audit_log`));
    const notes = JSON.stringify(await q(`SELECT * FROM notifications`));
    expect(logs).not.toContain(KEY);
    expect(notes).not.toContain(KEY);
    expect(notes).toContain('A tesztkulcsod elérhető');

    // visszavont kulcs nem látható többé; beküldés után sem
    await q(`UPDATE game_keys SET status = 'visszavonva' WHERE id = $1`, [keyId]);
    await expect(revealKey(a.id, tester)).rejects.toThrow(/visszavonták/);
  });

  it('visszavont feladat: a meg nem nézett kulcs újra szabad', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await createAssignment({ gameId: g, testerId: tester.id }, admin);
    await addKeys({ gameId: g, platform: 'meta_quest', keys: 'QUEST-KEY-1' }, admin);
    const k = (await listKeys(admin, g))[0];
    await attachKey(a.id, k.id, admin);
    await approveKeyRelease(a.id, admin);
    await cancelAssignment(a.id, mark);
    expect((await listKeys(admin, g))[0].status).toBe('szabad');
  });

  it('alap határidő: 3 munkanap (hétvége kimarad)', () => {
    expect(addWorkdays('2026-12-11', 3)).toBe('2026-12-16');   // péntek → szerda
    expect(addWorkdays('2026-12-08', 3)).toBe('2026-12-11');   // kedd → péntek
  });
});

describe('értékelő űrlap', () => {
  it('7 kötelező egész pont 0–10 (0 = játszhatatlan, 2026-12-27), megerősítés; beküldés után nem módosítható, nem törölhető', async () => {
    expect(reportProblems(report({ s_vr: 0 }))).toHaveLength(0);
    expect(reportProblems(report({ s_vr: -1 }))).toHaveLength(1);
    expect(reportProblems(report({ s_vr: 11 }))).toHaveLength(1);
    expect(reportProblems(report({ s_vr: 6.5 }))).toHaveLength(1);
    expect(reportProblems(report({ confirmed: false })).join()).toMatch(/ténylegesen játszottál/);
    expect(reportProblems(report({ critical: true, bugs: '' })).join()).toMatch(/Kritikus/);
    expect(reportProblems(report({ testedOn: '2999-01-01' })).join()).toMatch(/jövőbeli/);
    expect(reportProblems(report())).toEqual([]);

    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await createAssignment({ gameId: g, testerId: tester.id }, admin);
    await expect(submitReport(a.id, tester2, report())).rejects.toThrow(/Nincs ilyen feladatod/);
    await expect(submitReport(a.id, tester, report({ s_gameplay: -1 }))).rejects.toThrow(/Játékmenet/);
    await submitReport(a.id, tester, report());
    await expect(submitReport(a.id, tester, report())).rejects.toThrow(/már beküldted/);
    await expect(q(`UPDATE qa_reports SET s_gameplay = 10`)).rejects.toThrow(/nem módosítható/);
    await expect(q(`DELETE FROM qa_reports`)).rejects.toThrow(/nem törölhető/);
    const inbox = await qaInbox(mark);
    expect(inbox[0].status).toBe('submitted');
    expect(inbox[0].score).toBe(qaScore(report()));
    expect(inbox[0].key_hint).toBeNull();
  });

  it('kritikus hiba: átengedés csak indoklással, újrateszthez megjegyzés kell', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await createAssignment({ gameId: g, testerId: tester.id }, admin);
    await submitReport(a.id, tester, report({ critical: true, bugs: 'A 2. pályán kifagy.' }));
    expect(JSON.stringify(await q(`SELECT title FROM notifications`))).toContain('Kritikus hiba');
    await expect(reviewAssignment(a.id, tester, 'reviewed', 'ok')).rejects.toThrow(/Admin vagy Csapattag/);
    await expect(reviewAssignment(a.id, mark, 'reviewed', '')).rejects.toThrow(/indoklást/);
    await expect(reviewAssignment(a.id, mark, 'retest_required', '')).rejects.toThrow(/újratesztelni/);
    await reviewAssignment(a.id, mark, 'retest_required', 'Javított build után újra.');
    const re = await createAssignment({ gameId: g, testerId: tester.id, retestOf: a.id }, mark);
    expect(re.id).toBeTruthy();
  });
});

describe('több tesztelő, összegzés, figyelmeztetés', () => {
  it('külön vélemények, dimenziónkénti medián, eltérés-jelzés; teszt nélküli döntési szakasz csak figyelmeztet', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi', stage: 'szerzodeses_targyalas' });
    expect((await gameQa(g, 'szerzodeses_targyalas')).warning).toMatch(/nincs emberi játékteszt/);
    expect(await stageWarning(g, 'szerzodeses_targyalas')).toMatch(/nincs emberi játékteszt/);
    expect(await stageWarning(g, 'infora_varunk')).toBeNull();
    const a1 = await createAssignment({ gameId: g, testerId: tester.id }, admin);
    const a2 = await createAssignment({ gameId: g, testerId: tester2.id }, admin);
    await submitReport(a1.id, tester, report({ s_vr: 9 }));
    await submitReport(a2.id, tester2, report({ s_vr: 3 }));
    const qa = await gameQa(g, 'szerzodeses_targyalas');
    expect(qa.warning).toBeNull();
    expect(qa.reports).toHaveLength(2);
    const vr = qa.dims.find((d) => d.key === 's_vr')!;
    expect(vr).toMatchObject({ median: 6, mean: 6, min: 3, max: 9, divergent: true });
    expect(qa.dims.find((d) => d.key === 's_gameplay')!.divergent).toBe(false);
    expect(median([1, 2, 3])).toBe(2);
    expect(await stageWarning(g, 'szerzodeses_targyalas')).toBeNull();
  });

  it('összevonásnál a tesztek és kulcsok átkerülnek, az értékelés változatlan', async () => {
    const keep = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const drop = await createGame({ name: 'Frost Arena VR', origin: 'kezi' });
    const a = await createAssignment({ gameId: drop, testerId: tester.id }, admin);
    await submitReport(a.id, tester, report());
    await createAssignment({ gameId: keep, testerId: tester2.id }, admin);
    await createAssignment({ gameId: drop, testerId: tester2.id }, admin);   // ütköző nyitott feladat
    await addKeys({ gameId: drop, platform: 'steam', keys: KEY }, admin);
    await mergeGames(keep, drop, admin.id);
    expect((await gameQa(keep, 'uj_megkereses')).reports).toHaveLength(1);
    expect((await listKeys(admin, keep))).toHaveLength(1);
    expect((await q(`SELECT status FROM qa_assignments WHERE game_id = $1 AND tester_id = $2 ORDER BY created_at`, [keep, tester2.id])).map((r) => r.status)).toEqual(['assigned', 'cancelled']);
  });
});

describe('emlékeztető és eszkaláció', () => {
  it('határidő előtt a tesztelőnek (naponta egyszer), lejártnál a kiosztónak és az adminnak is; éjjel nem', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await createAssignment({ gameId: g, testerId: tester.id }, mark);
    await q(`UPDATE qa_assignments SET due_on = '2026-12-11' WHERE id = $1`, [a.id]);
    expect(await runQaReminders(new Date('2026-12-10T23:30:00Z'))).toEqual({ reminded: 0, overdue: 0 });   // 00:30 Budapest
    expect(await runQaReminders(new Date('2026-12-10T09:00:00Z'))).toEqual({ reminded: 1, overdue: 0 });
    expect(await runQaReminders(new Date('2026-12-10T10:00:00Z'))).toEqual({ reminded: 0, overdue: 0 });
    expect(await runQaReminders(new Date('2026-12-14T09:00:00Z'))).toEqual({ reminded: 0, overdue: 1 });
    expect(await runQaReminders(new Date('2026-12-15T09:00:00Z'))).toEqual({ reminded: 0, overdue: 0 });
    const who = await q<{ user_id: string }>(`SELECT DISTINCT user_id FROM notifications WHERE title = 'Lejárt tesztfeladat'`);
    expect(who.map((w) => w.user_id).sort()).toEqual([admin.id, mark.id, tester.id].sort());
  });
});
