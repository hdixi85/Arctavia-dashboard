import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { approveAndSend } from '@/lib/send';
import { mailProvider } from '@/lib/mail';
import { outreachSendTick } from '@/lib/outreach';
import { aiGate, resetBudgetCacheForTests } from '@/lib/ai/budget';
import { setAiMode } from '@/lib/ai';
import { emailStopped, getStops, setStop, spendStopped, stopsView, workersStopped } from '@/lib/stops';
import { jobError, runJob, scrubSecrets, workerJobs } from '@/lib/worker-jobs';
import { apiArea, apiDenied } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let admin = { id: '', role: 'admin' };
let mark = { id: '', role: 'csapattag' };
let n = 0;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, role: 'admin' };
  const m = await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('mark@test.example', 'Márk', 'x', 'csapattag') RETURNING id`);
  mark = { id: m!.id, role: 'csapattag' };
  resetBudgetCacheForTests();
});
afterEach(async () => { delete process.env.ANTHROPIC_API_KEY; process.env.AI_PROVIDER = 'demo'; });
afterAll(closePool);

const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
async function sendLantern() {
  const d = (await q1<{ id: string; version: number; last_message_id: string }>(`SELECT d.id, d.version, t.last_message_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
    WHERE d.status = 'aktiv' AND t.subject ILIKE '%Lantern%'`))!;
  return approveAndSend({ userId: admin.id, draftId: d.id, version: d.version, expectedLastMessageId: d.last_message_id, idempotencyKey: `stoptest${Date.now()}${n++}`, mode: 'egyedi' });
}

describe('Vészleállítás (V1.8 20.)', () => {
  it('alapból minden fut', async () => {
    const s = await getStops();
    expect([s.email.on, s.spend.on, s.workers.on]).toEqual([false, false, false]);
    expect(await emailStopped()).toBe(false);
  });

  it('STOP levélküldés: a Csapattag bekapcsolhatja, a jóváhagyás sem rögzül, semmi nem megy ki; feloldani csak admin tudja', async () => {
    await setStop('email', true, mark, 'teszt');
    const v = await stopsView();
    expect(v.email).toMatchObject({ on: true, by: mark.id, byName: 'Márk', reason: 'teszt' });
    const before = await outCount();
    const r = await sendLantern();
    expect(r).toMatchObject({ ok: false, code: 'STOPPED' });
    expect(await outCount()).toBe(before);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM send_approvals`))!.n).toBe(0);
    await expect(setStop('email', false, mark)).rejects.toThrow(/csak admin/);
    expect(await emailStopped()).toBe(true);
    await setStop('email', false, admin);
    expect(await emailStopped()).toBe(false);
    expect(await sendLantern()).toMatchObject({ ok: true, status: 'elkuldve' });
    expect(await outCount()).toBe(before + 1);
    const log = await q<{ action: string }>(`SELECT action FROM audit_log WHERE action IN ('stop_on', 'stop_off') ORDER BY id`);
    expect(log.map((l) => l.action)).toEqual(['stop_on', 'stop_off']);
  });

  it('STOP levélküldés az utolsó ponton is: bármilyen küldés (összefoglaló, továbbítás, meghívó) a szolgáltatónál megáll', async () => {
    await setStop('email', true, admin);
    const before = await outCount();
    await expect(mailProvider().send({ providerThreadId: '', inReplyTo: { providerMessageId: '', rfc822MessageId: null }, from: 'info@arctavia.games', to: ['x@partner.example'],
      cc: [], bcc: [], subject: 'x', body: 'x', marker: 'stop-test' })).rejects.toMatchObject({ name: 'SendStoppedError' });
    expect(await outCount()).toBe(before);
    expect((await mailProvider().status()).provider).toBeTruthy();       // az olvasás / állapot nem érintett
  });

  it('STOP levélküldés: a creator-megkeresés sora megmarad, semmi nem megy ki', async () => {
    const cr = (await q1<{ id: string }>(`INSERT INTO creators (name, norm_name) VALUES ('Stop Teszt', 'stop teszt') RETURNING id`))!.id;
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Stop Game', 'stop game') RETURNING id`))!.id;
    const d = (await q1<{ id: string }>(`INSERT INTO outreach_drafts (creator_id, game_id, goal, status, to_email, subject, body, queued_at)
      VALUES ($1, $2, 'bemutatkozas', 'sorban', 'c@creator.example', 'Hi', 'Hello', now()) RETURNING id`, [cr, g]))!.id;
    await setStop('email', true, admin);
    const before = await outCount();
    expect(await outreachSendTick()).toBe('szunet');
    expect((await q1<{ status: string }>(`SELECT status FROM outreach_drafts WHERE id = $1`, [d]))!.status).toBe('sorban');
    expect(await outCount()).toBe(before);
  });

  it('STOP költés: API módban sincs fizetős AI-hívás', async () => {
    process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
    await setAiMode('api');
    expect(await aiGate('triage')).toEqual({ ok: true });
    await setStop('spend', true, mark);
    expect(await spendStopped()).toBe(true);
    expect(await aiGate('triage')).toMatchObject({ ok: false, code: 'PAUSED', message: expect.stringMatching(/Vészleállítás/) });
    await setStop('spend', false, admin);
    expect(await aiGate('triage')).toEqual({ ok: true });
  });

  it('STOP háttérfolyamatok: a feladat kimarad, a Gmail-beolvasás (always) fut; állapot és hiba feladatonként, kulcs nélkül', async () => {
    let ran = 0;
    await runJob('Teszt-feladat', async () => { ran++; });
    expect(ran).toBe(1);
    await setStop('workers', true, admin);
    expect(await workersStopped()).toBe(true);
    await runJob('Teszt-feladat', async () => { ran++; });
    expect(ran).toBe(1);                                                  // kimaradt
    await runJob('Gmail-levelek beolvasása', async () => { ran++; }, { always: true });
    expect(ran).toBe(2);                                                  // az olvasás fut
    await setStop('workers', false, admin);
    await runJob('Hibás feladat', async () => { jobError('Steam-eladások hiba', new Error('403 https://api.example/x?key=TITKOS123&a=1')); });
    await runJob('Dobó feladat', async () => { throw new Error('Bearer abc.def-123 elutasítva'); });
    const { jobs } = await workerJobs();
    const by = (nm: string) => jobs.find((j) => j.name === nm)!;
    expect(by('Teszt-feladat')).toMatchObject({ runs: 1, failures: 0 });
    expect(by('Teszt-feladat').skipped_at).not.toBeNull();
    expect(by('Hibás feladat')).toMatchObject({ runs: 1, failures: 1 });
    expect(by('Hibás feladat').last_error).toContain('Steam-eladások hiba: 403');
    expect(by('Hibás feladat').last_error).not.toContain('TITKOS123');
    expect(by('Dobó feladat').last_error).not.toContain('abc.def-123');
    expect(by('Gmail-levelek beolvasása').last_ok_at).not.toBeNull();
  });

  it('kulcs-kitakarás', () => {
    expect(scrubSecrets('x?key=AIza123&y=2 Bearer tok.en sk-ant-api03-abcdef')).toBe('x?key=***&y=2 Bearer *** sk-ant-***');
  });

  it('Slack-STOP ugyanitt kapcsolható; feloldás csak admin', async () => {
    await setStop('slack', true, mark);
    expect((await stopsView()).slack.on).toBe(true);
    await expect(setStop('slack', false, mark)).rejects.toThrow(/csak admin/);
    await setStop('slack', false, admin);
    expect((await stopsView()).slack.on).toBe(false);
  });

  it('jogosultság: Közreműködő, Olvasó, Tesztelő nem kapcsolhat; a Csapattag igen', async () => {
    await expect(setStop('email', true, { id: admin.id, role: 'kozremukodo' })).rejects.toThrow(/Admin vagy Csapattag/);
    await expect(setStop('email', true, { id: admin.id, role: 'olvaso' })).rejects.toThrow();
    expect(apiArea('/api/stops')).toBe('levelek');
    expect(apiDenied({ role: 'csapattag' } as never, 'POST', '/api/stops')).toBeNull();
    expect(apiDenied({ role: 'admin' } as never, 'POST', '/api/stops')).toBeNull();
    for (const role of ['kozremukodo', 'olvaso', 'tesztelo']) expect(apiDenied({ role } as never, 'POST', '/api/stops')).not.toBeNull();
  });
});
