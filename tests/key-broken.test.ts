import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { receivedKeys } from '@/lib/build-detect';
import { closePool, pool, q, q1 } from '@/lib/db';
import { autoWaiting } from '@/lib/autonomy';
import { createGame } from '@/lib/games';
import { pendingForChat } from '@/lib/ingest';
import type { Who } from '@/lib/permissions';
import { addKeys, assignmentView, attachKey, approveKeyRelease, createAssignment, revealKey, runQaReminders } from '@/lib/qa';
import { saveProfile } from '@/lib/qa-auto';
import { setAutoKey } from '@/lib/qa-key-auto';
import { keyRequestLetter, reportBrokenKey } from '@/lib/qa-key-broken';
import { pickGames } from '@/lib/qa-pick';
import { approveAndSend, preview } from '@/lib/send';
import { mapSlackUser } from '@/lib/slack/admin';
import { accessReply } from '@/lib/slack/messages';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// Dani 2026-12-27: a tesztelő képernyőképet küldött, hogy a bolt nem fogadja el a kapott kódot (kitalált kódok és nevek)
const BAD = 'QUEST-11111-AAAA1-BBBB2-CCCC3', GOOD = 'QUEST-22222-AAAA1-BBBB2-CCCC3', THIRD = 'QUEST-33333-AAAA1-BBBB2-CCCC3';
type U = Who & { id: string };
let admin: U, tester: U, other: U, game = '', task = '', keyId = '';
const mk = async (email: string): Promise<U> => ({ id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $1, 'x', 'tesztelo') RETURNING id`, [email]))!.id, role: 'tesztelo', tabs: [] });
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, role: 'admin', tabs: [] };
  tester = await mk('tesztelo@example.com'); other = await mk('masik@example.com');
  await saveProfile(tester.id, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 3 }, admin);
  await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
  game = await createGame({ name: 'Minta Aréna', origin: 'kezi', platforms: ['Quest'], vr: true });
  task = (await createAssignment({ gameId: game, testerId: tester.id, platform: 'Meta Quest 3' }, admin)).id;
  await addKeys({ gameId: game, platform: 'meta_quest', keys: BAD }, admin);
  await attachKey(task, (await q1<{ id: string }>(`SELECT id FROM game_keys WHERE game_id = $1`, [game]))!.id, admin);
  await approveKeyRelease(task, admin);
  keyId = (await revealKey(task, tester)).keyId;
});
afterAll(closePool);

async function devThread(body = `Here is a Quest key for your team: ${BAD}`) {
  const t = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id, state, last_message_at, participants) VALUES ('demo', 'minta', 'Minta Aréna pitch', $1, 'megvalaszolva', now(), '{dev@minta.example}') RETURNING id`, [game]))!.id;
  const i = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, body_text, sent_at) VALUES ($1, 'mi', 'in', 'dev@minta.example', 'Kim Minta', '{info@arctavia.games}', $2, now() - interval '3 days') RETURNING id`, [t, body]))!.id;
  const o = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, body_text, sent_at) VALUES ($1, 'mo', 'out', 'info@arctavia.games', '{dev@minta.example}', 'Thanks, we will try it.', now() - interval '2 days') RETURNING id`, [t]))!.id;
  await q(`UPDATE mail_threads SET last_inbound_id = $2, last_message_id = $3 WHERE id = $1`, [t, i, o]);
  return t;
}
const keyOf = async (k: string) => q1<{ status: string; assignment_id: string | null }>(`SELECT status, assignment_id FROM game_keys WHERE key_hint = $1 AND id = $2`, [BAD.slice(-4), k]);

describe('„Nem működik a kulcs”', () => {
  it('van másik kulcs: a hibásat félreteszi, az első cserét rögtön kiadja; a régi gomb az új kulcsot nem jelöli hibásnak', async () => {
    await addKeys({ gameId: game, platform: 'meta_quest', keys: GOOD }, admin);
    const r = await reportBrokenKey(task, keyId, tester);
    expect(r.outcome).toBe('csere');
    expect(await keyOf(keyId)).toMatchObject({ status: 'hibas', assignment_id: null });
    expect((await revealKey(task, tester)).key).toBe(GOOD);
    await expect(reportBrokenKey(task, keyId, tester)).rejects.toThrow(/már jelezted/);
    expect((await q1<{ s: string }>(`SELECT status AS s FROM qa_key_problems WHERE assignment_id = $1`, [task]))!.s).toBe('megoldva');
  });

  it('a második csere már nem azonnali: a szokásos 12 órás javaslat', async () => {
    await addKeys({ gameId: game, platform: 'meta_quest', keys: `${GOOD}\n${THIRD}` }, admin);
    await reportBrokenKey(task, keyId, tester);
    const k2 = (await revealKey(task, tester)).keyId;
    expect((await reportBrokenKey(task, k2, tester)).outcome).toBe('csere_var');
    const p = (await q1<{ due_at: Date }>(`SELECT due_at FROM qa_key_proposals WHERE assignment_id = $1 AND status = 'nyitott'`, [task]))!;
    expect(new Date(p.due_at).getTime() - Date.now()).toBeGreaterThan(11 * 3600_000);
  });

  it('kikapcsolt automatikus kiadásnál semmit nem ad ki magától', async () => {
    await setAutoKey({ enabled: false }, admin);
    await addKeys({ gameId: game, platform: 'meta_quest', keys: GOOD }, admin);
    expect((await reportBrokenKey(task, keyId, tester)).outcome).toBe('csere_var');
    await expect(revealKey(task, tester)).rejects.toThrow();
  });

  it('nincs másik: megírja a fejlesztőnek a levelet, de magától nem megy ki; a chat nem írja át; ember elküldheti', async () => {
    const t = await devThread();
    expect((await reportBrokenKey(task, keyId, tester)).outcome).toBe('level');
    const d = (await q1<{ id: string; version: number; body: string; to_addrs: string[] }>(`SELECT * FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t]))!;
    expect(d.to_addrs).toEqual(['dev@minta.example']);
    expect(d.body).toContain('Hi Kim,');
    expect(d.body).toContain('Meta Quest key for Minta Aréna');
    for (const s of [BAD, BAD.slice(-5), '11111']) expect(d.body).not.toContain(s);
    const w = (await autoWaiting()).find((x) => x.threadId === t)!;
    expect(w.reasons.map((r) => r.code)).toContain('kulcs_hibas');
    expect((await pendingForChat()).threads.some((x) => x.subject === 'Minta Aréna pitch')).toBe(false);
    const pv = (await preview(d.id))!;
    expect(pv.blockers).toEqual([]);
    const s = await approveAndSend({ userId: admin.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: 'kulcs-level-0001', mode: 'egyedi' });
    expect(s.status, s.message).toBe('elkuldve');
    expect((await q1<{ human_reason: string }>(`SELECT human_reason FROM send_approvals WHERE idempotency_key = 'kulcs-level-0001'`))!.human_reason).toBe('A tesztelőnél nem működött a kapott kulcs.');
  });

  it('ha új levél jön a fejlesztőtől, már a Claude foglalkozik vele', async () => {
    const t = await devThread();
    await reportBrokenKey(task, keyId, tester);
    const n = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, body_text, sent_at) VALUES ($1, 'mi2', 'in', 'dev@minta.example', '{info@arctavia.games}', 'Any news?', now()) RETURNING id`, [t]))!.id;
    await q(`UPDATE mail_threads SET last_inbound_id = $2, last_message_id = $2 WHERE id = $1`, [t, n]);
    expect((await pendingForChat()).threads.some((x) => x.subject === 'Minta Aréna pitch')).toBe(true);
  });

  it('meglévő tervezetet nem ír felül; a levél szövege a feladatnál másolható, csak a csapatnak', async () => {
    const t = await devThread();
    const m = (await q1<{ id: string }>(`SELECT last_inbound_id AS id FROM mail_threads WHERE id = $1`, [t]))!.id;
    await q(`INSERT INTO drafts (thread_id, reply_to_message_id, body) VALUES ($1, $2, 'Kész válasz')`, [t, m]);
    expect((await reportBrokenKey(task, keyId, tester)).outcome).toBe('nincs_level');
    expect((await q<{ body: string }>(`SELECT body FROM drafts WHERE thread_id = $1`, [t])).map((x) => x.body)).toEqual(['Kész válasz']);
    expect((await assignmentView(task, admin))!.keyProblem!.letter).toContain('Hi Kim,');
    const own = (await assignmentView(task, tester))!.keyProblem!;
    expect(own).toMatchObject({ letter: '', threadId: null });
  });

  it('csak a kijelölt tesztelő jelezheti; a kulcs nem kerül naplóba, értesítésbe', async () => {
    await expect(reportBrokenKey(task, keyId, other)).rejects.toThrow(/Nincs ilyen/);
    await expect(reportBrokenKey(task, keyId, admin)).rejects.toThrow(/Nincs ilyen/);
    await devThread();
    await reportBrokenKey(task, keyId, tester);
    const dump = JSON.stringify([await q(`SELECT * FROM audit_log`), await q(`SELECT * FROM notifications`), await q(`SELECT letter FROM qa_key_problems`)]);
    expect(dump).toContain('Nem működik egy tesztkulcs');
    expect(dump).not.toContain(BAD);
  });

  it('a hibás kulcs nem számít kapott hozzáférésnek, és a kulcstárba sem kerül vissza', async () => {
    const t = await devThread();
    expect((await receivedKeys([t])).get(t)?.length).toBe(1);
    await reportBrokenKey(task, keyId, tester);
    expect((await receivedKeys([t])).get(t)).toBeUndefined();
    expect((await addKeys({ gameId: game, platform: 'meta_quest', keys: BAD }, admin)).added).toBe(0);
  });

  it('amíg nincs új kulcs, a tesztelőt nem sürgeti; az új kulcsnál a határidő innen számít', async () => {
    await reportBrokenKey(task, keyId, tester);
    await q(`UPDATE qa_assignments SET due_on = current_date - 1 WHERE id = $1`, [task]);
    await q(`UPDATE qa_key_problems SET created_at = now() - interval '3 days' WHERE assignment_id = $1`, [task]);
    const noon = new Date(); noon.setUTCHours(11, 0, 0, 0);
    expect(await runQaReminders(noon)).toEqual({ reminded: 0, overdue: 0 });
    await addKeys({ gameId: game, platform: 'meta_quest', keys: GOOD }, admin);
    await attachKey(task, (await q1<{ id: string }>(`SELECT id FROM game_keys WHERE game_id = $1 AND status = 'szabad'`, [game]))!.id, admin);
    await approveKeyRelease(task, admin);
    expect((await q1<{ ok: boolean }>(`SELECT due_on > current_date AS ok FROM qa_assignments WHERE id = $1`, [task]))!.ok).toBe(true);
  });

  it('Slack: a privát válaszban ott a gomb, megerősítéssel; a főüzenetbe nem kerül kulcs', () => {
    const r = accessReply({ gameName: 'Minta Aréna', key: GOOD, platform: 'meta_quest', expiresOn: null, expired: false, buildUrl: null, build: '', appUrl: 'https://x', assignmentId: task, keyId }) as { blocks?: { elements?: { action_id: string; value: string; confirm?: unknown }[] }[] };
    const b = r.blocks!.flatMap((x) => x.elements ?? []).find((e) => e.action_id === 'qa_key_broken')!;
    expect(b.value).toBe(`${task}|${keyId}`);
    expect(b.confirm).toBeTruthy();
    expect(b.value).not.toContain(GOOD);
  });
  it('a kérő levélben nincs kitöltetlen rész, név nélkül „Hi,”', () => {
    const l = keyRequestLetter({ gameName: 'Minta Aréna', platform: 'egyeb', name: '' });
    expect(l.startsWith('Hi,\n')).toBe(true);
    expect(l).toContain('the key for Minta Aréna');
  });
});

describe('Slack-gomb végig', () => {
  it('a kijelölt tesztelő kattintása rögzíti; idegen felhasználóé nem', async () => {
    const sent: { text?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => { sent.push(JSON.parse(o.body)); return new Response('ok'); }));
    try {
      const { handleInteraction } = await import('@/lib/slack/inbound');
      const p = (user: string) => ({ type: 'block_actions', user: { id: user }, team: { id: 'T1' }, trigger_id: `t-${user}`, response_url: 'https://hooks.slack.com/actions/T1/1/x', actions: [{ action_id: 'qa_key_broken', value: `${task}|${keyId}` }] });
      await handleInteraction(p('U0IDEGEN'));
      expect((await keyOf(keyId))!.status).toBe('kiadva');
      await handleInteraction(p('U0TESTER1'));
      expect((await keyOf(keyId))!.status).toBe('hibas');
      expect(sent.at(-1)!.text).toContain('Köszönjük');
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('Játékválasztó a kiosztáshoz (Dani: „azért kellett kattintgatnom, mire megtaláltam”)', () => {
  it('elöl, ami most tesztelhető, utána a levelezettek; a nyitott tesztes nincs az ajánlottak között', async () => {
    const free = await createGame({ name: 'Zárt Kapu', origin: 'kezi', platforms: ['Quest'], vr: true });
    await addKeys({ gameId: free, platform: 'meta_quest', keys: THIRD }, admin);
    await devThread();
    const g = await pickGames();
    expect(g[0]).toMatchObject({ id: free, first: true, hint: 'van szabad kulcs' });
    const busy = g.find((x) => x.id === game)!;
    expect(busy.first).toBe(false);
    expect(busy.hint).toMatch(/^már teszteli/);
    expect(g.filter((x) => x.first).length).toBeLessThanOrEqual(6);
  });
  it('az űrlapról kiosztott játék lekerül a „Tesztelésre javasolt” sorból', async () => {
    const g = await createGame({ name: 'Javasolt Játék', origin: 'kezi', platforms: ['Quest'], vr: true });
    await q(`INSERT INTO qa_suggestions (game_id, access, build_url) VALUES ($1, 'link', 'https://x.example/build')`, [g]);
    await createAssignment({ gameId: g, testerId: tester.id }, admin);
    expect((await q1<{ status: string }>(`SELECT status FROM qa_suggestions WHERE game_id = $1`, [g]))!.status).toBe('kiosztva');
  });
});
