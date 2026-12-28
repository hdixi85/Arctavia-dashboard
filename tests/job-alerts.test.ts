import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setStop } from '@/lib/stops';
import { checkJobAlerts, FAIL_STREAK_ALERT, heartbeatStale, issueText, jobHealth, jobIssues, resetRunningJobs, runJob, type WorkerJob } from '@/lib/worker-jobs';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// 4. csomag (Dani 2026-12-20: „Mehet a 4 es”): elakadt / ismétlődően hibázó háttérfeladat → értesítés az adminoknak, Ma oldal sáv
let admin = { id: '', role: 'admin' };
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, role: 'admin' };
  await q(`INSERT INTO users (email, name, password_hash, role) VALUES ('mark@test.example', 'Márk', 'x', 'csapattag')`);
});
afterAll(closePool);

const job = (o: Partial<WorkerJob>): WorkerJob => ({ name: 'X', last_run_at: null, last_ok_at: null, last_error: null, last_error_at: null, runs: 0, failures: 0, skipped_at: null, ...o });
const ago = (min: number, now = new Date('2026-12-20T12:00:00Z')) => new Date(now.getTime() - min * 60_000).toISOString();
const NOW = new Date('2026-12-20T12:00:00Z');
const notes = async () => q<{ title: string; body: string; url: string; user_id: string }>(`SELECT title, body, url, user_id FROM notifications WHERE title LIKE '⚠ Háttérfeladat%' ORDER BY id`);

describe('jobIssues (tiszta függvény)', () => {
  it('elakadt: a kör 30 perce fut és nem fejeződött be; 29 percnél még nem; a Gmail-beolvasásnál 15 perc a határ', () => {
    expect(jobIssues([job({ name: 'Piacelemzés', started_at: ago(30), last_run_at: ago(31) })], { now: NOW })).toEqual([{ name: 'Piacelemzés', kind: 'elakadt', minutes: 30 }]);
    expect(jobIssues([job({ name: 'Piacelemzés', started_at: ago(29), last_run_at: ago(31) })], { now: NOW })).toEqual([]);
    expect(jobIssues([job({ name: 'Gmail-levelek beolvasása', started_at: ago(15), last_run_at: null })], { now: NOW })[0]?.kind).toBe('elakadt');
    expect(jobIssues([job({ name: 'Egyszeri karbantartás', started_at: ago(100) })], { now: NOW })).toEqual([]);   // ott 120 perc
  });
  it('befejezett kör (a last_run_at frissebb, mint az indulás) nem elakadt, akármilyen régi', () => {
    expect(jobIssues([job({ name: 'Piacelemzés', started_at: ago(300), last_run_at: ago(299) })], { now: NOW })).toEqual([]);
  });
  it(`ismétlődően hibázik: legalább ${FAIL_STREAK_ALERT} egymás utáni hibás kör; 2 még nem`, () => {
    expect(jobIssues([job({ name: 'Steam', fail_streak: FAIL_STREAK_ALERT, last_error: 'HTTP 500' })], { now: NOW })).toEqual([{ name: 'Steam', kind: 'hibazik', streak: FAIL_STREAK_ALERT, error: 'HTTP 500' }]);
    expect(jobIssues([job({ name: 'Steam', fail_streak: FAIL_STREAK_ALERT - 1 })], { now: NOW })).toEqual([]);
  });
  it('STOP (háttérfolyamatok leállítva) alatt nincs jelzés – az szándékos szünet', () => {
    expect(jobIssues([job({ name: 'Steam', fail_streak: 9 }), job({ name: 'P', started_at: ago(90) })], { now: NOW, stopped: true })).toEqual([]);
  });
  it('a worker jelentkezése 5 percnél régebbi → nem fut; szöveg a Ma oldalra', () => {
    expect(heartbeatStale(ago(6), NOW)).toBe(true);
    expect(heartbeatStale(ago(4), NOW)).toBe(false);
    expect(heartbeatStale(null, NOW)).toBe(false);
    expect(issueText({ name: 'Piacelemzés', kind: 'elakadt', minutes: 42 })).toBe('Piacelemzés: 42 perce fut, nem fejeződött be');
    expect(issueText({ name: 'Steam', kind: 'hibazik', streak: 4 })).toBe('Steam: 4 egymás utáni kör hibás');
  });
});

describe('runJob: egymás utáni hibák száma és a kör indulása', () => {
  it('hibás kör +1, sikeres kör nullázza; az indulás rögzül', async () => {
    for (let i = 0; i < 3; i++) await runJob('Hibás', async () => { throw new Error('HTTP 500'); });
    let r = await q1<{ fail_streak: number; started_at: string | null; last_run_at: string }>(`SELECT fail_streak, started_at, last_run_at FROM worker_jobs WHERE name = 'Hibás'`);
    expect(r!.fail_streak).toBe(3);
    expect(r!.started_at).not.toBeNull();
    expect(new Date(r!.last_run_at).getTime()).toBeGreaterThanOrEqual(new Date(r!.started_at!).getTime());
    await runJob('Hibás', async () => {});
    r = await q1(`SELECT fail_streak, started_at, last_run_at FROM worker_jobs WHERE name = 'Hibás'`);
    expect(r!.fail_streak).toBe(0);
  });
  it('futás közben a feladat „most fut” (az indulás frissebb, mint az utolsó befejezés)', async () => {
    await runJob('Lassú', async () => {});
    let seen: { running: boolean } | null = null;
    await runJob('Lassú', async () => { seen = await q1(`SELECT started_at > last_run_at AS running FROM worker_jobs WHERE name = 'Lassú'`); });
    expect(seen!.running).toBe(true);
  });
  it('a worker indulásakor az előző folyamat félbemaradt köre nem marad „futó” (nincs hamis elakadás)', async () => {
    await q(`INSERT INTO worker_jobs (name, started_at, last_run_at) VALUES ('Félbe', now() - interval '2 hours', now() - interval '3 hours'), ('Kész', now() - interval '3 hours', now() - interval '2 hours')`);
    await resetRunningJobs();
    const rows = await q<{ name: string; started_at: string | null }>(`SELECT name, started_at FROM worker_jobs WHERE name IN ('Félbe', 'Kész') ORDER BY name`);
    expect(rows.find((x) => x.name === 'Félbe')!.started_at).toBeNull();
    expect(rows.find((x) => x.name === 'Kész')!.started_at).not.toBeNull();
    expect((await jobHealth()).issues.filter((i) => i.name === 'Félbe')).toEqual([]);
  });
});

describe('checkJobAlerts: értesítés az adminoknak, gondonként egyszer', () => {
  it('új gond → egy értesítés minden adminnak (Csapattagnak nem), link a Beállításokra; ismétléskor nincs újabb; helyreállás után törlődik, a következő gondnál újra szól', async () => {
    await q(`INSERT INTO worker_jobs (name, fail_streak, last_error, last_error_at, last_run_at) VALUES ('Steam, kívánságlista, tartalom-számok', 3, 'HTTP 503 https://x.example/a?key=TITKOS99', now(), now())`);
    let r = await checkJobAlerts();
    expect(r).toEqual({ issues: 1, notified: 1, cleared: 0 });
    let n = await notes();
    const admins = (await q<{ id: string }>(`SELECT id FROM users WHERE active AND role = 'admin'`)).map((x) => x.id);
    expect(n.length).toBe(admins.length);
    expect(n.every((x) => admins.includes(x.user_id))).toBe(true);
    expect(n[0].title).toBe('⚠ Háttérfeladat ismétlődően hibázik: Steam, kívánságlista, tartalom-számok');
    expect(n[0].url).toBe('/beallitasok#hatter');
    expect(n[0].body).toContain('3 egymás utáni kör hibás');
    expect(n[0].body).not.toContain('TITKOS99');           // kulcs nem kerül értesítésbe
    // ismétlés: nincs újabb értesítés
    r = await checkJobAlerts();
    expect(r.notified).toBe(0);
    expect((await notes()).length).toBe(admins.length);
    // helyreállás: sikeres kör → a jelzés törlődik
    await runJob('Steam, kívánságlista, tartalom-számok', async () => {});
    r = await checkJobAlerts();
    expect(r).toEqual({ issues: 0, notified: 0, cleared: 1 });
    expect((await q1<{ alert_kind: string | null }>(`SELECT alert_kind FROM worker_jobs WHERE name = 'Steam, kívánságlista, tartalom-számok'`))!.alert_kind).toBeNull();
    // újabb gond → újra szól
    await q(`UPDATE worker_jobs SET fail_streak = 5 WHERE name = 'Steam, kívánságlista, tartalom-számok'`);
    expect((await checkJobAlerts()).notified).toBe(1);
    n = await notes();
    expect(n.length).toBe(2 * admins.length);
  });
  it('elakadt kör → „elakadt” értesítés; STOP alatt nincs értesítés', async () => {
    await q(`INSERT INTO worker_jobs (name, started_at, last_run_at) VALUES ('Piacelemzés', now() - interval '45 minutes', now() - interval '50 minutes')`);
    await setStop('workers', true, admin, 'teszt');
    expect(await checkJobAlerts()).toEqual({ issues: 0, notified: 0, cleared: 0 });
    await setStop('workers', false, admin);
    expect((await checkJobAlerts()).notified).toBe(1);
    const n = await notes();
    expect(n[0].title).toBe('⚠ Háttérfeladat elakadt: Piacelemzés');
    expect(n[0].body).toMatch(/^4[5-6] perce fut, és nem fejeződött be/);
  });
  it('jobHealth: a Ma oldal sávjához – gondok + a worker jelentkezése', async () => {
    await q(`INSERT INTO app_settings (key, value) VALUES ('worker.heartbeat', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(new Date(Date.now() - 10 * 60_000).toISOString())]);
    await q(`INSERT INTO worker_jobs (name, fail_streak) VALUES ('Slack-sor', 4)`);
    const h = await jobHealth();
    expect(h.issues.map((i) => i.name)).toEqual(['Slack-sor']);
    expect(h.workerDown).toBe(true);
  });
});

describe('GET /api/ingest/worker (Dani 2026-12-28: a hiba oka képernyőkép nélkül is látszódjon)', () => {
  it('kulcs nélkül 401; kulccsal a gondok és a hibaszöveg, titok nélkül', async () => {
    const { GET } = await import('@/app/api/ingest/worker/route');
    const { createIngestKey } = await import('@/lib/ingest');
    const url = 'http://x/api/ingest/worker';
    expect((await GET(new Request(url))).status).toBe(401);
    for (let i = 0; i < FAIL_STREAK_ALERT; i++) await runJob('Próba', async () => { throw new Error('nem megy: https://pelda.example/?key=TITKOS123'); });
    const key = (await createIngestKey(admin.id, 'teszt')).key;
    const r = await GET(new Request(url, { headers: { authorization: `Bearer ${key}` } }));
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.issues).toMatchObject([{ name: 'Próba', kind: 'hibazik', streak: FAIL_STREAK_ALERT }]);
    expect(JSON.stringify(j)).toContain('nem megy');
    expect(JSON.stringify(j)).not.toContain('TITKOS123');
  });
});
