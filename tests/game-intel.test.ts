import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { chatQaAssign, qaAssignOverview } from '@/lib/chat-qa-assign';
import { createGame, gameDetail, gameWithoutMail, mergeGames } from '@/lib/games';
import { gameIntelForChat, GameIntelIn, gameIntelOpen, ingestGameIntel, intelFor, numbersCovered, numbersIn, savedFromThread } from '@/lib/game-intel';
import { ingestCoach, openCoachForChat } from '@/lib/coach';
import { assignSibling, deskSteps, requestMeeting } from '@/lib/desk-steps';
import { approveAndSend, preview } from '@/lib/send';
import { waitingItems } from '@/lib/waiting';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { fileKind, openMailFile, sniff } from '@/lib/mail-files';
import { GET as fileGET } from '@/app/api/ingest/game-intel/file/route';
import { apiArea } from '@/lib/permissions';
import type { Role } from '@/lib/permissions';
import { addWorkdays, createAssignment, submitReport } from '@/lib/qa';
import { openSuggestions, saveProfile, scanQaSuggestions } from '@/lib/qa-auto';
import { advanceAfterTest, decideAfterTest } from '@/lib/qa-decision';
import { testDecisions } from '@/lib/test-decisions';
import { budapestDay } from '@/lib/time';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** „Amit eddig megtudtunk” + „Továbbvisszük” (Dani 2026-12-29). Kitalált stúdió, játékok és számok. */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A, key = '', keyId = '', thread = '', game = '', last = '', first = '';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(9000, 1)]);
const BUILD = 'https://drive.google.com/file/d/proba123/view';
const MAIL1 = 'Hi! Our game Ritmus Major has 140,000+ lifetime installs and a $50,000 funding need.';
const MAIL2 = `Here's an early playable build of Neon Lövölde for Meta Quest:\n${BUILD}\n\nNeon Lövölde is our next title and we would like you to publish it. Target release window: March-April 2027. The closest comparison is Szablya Mester.\nTarget price: $14.99`;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  clearWebVerifyCache(); setWebVerifyForTests(null);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id, role: 'tesztelo', tabs: [] };
  ({ key, id: keyId } = await createIngestKey(admin.id, 'teszt'));
  await q(`UPDATE mail_threads SET game_id = NULL`);
  game = await createGame({ name: 'Ritmus Major', origin: 'pitch', developer: 'Minta Stúdió', platforms: ['Quest'], vr: true });
  thread = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, category, state, game_id, last_message_at) VALUES ('demo', 't-intel', 'Publishing', 'normal', 'valaszra_var', $1, now()) RETURNING id`, [game]))!.id;
  const msg = async (id: string, body: string, days: number, att: object[], dir = 'in') => (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, attachments, sent_at)
    VALUES ($1, $2, $6, 'dev@minta.example', 'Minta Márta', '{info@arctavia.games}', 'Publishing', $3, $4, now() - make_interval(days => $5)) RETURNING id`, [thread, id, body, JSON.stringify(att), days, dir]))!.id;
  const att = [{ name: 'image.png', size: 9008, mimeType: 'image/png' }, { name: 'logo.png', size: 900, mimeType: 'image/png' }, { name: 'image.png', size: 9008, mimeType: 'image/png' }];
  first = await msg('m-1', MAIL1, 5, att);
  await msg('m-2', 'Thank you! Could you send a build?', 4, [], 'out');
  last = await msg('m-3', MAIL2, 1, []);
  await q(`UPDATE mail_threads SET last_message_id = $2, last_inbound_id = $2 WHERE id = $1`, [thread, last]);
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, to_addrs, subject, body_text, sent_at, attachments) VALUES ('m-1', 't-intel', 'in', 'dev@minta.example', '{info@arctavia.games}', 'Publishing', $1, now(), $2)`,
    [MAIL1, JSON.stringify([{ ...att[0], data: PNG.toString('base64') }, { ...att[1], data: PNG.toString('base64') }, { ...att[2], data: Buffer.from('<svg onload=alert(1)>').toString('base64') }])]);
});
afterAll(async () => { setWebVerifyForTests(null); await closePool(); });

const letter = (o: Record<string, unknown> = {}) => ({ threadId: thread, messageId: last, files: [], games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }], ...o });
const send = (x: { letters?: unknown[]; history?: unknown[]; advice?: unknown[] }) => ingestGameIntel(GameIntelIn.parse(x), keyId);
const other = { name: 'Neon Lövölde', main: false, offerQuote: 'Neon Lövölde is our next title and we would like you to publish it.', buildUrl: BUILD, platforms: ['Quest'],
  facts: [{ field: 'ar', value: '14,99 $', quote: 'Target price: $14.99' }, { field: 'megjelenes', value: '2027. március–április', quote: 'Target release window: March-April 2027' }] };
const REPORT = { s_gameplay: 8, s_visual: 8, s_technical: 7, s_vr: 8, s_unique: 8, s_replay: 7, s_commercial: 8, strengths: 'Jó ritmus.', weaknesses: 'Kevés pálya.', bugs: '', suggestions: '', overall: 'Nagyon tetszett.', device: 'Quest 3', playtimeMin: 40, build: '1', testedOn: budapestDay(new Date()), confirmed: true, critical: false };
const tested = async (g = game, critical = false) => { const a = await createAssignment({ gameId: g, testerId: tester.id }, mark); await submitReport(a.id, tester, { ...REPORT, critical, bugs: critical ? 'Összeomlik induláskor.' : '' }); return a.id; };

describe('Számok és fájlok ellenőrzése', () => {
  it('a szám formája mindegy, de a számnak ott kell lennie', () => {
    expect(numbersIn('140,000+ és 1, 2 vagy 14.99')).toEqual(['140000', '1', '2', '1499']);
    expect(numbersCovered('140 000+ telepítés', '140,000+ installs')).toBe(true);
    expect(numbersCovered('140 telepítés', '140,000+ installs')).toBe(false);
    expect(numbersCovered('kb. 150 000', '140,000+ installs')).toBe(false);
  });
  it('csak valódi kép / PDF nyitható meg; ikon, SVG, rejtett levelezés nem; azonos nevűeknél a sorszám dönt', async () => {
    expect(fileKind({ name: 'a.svg', size: 9999, mimeType: 'image/svg+xml' })).toBeNull();
    expect(fileKind({ name: 'logo.png', size: 900 })).toBeNull();
    expect(sniff(Buffer.from('<html>'))).toBeNull();
    expect((await openMailFile(first, 0))?.mime).toBe('image/png');
    expect(await openMailFile(first, 1)).toBeNull();
    expect(await openMailFile(first, 2)).toBeNull();                  // a második image.png tartalma nem kép
    const get = (k: string) => fileGET(new Request(`http://x/api/ingest/game-intel/file?id=${first}:0`, { headers: { authorization: `Bearer ${k}` } }));
    expect((await get('rossz')).status).toBe(401);
    const ok = await get(key); expect(ok.status).toBe(200); expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [thread]);
    expect((await get(key)).status).toBe(404);
    expect(apiArea('/api/mail-files/x')).toBe('levelek');
  });
});

describe('Levelek kiolvasása', () => {
  it('a Claude megkapja a leveleket és a képeket; a feldolgozott levél nem jön újra, az új levél igen', async () => {
    const g = await gameIntelForChat();
    expect(g.letters.map((l) => l.threadId)).toEqual([thread]);
    expect(g.letters[0].files.map((f) => f.fileId)).toEqual([`${first}:0`, `${first}:2`]);
    expect(g.letters[0].mails.map((m) => m.from)).toEqual(['fejleszto', 'mi', 'fejleszto']);
    expect((await pendingForChat() as { gameIntel: { open: number } }).gameIntel.open).toBe(1);
    expect((await send({ letters: [letter()] })).letters[0]).toMatchObject({ ok: true, saved: 0 });
    expect((await gameIntelOpen()).letters).toBe(0);
    expect((await send({ letters: [letter()] })).letters[0].ok).toBe(false);
    await q(`UPDATE mail_threads SET last_inbound_id = $2 WHERE id = $1`, [thread, first]);
    expect((await gameIntelOpen()).letters).toBe(1);
    await send({ letters: [letter({ messageId: first })] });
    expect((await gameIntelOpen()).letters).toBe(0);
    // a levelezés másik játékhoz került: ahhoz is ki kell olvasni
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [thread, await createGame({ name: 'Másik Játék', origin: 'pitch', platforms: ['Quest'], vr: true })]);
    expect((await gameIntelOpen()).letters).toBe(1);
  });
  it('csak idézettel és egyező számmal kerül be; a képről olvasott adat jelölve, a képpel; kulcs és e-mail cím nem; levél-jog nélkül nem látszik', async () => {
    const f = (field: string, value: string, quote: string, fileId?: string) => ({ field, value, quote, fileId });
    const r = await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [
      f('letoltes', '140 000+ telepítés', '140,000+ lifetime installs'), f('eladas', '9000 eladott példány', '140,000+ lifetime installs'), f('tervek', 'Kitalált terv', 'we plan a big sequel soon'),
      f('kozosseg', 'dev@minta.example', 'Hi! Our game Ritmus Major has'), f('aktiv_jatekosok', '23 000 havi játékos', 'Monthly users 23,000', `${first}:0`), f('ertekeles', '90 pont', '90/100', `${last}:0`)] }],
      files: [{ fileId: `${first}:0`, kind: 'jatekosok', reading: 'Havi játékosok grafikonja, a legutolsó kiírt érték 23,000.' }] })] });
    expect(r.letters[0]).toMatchObject({ ok: true, saved: 2 });
    expect((r.letters[0] as { dropped: string[] }).dropped).toHaveLength(4);
    const facts = await q(`SELECT field, value, source_type, source_ref, source_idx, kind FROM game_facts WHERE game_id = $1 ORDER BY field`, [game]);
    expect(facts).toEqual([{ field: 'aktiv_jatekosok', value: '23 000 havi játékos', source_type: 'kep', source_ref: first, source_idx: 0, kind: 'allitas' }, { field: 'letoltes', value: '140 000+ telepítés', source_type: 'email', source_ref: first, source_idx: null, kind: 'allitas' }]);
    expect((await intelFor(game)).images).toMatchObject([{ messageId: first, idx: 0, kind: 'jatekosok' }]);
    expect((await savedFromThread(thread))!.games[0].facts).toHaveLength(2);
    expect(gameWithoutMail((await gameDetail(game))!).facts).toEqual([]);
  });
  it('a levélben kínált másik játék külön adatlapot kap, a buildje a saját nevén kerül a tesztek sorába – akkor is, ha az app előbb a fő játékhoz vette fel', async () => {
    await scanQaSuggestions();
    expect((await openSuggestions(admin)).map((s) => s.game_name)).toEqual(['Ritmus Major']);
    const r = await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }, other,
      { name: 'Szablya Mester', main: false, offerQuote: 'The closest comparison is Szablya Mester.', platforms: [], facts: [] }].slice(0, 2) })] });
    expect(r.letters[0]).toMatchObject({ ok: true, saved: 2, newGames: ['Neon Lövölde'], dropped: [] });
    const s = await openSuggestions(admin);
    expect(s.map((x) => [x.game_name, x.build_url])).toEqual([['Neon Lövölde', BUILD]]);
    await scanQaSuggestions();
    expect(await openSuggestions(admin)).toHaveLength(1);
    const g2 = s[0].game_id;
    expect((await intelFor(g2)).siblings.map((x) => x.name)).toEqual(['Ritmus Major']);
    expect((await intelFor(game)).siblings.map((x) => x.name)).toEqual(['Neon Lövölde']);
    // következő levélnél ugyanaz az adatlap marad
    await q(`UPDATE mail_threads SET intel_message_id = NULL WHERE id = $1`, [thread]);
    expect((await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }, other] })] })).letters[0]).toMatchObject({ newGames: [] });
    expect(await q(`SELECT 1 FROM games WHERE name = 'Neon Lövölde' AND merged_into IS NULL`)).toHaveLength(1);
    await mergeGames(game, g2, admin.id);
    expect(await q(`SELECT game_id FROM thread_games`)).toEqual([{ game_id: game }]);
  });
  it('kitalált vagy a levélben nem szereplő játékból nem lesz adatlap', async () => {
    const r = await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }, { ...other, name: 'Nemlétező Játék' }, { ...other, offerQuote: 'please publish Neon Lövölde right now' }] })] });
    expect((r.letters[0] as { dropped: string[]; newGames: string[] }).newGames).toEqual([]);
    expect((r.letters[0] as { dropped: string[] }).dropped).toHaveLength(2);
  });
  it('már tesztelt játékhoz jött új build magától nem megy ki, amíg a levelet nem olvastuk ki', async () => {
    await tested();
    await q(`UPDATE qa_assignments SET created_at = now() - interval '3 days'`);
    await scanQaSuggestions();
    expect((await openSuggestions(admin))[0].hold).toMatch(/melyik játéké/);
    await q(`UPDATE mail_threads SET intel_message_id = last_inbound_id`);
    expect((await openSuggestions(admin))[0].hold).toBeNull();
  });
});

describe('Továbbvisszük egy gombbal', () => {
  const card = async () => (await testDecisions(admin)).items[0];
  it('Ma-kártya: teszt, új levél; csak admin; lezárja a tesztet, Asztalra teszi, egy levelet kér, ami az új levélre is válaszol; levél nem megy ki', async () => {
    const id = await tested();
    expect(await card()).toMatchObject({ assignmentId: id, game: 'Ritmus Major', newLetter: true, threadId: thread, blocked: null, critical: false });
    expect((await testDecisions(tester)).items).toEqual([]);
    await expect(advanceAfterTest(id, '', mark)).rejects.toThrow(/csak Admin/);
    const r = await advanceAfterTest(id, '', admin);
    expect(r.letter).toBe(true);
    expect(r.projectId).toBeTruthy();
    expect(await q1(`SELECT kind, game_id FROM projects WHERE id = $1`, [r.projectId])).toEqual({ kind: 'asztalon', game_id: game });
    const c = await q<{ text: string }>(`SELECT text FROM coach_requests`);
    expect(c).toHaveLength(1);
    expect(c[0].text).toContain('RÖVID levelet');                                  // Dani 2026-12-29: időpont csak az átfogó elemzés után
    expect(c[0].text).not.toMatch(/Kevés pálya|Nagyon tetszett/);                    // a teszt eredménye még nincs a levélben
    expect(await q(`SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts d ON d.id = a.draft_id WHERE d.thread_id = $1`, [thread])).toHaveLength(0);
    expect((await testDecisions(admin)).items).toEqual([]);
    await expect(advanceAfterTest(id, '', admin)).rejects.toThrow();
    expect(await q(`SELECT 1 FROM projects WHERE game_id = $1`, [game])).toHaveLength(1);
  });
  it('kritikus hibánál nem lehet, és semmi nem jön létre', async () => {
    const id = await tested(game, true);
    expect((await card()).blocked).toMatch(/Kritikus/);
    await expect(advanceAfterTest(id, '', admin)).rejects.toThrow(/[Kk]ritikus/);
    expect(await q(`SELECT 1 FROM projects WHERE game_id = $1`, [game])).toHaveLength(0);
    expect(await q(`SELECT 1 FROM qa_decisions`)).toHaveLength(0);
  });
  it('a levelezés másik játékának elutasítása a fő játékot nem érinti', async () => {
    await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }, other] })] });
    const g2 = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Neon Lövölde'`))!.id;
    const id = await tested(g2);
    await decideAfterTest(id, 'nem_folytatjuk', '', admin);
    expect((await q1<{ stage: string }>(`SELECT stage FROM games WHERE id = $1`, [g2]))!.stage).toBe('elutasitott');
    expect((await q1<{ stage: string }>(`SELECT stage FROM games WHERE id = $1`, [game]))!.stage).not.toBe('elutasitott');
    expect((await q1<{ text: string }>(`SELECT text FROM coach_requests`))!.text).toContain('Neon Lövölde');
    expect(await q(`SELECT 1 FROM publisher_decisions WHERE thread_id = $1`, [thread])).toHaveLength(0);
  });
});

describe('Előélet és tanács', () => {
  const page = (html: string) => setWebVerifyForTests(async () => new Response(html, { headers: { 'content-type': 'text/html' } }), async () => ['93.184.216.34']);
  it('előélet: csak ami a forrásoldalon ott van; utána tanács, de csak az Asztalon, és csak ismert számmal', async () => {
    const id = await tested();
    await send({ letters: [letter()] });
    expect((await gameIntelForChat()).history.map((h) => h.name)).toEqual(['Ritmus Major']);
    page('<p>Ritmus Major launched on Quest in March 2025 and got 3 big updates.</p>');
    const h = (text: string, quote: string, when = '') => ({ when, kind: 'megjelenes', text, url: 'https://news.example.com/a', quote });
    const r = await send({ history: [{ gameId: game, items: [h('Megjelent Questre', 'Ritmus Major launched on Quest in March 2025', '2025. március'), h('Díjat nyert', 'won the best game award'), h('5 frissítést kapott', 'got 3 big updates')] }] });
    expect(r.history[0]).toMatchObject({ ok: true, saved: 1 });
    expect((await intelFor(game)).history).toHaveLength(1);
    expect((await gameIntelOpen()).advice).toBe(0);                                   // még nincs az Asztalon
    await advanceAfterTest(id, '', admin);
    const a = (await gameIntelForChat()).advice;
    expect(a.map((x) => x.name)).toEqual(['Ritmus Major']);
    const adv = (summary: string, k = a[0].key) => ({ gameId: game, key: k, summary, strengths: ['Jó ritmus'], risks: [], steps: [{ text: 'Kérjünk eladási adatot', why: 'ez hiányzik' }], questions: [], games: [{ name: 'Ritmus Major', summary: 'Jó ritmusjáték, a teszt szerint kevés pályával.' }] });
    expect((await send({ advice: [adv('Vigyük tovább, 500000 eladás várható.')] })).advice[0].ok).toBe(false);
    expect((await send({ advice: [adv('Vigyük tovább óvatosan, a teszt jó lett.', 'regi')] })).advice[0].ok).toBe(false);
    expect((await send({ advice: [adv('Vigyük tovább óvatosan, a teszt jó lett.')] })).advice[0].ok).toBe(true);
    expect((await intelFor(game)).advice?.summary).toContain('óvatosan');
    expect((await gameIntelOpen()).advice).toBe(0);
  });

  // Dani 2026-12-29: „a másik játékának a linkjét is külön kéne szedni, kipróbálnunk” – a chatből is kiosztható legyen
  it('a levélben kínált második játék a kiosztható tesztek között van, a saját build-linkjével', async () => {
    await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }, other] })] });
    const g = (await qaAssignOverview(keyId)).games.find((x) => x.name === 'Neon Lövölde')!;
    expect(g.buildUrl).toBe(BUILD); expect(g.mailLinks).toContain(BUILD);
    const r = await chatQaAssign({ testerId: tester.id, items: [{ gameId: g.gameId, buildUrl: BUILD, reason: 'kérésre' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, name: 'Neon Lövölde' });
  });

  // Dani 2026-12-29: Asztal → a másik játék tesztje → átfogó elemzés → időpont; félautomata, levél csak emberi küldéssel
  it('az Asztal lépései a tényleges küldésig: rövid levél, második teszt, közös elemzés, időpont-egyeztető levél', async () => {
    await send({ letters: [letter({ games: [{ name: 'Ritmus Major', main: true, platforms: [], facts: [] }, other] })] });
    const g2 = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Neon Lövölde'`))!.id;
    await saveProfile(tester.id, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 1 }, admin);
    const id = await tested();
    const r = await advanceAfterTest(id, '', admin);
    expect(r.text).toContain('Neon Lövölde');
    expect((await q1<{ text: string }>(`SELECT text FROM coach_requests`))!.text).toContain('Neon Lövölde');
    const write = async (body: string) => { const [c] = await openCoachForChat(); return ingestCoach({ items: [{ requestId: c.requestId, answer: 'Megírtam.', drafts: [{ threadId: thread, expectVersion: (c as { thread?: { draft: { version: number } | null } }).thread?.draft?.version ?? null, summary: 'Rövid levél.', body, lang: 'en' }] }] }, keyId); };
    let seq = 0;
    const sendIt = async () => {
      const d = (await q1<{ id: string; version: number }>(`SELECT id, version FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [thread]))!, p = (await preview(d.id))!;
      expect(p.individualReasons).not.toContain('frissult_szal'); expect(p.blockers).toEqual([]);
      return approveAndSend({ userId: admin.id, draftId: d.id, version: d.version, expectedLastMessageId: p.expectedLastMessageId, idempotencyKey: `testkey-desk-${Date.now()}-${++seq}`, mode: 'egyedi' } as never);
    };
    let s = await deskSteps(game);
    expect(s).toMatchObject({ waiting: 1, analysis: 'nincs', meeting: 'kerheto', ack: 'keszul' });
    expect(s.games.map((x) => [x.name, x.test])).toEqual([['Ritmus Major', 'kesz'], ['Neon Lövölde', 'kioszthato']]);
    expect(s.games[1].suggestion).toMatchObject({ testerName: 'Teszt Elek' });
    expect((await deskSteps(g2)).mainGame?.name).toBe('Ritmus Major');
    expect((await waitingItems(admin)).find((x) => x.key === 'asztal')).toMatchObject({ n: 1, href: `/jatekok/${game}#lepesek` });
    expect((await waitingItems(mark)).find((x) => x.key === 'asztal')).toBeUndefined();
    await q(`UPDATE qa_decisions SET letter_kind = 'teszt'`);                          // a lépések előtt továbbvitt játék is ott van
    expect((await waitingItems(admin)).some((x) => x.key === 'asztal')).toBe(true);
    await q(`UPDATE qa_decisions SET letter_kind = 'varunk'`);
    await expect(requestMeeting(game, admin)).rejects.toThrow(/elemzésnek/);
    await expect(requestMeeting(game, mark)).rejects.toThrow(/Admin/);
    // rövid levél → kiküldés
    expect((await write('Hi Márta,\n\nThank you for the details and the new build. We will try Neon Lövölde too, and then get back to you.\n\nBest regards,\nThe Arctavia Team')).results[0].ok).toBe(true);
    expect((await deskSteps(game)).ack).toBe('kesz');
    await sendIt();
    expect(await deskSteps(game)).toMatchObject({ ack: null, meeting: 'kerheto' });
    // a második játék tesztje
    const a = await assignSibling(game, g2, mark, true) as { id: string; dueOn: string };
    expect(a.dueOn).toBe(addWorkdays(budapestDay(new Date()), 4));
    await expect(assignSibling(game, g2, mark, true)).rejects.toThrow(/kiosztották/);
    expect((await deskSteps(game)).games[1]).toMatchObject({ test: 'fut', tester: 'Teszt Elek' });
    // átfogó elemzés: előbb mindkét játék előélete, utána minden játék kell bele; versenytárs csak igazolt forrással
    expect((await gameIntelForChat()).history.map((h) => h.name).sort()).toEqual(['Neon Lövölde', 'Ritmus Major']);
    expect((await gameIntelOpen()).advice).toBe(0);
    await send({ history: [{ gameId: game, items: [] }, { gameId: g2, items: [] }] });
    const adv = (await gameIntelForChat()).advice[0];
    expect((adv.material.games as { name: string }[]).map((x) => x.name)).toEqual(['Ritmus Major', 'Neon Lövölde']);
    page('<p>Szablya Mester costs $29.99 on every store.</p>');
    const full = (key: string, games = ['Ritmus Major', 'Neon Lövölde']) => ({ gameId: game, key, summary: 'Érdemes velük beszélni.', strengths: [], risks: [], steps: [{ text: 'Kérjünk hívást', why: '' }], questions: ['Mennyi pálya lesz a megjelenéskor?'], comparison: 'A Ritmus Major a biztosabb.',
      games: games.map((name) => ({ name, summary: 'Ígéretes ritmusjáték.' })), competitors: [{ game: 'Neon Lövölde', name: 'Szablya Mester', compare: 'Drágább, $29.99 az ára.', url: 'https://news.example.com/b', quote: 'Szablya Mester costs $29.99' },
        { game: 'Neon Lövölde', name: 'Kitalált Rivális', compare: 'Sokkal nagyobb.' }, { game: 'Neon Lövölde', name: 'Szablya Mester 2', compare: 'Drágább, 99 dollár.', url: 'https://news.example.com/b', quote: 'Szablya Mester 2 costs $99' }] });
    expect((await send({ advice: [full(adv.key, ['Ritmus Major'])] })).advice[0]).toMatchObject({ ok: false });
    expect((await send({ advice: [full(adv.key)] })).advice[0]).toMatchObject({ ok: true, dropped: [expect.stringContaining('Kitalált Rivális'), expect.stringContaining('Szablya Mester 2')] });
    expect((await intelFor(game)).advice?.competitors).toHaveLength(1);
    await expect(requestMeeting(game, admin)).rejects.toThrow(/kipróbálva/);          // a második teszt még fut
    // megjön a teszt → friss elemzés kell (nem várunk vele egy napot), utána kérhető az időpont
    await submitReport(a.id, tester, { ...REPORT, critical: false, bugs: '' });
    expect(await deskSteps(game)).toMatchObject({ waiting: 0, analysis: 'regi' });
    const again = (await gameIntelForChat()).advice[0];
    expect((await send({ advice: [full(again.key)] })).advice[0].ok).toBe(true);
    expect(await deskSteps(game)).toMatchObject({ waiting: 0, analysis: 'kesz', meeting: 'kerheto' });
    expect(await q(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Kész az átfogó elemzés'`, [admin.id])).toHaveLength(1);
    await requestMeeting(game, admin);
    expect((await deskSteps(game)).meeting).toBe('keszul');
    await expect(requestMeeting(game, admin)).rejects.toThrow(/készül/);
    const req = (await openCoachForChat())[0].instruction;
    expect(req).toContain('videóhívást'); expect(req).toContain('Mennyi pálya lesz'); expect(req).toContain('Neon Lövölde');
    expect((await write('Hi Márta,\n\nThank you for your patience. We have played both games and would like to have a short call. Could you send us a few time slots with your time zone?\n\nBest regards,\nThe Arctavia Team')).results[0].ok).toBe(true);
    expect((await deskSteps(game)).meeting).toBe('kesz');
    expect(await q(`SELECT 1 FROM mail_messages WHERE thread_id = $1 AND direction = 'out' AND sent_at > now() - interval '1 hour'`, [thread])).toHaveLength(1);   // magától nem ment ki
    await sendIt();
    expect((await deskSteps(game)).meeting).toBe('elkuldve');
  });
});
