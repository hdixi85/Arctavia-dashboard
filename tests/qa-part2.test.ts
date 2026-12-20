import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, mergeGames } from '@/lib/games';
import type { Role } from '@/lib/permissions';
import { addKeys, approveKeyRelease, attachKey, createAssignment, listKeys } from '@/lib/qa';
import { setSlackFetchForTests, setSlackRespondForTests, type SlackResult } from '@/lib/slack/client';
import { handleInteraction } from '@/lib/slack/inbound';
import { mainMessage, shortBlurb } from '@/lib/slack/messages';
import { devStageText, processOutbox } from '@/lib/slack/outbox';
import { setSlackSettings } from '@/lib/slack/settings';
import { mapSlackUser } from '@/lib/slack/admin';
import { accessFrom, assignSuggestion, AUTO_BRIEF, autoAssignEnabled, autoAssignTick, dismissSuggestion, hasKeyPattern, neededDevices, openSuggestions, pickTester,
  saveProfile, scanQaSuggestions, setAutoAssign, trustedBuildLink, type TesterCand } from '@/lib/qa-auto';
import { addImage, addLink as addQaLink, imageBytes, imageMime, listFiles, MAX_IMAGES, removeFile, safeLink } from '@/lib/qa-files';
import { setStop } from '@/lib/stops';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * QA 2. rész (Dani 2026-12-20, „Kezdheted”; döntései: „Privát gomb”, „Magától megy ki”, „Igen, alapból kikapcsolva”).
 * Leírás 8. és 8.1–8.2. Valódi Slack-hívás nincs: a kliens tesztkapcsolóval rögzít.
 */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A, other: A;
const KEY = 'SECRT-KEYBB-QQ987';
const CH = 'G0QATEST1';
const TEAM = 'T0TEAM001';
let calls: { method: string; body: Record<string, unknown> }[] = [];
let responds: { url: string; body: Record<string, unknown> }[] = [];
let tsSeq = 0;

async function mkUser(email: string, name: string, role: Role): Promise<A> {
  const id = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, 'x', $3) RETURNING id`, [email, name, role]))!.id;
  return { id, role, tabs: [] };
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = await mkUser('teszt1@example.com', 'Teszt Elek', 'tesztelo');
  other = await mkUser('teszt2@example.com', 'Próba Panna', 'tesztelo');
  calls = []; responds = []; tsSeq = 0;
  setSlackFetchForTests(async (method, body): Promise<SlackResult> => {
    calls.push({ method, body });
    if (method === 'chat.postMessage') return { ok: true, ts: `1700000000.00${++tsSeq}`, channel: CH };
    if (method === 'chat.getPermalink') return { ok: true, permalink: 'https://example.slack.com/archives/G0QATEST1/p1' };
    return { ok: true };
  });
  setSlackRespondForTests(async (url, body) => { responds.push({ url, body }); });
});
afterEach(() => { setSlackFetchForTests(null); setSlackRespondForTests(null); });
afterAll(closePool);

async function liveSlack() {
  await setSlackSettings({ channelId: CH, teamId: TEAM, live: true, channelCheck: 'ok', appUrl: 'https://desk.example' }, admin.id);
  await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
  await mapSlackUser(other.id, 'U0OTHER01', admin.id);
}
/** Kiosztott feladat kulccsal (+ opcionálisan build-linkkel), a kulcs kiadása jóváhagyva → főüzenet kiment. */
async function liveTask(opts: { buildUrl?: string; approve?: boolean; key?: boolean } = {}) {
  const g = await createGame({ name: 'Frost Arena', origin: 'kezi', genre: 'kooperatív VR-akció' });
  await q(`UPDATE games SET release_state = 'early access', has_demo = true, trailer = $2 WHERE id = $1`,
    [g, JSON.stringify({ store: 'steam', mp4: 'https://video.akamai.steamstatic.com/store_trailers/1/movie480.mp4', page: 'https://store.steampowered.com/app/1' })]);
  const a = await createAssignment({ gameId: g, testerId: tester.id, build: '0.9', platform: 'Quest 3', buildUrl: opts.buildUrl ?? '',
    brief: 'Kooperatív hullámtúlélés két játékosnak. Főleg a közelharcot és a komfortot nézd. A harmadik mondat. Ez már nem kerül be.' }, mark);
  if (opts.key !== false) {
    await addKeys({ gameId: g, platform: 'meta_quest', keys: KEY }, admin);
    await attachKey(a.id, (await listKeys(admin, g))[0].id, admin);
  }
  if (opts.approve !== false && opts.key !== false) await approveKeyRelease(a.id, admin);
  return { gameId: g, id: a.id };
}
const click = (id: string, user: string, action = 'qa_get_key') => ({ type: 'block_actions', team: { id: TEAM }, user: { id: user }, channel: { id: CH }, trigger_id: 't1',
  response_url: 'https://hooks.slack.com/actions/x', actions: [{ action_id: action, value: id }] });

describe('Slack-főüzenet: leírás, fejlesztési állapot, videó, tesztelő; kulcs / build nincs benne', () => {
  it('rövid leírás legfeljebb 3 mondat; állapot az adatlapról; csak a bolt nyilvános trailere', async () => {
    expect(shortBlurb('Egy. Kettő! Három? Négy.')).toBe('Egy. Kettő! Három?');
    expect(shortBlurb('')).toBe('');
    expect(shortBlurb('x'.repeat(500))).toHaveLength(400);
    expect(devStageText('early access', true)).toBe('Early Access, demó elérhető');
    expect(devStageText('', false)).toBe('');
    expect(devStageText('hamarosan', false)).toBe('hamarosan megjelenik');
    // nem https vagy Slack-formázást törő cím nem kerül be
    const m = JSON.stringify(mainMessage({ assignmentId: 'x', gameName: 'G', storeUrl: null, platform: '', build: '', genre: '', dueOn: '2026-12-30', status: 'assigned',
      testerName: 'T', testerSlack: null, appUrl: 'https://d', retest: false, videoUrl: 'javascript:alert(1)', hasAccess: false }));
    expect(m).not.toContain('javascript');
    expect(m).not.toContain('qa_get_key');                                     // hozzáférés nélkül nincs gomb
  });

  it('éles: a főüzenetben leírás, állapot, trailer, tesztelő-megjelölés és a privát gomb – kulcs és build-link soha', async () => {
    await liveSlack();
    await liveTask({ buildUrl: 'https://builds.example/secret-build.zip' });
    await processOutbox();
    const main = JSON.stringify(calls[0].body);
    expect(calls[0].method).toBe('chat.postMessage');
    expect(main).toContain('Kooperatív hullámtúlélés két játékosnak. Főleg a közelharcot és a komfortot nézd. A harmadik mondat.');
    expect(main).not.toContain('Ez már nem kerül be');
    expect(main).toContain('Hol tart a fejlesztés: Early Access, demó elérhető');
    expect(main).toContain('movie480.mp4');
    expect(main).toContain('<@U0TESTER1>');
    expect(main).toContain('qa_get_key');
    expect(main).not.toContain(KEY);
    expect(main).not.toContain('secret-build');
    expect(calls[0].body.unfurl_links).toBe(false);
  });
});

describe('„Kulcs / build lekérése” – privát gomb (8.1/2)', () => {
  it('a kijelölt tesztelő privát (ephemeral) választ kap a kulccsal és a build-linkkel; a csatornába / naplóba / outboxba nem kerül', async () => {
    await liveSlack();
    const t = await liveTask({ buildUrl: 'https://builds.example/secret-build.zip' });
    await processOutbox();
    calls = [];
    await handleInteraction(click(t.id, 'U0TESTER1') as never);
    expect(calls).toHaveLength(0);                                              // nincs chat.postMessage – csak a response_url
    expect(responds).toHaveLength(1);
    expect(responds[0].body).toMatchObject({ response_type: 'ephemeral', replace_original: false, unfurl_links: false });
    expect(String(responds[0].body.text)).toContain(KEY);
    expect(String(responds[0].body.text)).toContain('secret-build.zip');
    const leaked = await q1<{ n: number }>(`SELECT
        (SELECT count(*) FROM slack_outbox WHERE preview LIKE '%' || $1 || '%') + (SELECT count(*) FROM slack_events WHERE payload::text LIKE '%' || $1 || '%')
        + (SELECT count(*) FROM audit_log WHERE details::text LIKE '%' || $1 || '%') AS n`, [KEY]);
    expect(Number(leaked!.n)).toBe(0);
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'qa_access_slack'`)).toBeTruthy();
    expect((await q1<{ revealed_count: number }>(`SELECT revealed_count FROM game_keys`))!.revealed_count).toBe(1);
    expect((await q1<{ status: string }>(`SELECT status FROM qa_assignments WHERE id = $1`, [t.id]))!.status).toBe('in_progress');
  });

  it('más tesztelő, hozzá nem rendelt Slack-fiók, idegen workspace / csatorna: nem kap kulcsot', async () => {
    await liveSlack();
    const t = await liveTask();
    await handleInteraction(click(t.id, 'U0OTHER01') as never);
    await handleInteraction(click(t.id, 'U0NOBODY1') as never);
    await handleInteraction({ ...click(t.id, 'U0TESTER1'), team: { id: 'T0OTHER01' } } as never);
    await handleInteraction({ ...click(t.id, 'U0TESTER1'), channel: { id: 'C0OTHER01' } } as never);
    expect(JSON.stringify(responds)).not.toContain(KEY);
    expect(responds.map((r) => r.body.response_type)).toEqual(['ephemeral', 'ephemeral', 'ephemeral']);
    expect((await q1<{ revealed_count: number }>(`SELECT revealed_count FROM game_keys`))!.revealed_count).toBe(0);
  });

  it('jóváhagyás előtt nincs kulcs; visszavont kulcsnál hibaüzenet; kulcs nélkül a build-link megy', async () => {
    await liveSlack();
    const t = await liveTask({ approve: false });
    await handleInteraction(click(t.id, 'U0TESTER1') as never);
    expect(String(responds[0].body.text)).toMatch(/még nem hagyták jóvá/);
    await approveKeyRelease(t.id, admin);
    await q(`UPDATE game_keys SET status = 'visszavonva'`);
    await handleInteraction(click(t.id, 'U0TESTER1') as never);
    expect(String(responds[1].body.text)).toMatch(/visszavonták/);
    expect(JSON.stringify(responds)).not.toContain(KEY);
    const t2 = await (async () => {
      const g = await createGame({ name: 'Demo Only', origin: 'kezi' });
      return createAssignment({ gameId: g, testerId: tester.id, buildUrl: 'https://builds.example/demo.zip' }, mark);
    })();
    await handleInteraction(click(t2.id, 'U0TESTER1') as never);
    expect(String(responds[2].body.text)).toContain('demo.zip');
  });

  it('lezárt (beküldött / visszavont) feladatnál nincs hozzáférés', async () => {
    await liveSlack();
    const t = await liveTask();
    await q(`UPDATE qa_assignments SET status = 'cancelled' WHERE id = $1`, [t.id]);
    await handleInteraction(click(t.id, 'U0TESTER1') as never);
    expect(String(responds[0].body.text)).toMatch(/lezárult/);
    expect(JSON.stringify(responds)).not.toContain(KEY);
  });
});


// ---------------------------------------------------------------------------------------------
// „Tesztelésre javasolt” + tesztelő-profil + automatikus kiosztás (alapból KI)
// ---------------------------------------------------------------------------------------------
let msgSeq = 0;
async function mail(gameId: string, body: string, o: { attachments?: string[]; daysAgo?: number } = {}) {
  const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('demo', $1, 'Our VR game', $2) RETURNING id`,
    [`qa-th-${++msgSeq}`, gameId]))!.id;
  const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, attachments, sent_at)
    VALUES ($1, $2, 'in', 'dev@studio.example', 'Dev', '{info@arctavia.games}', 'Our VR game', $3, $4, now() - make_interval(days => $5)) RETURNING id`,
    [th, `qa-m-${msgSeq}`, body, JSON.stringify((o.attachments ?? []).map((name) => ({ name, size: 1, mimeType: 'application/octet-stream' }))), o.daysAgo ?? 0]))!.id;
  return { threadId: th, messageId: m };
}
const questGame = (name = 'Neon Drift') => createGame({ name, origin: 'pitch', platforms: ['Quest'], vr: true, genre: 'Arcade racing' });
async function profile(u: A, p: { devices?: string[]; vrExperience?: 'kezdo' | 'halado' | 'profi'; genres?: string[]; available?: boolean; maxOpen?: number }) {
  await saveProfile(u.id, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 2, ...p }, { id: admin.id, role: 'admin', tabs: [] });
}
const LINK_MAIL = 'Hi! Here is the playable build for the review: https://studio.itch.io/neon-drift-beta (password in the next mail). Cheers';

describe('Tesztelésre javasolt – felismerés', () => {
  it('megbízható tárhely, kulcs-formátum, melléklet; csak ígéret → nincs javaslat', () => {
    expect(trustedBuildLink('see https://evil.example.com/build.apk and https://drive.google.com/file/d/abc/view.')).toBe('https://drive.google.com/file/d/abc/view');
    expect(trustedBuildLink('http://studio.itch.io/x (no https)')).toBeNull();
    expect(trustedBuildLink('store https://store.steampowered.com/app/1/X/ build https://x.itch.io/y')).toBe('https://x.itch.io/y');   // a bolti oldal a végén
    expect(trustedBuildLink('https://itch.io.evil.com/x')).toBeNull();
    expect(hasKeyPattern('your key: ABCDE-FGHIJ-KLMNO')).toBe(true);
    expect(hasKeyPattern('call me at 0036-1234-5678')).toBe(false);   // telefonszám nem kulcs
    expect(hasKeyPattern('order 12345-67890-11111')).toBe(false);     // betű nélkül nem kulcs
    expect(accessFrom('We will send you a playable build next week.', [])).toBeNull();
    expect(accessFrom(LINK_MAIL, [])).toMatchObject({ access: 'link', buildUrl: 'https://studio.itch.io/neon-drift-beta' });
    expect(accessFrom('Here is a Steam key for the demo: ABCDE-FGHIJ-KLMNO', [])).toMatchObject({ access: 'kulcs', buildUrl: '' });
    expect(accessFrom('Attached is the Quest build.', ['NeonDrift_0.9.apk'])).toMatchObject({ access: 'melleklet' });
    expect(accessFrom('Check our Steam page: https://store.steampowered.com/app/1/X/', [])).toBeNull();   // build-említés nélküli bolti link nem hozzáférés
  });

  it('új javaslat a játékhoz (link), értesítés az embereknek; nem duplikál; nyitott feladatnál nincs', async () => {
    const g = await questGame();
    await mail(g, LINK_MAIL);
    expect(await scanQaSuggestions()).toBe(1);
    expect(await scanQaSuggestions()).toBe(0);
    const s = await q1<{ access: string; build_url: string; status: string }>(`SELECT access, build_url, status FROM qa_suggestions WHERE game_id = $1`, [g]);
    expect(s).toMatchObject({ access: 'link', build_url: 'https://studio.itch.io/neon-drift-beta', status: 'nyitott' });
    const n = await q<{ title: string; user_id: string }>(`SELECT title, user_id FROM notifications WHERE title = 'Tesztelésre javasolt'`);
    expect(n.map((x) => x.user_id).sort()).toEqual([admin.id, mark.id].sort());
    // második játék, de már van rá nyitott tesztfeladat → nincs javaslat
    const g2 = await questGame('Iron Peak');
    await createAssignment({ gameId: g2, testerId: tester.id }, mark);
    await mail(g2, LINK_MAIL);
    expect(await scanQaSuggestions()).toBe(0);
    // csak ígéret → nincs; 30 napnál régebbi levél → nincs
    const g3 = await questGame('Sky Fort');
    await mail(g3, 'We are preparing a playable build, will share soon.');
    const g4 = await questGame('Old Mine');
    await mail(g4, LINK_MAIL, { daysAgo: 40 });
    expect(await scanQaSuggestions()).toBe(0);
  });

  it('kulcs a levélben: a nyers kulcs sehova nem kerül (javaslat, értesítés, napló)', async () => {
    const g = await questGame();
    await mail(g, 'Here is a Steam key for the demo: ZXCVB-ASDFG-QWERT – enjoy!');
    expect(await scanQaSuggestions()).toBe(1);
    const dump = JSON.stringify([await q(`SELECT * FROM qa_suggestions`), await q(`SELECT * FROM notifications`), await q(`SELECT * FROM audit_log`)]);
    expect(dump).not.toContain('ZXCVB');
    expect((await q1<{ access: string }>(`SELECT access FROM qa_suggestions`))!.access).toBe('kulcs');
  });

  it('elvetés után ugyanarra a levélre nem jön újra; újabb levél (új build) újra javasol', async () => {
    const g = await questGame();
    await mail(g, LINK_MAIL, { daysAgo: 2 });
    await scanQaSuggestions();
    const s = (await q1<{ id: string }>(`SELECT id FROM qa_suggestions`))!.id;
    await expect(dismissSuggestion(s, tester)).rejects.toThrow(/Admin vagy Csapattag/);
    await dismissSuggestion(s, mark);
    expect(await scanQaSuggestions()).toBe(0);
    await mail(g, 'New build 0.10 is up: https://studio.itch.io/neon-drift-beta2');
    expect(await scanQaSuggestions()).toBe(1);
  });
});

describe('Tesztelő kiválasztása (eszköz, tapasztalat, műfaj, elérhetőség, leterheltség)', () => {
  const c = (id: string, p: Partial<TesterCand>): TesterCand => ({ id, name: id, devices: ['quest3'], vr_experience: 'halado', genres: [], available: true, max_open: 2, open: 0, ...p });
  const quest = { platforms: ['Quest'], platform_group: 'vr', genre: 'Arcade racing' };
  it('eszköz kötelező, nem ráérő és teli kimarad; utána tapasztalat + műfaj − terhelés', () => {
    expect(neededDevices(['Quest'], 'vr')).toContain('quest2');
    expect(neededDevices(['PS VR2'], 'vr')).toEqual(['psvr2']);
    expect(neededDevices(['Steam'], 'vr')).toEqual(['pcvr']);
    expect(neededDevices([], 'egyeb')).toEqual([]);
    const r = pickTester([c('psvr', { devices: ['psvr2'], vr_experience: 'profi' }), c('away', { available: false, vr_experience: 'profi' }),
      c('full', { open: 2, vr_experience: 'profi' }), c('kezdo', { vr_experience: 'kezdo' }), c('racer', { genres: ['racing'] })], quest);
    expect(r.tester?.id).toBe('racer');
    expect(r.tester && r.reasons.join(' ')).toContain('kedvelt műfaj: racing');
    const busy = pickTester([c('a', { vr_experience: 'profi', open: 1 }), c('b', { vr_experience: 'halado', open: 0 })], quest);
    expect(busy.tester?.id).toBe('b');   // 2 − 1,5 < 1
    const none = pickTester([c('psvr', { devices: ['psvr2'] }), c('away', { available: false })], quest);
    expect(none.tester).toBeNull();
    expect(!none.tester && none.why).toMatch(/nincs megfelelő eszköze \(Meta Quest\).*nem ér rá/);
    expect(pickTester([c('nodev', { devices: [] })], { platforms: [], platform_group: 'egyeb', genre: '' }).tester).toBeNull();
  });

  it('profil: a tesztelő csak a saját „ráérek” kapcsolóját állíthatja', async () => {
    await saveProfile(tester.id, { available: false }, tester);
    expect((await q1<{ available: boolean }>(`SELECT available FROM qa_tester_profiles WHERE user_id = $1`, [tester.id]))!.available).toBe(false);
    await expect(saveProfile(tester.id, { devices: ['psvr2'] }, tester)).rejects.toThrow(/csak azt állíthatod/);
    await expect(saveProfile(other.id, { available: false }, tester)).rejects.toThrow(/Admin vagy Csapattag/);
    await saveProfile(other.id, { devices: ['quest3', 'nincs-ilyen'], genres: [' akció ', 'akció'] }, mark);
    expect(await q1(`SELECT devices, genres FROM qa_tester_profiles WHERE user_id = $1`, [other.id])).toEqual({ devices: ['quest3'], genres: ['akció'] });
  });
});

describe('Egy kattintásos kiosztás és automatikus kiosztás (alapból KI)', () => {
  it('alapból KI: a worker nem oszt ki; kézzel egy kattintás a javasolt tesztelőnek, a link átkerül, a brief nem a levélből jön', async () => {
    await profile(tester, {});
    const g = await questGame();
    await mail(g, LINK_MAIL);
    await scanQaSuggestions();
    expect(await autoAssignEnabled()).toBe(false);
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 0 });
    expect(await q(`SELECT 1 FROM qa_assignments`)).toHaveLength(0);
    const [s] = await openSuggestions(mark);
    expect(s.proposal?.testerName).toBe('Teszt Elek');
    expect(await openSuggestions(tester)).toEqual([]);
    await expect(assignSuggestion(s.id, null, tester)).rejects.toThrow(/Admin vagy Csapattag/);
    await assignSuggestion(s.id, null, mark);
    const a = await q1<{ tester_id: string; build_url: string; brief: string; assigned_by: string; platform: string }>(`SELECT tester_id, build_url, brief, assigned_by, platform FROM qa_assignments`);
    expect(a).toMatchObject({ tester_id: tester.id, build_url: 'https://studio.itch.io/neon-drift-beta', brief: AUTO_BRIEF, assigned_by: mark.id, platform: 'Meta Quest 3' });
    expect(a!.brief).not.toContain('password');
    expect((await q1<{ status: string }>(`SELECT status FROM qa_suggestions`))!.status).toBe('kiosztva');
    await expect(assignSuggestion(s.id, null, mark)).rejects.toThrow(/már elintézték/);
  });

  it('bekapcsolni csak admin tudja; bekapcsolva kioszt (napló, értesítés, Slack-sor linknél), AUTO jelöléssel', async () => {
    await liveSlack();
    await profile(tester, {});
    await expect(setAutoAssign(true, mark)).rejects.toThrow(/csak Admin/);
    await setAutoAssign(true, admin);
    const g = await questGame();
    await mail(g, LINK_MAIL);
    await scanQaSuggestions();
    expect(await autoAssignTick()).toEqual({ assigned: 1, escalated: 0 });
    const a = await q1<{ id: string; assigned_by: string | null; tester_id: string }>(`SELECT id, assigned_by, tester_id FROM qa_assignments`);
    expect(a).toMatchObject({ assigned_by: null, tester_id: tester.id });
    expect(await q1(`SELECT action, user_id FROM audit_log WHERE action = 'qa_auto_assigned'`)).toEqual({ action: 'qa_auto_assigned', user_id: null });
    expect(await q1(`SELECT 1 AS x FROM notifications WHERE user_id = $1 AND title = 'Új tesztfeladat' AND body LIKE '%automatikus kiosztás%'`, [tester.id])).toEqual({ x: 1 });
    expect(await q(`SELECT kind FROM slack_outbox WHERE assignment_id = $1`, [a!.id])).toEqual([{ kind: 'qa_main' }]);
    const inbox = await (await import('@/lib/qa')).qaInbox(mark);
    expect(inbox[0].auto).toBe(true);
    // a Slack-főüzenetben nincs build-link (csak a privát gombbal kérhető)
    await processOutbox();
    const post = calls.find((x) => x.method === 'chat.postMessage');
    expect(JSON.stringify(post?.body)).not.toContain('neon-drift-beta');
  });

  it('nincs szabad tesztelő → egyszer szól, nyitva marad; melléklet magától nem kerül kiosztásra; vészleállításnál semmi', async () => {
    await setAutoAssign(true, admin);
    await profile(tester, { available: false });
    const g = await questGame();
    await mail(g, LINK_MAIL);
    const g2 = await questGame('Iron Peak');
    await mail(g2, 'Attached is the Quest build.', { attachments: ['IronPeak.apk'] });
    await scanQaSuggestions();
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 1 });
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 0 });
    expect(await q(`SELECT 1 FROM notifications WHERE title = 'Nincs szabad tesztelő' AND user_id = $1`, [admin.id])).toHaveLength(1);
    expect((await q1<{ auto_note: string }>(`SELECT auto_note FROM qa_suggestions WHERE game_id = $1`, [g]))!.auto_note).toMatch(/nem ér rá/);
    await saveProfile(tester.id, { available: true }, tester);
    await setStop('workers', true, { id: admin.id, role: 'admin' }, 'próba');
    expect(await autoAssignTick()).toEqual({ assigned: 0, escalated: 0 });
    await setStop('workers', false, { id: admin.id, role: 'admin' });
    expect(await autoAssignTick()).toEqual({ assigned: 1, escalated: 0 });
    expect(await q(`SELECT game_id FROM qa_assignments`)).toEqual([{ game_id: g }]);   // a melléklet nem
    expect((await q1<{ status: string }>(`SELECT status FROM qa_suggestions WHERE game_id = $1`, [g2]))!.status).toBe('nyitott');
  });

  it('játék-összevonásnál két nyitott javaslatból egy marad', async () => {
    const g = await questGame(), g2 = await questGame('Neon Drift VR');
    await mail(g, LINK_MAIL); await mail(g2, LINK_MAIL);
    expect(await scanQaSuggestions()).toBe(2);
    await mergeGames(g, g2, admin.id);
    expect(await q(`SELECT status FROM qa_suggestions WHERE game_id = $1 ORDER BY status`, [g])).toEqual([{ status: 'elvetve' }, { status: 'nyitott' }]);
  });
});


describe('Csatolmány: képernyőkép + videó- / hibajegy-link (V1.8 8.)', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50, 2)]);
  const task = async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    return (await createAssignment({ gameId: g, testerId: tester.id }, mark)).id;
  };
  it('típus a fájl elejéből; https-link', () => {
    expect(imageMime(PNG)).toBe('image/png');
    expect(imageMime(JPG)).toBe('image/jpeg');
    expect(imageMime(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(imageMime(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]))).toBe('image/webp');
    expect(safeLink('https://youtu.be/abc')).toBe('https://youtu.be/abc');
    expect(safeLink('http://x.example/a')).toBeNull();
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink('https://a.example/x y')).toBeNull();
  });

  it('csak a kijelölt tesztelő tölt fel, nyitott feladatnál; láthatja ő és Admin / Csapattag, más tesztelő nem', async () => {
    const id = await task();
    const r = await addImage(id, tester, { name: 'bug<1>.png', base64: PNG.toString('base64') });
    await addQaLink(id, tester, { kind: 'video', url: 'https://youtu.be/abc', note: 'fagyás 2:10-nél' });
    await expect(addImage(id, mark, { name: 'x.png', base64: PNG.toString('base64') })).rejects.toThrow(/kijelölt tesztelő/);
    await expect(addImage(id, other, { name: 'x.png', base64: PNG.toString('base64') })).rejects.toThrow(/kijelölt tesztelő/);
    await expect(addImage(id, tester, { name: 'x.svg', base64: Buffer.from('<svg/>').toString('base64') })).rejects.toThrow(/PNG, JPEG vagy WebP/);
    await expect(addImage(id, tester, { name: 'big.png', base64: Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]).toString('base64') })).rejects.toThrow(/2 MB/);
    await expect(addQaLink(id, tester, { kind: 'hibajegy', url: 'http://jira.example/1' })).rejects.toThrow(/https/);
    const list = await listFiles(id, mark);
    expect(list?.map((f) => [f.kind, f.name])).toEqual([['kep', 'bug_1_.png'], ['video', '']]);
    expect(await listFiles(id, other)).toBeNull();
    expect((await imageBytes(id, r.id, admin))?.mime).toBe('image/png');
    expect(await imageBytes(id, r.id, other)).toBeNull();
    // a nyers kép a naplóba nem kerül
    expect(JSON.stringify(await q(`SELECT details FROM audit_log WHERE action = 'qa_file_added'`))).not.toContain(PNG.toString('base64').slice(0, 20));
  });

  it('legfeljebb 6 kép; lezárt feladatnál nem adható hozzá és nem törölhető', async () => {
    const id = await task();
    for (let i = 0; i < MAX_IMAGES; i++) await addImage(id, tester, { name: `${i}.jpg`, base64: JPG.toString('base64') });
    await expect(addImage(id, tester, { name: 'x.jpg', base64: JPG.toString('base64') })).rejects.toThrow(/legfeljebb 6/);
    const [first] = (await listFiles(id, tester))!;
    await removeFile(id, first.id, tester);
    expect(await listFiles(id, tester)).toHaveLength(MAX_IMAGES - 1);
    await q(`UPDATE qa_assignments SET status = 'submitted' WHERE id = $1`, [id]);
    await expect(addQaLink(id, tester, { kind: 'video', url: 'https://youtu.be/x' })).rejects.toThrow(/lezárult/);
    const [second] = (await listFiles(id, tester))!;
    await expect(removeFile(id, second.id, tester)).rejects.toThrow(/lezárult/);
  });
});
