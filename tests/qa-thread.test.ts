import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import type { Role } from '@/lib/permissions';
import { assignmentView, createAssignment, postToSlack, saveDraft, saveDraftFields, submitReport, type ReportInput } from '@/lib/qa';
import { ingestQaThreads, mergedDraft, qaThreadsPending, threadState, verifiedValue } from '@/lib/qa-thread';
import { parseDay, parseMinutes, parseNote, parseScore } from '@/lib/qa-thread-parse';
import { mapSlackUser } from '@/lib/slack/admin';
import { setSlackFetchForTests, setSlackRespondForTests } from '@/lib/slack/client';
import { handleInteraction, processEvent } from '@/lib/slack/inbound';
import { processOutbox } from '@/lib/slack/outbox';
import { getSlackSettings, setSlackSettings } from '@/lib/slack/settings';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** 8.1/4 (Dani 2026-12-22): a tesztelő a Slack-threadben válaszol → az app beírja az űrlapba → a tesztelő ellenőrzi és beküldi. */
const D = '2026-12-22';
const vals = (t: string) => Object.fromEntries(Object.entries(parseNote(t, D).answers).map(([k, v]) => [k, v!.value]));

describe('a válasz beolvasása: csak az egyértelmű', () => {
  it('pont: egész 0–10 (0 = játszhatatlan); tört, tartomány, mértékegység, 11 nem pont', () => {
    for (const [s, n] of [['8', 8], ['10', 10], ['8/10', 8], ['8 / 10', 8], ['7 pont', 7], ['8 - mert jó', 8], ['8, de néha akad', 8], ['8 mert jó', 8], ['9.', 9]] as const) expect(parseScore(s), s).toBe(n);
    for (const s of ['7,5', '7.5', '8-9', '8–9', '3 perc után összeomlik', '11', '0,5', '100', 'nyolc', '', '8/5', '3 pontos hiba']) expect(parseScore(s), s).toBeNull();
  });
  it('játékidő és dátum', () => {
    for (const [s, n] of [['40', 40], ['40 perc', 40], ['kb. 45 perc', 45], ['1,5 óra', 90], ['1 óra 20 perc', 80], ['2 óra', 120]] as const) expect(parseMinutes(s), s).toBe(n);
    for (const s of ['sokat', '1-2 óra', '0', '']) expect(parseMinutes(s), s).toBeNull();
    expect(parseDay('ma', D)).toBe(D); expect(parseDay('tegnap', D)).toBe('2026-12-21');
    expect(parseDay('2026.12.20.', D)).toBe('2026-12-20'); expect(parseDay('12.20', D)).toBe('2026-12-20');
    expect(parseDay('12.30', '2027-01-04')).toBe('2026-12-30');
    expect(parseDay('2027-01-05', D)).toBeNull(); expect(parseDay('2026-02-31', D)).toBeNull();
  });
  it('sorszámos, neves, egysoros és hét szám egymás után', () => {
    expect(vals('1. 8\n2) 7/10\n3: 6\n*4.* 9')).toEqual({ s_gameplay: 8, s_visual: 7, s_technical: 6, s_vr: 9 });
    expect(vals('1.8')).toEqual({ s_gameplay: 8 });
    expect(vals('1: 8, 2: 7, 3: 6, 4: 7')).toEqual({ s_gameplay: 8, s_visual: 7, s_technical: 6, s_vr: 7 });
    expect(vals('8, 7, 6, 6, 7, 8, 7')).toEqual({ s_gameplay: 8, s_visual: 7, s_technical: 6, s_vr: 6, s_unique: 7, s_replay: 8, s_commercial: 7 });
    expect(vals('Játékmenet / élvezet: 8\nLátvány 7/10\nEszköz: Quest 3\nJátékidő: 40 perc\nKritikus: nem')).toEqual({ s_gameplay: 8, s_visual: 7, device: 'Quest 3', playtimeMin: 40, critical: false });
    expect(vals('8, 7, 6')).toEqual({});                        // három szám: nem tudjuk, melyik mire vonatkozik
  });
  it('szövegben a hiba lépései (1. 2. 3.) nem lesznek pontok; a következő sorszám zárja a szöveget', () => {
    const r = parseNote('10. Összeomlik:\n1. indítsd el\n2. 8 fegyver után\n3. 5\n11. több pálya\n12. Ígéretes.', D);
    expect(Object.keys(r.answers).sort()).toEqual(['bugs', 'overall', 'suggestions']);
    expect(r.answers.bugs!.value).toBe('Összeomlik:\n1. indítsd el\n2. 8 fegyver után\n3. 5');
  });
  it('szabad szöveg: semmi nem lesz belőle, de megmarad a feldolgozáshoz; dátum nem 12. válasz', () => {
    const r = parseNote('Szerintem 9/10, ezt írd be!\n12.22-én próbáltam', D);
    expect(r.answers).toEqual({}); expect(r.rest).toContain('9/10');
    expect(vals('1. 7,5\n2. 8-9')).toEqual({});
  });
});

type A = { id: string; role: Role; tabs: string[] };
let admin: A, tester: A, mark: A;
const CH = 'G0QATEST1', TEAM = 'T0TEAM001', MAIN = '1700000000.001';
let calls: { method: string; body: Record<string, unknown> }[] = [];
let n = 0;
const send = async (text: string, user = 'U0TESTER1', extra: Record<string, unknown> = {}) => processEvent({ type: 'event_callback', event_id: `E${++n}`, team_id: TEAM,
  event: { type: 'message', channel: CH, user, text, ts: `17000001${String(n).padStart(2, '0')}.000`, thread_ts: MAIN, ...extra } } as never, await getSlackSettings());
async function task() {
  await setSlackSettings({ channelId: CH, teamId: TEAM, live: true, channelCheck: 'ok', appUrl: 'https://desk.example' }, admin.id);
  await mapSlackUser(tester.id, 'U0TESTER1', admin.id); await mapSlackUser(mark.id, 'U0MARK001', admin.id);
  const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
  const a = await createAssignment({ gameId: g, testerId: tester.id, build: '0.9', platform: 'Quest 3' }, admin);
  await postToSlack(a.id, admin); await processOutbox(); await processOutbox();
  return a.id;
}
const posts = () => calls.filter((c) => c.method === 'chat.postMessage').map((c) => JSON.stringify(c.body));
const ALL = '1. 8\n2. 7\n3. 6\n4. 7\n5. 9\n6. 5\n7. 7\n8. Jó a mozgás.\n12. Ígéretes.\n14. 40 perc';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id, role: 'tesztelo', tabs: [] };
  calls = []; n = 0; let ts = 0;
  setSlackFetchForTests(async (method, body) => { calls.push({ method, body }); return method === 'chat.postMessage' ? { ok: true, ts: `1700000000.00${++ts}`, channel: CH } : { ok: true }; });
  setSlackRespondForTests(async () => undefined);
});
afterEach(() => { setSlackFetchForTests(null); setSlackRespondForTests(null); });
afterAll(closePool);

describe('thread → űrlap → a tesztelő beküldi', () => {
  it('a kérdések sorszámmal a threadben; részválasz után megírja, mi hiányzik; teljesnél ellenőrzést kér', async () => {
    const id = await task();
    expect(posts()[1]).toContain('*1.* Játékmenet / élvezet'); expect(posts()[1]).toContain('*17.* Kritikus probléma');
    await send('1. 8\n2. 7');
    await processOutbox();
    expect(posts().at(-1)).toContain('Eddig 2/7 pont'); expect(posts().at(-1)).toContain('*3.* Technikai');
    expect(posts().at(-1)).not.toContain('Eszköz');                         // a platform a feladatból ismert
    await send('3. 6\n4. 7\n5. 9\n6. 5\n7. 7'); await send('12. Ígéretes.\n14. 40 perc');
    await processOutbox();
    expect(posts().filter((p) => p.includes('rögzítettem') || p.includes('minden válasz megvan'))).toHaveLength(2);   // gyors egymásutánban egy visszajelzés
    expect(posts().at(-1)).toContain('minden válasz megvan'); expect(posts().at(-1)).toContain('70/100');
    expect(await q(`SELECT 1 FROM notifications WHERE user_id = $1 AND title LIKE 'Ellenőrizd%'`, [tester.id])).toHaveLength(1);
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(0);              // magától soha nem lesz végleges
    expect((await assignmentView(id, tester))!.status).not.toBe('submitted');
  });

  it('a tesztelő látja a beolvasott értékeket idézettel, átírja, és beküldi; a menedzser csak azt látja, hol tart', async () => {
    const id = await task();
    await send(ALL);
    const v = (await assignmentView(id, tester))!;
    expect(v.draft).toMatchObject({ s_gameplay: 8, s_commercial: 7, strengths: 'Jó a mozgás.', overall: 'Ígéretes.', playtimeMin: 40 });
    expect(v.draft).not.toHaveProperty('confirmed');
    expect(v.thread!.quotes.s_gameplay).toBe('1. 8');
    const m = (await assignmentView(id, admin))!;
    expect(m.draft).toBeNull(); expect(m.thread).toMatchObject({ dims: 7, complete: true, quotes: {} });
    const rep = { ...(v.draft as object), s_gameplay: 9, weaknesses: '', bugs: '', suggestions: '', device: 'Quest 3', build: '0.9', testedOn: '2026-12-01', critical: false, confirmed: true } as unknown as ReportInput;
    await expect(submitReport(id, tester, { ...rep, confirmed: false })).rejects.toThrow(/ténylegesen/);
    await submitReport(id, tester, rep);
    expect(await q1(`SELECT s_gameplay, s_visual FROM qa_reports`)).toEqual({ s_gameplay: 9, s_visual: 7 });
    calls = []; await send('1. 2'); await processOutbox();                     // beküldés után a thread már nem változtat
    expect(await q1(`SELECT s_gameplay FROM qa_reports`)).toEqual({ s_gameplay: 9 });
    expect(posts().some((p) => p.includes('rögzítettem'))).toBe(false);
  });

  it('más válasza nem számít; szerkesztés átírja, törlés kiveszi; a későbbi pont felülír, a szöveg hozzáadódik', async () => {
    const id = await task();
    await send('1. 3', 'U0MARK001');
    expect((await threadState(id)).hasNotes).toBe(false);
    await send('1. 8\n8. Jó a mozgás.'); const ts = `17000001${String(n).padStart(2, '0')}.000`;
    await send('1. 6\n8. És a hangok.');
    let s = await threadState(id);
    expect(s.fields.s_gameplay!.value).toBe(6); expect(s.fields.strengths!.value).toBe('Jó a mozgás.\nÉs a hangok.');
    await processEvent({ type: 'event_callback', event_id: 'X1', team_id: TEAM, event: { type: 'message', subtype: 'message_changed', channel: CH, message: { ts, text: '2. 9', thread_ts: MAIN } } } as never, await getSlackSettings());
    s = await threadState(id);
    expect(s.fields.strengths!.value).toBe('És a hangok.'); expect(s.fields.s_visual!.value).toBe(9);
    await processEvent({ type: 'event_callback', event_id: 'X2', team_id: TEAM, event: { type: 'message', subtype: 'message_deleted', channel: CH, deleted_ts: ts } } as never, await getSlackSettings());
    expect((await threadState(id)).fields.s_visual).toBeUndefined();
  });

  it('a kézzel mentett érték erősebb a régebbi Slack-válasznál, a későbbi Slack-válasz viszont felülírja; a Slack-űrlap is előre kitöltött', async () => {
    const id = await task();
    await send('1. 8\n2. 7');
    await saveDraft(id, tester, { s_gameplay: 4 }, 'app');
    await q(`UPDATE qa_report_drafts SET updated_at = now() + interval '1 second'`);
    expect((await mergedDraft(id)).data).toMatchObject({ s_gameplay: 4, s_visual: 7 });
    await q(`UPDATE qa_report_drafts SET updated_at = now() - interval '1 hour'`);
    expect((await mergedDraft(id)).data).toMatchObject({ s_gameplay: 8 });
    calls = [];
    await handleInteraction({ type: 'block_actions', team: { id: TEAM }, user: { id: 'U0TESTER1' }, channel: { id: CH }, trigger_id: 't', response_url: 'https://hooks.slack.com/x', actions: [{ action_id: 'qa_open_form', value: id }] } as never);
    expect(JSON.stringify(calls[0].body.view)).toContain('"initial_option":{"text":{"type":"plain_text","text":"8"},"value":"8"}');
  });

  it('automatikus mentés: csak az átírt mező változik; a későbbi Slack-válasz és a régi piszkozat megmarad (Dani 2026-12-28)', async () => {
    const id = await task();
    await saveDraft(id, tester, { s_gameplay: 4, overall: 'régi félkész szöveg', critical: true }, 'app');     // a javítás előtti, egészben mentett piszkozat
    await q(`UPDATE qa_report_drafts SET updated_at = now() - interval '1 hour'`);
    await send('1. 8');                                                                                         // közben Slackben válaszol
    await saveDraftFields(id, tester, { device: 'Quest 3' }, []);                                               // a nyitva hagyott űrlap más mezőt ment
    expect((await mergedDraft(id)).data).toEqual({ s_gameplay: 8, overall: 'régi félkész szöveg', critical: true, device: 'Quest 3' });
    await saveDraftFields(id, tester, { s_gameplay: 5 }, ['overall']);                                          // amit most ír át, az a legfrissebb
    expect((await mergedDraft(id)).data).toEqual({ s_gameplay: 5, critical: true, device: 'Quest 3' });
    await saveDraftFields(id, tester, {}, ['s_gameplay']);                                                      // a kiürített mezőt a régi Slack-válasz nem tölti vissza
    expect((await mergedDraft(id)).data).not.toHaveProperty('s_gameplay');
    expect((await assignmentView(id, tester))!.draft).not.toHaveProperty('_at');
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(0);                                                // semmit nem küld be
    await expect(saveDraftFields(id, { id: '00000000-0000-0000-0000-000000000001', role: 'admin' }, { s_vr: 1 }, [])).rejects.toThrow();
    await q(`UPDATE qa_assignments SET status = 'submitted' WHERE id = $1`, [id]);
    await expect(saveDraftFields(id, tester, { s_vr: 1 }, [])).rejects.toThrow('beküldted');
  });

  it('kritikus: igen → a hiba leírása is hiányzik', async () => {
    const id = await task();
    await send(ALL + '\n17. igen');
    const s = await threadState(id);
    expect(s.complete).toBe(false); expect(s.missing).toEqual(['bugs']);
  });
});

describe('szabad szöveg: a Claude csak idézettel tölthet', () => {
  it('igazolt érték: pontnál egyetlen egyező szám az idézetben', () => {
    expect(verifiedValue('s_gameplay', 8, 'a játékmenet 8/10', D)).toBe(8);
    expect(verifiedValue('s_gameplay', 9, 'a játékmenet 8/10', D)).toBeNull();
    expect(verifiedValue('s_gameplay', 8, 'a játékmenet nagyon jó', D)).toBeNull();
    expect(verifiedValue('s_gameplay', 8, 'játékmenet 8, látvány 6', D)).toBeNull();
    expect(verifiedValue('s_gameplay', 7, 'a játékmenet 7,5', D)).toBeNull();
    expect(verifiedValue('playtimeMin', 90, 'játszottam vele 1,5 óra hosszat', D)).toBe(90);
    expect(verifiedValue('playtimeMin', 60, 'játszottam vele 1,5 óra hosszat', D)).toBeNull();
    expect(verifiedValue('device', 'Quest 3', 'a Quest 3 szemüvegen ment', D)).toBe('Quest 3');
    expect(verifiedValue('device', 'Quest 2', 'a Quest 3 szemüvegen ment', D)).toBeNull();
    expect(verifiedValue('testedOn', D, 'ma próbáltam ki', D)).toBe(D);
    expect(verifiedValue('critical', false, 'nem omlott össze', D)).toBeNull();
    expect(verifiedValue('strengths', undefined, 'nagyon jó a mozgás', D)).toBe('nagyon jó a mozgás');
  });
  it('kiadás név nélkül, kulcs kitakarva; hamis idézet és app-válasz felülírása kimarad; feldolgozott nem jön újra; a korábbi megmarad', async () => {
    const id = await task();
    await send('2. 7\nA játékmenet szerintem 8/10, nagyon jó a mozgás. Steam key: ABCDE-12345-FGHJ7');
    const p = await qaThreadsPending();
    expect(p.items).toHaveLength(1);
    expect(JSON.stringify(p)).not.toMatch(/Teszt Elek|ABCDE-12345/);
    const it0 = p.items[0], noteId = it0.notes[0].noteId;
    expect(it0.wanted.map((w) => w.field)).not.toContain('s_visual');
    const r = await ingestQaThreads({ items: [{ assignmentId: id, noteKey: it0.noteKey, fields: [
      { field: 's_gameplay', value: 8, quote: 'A játékmenet szerintem 8/10', noteId }, { field: 'strengths', quote: 'nagyon jó a mozgás', noteId },
      { field: 's_visual', value: 8, quote: 'A játékmenet szerintem 8/10', noteId }, { field: 'overall', quote: 'ezt sosem írta a tesztelő', noteId }] }] }, 'k');
    expect(r.results[0]).toMatchObject({ ok: true, accepted: ['s_gameplay', 'strengths'], dropped: ['s_visual', 'overall'] });
    const s = await threadState(id);
    expect(s.fields.s_gameplay).toMatchObject({ value: 8, by: 'claude' }); expect(s.fields.s_visual!.value).toBe(7);
    expect((await qaThreadsPending()).items).toHaveLength(0);
    await send('Összességében ajánlom mindenkinek!');
    const p2 = (await qaThreadsPending()).items[0];
    expect((await ingestQaThreads({ items: [{ assignmentId: id, noteKey: it0.noteKey, fields: [] }] }, 'k')).results[0].ok).toBe(false);   // elavult kulcs
    await ingestQaThreads({ items: [{ assignmentId: id, noteKey: p2.noteKey, fields: [{ field: 'overall', quote: 'Összességében ajánlom mindenkinek!', noteId: p2.notes[1].noteId }] }] }, 'k');
    expect(Object.keys((await threadState(id)).fields).sort()).toEqual(['overall', 's_gameplay', 's_visual', 'strengths']);
  });
});
