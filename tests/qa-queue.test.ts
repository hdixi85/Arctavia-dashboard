import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { POST as qaPOST } from '@/app/api/qa/route';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import type { Role } from '@/lib/permissions';
import { addKeys, approveKeyRelease, assignmentView, attachKey, cancelAssignment, createAssignment, listKeys, nextDue, addWorkdays, qaInbox, revokeKey, runQaReminders, setDue, startAssignment, submitReport } from '@/lib/qa';
import { windowsOnlyBuild } from '@/lib/build-detect';
import { accessFrom, assignSuggestion, assignWarnings, autoAssignTick, deviceFor, moveSuggestion, openSuggestions, qaQueue, queueOrder, resetQueue, saveProfile, setAutoAssign, storeOnlyLink, suggestionWarnings, testDevices } from '@/lib/qa-auto';
import { mapSlackUser } from '@/lib/slack/admin';
import { setSlackFetchForTests, type SlackResult } from '@/lib/slack/client';
import { enqueue, processOutbox } from '@/lib/slack/outbox';
import { setSlackSettings } from '@/lib/slack/settings';
import { sentences, testerBrief } from '@/lib/tester-brief';
import { budapestDay } from '@/lib/time';
import { waitingItems } from '@/lib/waiting';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Tesztek sora + a tesztelés és a Slack hibái (Dani 2026-12-28: automatikus kiosztás → „Igen”; átnézés 31–41.) + a tesztelő összefoglalója. Kitalált nevek. */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A;
let calls: { method: string; body: Record<string, unknown> }[] = [], fail = '';
const today = () => budapestDay(new Date());
const LINK = 'https://studio.itch.io/proba-build';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id, role: 'tesztelo', tabs: [] };
  await saveProfile(tester.id, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 2 }, admin);
  calls = []; fail = '';
  let n = 0;
  setSlackFetchForTests(async (method, body): Promise<SlackResult> => { calls.push({ method, body }); if (fail) return { ok: false, error: fail };
    return method === 'chat.postMessage' ? { ok: true, ts: `1700000000.00${++n}`, channel: 'G0QATEST1' } : { ok: true, permalink: 'https://example.slack.com/p1' }; });
});
afterEach(() => setSlackFetchForTests(null));
afterAll(closePool);
const live = async () => { await setSlackSettings({ channelId: 'G0QATEST1', teamId: 'T0TEAM001', live: true, channelCheck: 'ok', appUrl: 'https://desk.example' }, admin.id); await mapSlackUser(tester.id, 'U0TESTER1', admin.id); };
const game = (name: string, platforms = ['Quest'], vr = true) => createGame({ name, origin: 'pitch', platforms, vr });
let ago = 100;
const sugg = async (g: string, access = 'link', url = access === 'link' ? LINK : '') => (await q1<{ id: string }>(`INSERT INTO qa_suggestions (game_id, access, build_url, created_at) VALUES ($1, $2, $3, now() - make_interval(hours => $4)) RETURNING id`, [g, access, url, ago--]))!.id;
const names = async () => (await qaQueue()).map((x) => x.game_name);
const REPORT = { s_gameplay: 6, s_visual: 6, s_technical: 6, s_vr: 6, s_unique: 6, s_replay: 6, s_commercial: 6, strengths: 'jó', weaknesses: '', bugs: '', suggestions: '', overall: 'Rendben van.', device: 'Quest 3', playtimeMin: 40, build: '1.0', testedOn: today(), confirmed: true, critical: false };

describe('A tesztelő rövid összefoglalója', () => {
  it('pénzügyi, jogi, üzleti, eladási és személyes adat kimarad, a játékról szóló mondat marad', () => {
    expect(testerBrief('A Hógolyó Aréna négyfős VR-csatajáték Questre. 40 000 dollár finanszírozást kérnek a befejezéshez. A demó három pályát tartalmaz.')).toBe('A Hógolyó Aréna négyfős VR-csatajáték Questre. A demó három pályát tartalmaz.');
    for (const s of ['Már több kiadóval is tárgyalnak erről a játékról.', 'Az elővételben 12 ezer kívánságlistát gyűjtöttek eddig.', 'A bevétel 30%-át ajánlják fel nekünk.', 'Írj a minta@example.com címre a build miatt.',
      'NDA aláírását kérik a build átadása előtt.', 'A stúdió budapesti Kft., négy alkalmazottal dolgozik.', 'We are looking for funding and a publisher for the game.', 'A Publisher Score 62 pont lett az első szűrésen.'])
      expect(testerBrief(s), s).toBeNull();
    // az előzőre visszautaló mondat a kihagyottal együtt esik ki
    expect(testerBrief('Ötvenezer eurót kérnek a stúdiónak. Ezt három részletben szeretnék megkapni. A játék egy hangulatos barlangi kaland.')).toBe('A játék egy hangulatos barlangi kaland.');
  });
  it('a hasonló alakú játékos szavak nem esnek ki; rövidítésnél nem vág; hossz-határ', () => {
    for (const s of ['Hitelesen szimulált katonák (soldiers) ellen harcolunk.', 'Össze kell gyűjteni az összegyűrt térképdarabokat.', 'You investigate a fundamental mystery in VR.']) expect(testerBrief(s), s).toBe(s);
    expect(sentences('Van benne pl. barlang. Kész a demó.')).toEqual(['Van benne pl. barlang.', 'Kész a demó.']);
    expect(testerBrief(null)).toBeNull();
    expect(testerBrief(Array.from({ length: 30 }, (_, i) => `Ez a pálya a ${'abcdefghijklmnopqrstuvwxyzxyzw'[i]}betűs barlangban játszódik.`).join(' '))!.length).toBeLessThanOrEqual(320);
  });
});

describe('A sor', () => {
  it('VR elöl, azon belül pont, majd várakozás; kézi átrendezés; az új játék a kézzel előre tettek mögé kerül', async () => {
    const d = (n: number) => new Date(2026, 0, n);
    expect(queueOrder([{ k: 'pc', position: null, vr: false, score: 90, created_at: d(1) }, { k: 'vrNincsPont', position: null, vr: true, score: null, created_at: d(1) }, { k: 'vr60uj', position: null, vr: true, score: 60, created_at: d(5) },
      { k: 'vr60', position: null, vr: true, score: 60, created_at: d(2) }, { k: 'kezi', position: 1, vr: false, score: null, created_at: d(9) }].map((x) => x)).map((x) => x.k)).toEqual(['kezi', 'vr60', 'vr60uj', 'vrNincsPont', 'pc']);
    await sugg(await game('Asztali Kaland', ['PC'], false)); await sugg(await game('Első VR')); await sugg(await game('Második VR')); const third = await sugg(await game('Harmadik VR'));
    expect(await names()).toEqual(['Első VR', 'Második VR', 'Harmadik VR', 'Asztali Kaland']);
    await expect(moveSuggestion(third, 'elso', tester)).rejects.toThrow(/jogosultság/);
    await moveSuggestion(third, 'fel', mark);
    expect(await names()).toEqual(['Első VR', 'Harmadik VR', 'Második VR', 'Asztali Kaland']);
    await moveSuggestion(third, 'elso', mark);
    expect(await names()).toEqual(['Harmadik VR', 'Első VR', 'Második VR', 'Asztali Kaland']);
    await sugg(await game('Később jött VR'));
    expect(await names()).toEqual(['Harmadik VR', 'Első VR', 'Második VR', 'Később jött VR', 'Asztali Kaland']);
    await moveSuggestion(third, 'le', mark);
    expect((await names()).slice(0, 2)).toEqual(['Első VR', 'Harmadik VR']);
    expect((await openSuggestions(mark)).some((s) => s.pinned)).toBe(true);
    await resetQueue(mark);
    expect((await names())[2]).toBe('Harmadik VR');
  });

  it('magától a sor elejéről oszt, csak a keretig; a következő a beküldés után megy; a határidők a sorrendet követik; betelt keretről nem szól', async () => {
    await setAutoAssign(true, admin);
    for (const n of ['Egyes VR', 'Kettes VR', 'Hármas VR']) await sugg(await game(n));
    expect(await autoAssignTick()).toEqual({ assigned: 2, escalated: 0 });
    const a = await q<{ id: string; name: string; due_on: string }>(`SELECT a.id, g.name, a.due_on::text FROM qa_assignments a JOIN games g ON g.id = a.game_id ORDER BY a.due_on`);
    expect(a.map((x) => x.name)).toEqual(['Egyes VR', 'Kettes VR']);
    expect(a[1].due_on).toBe(addWorkdays(a[0].due_on, 2));
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 0 });
    expect(await q(`SELECT 1 FROM notifications WHERE title = 'Teszt vár kiosztásra'`)).toHaveLength(0);
    await submitReport(a[0].id, tester, REPORT);
    expect(await autoAssignTick()).toEqual({ assigned: 1, escalated: 0 });
    expect(await names()).toEqual([]);
  });

  it('hozzáférés nélkül, csak bolti linkkel, rossz platformú kulccsal vagy elutasított játéknál nem oszt ki; egy közös értesítés, egyszer; utána a megjött kulccsal megy, Slackre is', async () => {
    await live(); await setAutoAssign(true, admin);
    const g = await game('Kulcsos VR'); await sugg(g, 'kulcs');
    await sugg(await game('Boltos VR'), 'link', 'https://store.steampowered.com/app/123/x');
    const no = await game('Elutasított VR'); await sugg(no); await q(`UPDATE games SET stage = 'elutasitott' WHERE id = $1`, [no]);
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 2 });
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 0 });
    expect(await q(`SELECT 1 FROM notifications WHERE title = 'Teszt vár kiosztásra' AND user_id = $1`, [admin.id])).toHaveLength(1);
    expect((await openSuggestions(admin)).find((s) => s.game_id === g)!.hold).toMatch(/Nincs hozzá szabad kulcs/);
    expect((await openSuggestions(admin)).find((s) => s.game_id === no)!.hold).toMatch(/nemet mondtunk/);
    await addKeys({ gameId: g, platform: 'steam', keys: 'PROBA-KULCS-00001' }, admin);          // PC-s kulcs, Questes tesztelő
    expect((await autoAssignTick()).assigned).toBe(0);
    await addKeys({ gameId: g, platform: 'meta_quest', keys: 'PROBA-KULCS-00002' }, admin);
    expect((await autoAssignTick()).assigned).toBe(1);
    const a = (await q1<{ id: string; platform: string }>(`SELECT id, platform FROM qa_assignments WHERE game_id = $1`, [g]))!;
    expect(a.platform).toBe('Meta Quest 3');
    expect(await q(`SELECT status FROM slack_outbox WHERE kind = 'qa_main' AND assignment_id = $1`, [a.id])).toEqual([{ status: 'pending' }]);   // 31.: a kulcskiadás előtt is
    expect(storeOnlyLink(LINK)).toBe(false);
    expect(testDevices({ platforms: ['Quest', 'Steam'], platform_group: 'vr' }, ['steam'], false)).toEqual(['pcvr']);
  });
});

describe('Kiosztás előtti figyelmeztetés (34–37.)', () => {
  it('betelt keret, nem megfelelő eszköz, nincs hozzáférés, másik platform kulcsa; rendben lévőnél semmi', async () => {
    const pc = await game('Asztali Kaland', ['PC'], false), vr = await game('Tiszta VR');
    expect(await assignWarnings({ gameId: vr, testerId: tester.id, buildUrl: LINK })).toEqual([]);
    expect((await assignWarnings({ gameId: pc, testerId: tester.id, buildUrl: LINK })).join()).toMatch(/nincs megfelelő eszköz: ehhez PC/);
    expect((await assignWarnings({ gameId: vr, testerId: tester.id })).join()).toMatch(/Nincs hozzá szabad kulcs/);
    await addKeys({ gameId: vr, platform: 'steam', keys: 'PROBA-KULCS-00003' }, admin);
    expect((await assignWarnings({ gameId: vr, testerId: tester.id, platform: 'Quest 3' })).join()).toMatch(/nem erre az eszközre/);
    await q(`UPDATE qa_tester_profiles SET max_open = 1`);
    await createAssignment({ gameId: pc, testerId: tester.id, buildUrl: LINK }, mark);
    expect((await assignWarnings({ gameId: vr, testerId: tester.id, buildUrl: LINK })).join()).toMatch(/már 1 nyitott teszten/);
    expect(await deviceFor(vr, tester.id, LINK)).toBe('Meta Quest 3');
  });
  it('a javaslatból osztva is szól; megerősítés után kiosztható', async () => {
    const id = await sugg(await game('Kulcs nélküli VR'), 'kulcs');
    expect((await suggestionWarnings(id, null)).join()).toMatch(/Nincs hozzá szabad kulcs/);
    await assignSuggestion(id, null, mark);
    const [i] = await qaInbox(mark);
    expect(i).toMatchObject({ no_access: true, slack_main: null });            // 36.: a listán is látszik
    expect(typeof qaPOST).toBe('function');
  });
});

describe('Slack-sor (32., 33., 39.)', () => {
  const task = async (n: string) => { const a = await createAssignment({ gameId: await game(n), testerId: tester.id, buildUrl: LINK }, mark); await enqueue('qa_main', a.id, `qa_main:${a.id}`); return a.id; };
  it('egyesével foglal: ha közben hiba van, a többi sorban marad', async () => {
    await live(); await task('Egy'); await task('Kettő');
    let sending = 0;
    setSlackFetchForTests(async (method) => { sending = Math.max(sending, (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM slack_outbox WHERE status = 'sending'`))!.n); return method === 'chat.postMessage' ? { ok: true, ts: `${Math.random()}`, channel: 'G' } : { ok: true }; });
    await processOutbox();
    expect(sending).toBe(1);
    expect(await q(`SELECT DISTINCT status FROM slack_outbox`)).toEqual([{ status: 'sent' }]);
  });
  it('visszavont teszt üzenete a leállítás feloldása után sem megy ki; a sikertelen látszik a listán', async () => {
    await live(); const id = await task('Visszavont');
    await setSlackSettings({ paused: true }, admin.id);
    await cancelAssignment(id, mark);
    await setSlackSettings({ paused: false }, admin.id);
    await processOutbox();
    expect(calls).toEqual([]);
    const b = await task('Hibás'); fail = 'not_in_channel';
    await processOutbox();
    expect((await qaInbox(mark)).find((x) => x.id === b)!.slack_main).toBe('failed');
  });
  it('közben beküldött tesztről nem megy ki új feladatüzenet', async () => {
    await live(); const id = await task('Kész'); await startAssignment(id, tester); await submitReport(id, tester, REPORT);
    await processOutbox();
    expect(calls.filter((c) => c.method === 'chat.postMessage')).toEqual([]);
  });
});

describe('Kulcs visszavonása, határidő (38., 40.)', () => {
  it('visszavont kulcs lekerül a feladatról, és adható másik', async () => {
    const g = await game('Kulcscsere VR');
    await addKeys({ gameId: g, platform: 'meta_quest', keys: 'PROBA-KULCS-00004\nPROBA-KULCS-00005' }, admin);
    const a = await createAssignment({ gameId: g, testerId: tester.id, platform: 'Quest 3' }, mark);
    const ks = await listKeys(admin, g);
    await attachKey(a.id, ks[0].id, admin); await approveKeyRelease(a.id, admin);
    await revokeKey(ks[0].id, admin);
    expect((await assignmentView(a.id, admin))!.keyState).toBe('nincs');
    await attachKey(a.id, ks[1].id, admin); await approveKeyRelease(a.id, admin);
    expect((await assignmentView(a.id, admin))!.keyState).toBe('elerheto');
    await expect(revokeKey(ks[0].id, admin)).rejects.toThrow();
  });
  it('a határidő módosítható (tesztelő nem), a tesztelő értesül; a lejártról 3 munkanaponként szól újra; a Ma oldalon is látszik', async () => {
    const a = await createAssignment({ gameId: await game('Lejáró VR'), testerId: tester.id, buildUrl: LINK }, mark);
    await q(`UPDATE qa_assignments SET due_on = '2026-12-01' WHERE id = $1`, [a.id]);
    const at = (d: string) => runQaReminders(new Date(`2026-12-${d}T10:00:00Z`));
    expect((await at('02')).overdue).toBe(1);
    expect((await at('03')).overdue).toBe(0); expect((await at('04')).overdue).toBe(0);
    expect((await at('07')).overdue).toBe(1);                                    // szerda + 3 munkanap = hétfő
    expect((await waitingItems({ id: admin.id, role: 'admin' } as never)).find((w) => w.key === 'lejart')).toMatchObject({ n: 1, href: '/teszteles?lejart=1' });
    await expect(setDue(a.id, addWorkdays(today(), 3), tester)).rejects.toThrow(/jogosultság/);
    await expect(setDue(a.id, '2020-01-01', mark)).rejects.toThrow(/mai napnál/);
    await setDue(a.id, addWorkdays(today(), 3), mark);
    expect(await q1(`SELECT due_on::text AS d, overdue_on FROM qa_assignments WHERE id = $1`, [a.id])).toEqual({ d: addWorkdays(today(), 3), overdue_on: null });
    expect(await q(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Új határidő a teszthez'`, [tester.id])).toHaveLength(1);
    expect(await nextDue(tester.id)).toBe(addWorkdays(addWorkdays(today(), 3), 2));
  });
});

describe('Quest-build felismerése (Dani 2026-12-29)', () => {
  it('„build … for Meta Quest” nem Windows-build, akkor sem, ha a levélben máshol „standalone” szerepel; a valódi Windows-build az marad', () => {
    const quest = "Here's an early playable build of Neon Marching\nBand for Meta Quest:\nhttps://drive.google.com/file/d/proba/view\n\nLater this may lead to a standalone wellness product.";
    expect(windowsOnlyBuild(quest)).toBe(false);
    expect(accessFrom(quest, [])).toMatchObject({ access: 'link', buildUrl: 'https://drive.google.com/file/d/proba/view' });
    expect(accessFrom('Here is a playable standalone build: https://drive.google.com/file/d/proba2/view', [])).toBeNull();
    expect(accessFrom('The playable Windows build is here: https://drive.google.com/file/d/proba3/view. We are planning a build for Quest later.', [])).toBeNull();
  });
});
