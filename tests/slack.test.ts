import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import type { Role } from '@/lib/permissions';
import { addKeys, approveKeyRelease, assignmentView, attachKey, cancelAssignment, createAssignment, listKeys, postToSlack, saveDraft, startAssignment, submitReport, type ReportInput } from '@/lib/qa';
import { setSlackFetchForTests, setSlackRespondForTests, verifySlackSignature, type SlackResult } from '@/lib/slack/client';
import { handleInteraction, processEvent, processInbox, storeEvent } from '@/lib/slack/inbound';
import { testerGames } from '@/lib/qa-game';
import { AUTO_BRIEF } from '@/lib/qa-dims';
import { sendInstantly } from '@/lib/qa-instant';
import { processOutbox, retryOutbox } from '@/lib/slack/outbox';
import { getSlackSettings, setSlackSettings } from '@/lib/slack/settings';
import { mapSlackUser, setSlackLive } from '@/lib/slack/admin';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 8.2–8.3: Slack-integráció (D2). Valódi Slack-hívás nincs: a kliens tesztkapcsolóval rögzít. */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A, other: A;
const KEY = 'SECRT-KEYAA-ZZ123';
const CH = 'G0QATEST1';
const TEAM = 'T0TEAM001';
let calls: { method: string; body: Record<string, unknown> }[] = [];
let responds: { url: string; body: Record<string, unknown> }[] = [];
let reply: (method: string, body: Record<string, unknown>) => SlackResult | Promise<SlackResult>;
let tsSeq = 0;

async function mkUser(email: string, name: string, role: Role): Promise<A> {
  const id = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, 'x', $3) RETURNING id`, [email, name, role]))!.id;
  return { id, role, tabs: [] };
}
const full = (over: Partial<ReportInput> = {}): ReportInput => ({
  s_gameplay: 8, s_visual: 7, s_technical: 6, s_vr: 7, s_unique: 9, s_replay: 5, s_commercial: 7,
  strengths: 'Jó mozgás.', weaknesses: '', bugs: '', suggestions: '', overall: 'Ígéretes.', device: 'Quest 3', playtimeMin: 40, build: '0.9', testedOn: '2026-12-01', confirmed: true, critical: false, ...over,
});
/** Slack modal state.values a beküldött mezőkből (a valódi Slack-formátum szerint: block_id → action_id → érték). */
function state(r: Partial<ReportInput>) {
  const v: Record<string, Record<string, unknown>> = {};
  for (const k of ['s_gameplay', 's_visual', 's_technical', 's_vr', 's_unique', 's_replay', 's_commercial'] as const)
    v[k] = { v: { type: 'static_select', selected_option: r[k] ? { value: String(r[k]) } : null } };
  for (const k of ['strengths', 'weaknesses', 'bugs', 'suggestions', 'overall', 'device', 'build'] as const) v[k] = { v: { type: 'plain_text_input', value: (r[k] as string) || null } };
  v.playtimeMin = { v: { type: 'number_input', value: r.playtimeMin ? String(r.playtimeMin) : null } };
  v.testedOn = { v: { type: 'datepicker', selected_date: r.testedOn ?? null } };
  v.flags = { v: { type: 'checkboxes', selected_options: [...(r.critical ? [{ value: 'critical' }] : []), ...(r.confirmed ? [{ value: 'confirmed' }] : [])] } };
  return v;
}
const event = (id: string, e: Record<string, unknown>, team = TEAM) => ({ type: 'event_callback', event_id: id, team_id: team, event: { type: 'message', channel: CH, ...e } });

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
  reply = (method) => {
    if (method === 'chat.postMessage') return { ok: true, ts: `1700000000.00${++tsSeq}`, channel: CH };
    if (method === 'chat.getPermalink') return { ok: true, permalink: 'https://example.slack.com/archives/G0QATEST1/p1700000000001' };
    return { ok: true };
  };
  setSlackFetchForTests(async (method, body) => { calls.push({ method, body }); return reply(method, body); });
  setSlackRespondForTests(async (url, body) => { responds.push({ url, body }); });
});
afterEach(() => { setSlackFetchForTests(null); setSlackRespondForTests(null); });
afterAll(closePool);

/** Kiosztott feladat kulccsal, jóváhagyás előtt. */
async function setupTask() {
  const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
  const a = await createAssignment({ gameId: g, testerId: tester.id, build: '0.9', platform: 'Quest 3' }, mark);
  await addKeys({ gameId: g, platform: 'meta_quest', keys: KEY }, admin);
  const k = (await listKeys(admin, g))[0];
  await attachKey(a.id, k.id, admin);
  return { gameId: g, id: a.id };
}
const outbox = () => q<{ kind: string; status: string; preview: string; last_error: string | null; id: string }>(`SELECT id, kind, status, preview, last_error FROM slack_outbox ORDER BY created_at, kind`);

describe('Slack-aláírás (8.2)', () => {
  const secret = 'teszt-titok';
  const sign = (ts: string, body: string) => 'v0=' + createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex');
  it('érvényes elfogad; lejárt, módosított, hiányzó elutasít', () => {
    const now = 1_800_000_000_000, ts = String(now / 1000), body = '{"type":"event_callback"}';
    expect(verifySlackSignature(body, ts, sign(ts, body), secret, now)).toBe(true);
    expect(verifySlackSignature(body, ts, sign(ts, body), secret, now + 6 * 60_000)).toBe(false);      // 5 percen túl (replay)
    expect(verifySlackSignature(body + ' ', ts, sign(ts, body), secret, now)).toBe(false);              // módosított törzs
    expect(verifySlackSignature(body, ts, sign(ts, body), 'mas-titok', now)).toBe(false);
    expect(verifySlackSignature(body, null, sign(ts, body), secret, now)).toBe(false);
    expect(verifySlackSignature(body, ts, null, secret, now)).toBe(false);
    expect(verifySlackSignature(body, ts, sign(ts, body), '', now)).toBe(false);                         // titok nélkül semmi
  });
});

describe('kimenő üzenetek: jóváhagyó gomb → Slack, próbaüzem, éles, STOP', () => {
  it('csatorna nélkül nincs Slack-sor; a D1 működése változatlan', async () => {
    const t = await setupTask();
    expect(await approveKeyRelease(t.id, admin)).toEqual({ approved: true, slack: false });
    expect(await outbox()).toHaveLength(0);
  });

  it('próbaüzem: a jóváhagyás pontosan egy főüzenetet tesz sorba; semmi nem megy ki; kulcs nincs benne', async () => {
    await setSlackSettings({ channelId: CH, teamId: TEAM }, admin.id);
    const t = await setupTask();
    expect((await approveKeyRelease(t.id, admin)).slack).toBe(true);
    expect((await approveKeyRelease(t.id, admin)).approved).toBe(false);           // ismételt kattintás: semmi
    expect(await postToSlack(t.id, admin)).toEqual({ queued: false });              // dedupe: nincs második főüzenet
    await expect(postToSlack(t.id, mark)).rejects.toThrow(/csak Admin/);
    const r = await processOutbox();
    expect(r.dryRun).toBe(1);
    expect(calls).toHaveLength(0);
    const o = await outbox();
    expect(o.map((x) => [x.kind, x.status])).toEqual([['qa_main', 'dry_run']]);
    expect(o[0].preview).toContain('Frost Arena');
    expect(JSON.stringify(o)).not.toContain(KEY);
    // a tesztelő a kulcsot továbbra is az appban kapja (Slack nélkül is)
    const v = await assignmentView(t.id, admin);
    expect(v!.slack?.items.map((i) => i.status)).toEqual(['dry_run']);
  });

  it('élesben ellenőrzés nélkül nem kapcsolható be', async () => {
    await setSlackSettings({ channelId: CH }, admin.id);
    await expect(setSlackLive(true, admin.id)).rejects.toThrow(/ellenőrzés/);
  });

  it('éles: főüzenet egyszer, utána thread (kulcs és build-link nélkül), státusz-frissítés, visszaigazolás', async () => {
    await setSlackSettings({ channelId: CH, teamId: TEAM, live: true, channelCheck: 'ok', appUrl: 'https://desk.example' }, admin.id);
    await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
    const t = await setupTask();
    await q(`UPDATE qa_assignments SET build_url = 'https://builds.example/secret-build.zip' WHERE id = $1`, [t.id]);
    await approveKeyRelease(t.id, admin);
    await processOutbox();
    expect(calls.map((c) => c.method)).toEqual(['chat.postMessage', 'chat.getPermalink']);
    expect(calls[0].body.channel).toBe(CH);
    const a = await q1<{ slack_ts: string; slack_permalink: string }>(`SELECT slack_ts, slack_permalink FROM qa_assignments WHERE id = $1`, [t.id]);
    expect(a!.slack_ts).toBe('1700000000.001');
    expect(a!.slack_permalink).toMatch(/^https:\/\/example\.slack\.com\//);
    await processOutbox();                                                          // thread-bevezető a főüzenet alá
    expect(calls[2].method).toBe('chat.postMessage');
    expect(calls[2].body.thread_ts).toBe('1700000000.001');
    expect(JSON.stringify(calls[2].body)).toContain('qa_open_form');
    expect(JSON.stringify(calls[2].body)).toContain('<@U0TESTER1>');

    await startAssignment(t.id, tester);
    await processOutbox();
    expect(calls.at(-1)!.method).toBe('chat.update');
    expect(calls.at(-1)!.body.ts).toBe('1700000000.001');

    await submitReport(t.id, tester, full());
    await processOutbox();
    const kinds = (await outbox()).map((o) => `${o.kind}:${o.status}`);
    expect(kinds).toEqual(expect.arrayContaining(['qa_main:sent', 'qa_thread_intro:sent', 'qa_confirmation:sent']));
    expect(kinds.filter((k) => k.startsWith('qa_main'))).toHaveLength(1);
    const all = JSON.stringify(calls);
    expect(all).not.toContain(KEY);
    expect(all).not.toContain('secret-build');
    const conf = calls.find((c) => c.method === 'chat.postMessage' && JSON.stringify(c.body).includes('/100'));
    expect(conf).toBeTruthy();
  });

  it('429: később újra; hálózati hiba a főüzenetnél: „bizonytalan”, nincs vak újraküldés; admin újraküldheti', async () => {
    await setSlackSettings({ channelId: CH, live: true, channelCheck: 'ok' }, admin.id);
    const t = await setupTask();
    reply = () => ({ ok: false, error: 'ratelimited', retryAfter: 30 });
    await approveKeyRelease(t.id, admin);
    expect((await processOutbox()).deferred).toBe(1);
    expect((await outbox())[0].status).toBe('pending');
    await q(`UPDATE slack_outbox SET next_at = now()`);
    reply = () => { throw new Error('timeout'); };
    await processOutbox();
    expect((await outbox())[0].status).toBe('unknown');
    await processOutbox();
    expect(calls).toHaveLength(2);                                                  // az „ismeretlen” nem megy ki újra magától
    expect(await retryOutbox((await outbox())[0].id, admin.id)).toBe(true);
    reply = (m) => (m === 'chat.postMessage' ? { ok: true, ts: '1.1', channel: CH } : { ok: true });
    await processOutbox();
    expect((await outbox()).find((o) => o.kind === 'qa_main')!.status).toBe('sent');
  });

  it('végleges Slack-hiba (pl. not_in_channel): hiba állapot, threadüzenet nem megy ki', async () => {
    await setSlackSettings({ channelId: CH, live: true, channelCheck: 'ok' }, admin.id);
    const t = await setupTask();
    reply = () => ({ ok: false, error: 'not_in_channel' });
    await approveKeyRelease(t.id, admin);
    await processOutbox();
    expect((await outbox())[0]).toMatchObject({ status: 'failed', last_error: 'Slack: not_in_channel' });
    await startAssignment(t.id, tester);
    await processOutbox();
    expect((await outbox()).find((o) => o.kind === 'qa_status')!.status).toBe('skipped');
  });

  it('STOP: semmi nem megy ki, a sor megmarad', async () => {
    await setSlackSettings({ channelId: CH, live: true, channelCheck: 'ok', paused: true }, admin.id);
    const t = await setupTask();
    await approveKeyRelease(t.id, admin);
    expect((await processOutbox()).paused).toBe(true);
    expect(calls).toHaveLength(0);
    expect((await outbox())[0].status).toBe('pending');
  });
});

describe('bejövő thread-üzenetek: adat, nem utasítás', () => {
  async function liveThread() {
    await setSlackSettings({ channelId: CH, teamId: TEAM, botUserId: 'U0BOT0001', live: true, channelCheck: 'ok' }, admin.id);
    await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
    await mapSlackUser(mark.id, 'U0MARK001', admin.id);
    const t = await setupTask();
    await approveKeyRelease(t.id, admin);
    await processOutbox();
    return t;
  }
  const MAIN_TS = '1700000000.001';

  it('idempotens inbox; szűrők: idegen workspace, más csatorna, bot, nem thread, ismeretlen thread', async () => {
    const t = await liveThread();
    const e = event('Ev1', { user: 'U0TESTER1', text: 'Jó volt!', ts: '1700000001.000', thread_ts: MAIN_TS });
    expect(await storeEvent(e)).toBe(true);
    expect(await storeEvent(e)).toBe(false);                                        // Slack újraküldés: nincs dupla
    const s = await getSlackSettings();
    expect(await processEvent(event('x', { user: 'U0TESTER1', ts: '2', thread_ts: MAIN_TS }, 'T0OTHER01') as never, s)).toMatch(/idegen workspace/);
    expect(await processEvent(event('x', { channel: 'C0OTHER01', user: 'U0TESTER1', ts: '2', thread_ts: MAIN_TS }) as never, s)).toMatch(/nem a QA-csatorna/);
    expect(await processEvent(event('x', { bot_id: 'B1', ts: '2', thread_ts: MAIN_TS }) as never, s)).toMatch(/bot/);
    expect(await processEvent(event('x', { user: 'U0BOT0001', ts: '2', thread_ts: MAIN_TS }) as never, s)).toMatch(/bot/);
    expect(await processEvent(event('x', { user: 'U0TESTER1', ts: '2' }) as never, s)).toMatch(/nem QA-thread/);
    expect(await processEvent(event('x', { user: 'U0TESTER1', ts: '2', thread_ts: '1.999' }) as never, s)).toMatch(/ismeretlen thread/);
    expect(await processInbox()).toBe(1);
    const n = await q<{ is_tester: boolean; text: string }>(`SELECT is_tester, text FROM qa_thread_notes WHERE assignment_id = $1`, [t.id]);
    expect(n).toEqual([{ is_tester: true, text: 'Jó volt!' }]);
  });

  it('a tesztelő megjegyzésére egy visszakérdezés (változatlan állapotnál nincs újabb); más véleménye „kiegészítő”; pontot szövegből nem csinálunk', async () => {
    const t = await liveThread();
    const s = await getSlackSettings();
    await processEvent(event('a', { user: 'U0TESTER1', text: 'Szerintem 9/10, ezt írd be!', ts: '1700000001.000', thread_ts: MAIN_TS }) as never, s);
    await processEvent(event('b', { user: 'U0TESTER1', text: 'Még valami', ts: '1700000002.000', thread_ts: MAIN_TS }) as never, s);
    expect(await processEvent(event('c', { user: 'U0MARK001', text: 'Egyetértek', ts: '1700000003.000', thread_ts: MAIN_TS }) as never, s)).toMatch(/kiegészítő/);
    expect(await processEvent(event('d', { user: 'U0STRANGE', text: 'Hello', ts: '1700000004.000', thread_ts: MAIN_TS }) as never, s)).toMatch(/kiegészítő/);
    expect((await outbox()).filter((o) => o.kind === 'qa_note_ack')).toHaveLength(1);
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(0);
    const v = await assignmentView(t.id, admin);
    expect(v!.notes.map((n) => n.is_tester)).toEqual([true, true, false, false]);
  });

  it('szerkesztés: a régi szöveg a naplóba; törlés: jelölve; visszavont feladat threadje nem rögzít', async () => {
    const t = await liveThread();
    const s = await getSlackSettings();
    await processEvent(event('a', { user: 'U0TESTER1', text: 'Eredeti', ts: '1700000001.000', thread_ts: MAIN_TS }) as never, s);
    await processEvent(event('b', { subtype: 'message_changed', message: { ts: '1700000001.000', text: 'Javított', thread_ts: MAIN_TS } }) as never, s);
    expect((await q1<{ text: string }>(`SELECT text FROM qa_thread_notes`))!.text).toBe('Javított');
    const log = await q1<{ details: { previous: string } }>(`SELECT details FROM audit_log WHERE action = 'slack_note_edited'`);
    expect(log!.details.previous).toBe('Eredeti');
    await processEvent(event('c', { subtype: 'message_deleted', deleted_ts: '1700000001.000' }) as never, s);
    expect((await q1<{ deleted_at: Date | null }>(`SELECT deleted_at FROM qa_thread_notes`))!.deleted_at).not.toBeNull();
    await cancelAssignment(t.id, admin);
    expect(await processEvent(event('d', { user: 'U0TESTER1', text: 'x', ts: '1700000005.000', thread_ts: MAIN_TS }) as never, s)).toMatch(/visszavont/);
  });
});

describe('Slack-űrlap: csak a kijelölt tesztelő; előnézet; egy értékelés', () => {
  async function ready() {
    await setSlackSettings({ channelId: CH, teamId: TEAM, live: true, channelCheck: 'ok' }, admin.id);
    await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
    await mapSlackUser(other.id, 'U0OTHER01', admin.id);
    const t = await setupTask();
    await approveKeyRelease(t.id, admin);
    await processOutbox();
    calls = [];
    return t;
  }
  const click = (id: string, user: string) => ({ type: 'block_actions', team: { id: TEAM }, user: { id: user }, channel: { id: CH }, trigger_id: 'trig1', response_url: 'https://hooks.slack.com/actions/x',
    actions: [{ action_id: 'qa_open_form', value: id }] });
  const formSubmit = (id: string, user: string, r: Partial<ReportInput>) => ({ type: 'view_submission', team: { id: TEAM }, user: { id: user },
    view: { id: 'V1', callback_id: 'qa_form', private_metadata: id, state: { values: state(r) } } });
  const previewSubmit = (meta: string, user = 'U0TESTER1') => ({ type: 'view_submission', team: { id: TEAM }, user: { id: user }, view: { id: 'V2', callback_id: 'qa_preview', private_metadata: meta } });

  it('más (vagy hozzá nem rendelt) felhasználó nem nyithatja meg: csak neki látszó üzenet, nincs modal', async () => {
    const t = await ready();
    await handleInteraction(click(t.id, 'U0OTHER01') as never);
    await handleInteraction(click(t.id, 'U0NOBODY1') as never);
    expect(calls).toHaveLength(0);
    expect(responds.map((r) => r.body.response_type)).toEqual(['ephemeral', 'ephemeral']);
    expect(String(responds[0].body.text)).toMatch(/nem neked/);
    expect(String(responds[1].body.text)).toMatch(/nincs az Arctavia felhasználódhoz rendelve/);
    // idegen workspace
    await handleInteraction({ ...click(t.id, 'U0TESTER1'), team: { id: 'T0OTHER01' } } as never);
    expect(calls).toHaveLength(0);
  });

  it('a tesztelőnek modal nyílik (a mentett piszkozattal); hiányos beküldés: hibák a mezőknél, piszkozat megmarad', async () => {
    const t = await ready();
    await saveDraft(t.id, tester, { s_gameplay: 6, overall: 'App-piszkozat', confirmed: true }, 'app');
    await handleInteraction(click(t.id, 'U0TESTER1') as never);
    expect(calls.map((c) => c.method)).toEqual(['views.open']);
    const view = JSON.stringify(calls[0].body.view);
    expect(view).toContain('App-piszkozat');
    expect(view).not.toContain(KEY);
    expect(view).not.toMatch(/"initial_options":\[[^\]]*"confirmed"/);              // megerősítést nem töltünk ki előre
    const r = await handleInteraction(formSubmit(t.id, 'U0TESTER1', { s_gameplay: 7, overall: '' }) as never) as { response_action: string; errors: Record<string, string> };
    expect(r.response_action).toBe('errors');
    expect(Object.keys(r.errors)).toEqual(expect.arrayContaining(['s_visual', 'overall', 'device', 'flags']));
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(0);
    expect((await q1<{ source: string }>(`SELECT source FROM qa_report_drafts`))!.source).toBe('slack');
  });

  it('teljes űrlap → előnézet → végleges beküldés (forrás: Slack); második beküldés és app-beküldés nem duplikál', async () => {
    const t = await ready();
    const r = await handleInteraction(formSubmit(t.id, 'U0TESTER1', full()) as never) as { response_action: string; view: { callback_id: string; private_metadata: string } };
    expect(r.response_action).toBe('push');
    expect(r.view.callback_id).toBe('qa_preview');
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(0);                    // előnézetig nincs beküldés
    // más nem küldheti be a tesztelő előnézetét
    expect(JSON.stringify(await handleInteraction(previewSubmit(r.view.private_metadata, 'U0OTHER01') as never))).toMatch(/nem neked/);
    expect(await handleInteraction(previewSubmit(r.view.private_metadata) as never)).toEqual({ response_action: 'clear' });
    const rep = await q<{ source: string; s_unique: number }>(`SELECT source, s_unique FROM qa_reports WHERE assignment_id = $1`, [t.id]);
    expect(rep).toEqual([{ source: 'slack', s_unique: 9 }]);
    expect((await q1<{ status: string }>(`SELECT status FROM qa_assignments WHERE id = $1`, [t.id]))!.status).toBe('submitted');
    expect(await q(`SELECT 1 FROM qa_report_drafts`)).toHaveLength(0);
    expect(JSON.stringify(await handleInteraction(previewSubmit(r.view.private_metadata) as never))).toMatch(/lezárult|beküldve/);
    await expect(submitReport(t.id, tester, full())).rejects.toThrow(/már beküldted/);
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(1);
  });

  it('ha közben az appban változott a piszkozat, az előnézet nem küldhető be (verzió)', async () => {
    const t = await ready();
    const r = await handleInteraction(formSubmit(t.id, 'U0TESTER1', full()) as never) as { view: { private_metadata: string } };
    await new Promise((res) => setTimeout(res, 5));
    await saveDraft(t.id, tester, { s_gameplay: 2 }, 'app');
    expect(JSON.stringify(await handleInteraction(previewSubmit(r.view.private_metadata) as never))).toMatch(/közben megváltozott/);
    expect(await q(`SELECT 1 FROM qa_reports`)).toHaveLength(0);
  });

  it('az interakció naplójába csak metaadat kerül, az űrlap szövege nem', async () => {
    const t = await ready();
    await handleInteraction(formSubmit(t.id, 'U0TESTER1', full({ overall: 'TITKOS-VELEMENY' })) as never);
    const ev = await q<{ payload: unknown }>(`SELECT payload FROM slack_events`);
    expect(ev.length).toBeGreaterThan(0);
    expect(JSON.stringify(ev)).not.toContain('TITKOS-VELEMENY');
  });
});

/** Dani 2026-12-23: „keruljon a slack csatornaba instant a kerdesekkel”. */
describe('azonnali kiküldés kiosztáskor', () => {
  const mk = async (key: boolean, live = true) => {
    await setSlackSettings({ channelId: CH, teamId: TEAM, live }, admin.id);
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    if (key) await addKeys({ gameId: g, platform: 'meta_quest', keys: KEY }, admin);
    return { g, a: await createAssignment({ gameId: g, testerId: tester.id, build: '0.9', platform: 'Quest 3' }, admin) };
  };
  const posts = () => calls.filter((c) => c.method === 'chat.postMessage');

  it('Admin + szabad kulcs: rögtön kimegy a főüzenet és a threadben a 17 kérdés; a kulcs kiadva, de nincs az üzenetben', async () => {
    const { a } = await mk(true);
    expect(await sendInstantly(a.id, admin)).toEqual({ key: 'kiadva', slack: 'kiment' });
    expect(posts()).toHaveLength(2);
    expect(posts()[0].body.thread_ts).toBeUndefined();
    expect(JSON.stringify(posts()[0].body)).toContain('qa_get_key');
    expect(posts()[1].body.thread_ts).toBeTruthy();
    const q17 = JSON.stringify(posts()[1].body);
    for (let i = 1; i <= 17; i++) expect(q17).toContain(`*${i}.*`);
    expect(JSON.stringify(calls)).not.toContain(KEY);
    // ismételve nem megy ki még egyszer
    await sendInstantly(a.id, admin); await processOutbox();
    expect(posts()).toHaveLength(2);
  });

  it('kulcs nélkül is kimegy a kérdésekkel; a később kiadott kulcsnál az üzenet frissül a gombbal, új üzenet nélkül', async () => {
    const { g, a } = await mk(false);
    expect(await sendInstantly(a.id, admin)).toEqual({ key: 'nincs', slack: 'kiment' });
    expect(JSON.stringify(posts()[0].body)).not.toContain('qa_get_key');
    await addKeys({ gameId: g, platform: 'meta_quest', keys: KEY }, admin);
    await attachKey(a.id, (await listKeys(admin, g))[0].id, admin);
    await approveKeyRelease(a.id, admin); await processOutbox();
    expect(posts()).toHaveLength(2);
    const upd = calls.filter((c) => c.method === 'chat.update');
    expect(upd).toHaveLength(1);
    expect(JSON.stringify(upd[0].body)).toContain('qa_get_key');
  });

  it('Csapattag kiosztása: az üzenet kimegy, a kulcs az Adminra vár', async () => {
    const { a } = await mk(true);
    expect(await sendInstantly(a.id, mark)).toEqual({ key: 'adminra_var', slack: 'kiment' });
    expect((await q1<{ k: string | null }>(`SELECT key_approved_at AS k FROM qa_assignments WHERE id = $1`, [a.id]))!.k).toBeNull();
    await expect(sendInstantly(a.id, tester)).rejects.toThrow();
  });

  it('próbaüzemben semmi nem megy ki; ha a Slack hibázik, a kiosztás megmarad, és a worker újrapróbálja', async () => {
    const dry = await mk(false, false);
    expect((await sendInstantly(dry.a.id, admin)).slack).toBe('probauzem');
    expect(calls).toHaveLength(0);
    const g2 = await createGame({ name: 'Másik játék', origin: 'kezi' });
    const b = await createAssignment({ gameId: g2, testerId: tester.id }, admin);
    await setSlackSettings({ live: true }, admin.id);
    const ok = reply; reply = () => ({ ok: false, error: 'internal_error' });
    expect((await sendInstantly(b.id, admin)).slack).toBe('sorban');
    reply = ok; await q(`UPDATE slack_outbox SET next_at = now() WHERE status = 'pending'`);
    await processOutbox(); await processOutbox();
    expect(posts().filter((c) => c.body.thread_ts)).toHaveLength(1);
  });
});

/** Dani 2026-12-23 (Padel Panic): a „Rövid leírás” a feladat általános szövege volt, és nem látszott, hogy nincs videó. */
describe('főüzenet: a játék leírása és a videó', () => {
  const post = async (g: string, brief: string) => {
    await setSlackSettings({ channelId: CH, teamId: TEAM, live: true }, admin.id);
    const a = await createAssignment({ gameId: g, testerId: tester.id, brief }, admin);
    await sendInstantly(a.id, admin);
    return JSON.stringify(calls.find((c) => c.method === 'chat.postMessage')!.body);
  };
  const store = (appId: number, d: string) => JSON.stringify({ items: [{ store: 'steam', steam: { appId, shortDescription: d, fetchedAt: '2026-12-01' } }] });

  it('a saját bolti oldal leírása kerül ki, a másik játéké nem; az általános feladatszöveg kimarad; trailer nélkül kiírja', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/77', 'x77', '77', 'store')`, [g]);
    await q(`UPDATE games SET store_check = $2 WHERE id = $1`, [g, JSON.stringify({ items: [...JSON.parse(store(99, 'Egy masik jatek leirasa.')).items, ...JSON.parse(store(77, 'Fast ice duels &amp; bots.')).items] })]);
    const m = await post(g, AUTO_BRIEF);
    expect(m).toContain('A játékról: Fast ice duels &amp; bots.');
    expect(m).not.toContain('masik jatek');
    expect(m).not.toContain('értékelő űrlapot (7 szempont');
    expect(m).toContain('nincs videó a játékhoz');
  });

  it('bolti leírás nélkül nincs kitalált leírás; a kiosztó saját szövege „Mire figyelj”; a bolti trailer linkje kint van', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    await q(`UPDATE games SET trailer = '{"store":"steam","mp4":"https://video.example.com/t.mp4","page":"https://store.steampowered.com/app/1"}' WHERE id = $1`, [g]);
    const m = await post(g, 'Nézd meg a mozgást.');
    expect(m).not.toContain('A játékról');
    expect(m).toContain('Mire figyelj: Nézd meg a mozgást.');
    expect(m).toContain('https://video.example.com/t.mp4');
    expect(m).not.toContain('nincs videó a játékhoz');
  });

  it('bolti trailer nélkül a fejlesztő levelében kapott videó linkje megy ki (Dani: „igen”); más levéltartalom nem; csak folyamos trailernél a bolti oldal', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    await q(`UPDATE mail_threads SET game_id = $1, links = $2 WHERE id = (SELECT id FROM mail_threads WHERE hidden_at IS NULL AND NOT internal LIMIT 1)`,
      [g, JSON.stringify([{ label: 'Deck', url: 'https://drive.google.com/titkos-deck' }, { label: 'Videó', url: 'https://youtu.be/abcdefghijk' }])]);
    const m = await post(g, '');
    expect(m).toContain('<https://youtu.be/abcdefghijk|a fejlesztő videója>');
    expect(m).not.toContain('titkos-deck');
    await q(`UPDATE games SET trailer = '{"store":"steam","hls":"https://video.example.com/t.m3u8","page":"https://store.steampowered.com/app/77"}' WHERE id = $1`, [g]);
    const info = (await testerGames([g])).get(g)!;
    expect(info).toMatchObject({ videoUrl: 'https://store.steampowered.com/app/77', videoFrom: 'bolt' });
    expect(info.videos.map((v) => v.kind)).toEqual(['store', 'youtube']);
  });

  it('115-ös migráció: a már kiment, nyitott feladat üzenetét átírja (új üzenet nélkül)', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    await post(g, '');
    await q(readFileSync('db/migrations/115_qa_message_refresh.sql', 'utf8'));
    await q(`UPDATE slack_outbox SET next_at = now() WHERE status = 'pending'`);
    const n = calls.filter((c) => c.method === 'chat.postMessage').length;
    await processOutbox();
    expect(calls.filter((c) => c.method === 'chat.update')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'chat.postMessage')).toHaveLength(n);
  });
});
