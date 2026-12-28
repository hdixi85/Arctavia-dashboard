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
import { createFollowUps } from '@/lib/followup';
import { preview } from '@/lib/send';
import { closeQaFeedback, latestQaSummary, prepareQaFeedback, qaSummariesPending } from '@/lib/qa-feedback';
import { autoBlockNow } from '@/lib/autonomy';
import { RUBRIC_VERSION } from '@/lib/publisher-score';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { POST as qaSumPOST } from '@/app/api/ingest/qa-summaries/route';
import { POST as briefPOST } from '@/app/api/ingest/briefing/route';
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
    // Dani 2026-12-22: Windows-buildet nem próbálunk ki → nincs tesztjavaslat; mellette Steam-kulcs vagy APK esetén igen
    expect(accessFrom('Here is our Windows build: https://drive.google.com/file/d/abc/view', [])).toBeNull();
    expect(accessFrom('The playable build is attached.', ['Game.exe'])).toBeNull();
    expect(accessFrom('Windows build: https://drive.google.com/file/d/abc/view or a Steam key: ABCDE-FGHIJ-KLMN1', [])).toMatchObject({ alsoKey: true });
    expect(accessFrom('Windows and Quest: the playable build is attached.', ['Game.apk'])).toMatchObject({ access: 'melleklet' });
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
    expect(!none.tester && none.why).toBe('psvr profiljában nincs megfelelő eszköz (Meta Quest kell); away most nem ér rá.');
    const full = pickTester([c('full', { open: 2 })], quest);
    expect(!full.tester && full.why).toBe('full már 2 nyitott teszten dolgozik (egyszerre legfeljebb 2 lehet nála).');
    const many = pickTester(['a', 'b', 'c', 'd', 'e', 'f'].map((x) => c(x, { available: false })), quest);
    expect(!many.tester && many.why).toMatch(/^a most nem ér rá; .*d most nem ér rá; és még 2 tesztelő sem kaphatja meg\.$/);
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
    expect(await q(`SELECT 1 FROM notifications WHERE title = 'Teszt vár kiosztásra' AND user_id = $1`, [admin.id])).toHaveLength(1);
    // az ok a kártyán név szerint, frissen; a régi, megjegyzésbe írt ok nem látszik
    await q(`UPDATE qa_suggestions SET auto_note = 'Nincs szabad tesztelő: 1 tesztelő tele van.' WHERE game_id = $1`, [g]);
    const card = async () => (await openSuggestions(admin)).find((x) => x.game_id === g)!;
    expect(await card()).toMatchObject({ proposal: null, why: 'Teszt Elek most nem ér rá.', auto_note: '' });
    await saveProfile(tester.id, { available: true }, tester);
    expect(await card()).toMatchObject({ why: null, proposal: { testerName: 'Teszt Elek' } });   // ha már van szabad, nem ír akadályt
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

// ---------------------------------------------------------------------------------------------
// 4. lépés: Claude-összefoglaló + fejlesztői visszajelzés (Dani: „Magától megy ki”, a téma alapból KI)
// ---------------------------------------------------------------------------------------------
const DEV_IN = 'Hi! Here is our VR game, the playable build link was in the previous mail. Looking forward to your thoughts.';
async function devThread(gameId: string, inbound = DEV_IN) {
  const pid = `fb-th-${++msgSeq}`;
  const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id, state, is_pitch) VALUES ('demo', $1, 'Our VR game', $2, 'megvalaszolva', true) RETURNING id`, [pid, gameId]))!.id;
  const mi = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
    VALUES ($1, $2, 'in', 'dev@studio.example', 'Mira', '{info@arctavia.games}', 'Our VR game', $3, now() - interval '5 days') RETURNING id`, [th, `${pid}-in`, inbound]))!.id;
  const mo = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
    VALUES ($1, $2, 'out', 'info@arctavia.games', 'Arctavia', '{dev@studio.example}', 'Re: Our VR game', 'Hi Mira, thanks, our team will test the build.', now() - interval '4 days') RETURNING id`, [th, `${pid}-out`]))!.id;
  await q(`UPDATE mail_threads SET last_message_id = $2, last_inbound_id = $3, last_message_at = now() - interval '4 days' WHERE id = $1`, [th, mo, mi]);
  return { threadId: th, providerThreadId: pid, inboundPid: `${pid}-in` };
}
type Scores = Partial<Record<'s_gameplay' | 's_visual' | 's_technical' | 's_vr' | 's_unique' | 's_replay' | 's_commercial', number>>;
async function report(gameId: string, who: A, o: { critical?: boolean; status?: string; s?: Scores; strengths?: string; bugs?: string } = {}) {
  const a = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $3, $4, current_date) RETURNING id`,
    [gameId, who.id, admin.id, o.status ?? 'submitted']))!.id;
  const s = { s_gameplay: 7, s_visual: 7, s_technical: 7, s_vr: 7, s_unique: 7, s_replay: 7, s_commercial: 7, ...o.s };
  const r = (await q1<{ id: string }>(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'The menus feel a bit slow.',$12,'Add a tutorial level.','Fun co-op game overall.','Quest 3',45,'0.9',current_date,true,$13) RETURNING id`,
    [a, gameId, who.id, s.s_gameplay, s.s_visual, s.s_technical, s.s_vr, s.s_unique, s.s_replay, s.s_commercial, o.strengths ?? 'The melee combat feels great and responsive.', o.bugs ?? 'No crashes during the session.', !!o.critical]))!.id;
  return { assignmentId: a, reportId: r };
}
async function stageScore(threadId: string, prescreen: 'atment' | 'nem_ment_at' | 'adat_kell', stage = 2) {
  await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, rubric_version) VALUES ($1, 'k', '{}', 50, 70, 50, $2, $3, $4)`,
    [threadId, prescreen, JSON.stringify({ stage: { stage, stageMin: 50, stageMax: 70, available: 97, threshold: 60 } }), RUBRIC_VERSION]);
}
const fbRow = (threadId: string) => q1<{ verdict: string; blocks: string[]; status: string }>(`SELECT verdict, blocks, status FROM qa_feedback WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [threadId]);

describe('Tesztek Claude-összefoglalója (az idézeteket az app ellenőrzi; a pontok nem változnak)', () => {
  it('váró tesztkör tesztelő-név nélkül; idézet nélküli megállapítás kimarad; szám a saját mondatban tilos; elavult készlet elutasítva', async () => {
    const g = await questGame();
    const r1 = await report(g, tester, { s: { s_gameplay: 9 } });
    const r2 = await report(g, other, { strengths: 'Visuals are clean but the combat lacks weight.', s: { s_gameplay: 4 } });
    const p = await qaSummariesPending();
    expect(p.games).toHaveLength(1);
    expect(JSON.stringify(p.games[0])).not.toMatch(/Teszt Elek|Próba Panna/);
    expect(p.games[0]).toMatchObject({ gameId: g, critical: 0, divergent: true });
    const k = (await createIngestKey(admin.id, 'teszt')).key;
    const post = async (body: unknown) => (await qaSumPOST(new Request('http://x/api/ingest/qa-summaries', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify(body) }))).json() as Promise<{ results: { ok: boolean; reason?: string; dropped?: number }[] }>;
    const base = { gameId: g, reportIds: [r1.reportId, r2.reportId], summary: 'A tesztelők szerint a játék szórakoztató, a közelharc megítélése eltér.' };
    // szám a Claude saját mondatában → elutasítva
    expect((await post({ items: [{ ...base, summary: 'Két tesztelőből 1 szerint gyenge, 9 pont.' }] })).results[0]).toMatchObject({ ok: false });
    // hiányzó értékelés (elavult készlet) → elutasítva
    expect((await post({ items: [{ ...base, reportIds: [r1.reportId] }] })).results[0]).toMatchObject({ ok: false });
    const res = await post({ items: [{ ...base,
      findings: [{ text: 'A közelharc jól működik.', quote: 'melee combat feels great', reportId: r1.reportId },
        { text: 'Kitalált megállapítás.', quote: 'the game crashes every minute', reportId: r1.reportId },
        { text: 'Rossz értékelésből idézett.', quote: 'melee combat feels great', reportId: r2.reportId }],
      contradictions: [{ text: 'A harc megítélése eltér.', quotes: [{ quote: 'melee combat feels great', reportId: r1.reportId }, { quote: 'combat lacks weight', reportId: r2.reportId }] }] }] });
    expect(res.results[0]).toMatchObject({ ok: true, dropped: 2 });
    const s = (await latestQaSummary(g))!;
    expect(s.findings.map((f) => f.text)).toEqual(['A közelharc jól működik.']);
    expect(s.contradictions).toHaveLength(1);
    expect(s).toMatchObject({ current: true, divergent: true, critical: 0 });
    expect((await qaSummariesPending()).games).toHaveLength(0);
    // a tesztelők pontjai nem változtak
    expect((await q1<{ s_gameplay: number }>(`SELECT s_gameplay FROM qa_reports WHERE id = $1`, [r1.reportId]))!.s_gameplay).toBe(9);
    // új értékelés → az összefoglaló elavult, a tesztkör újra a chatre vár
    await report(g, admin);
    expect((await latestQaSummary(g))!.current).toBe(false);
    expect((await qaSummariesPending()).games).toHaveLength(1);
  });
});

describe('Visszajelzés a fejlesztőnek a tesztelés után', () => {
  it('lezárult tesztkör + tesztek utáni (2. lépcsős) pont → „folytatjuk”; a chat megírja (a „kipróbáljuk” levelünk után is); egyszer', async () => {
    const g = await questGame();
    const t = await devThread(g);
    // a levelezést a Claude korábban már feldolgozta (a „kipróbáljuk” levelünkig) – a visszajelzés miatt újra a chathez kell kerülnie
    await q(`INSERT INTO briefing_items (thread_id, last_message_id, data, source, created_at) SELECT id, last_message_id, '{}', 'chat', now() - interval '4 days' FROM mail_threads WHERE id = $1`, [t.threadId]);
    const inPending = async () => ((await pendingForChat()) as unknown as { threads: { providerThreadId: string }[] }).threads.some((x) => x.providerThreadId === t.providerThreadId);
    await report(g, tester);
    expect((await prepareQaFeedback()).prepared).toBe(0);              // nincs pont
    await stageScore(t.threadId, 'atment', 1);
    expect((await prepareQaFeedback()).prepared).toBe(0);              // a pont még a tesztek előtti lépcső
    await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [t.threadId]);
    expect(await inPending()).toBe(false);                             // feldolgozva, visszajelzés nélkül nem kerül újra a chathez
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [t.threadId]);
    await stageScore(t.threadId, 'atment', 2);
    expect((await prepareQaFeedback()).prepared).toBe(1);
    expect(await fbRow(t.threadId)).toEqual({ verdict: 'folytatjuk', blocks: [], status: 'var' });
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [t.threadId]))!.state).toBe('valaszra_var');
    expect((await prepareQaFeedback()).prepared).toBe(0);              // ugyanarra a körre nem készül újra
    const pend = (await pendingForChat()) as unknown as { threads: { providerThreadId: string; qaFeedback?: { verdict: string; blocks: string[] } }[] };
    expect(pend.threads.find((x) => x.providerThreadId === t.providerThreadId)?.qaFeedback).toMatchObject({ verdict: 'folytatjuk', blocks: [] });
    const k = (await createIngestKey(admin.id, 'teszt')).key;
    const r = await briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: t.inboundPid, priority: 'kozepes', summary: 'Teszt kész.', suggestedAction: 'Visszajelzés.', needsReply: true, waitingFor: '',
        reply: 'Hi Mira,\n\nThank you for your patience. Our team has played the build, and we would like to continue working together. As a next step, could we set up a short call?\n\nBest regards,\nThe Arctavia Team',
        replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'qa_visszajelzes', tasks: [] }] }) }));
    expect((await r.json() as { results: { ok: boolean; reason?: string }[] }).results[0]).toMatchObject({ ok: true });
    const d = (await q1<{ id: string; auto_category: string }>(`SELECT id, auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.threadId]))!;
    expect(d.auto_category).toBe('qa_visszajelzes');
    // a „kipróbáljuk” levelünkre épül, címzett a fejlesztő – a küldés nem tiltja „új levél érkezett” miatt
    const pv = (await preview(d.id))!;
    expect(pv.individualReasons).not.toContain('frissult_szal');
    expect(pv.to).toEqual(['dev@studio.example']);
    // ha azóta új levél jön a fejlesztőtől, már nem friss
    const late = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, subject, body_text, sent_at) VALUES ($1, 'fb-late', 'in', 'dev@studio.example', '{info@arctavia.games}', 'Re', 'Any news?', now()) RETURNING id`, [t.threadId]))!.id;
    await q(`UPDATE mail_threads SET last_message_id = $2, last_inbound_id = $2 WHERE id = $1`, [t.threadId, late]);
    expect((await preview(d.id))!.individualReasons).toContain('frissult_szal');
    await q(`DELETE FROM mail_messages WHERE id = $1`, [late]);
    await q(`UPDATE mail_threads SET last_message_id = (SELECT id FROM mail_messages WHERE provider_message_id = $2), last_inbound_id = (SELECT id FROM mail_messages WHERE provider_message_id = $3) WHERE id = $1`, [t.threadId, `${t.providerThreadId}-out`, t.inboundPid]);
    // a téma alapból KI → nem megy ki magától
    expect(await autoBlockNow(d.id)).toContain('tema_ki');
    await q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = true WHERE key = 'qa_visszajelzes'`);
    expect(await autoBlockNow(d.id)).toEqual([]);
    // „Kell” döntés → ember dönt
    await q(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'kell', 'Nagyon jó.', 'OK')`, [t.threadId]);
    expect(await autoBlockNow(d.id)).toEqual(['qa_feltetel']);
    await q(`DELETE FROM publisher_decisions WHERE thread_id = $1`, [t.threadId]);
    // 2026-12-25: „folytatjuk” nem mehet ki, ha az app közben „Nem kell”-t javasol, vagy már ez a döntés (60 és 80 pont között a kettő ellentmondana)
    const prop = async (p: string) => (await q1<{ id: string }>(`INSERT INTO publisher_proposals (thread_id, proposal, tier, fx, key) VALUES ($1, $2, 'automatizalt', '{}', 'x') RETURNING id`, [t.threadId, p]))!.id;
    const pr = await prop('nem_kell');
    expect(await autoBlockNow(d.id)).toEqual(['qa_nem_kell']);
    await q(`UPDATE publisher_proposals SET status = 'elavult' WHERE id = $1`, [pr]);
    await prop('tovabbi_adat');
    expect(await autoBlockNow(d.id)).toEqual([]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, reason, gate_status) VALUES ($1, 'nem_kell', 'x', 'OK')`, [t.threadId]);
    expect(await autoBlockNow(d.id)).toEqual(['qa_nem_kell']);
    await q(`DELETE FROM publisher_proposals WHERE thread_id = $1`, [t.threadId]);
    await q(`DELETE FROM publisher_decisions WHERE thread_id = $1`, [t.threadId]);
    // azóta új tesztfeladat nyílt → ember dönt
    const a = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $3, 'assigned', current_date) RETURNING id`, [g, other.id, admin.id]))!.id;
    expect(await autoBlockNow(d.id)).toEqual(['qa_feltetel']);
    await q(`UPDATE qa_assignments SET status = 'cancelled' WHERE id = $1`, [a]);
    expect(await autoBlockNow(d.id)).toEqual([]);
    // a pont azóta mást mond → ember dönt
    await stageScore(t.threadId, 'nem_ment_at', 2);
    expect(await autoBlockNow(d.id)).toContain('qa_feltetel');
    // kiment levél → a visszajelzés kész
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, subject, body_text, sent_at) VALUES ($1, 'fb-sent', 'out', 'info@arctavia.games', '{dev@studio.example}', 'Re', 'x', now() + interval '1 second')`, [t.threadId]);
    expect(await closeQaFeedback()).toBe(1);
    expect((await fbRow(t.threadId))!.status).toBe('kesz');
  });

  it('„most nem folytatjuk”: a nem átment játéknál is a visszajelzés témája marad; tiltó okok: kritikus hiba, eltérés, szerződés / pénz', async () => {
    const g = await questGame('Grim Pier');
    const t = await devThread(g, 'Hi, here is our game. We need an NDA signed before we share more details.');
    await report(g, tester, { critical: true, status: 'reviewed' });
    await report(g, other, { s: { s_technical: 2 } });
    await stageScore(t.threadId, 'nem_ment_at', 2);
    expect((await prepareQaFeedback()).prepared).toBe(1);
    const f = (await fbRow(t.threadId))!;
    expect(f.verdict).toBe('nem_folytatjuk');
    expect([...f.blocks].sort()).toEqual(['elteres', 'jogi_penz', 'kritikus']);
    // a chat „qa_visszajelzes”-t ad a nem átment játékra is → a téma megmarad, de a tiltó ok miatt ember dönt; más témájú tervezet (elutasítás) sem megy ki magától
    await q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = true WHERE key IN ('qa_visszajelzes', 'elutasitas')`);
    const k = (await createIngestKey(admin.id, 'teszt')).key;
    const send = (autoCategory: string) => briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: t.inboundPid, priority: 'alacsony', summary: 'Teszt kész.', suggestedAction: 'Visszajelzés.', needsReply: true, waitingFor: '',
        reply: 'Hi,\n\nThank you for your patience. Our team has played the build, and at this time we will not move forward with it. We wish you the best of luck.\n\nBest regards,\nThe Arctavia Team',
        replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory, tasks: [] }] }) }));
    expect((await send('qa_visszajelzes')).status).toBe(200);
    const d = (await q1<{ id: string; auto_category: string }>(`SELECT id, auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.threadId]))!;
    expect(d.auto_category).toBe('qa_visszajelzes');
    expect(await autoBlockNow(d.id)).toContain('qa_feltetel');
    expect((await send('elutasitas')).status).toBe(200);
    expect((await q1<{ auto_category: string }>(`SELECT auto_category FROM drafts WHERE id = $1`, [d.id]))!.auto_category).toBe('elutasitas');
    expect(await autoBlockNow(d.id)).toContain('qa_feltetel');
  });

  it('nem zárult le / már írtunk / STOP: nem készül visszajelzés', async () => {
    const g = await questGame('Open Round');
    const t = await devThread(g);
    await report(g, tester);
    await stageScore(t.threadId, 'atment', 2);
    // nyitott feladat
    const open = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $3, 'in_progress', current_date) RETURNING id`, [g, other.id, admin.id]))!.id;
    expect((await prepareQaFeedback()).prepared).toBe(0);
    await q(`UPDATE qa_assignments SET status = 'cancelled' WHERE id = $1`, [open]);
    // átnézetlen kritikus hiba
    const crit = await report(g, other, { critical: true });
    await stageScore(t.threadId, 'atment', 2);                         // a pont friss – csak az átnézetlen kritikus hiba tartja vissza
    expect((await prepareQaFeedback()).prepared).toBe(0);
    // újrateszt kell (a legutóbbi feladat)
    await q(`UPDATE qa_assignments SET status = 'retest_required' WHERE id = $1`, [crit.assignmentId]);
    expect((await prepareQaFeedback()).prepared).toBe(0);
    await q(`UPDATE qa_assignments SET status = 'cancelled' WHERE id = $1`, [crit.assignmentId]);
    // STOP (háttérfolyamatok)
    await setStop('workers', true, { id: admin.id, role: 'admin' }, 'teszt');
    expect((await prepareQaFeedback()).prepared).toBe(0);
    await setStop('workers', false, { id: admin.id, role: 'admin' }, 'teszt');
    // a tesztek óta már írtunk a fejlesztőnek → nem készül újabb (a kör kész), a levelezés állapota nem változik
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, subject, body_text, sent_at) VALUES ($1, 'fb-manual', 'out', 'info@arctavia.games', '{dev@studio.example}', 'Re', 'x', now() + interval '1 second')`, [t.threadId]);
    await stageScore(t.threadId, 'atment', 2);
    expect((await prepareQaFeedback()).prepared).toBe(0);
    expect((await fbRow(t.threadId))!.status).toBe('kesz');
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [t.threadId]))!.state).toBe('megvalaszolva');
  });
});

describe('Visszajelzés után: utánkövetés', () => {
  it('„most nem folytatjuk” után nincs emlékeztető; „folytatjuk” után a szokásos szabály szerint lehet', async () => {
    const run = async (verdict: 'atment' | 'nem_ment_at', name: string) => {
      const g = await questGame(name);
      const t = await devThread(g);
      await report(g, tester);
      await stageScore(t.threadId, verdict, 2);
      expect((await prepareQaFeedback()).prepared).toBe(1);
      const out = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
        VALUES ($1, $2, 'out', 'info@arctavia.games', 'Arctavia', '{dev@studio.example}', 'Re: Our VR game', 'Hi Mira, thanks for your patience, our team has played the build.', now() + interval '1 second') RETURNING id`, [t.threadId, `${t.providerThreadId}-fb`]))!.id;
      await q(`UPDATE mail_threads SET last_message_id = $2, last_message_at = now() + interval '1 second', state = 'megvalaszolva' WHERE id = $1`, [t.threadId, out]);
      expect(await closeQaFeedback()).toBe(1);
      await createFollowUps(new Date(Date.now() + 10 * 864e5));
      return !!(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND source = 'utankovetes' AND status = 'aktiv'`, [t.threadId]));
    };
    expect(await run('nem_ment_at', 'No Thanks VR')).toBe(false);
    expect(await run('atment', 'Yes Please VR')).toBe(true);
  });
});
