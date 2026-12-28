import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { autoBlockNow } from '@/lib/autonomy';
import { ingestCoach, openCoachForChat } from '@/lib/coach';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { humanDecisions } from '@/lib/decisions';
import { pendingForChat } from '@/lib/ingest';
import { nextStepFor } from '@/lib/next-step';
import { RUBRIC_VERSION } from '@/lib/publisher-score';
import { createAssignment, reviewAssignment } from '@/lib/qa';
import { canDecide, decideAfterTest, decisionOf, letterRequest, type QaChoice } from '@/lib/qa-decision';
import { assignSuggestion, scanQaSuggestions } from '@/lib/qa-auto';
import { prepareQaFeedback } from '@/lib/qa-feedback';
import { processThread } from '@/lib/inbox';
import { renewLetter } from '@/lib/qa-decision';
import { approveAndSend, preview } from '@/lib/send';

/** A kész teszt után: négy gomb + levél a fejlesztőnek (Dani 2026-12-28). Kitalált nevek. */
type U = { id: string; role: 'admin' | 'csapattag' | 'tesztelo'; tabs: [] };
let admin: U, mark: U, tester: U, game: string, th: string, seq = 0;
const BUG = 'Az első pályán a labda beleragad a falba, és a játék lefagy.';
const report = async (o: { critical?: boolean; bugs?: string } = {}, who = tester) => {
  const a = await createAssignment({ gameId: game, testerId: who.id }, admin);
  await q(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
    VALUES ($1,$2,$3,1,1,1,1,1,1,1,'','A menü lassú.',$4,'','Így nem játszható.','Quest 3',10,'1.0',current_date,true,$5)`, [a.id, game, who.id, o.bugs ?? BUG, o.critical ?? true]);
  await q(`UPDATE qa_assignments SET status = 'submitted', submitted_at = now() WHERE id = $1`, [a.id]);
  return a.id;
};
const score = (prescreen = 'adat_kell') => q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, rubric_version) VALUES ($1, 'k', '{}', 30, 70, 50, $2, $3, $4)`,
  [th, prescreen, JSON.stringify({ stage: { stage: 2, stageMin: 30, stageMax: 70, available: 97, threshold: 60 } }), RUBRIC_VERSION]);
const mail = async (dir: 'in' | 'out', body: string, at = 'now()') => {
  const id = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at) VALUES ($1, $2, $3, $4, $5, $6, 'Our game', $7, ${at}) RETURNING id`,
    [th, `qd-${++seq}`, dir, dir === 'in' ? 'dev@studio.example' : 'info@arctavia.games', dir === 'in' ? 'Mira' : 'Arctavia', dir === 'in' ? ['info@arctavia.games'] : ['dev@studio.example'], body]))!.id;
  await q(`UPDATE mail_threads SET last_message_id = $2, last_message_at = ${at}, last_inbound_id = CASE WHEN $3 = 'in' THEN $2 ELSE last_inbound_id END WHERE id = $1`, [th, id, dir]);
  return id;
};
const LETTER = 'Hi Mira,\n\nThank you for your patience and for the build. Our team has played the game, and we found the following issues:\n- The ball gets stuck in the wall on the first level, and the game freezes.\n\nCould you please fix this and send us a new build? We will be happy to test it again.\n\nBest regards,\nThe Arctavia Team\narctavia.games';
const claude = async () => { const [r] = await openCoachForChat(); return ingestCoach({ items: [{ requestId: r.requestId, answer: 'Megírtam.', drafts: [{ threadId: th, expectVersion: (r as { thread?: { draft: { version: number } | null } }).thread?.draft?.version ?? null, body: LETTER, lang: 'en', summary: 'Hibák + javított build kérése.' }] }] } as never, 'k'); };

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id, role: 'tesztelo', tabs: [] };
  game = await createGame({ name: 'Labda Zóna', origin: 'kezi' } as never);
  th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id, state, is_pitch) VALUES ('demo', 'qd-th', 'Our game', $1, 'megvalaszolva', true) RETURNING id`, [game]))!.id;
  await mail('in', 'Hi, here is our Quest build. Have you had a chance to try it?', `now() - interval '3 days'`);
  await mail('out', 'Hi Mira, we are still reviewing the game.', `now() - interval '2 days'`);
});
afterAll(closePool);

describe('Javítást kérünk (megválaszolt levelezés, „adat kell” pont – itt eddig nem készült levél)', () => {
  it('a Claude a tesztelő szövegével kapja a kérést; a levél ránk vár, magától nem megy ki; nincs második levél', async () => {
    const id = await report(); await score();
    await q(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, source) SELECT id, last_message_id, 'en', 'Emlékeztető', 'Re', 'Just a reminder', '{dev@studio.example}', 'utankovetes' FROM mail_threads WHERE id = $1`, [th]);
    expect(await canDecide(id)).toBe(true);
    expect(await decideAfterTest(id, 'javitas', 'A menüt ne említsd.', admin)).toMatchObject({ letter: true });
    expect((await q1(`SELECT status, review_note FROM qa_assignments WHERE id = $1`, [id]))).toEqual({ status: 'retest_required', review_note: 'A menüt ne említsd.' });
    expect(await q(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [th])).toHaveLength(0);
    const [r] = await openCoachForChat();
    expect(r.instruction).toContain(BUG); expect(r.instruction).toContain('NEM elutasítás'); expect(r.instruction).toContain('A menüt ne említsd.'); expect(r.instruction).not.toContain('Teszt Elek');
    // a rendes levélfeldolgozás nem ír mellé másikat, az önműködő visszajelzés sem készül
    expect((await pendingForChat()).threads.map((t) => t.providerThreadId)).not.toContain('qd-th');
    await q(`UPDATE publisher_scores SET created_at = now() + interval '1 minute', prescreen = 'nem_ment_at'`);
    expect((await prepareQaFeedback()).prepared).toBe(0);
    expect((await decisionOf(id))!.letter).toBe('keszul');
    expect((await claude()).results[0]).toMatchObject({ ok: true });
    expect((await decisionOf(id))!.letter).toBe('kesz');
    const d = (await q1<{ id: string; body: string; to_addrs: string[] }>(`SELECT id, body, to_addrs FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [th]))!;
    expect(d.to_addrs).toEqual(['dev@studio.example']); expect(d.body).toContain('gets stuck');
    await q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = false`); await q(`UPDATE drafts SET auto_category = 'qa_visszajelzes', updated_at = now() - interval '1 day'`);
    expect(await autoBlockNow(d.id)).toContain('kezi');
    expect((await humanDecisions()).has(th)).toBe(true);
    expect((await pendingForChat()).threads.map((t) => t.providerThreadId)).not.toContain('qd-th');
    expect(await q(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Kész a levél a fejlesztőnek'`, [admin.id])).toHaveLength(1);
    await q(`UPDATE drafts SET status = 'elkuldve' WHERE id = $1`, [d.id]); await mail('out', LETTER, `now() + interval '1 second'`);
    expect((await decisionOf(id))!.letter).toBe('elkuldve');
  });
  it('javított build a levélben → tesztelésre javasolt, a kiosztás újrateszt; addig „javított buildre várunk”', async () => {
    const id = await report(); await score();
    await decideAfterTest(id, 'javitas', '', admin);
    const step = () => nextStepFor(th, { prescreen: 'adat_kell' } as never, 'QA', null, true);
    expect((await step()).text).toContain('Javított buildet kértünk');
    await q(`UPDATE qa_decisions SET created_at = now() - interval '1 hour'`); await q(`UPDATE qa_assignments SET created_at = now() - interval '2 hours'`);
    await mail('in', 'Hi, the freeze is fixed. Here is the new Quest build: https://sidequestvr.com/app/12345');
    expect((await pendingForChat()).threads.map((t) => t.providerThreadId)).toContain('qd-th');   // új levél: a rendes feldolgozás is megkapja
    expect((await step()).text).toContain('oszd ki az új tesztet');
    expect(await scanQaSuggestions()).toBe(1);
    const s = (await q1<{ id: string }>(`SELECT id FROM qa_suggestions`))!;
    const n = await assignSuggestion(s.id, tester.id, admin);
    expect(await q1(`SELECT retest_of FROM qa_assignments WHERE id = $1`, [n.id])).toEqual({ retest_of: id });
  });
});

describe('a többi választás', () => {
  it('Nem folytatjuk: „Nem kell” döntés + levél; csak admin; a játék többi beküldött tesztje is lezárul', async () => {
    const two = { ...tester, id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t2@example.com', 'Próba Panna', 'x', 'tesztelo') RETURNING id`))!.id };
    const a = await report(), b = await report({ bugs: 'A hang recseg.' }, two); await score();
    await expect(decideAfterTest(a, 'nem_folytatjuk', '', mark)).rejects.toThrow(/Admin/);
    expect(await q(`SELECT 1 FROM coach_requests`)).toHaveLength(0);
    await decideAfterTest(a, 'nem_folytatjuk', '', admin);
    expect(await q1(`SELECT decision FROM publisher_decisions WHERE thread_id = $1`, [th])).toEqual({ decision: 'nem_kell' });
    expect(await q(`SELECT 1 FROM qa_assignments WHERE status = 'reviewed'`)).toHaveLength(2);
    const [r] = await openCoachForChat(); expect(r.instruction).toContain(BUG); expect(r.instruction).toContain('A hang recseg.'); expect(r.instruction).toContain('új buildet ne kérj');
    expect(await canDecide(b)).toBe(false);
  });
  it('Folytatjuk: kritikus hibánál nem; hiba nélkül igen', async () => {
    const id = await report();
    await expect(decideAfterTest(id, 'folytatjuk', '', admin)).rejects.toThrow(/Kritikus/);
    expect(await decisionOf(id)).toBeNull();
    await q(`UPDATE qa_assignments SET status = 'cancelled' WHERE id = $1`, [id]);
    const ok = await report({ critical: false });
    expect(await decideAfterTest(ok, 'folytatjuk', '', mark)).toMatchObject({ letter: true });
  });
  it('Újrateszt: levél nélkül; kétszer nem dönthető; tesztelő nem dönthet', async () => {
    const id = await report();
    await expect(decideAfterTest(id, 'ujrateszt', '', tester)).rejects.toThrow(/jogosultság/);
    expect(await decideAfterTest(id, 'ujrateszt', '', admin)).toMatchObject({ letter: false });
    expect(await q(`SELECT 1 FROM coach_requests`)).toHaveLength(0);
    expect(await q1(`SELECT state FROM mail_threads WHERE id = $1`, [th])).toEqual({ state: 'megvalaszolva' });
    await expect(decideAfterTest(id, 'javitas', '', admin)).rejects.toThrow(/már döntöttél/);
  });
  it('korábban „Átnézve” jelölt teszt után is kérhető levél, de ha azóta már írtunk, nem ajánljuk fel', async () => {
    const id = await report();
    await reviewAssignment(id, admin, 'reviewed', 'Átnéztem, kritikus hiba.');
    expect(await canDecide(id)).toBe(true);
    await mail('out', 'Hi Mira, we found some issues.', `now() + interval '1 second'`);
    expect(await canDecide(id)).toBe(false);
  });
  it('nincs levelezés a fejlesztővel → a döntés rögzül, levél nem készül', async () => {
    await q(`UPDATE mail_threads SET game_id = NULL`);
    expect(await decideAfterTest(await report(), 'javitas', '', admin)).toMatchObject({ letter: false });
  });
  it.each(['javitas', 'nem_folytatjuk', 'folytatjuk'] as const)('%s: pontszám, név, ár tiltva a kérésben; hosszú szöveg levágva; kulcs kitakarva', (c: Exclude<QaChoice, 'ujrateszt'>) => {
    const t = letterRequest(c, [{ critical: false, bugs: 'x'.repeat(9000) + '', weaknesses: 'Steam key: ABCDE-12345-FGHJ7', strengths: '', suggestions: '', overall: '' }]);
    expect(t.length).toBeLessThan(8000); expect(t).toContain('ne találj ki'); expect(t).toContain('a tesztelő nevét'); expect(t).not.toContain('ABCDE-12345');
  });
});

describe('A levél ki is küldhető (Dani 2026-12-28: „azt irja azota mar kaptunk tole levelet pedig nem”)', () => {
  const draft = async () => (await q1<{ id: string; version: number; status: string }>(`SELECT id, version, status FROM drafts WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [th]))!;
  const send = async () => { const d = await draft(), pv = (await preview(d.id))!; return approveAndSend({ userId: admin.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: `testkey-qd-${Date.now()}-${++seq}`, mode: 'egyedi' } as never); };
  const old = () => q(`UPDATE mail_messages SET created_at = sent_at WHERE thread_id = $1`, [th]);   // a két levél napok óta bent van
  const ready = async () => { await old(); await q(`UPDATE mail_threads SET participants = '{dev@studio.example}' WHERE id = $1`, [th]); const id = await report(); await decideAfterTest(id, 'javitas', '', admin); await claude(); return id; };

  it('a szál vége a mi régebbi levelünk: a teszt után írt levél nem „elavult”, és tényleg kimegy', async () => {
    await ready();
    expect((await preview((await draft()).id))!.individualReasons).not.toContain('frissult_szal');
    expect(await processThread(th)).toMatchObject({ invalidated: 0 });   // egy újabb szinkron sem dobja el
    expect((await draft()).status).toBe('aktiv');
    const r = await send(); expect(r, JSON.stringify(r)).toMatchObject({ ok: true, status: 'elkuldve' });
  });
  it('ha közben valaki a Gmailből válaszolt, elavult: nem megy ki kétszer', async () => {
    await ready();
    await mail('out', 'Hi Mira, we already answered from Gmail.', `now() + interval '1 second'`);
    await q(`UPDATE mail_messages SET created_at = now() + interval '1 second' WHERE body_text LIKE '%from Gmail%'`);
    expect((await preview((await draft()).id))!.individualReasons).toContain('frissult_szal');
    expect(await send()).toMatchObject({ ok: false });
    await processThread(th);
    expect((await draft()).status).toBe('elavult');
  });
  it('ha tényleg új levél jött: az új levéllel együtt íratjuk újra, a teszt eredménye benne marad, és utána küldhető', async () => {
    const id = await ready();
    const inId = await mail('in', 'Hi, by the way we uploaded a new build yesterday.', `now() + interval '1 second'`);
    await q(`UPDATE mail_messages SET created_at = now() + interval '1 second' WHERE id = $1`, [inId]);
    await processThread(th);
    expect(await renewLetter(th)).toBe(true);
    expect(await renewLetter(th)).toBe(false);                             // egy új levélre egyszer
    expect((await pendingForChat()).threads.map((t) => t.providerThreadId)).not.toContain('qd-th');
    const [r] = await openCoachForChat();
    expect(r.instruction).toContain('új levél jött'); expect(r.instruction).toContain(BUG); expect(r.instruction).toContain('ne kérd újra');
    expect((await decisionOf(id))!.letter).toBe('keszul');
    expect((await claude()).results[0]).toMatchObject({ ok: true });
    expect(await q1(`SELECT reply_to_message_id AS r FROM drafts WHERE id = $1`, [(await draft()).id])).toEqual({ r: inId });
    expect((await preview((await draft()).id))!.individualReasons).not.toContain('frissult_szal');
  });
  it('elavult tervezet átíratása a gombbal: a friss levélre válaszol, és küldhető', async () => {
    await ready();
    const inId = await mail('in', 'One more question about the schedule.', `now() + interval '1 second'`);
    expect((await preview((await draft()).id))!.individualReasons).toContain('frissult_szal');
    await (await import('@/lib/coach')).requestCoach(th, 'Írd át úgy, hogy az új levelet is figyelembe vegye.', admin);
    expect((await claude()).results[0]).toMatchObject({ ok: true });
    expect(await q1(`SELECT reply_to_message_id AS r FROM drafts WHERE id = $1`, [(await draft()).id])).toEqual({ r: inId });
    expect((await preview((await draft()).id))!.individualReasons).not.toContain('frissult_szal');
  });
});
