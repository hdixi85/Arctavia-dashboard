import { AsyncLocalStorage } from 'node:async_hooks';
import { q, q1 } from './db';
import { workersStopped } from './stops';

/**
 * Háttérfolyamatok állapota (V1.8 20. monitoring: worker uptime, hibaarány, adatfrissesség).
 * A worker minden feladata `runJob`-on át fut: utolsó futás, utolsó sikeres kör, utolsó hiba (kulcs nélkül), futás/hiba szám.
 * A feladaton belüli rész-hibákat (`jobError`) is a feladathoz írja – AsyncLocalStorage-dzsel, így a párhuzamos feladatok nem keverednek.
 * STOP workers alatt a feladat kimarad (kivéve `always`: a Gmail-levelek beolvasása).
 */
const als = new AsyncLocalStorage<{ errors: string[] }>();

export type WorkerJob = { name: string; last_run_at: string | null; last_ok_at: string | null; last_error: string | null; last_error_at: string | null; runs: number; failures: number; skipped_at: string | null;
  started_at?: string | null; fail_streak?: number; alerted_at?: string | null; alert_kind?: string | null };

/** Kulcs, token soha nem kerülhet a felületre vagy a naplóba. */
export function scrubSecrets(s: string): string {
  return s.replace(/([?&](key|access_token|token|api_key|apikey|client_secret)=)[^&\s"']+/gi, '$1***')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(/\b(sk-ant-)[A-Za-z0-9_-]+/g, '$1***');
}

/** Rész-hiba a futó feladaton belül: konzolra és a feladat állapotába. */
export function jobError(label: string, e: unknown) {
  const msg = scrubSecrets(`${label}: ${(e as Error)?.message ?? String(e)}`).slice(0, 300);
  console.error(new Date().toISOString(), msg);
  als.getStore()?.errors.push(msg);
}

export async function runJob<T>(name: string, fn: () => Promise<T>, opts: { always?: boolean } = {}): Promise<T | undefined> {
  if (!opts.always && await workersStopped()) {
    await q(`INSERT INTO worker_jobs (name, skipped_at) VALUES ($1, now()) ON CONFLICT (name) DO UPDATE SET skipped_at = now()`, [name]).catch(() => {});
    return undefined;
  }
  // a kör indulása: ha sokáig nem fejeződik be, az „elakadt” (4. csomag, migráció 096)
  await q(`INSERT INTO worker_jobs (name, started_at) VALUES ($1, now()) ON CONFLICT (name) DO UPDATE SET started_at = now()`, [name]).catch(() => {});
  const store = { errors: [] as string[] };
  let result: T | undefined;
  try {
    result = await als.run(store, fn);
  } catch (e) {
    store.errors.push(scrubSecrets((e as Error)?.message ?? String(e)).slice(0, 300));
    console.error(new Date().toISOString(), `${name} hiba:`, store.errors.at(-1));
  }
  if (store.errors.length) {
    await q(`INSERT INTO worker_jobs (name, last_run_at, last_error, last_error_at, runs, failures, fail_streak) VALUES ($1, now(), $2, now(), 1, 1, 1)
      ON CONFLICT (name) DO UPDATE SET last_run_at = now(), last_error = $2, last_error_at = now(), runs = worker_jobs.runs + 1, failures = worker_jobs.failures + 1, fail_streak = worker_jobs.fail_streak + 1`,
    [name, store.errors.join(' | ').slice(0, 500)]).catch(() => {});
  } else {
    await q(`INSERT INTO worker_jobs (name, last_run_at, last_ok_at, runs) VALUES ($1, now(), now(), 1)
      ON CONFLICT (name) DO UPDATE SET last_run_at = now(), last_ok_at = now(), runs = worker_jobs.runs + 1, fail_streak = 0`, [name]).catch(() => {});
  }
  return result;
}

const JOB_COLS = `name, last_run_at, last_ok_at, last_error, last_error_at, runs::int AS runs, failures::int AS failures, skipped_at, started_at, fail_streak, alerted_at, alert_kind`;

export async function workerJobs(): Promise<{ heartbeat: string | null; jobs: WorkerJob[] }> {
  const hb = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'worker.heartbeat'`);
  const jobs = await q<WorkerJob>(`SELECT ${JOB_COLS} FROM worker_jobs ORDER BY name`);
  return { heartbeat: hb?.value ?? null, jobs };
}

/* ───────── Elakadt / ismétlődően hibázó háttérfeladat (4. csomag, Dani 2026-12-20: „Mehet a 4 es”) ───────── */

/** Ennyi egymás utáni hibás kör után „ismétlődően hibázik” (app-szabály, a kódban állítható). */
export const FAIL_STREAK_ALERT = 3;
/** Ennyi perc után „elakadt” egy el nem fejeződött kör; a lassú, ritka feladatoknak több idő jár (app-szabály). */
export const HUNG_MINUTES: Record<string, number> = { 'Gmail-levelek beolvasása': 15, 'Egyszeri karbantartás': 120, 'Előzmény-import': 60 };
export const HUNG_DEFAULT_MINUTES = 30;
/** A háttérfeldolgozó 5 percnél régebbi jelentkezése = nem fut (ugyanaz, mint a Beállításokban). */
export const HEARTBEAT_STALE_MS = 5 * 60_000;

export type JobIssue = { name: string; kind: 'elakadt' | 'hibazik'; minutes?: number; streak?: number; error?: string | null };

const ms = (x: string | Date | null | undefined) => (x ? new Date(x).getTime() : NaN);

/** Tiszta függvény: mely feladatokkal van gond most. STOP alatt (háttérfolyamatok leállítva) nincs jelzés – az szándékos szünet. */
export function jobIssues(jobs: WorkerJob[], opts: { now?: Date; stopped?: boolean } = {}): JobIssue[] {
  if (opts.stopped) return [];
  const now = (opts.now ?? new Date()).getTime();
  const out: JobIssue[] = [];
  for (const j of jobs) {
    const started = ms(j.started_at), last = ms(j.last_run_at);
    const running = Number.isFinite(started) && (!Number.isFinite(last) || started > last);
    const limit = HUNG_MINUTES[j.name] ?? HUNG_DEFAULT_MINUTES;
    const runMin = running ? Math.floor((now - started) / 60_000) : 0;
    if (running && runMin >= limit) out.push({ name: j.name, kind: 'elakadt', minutes: runMin });
    else if ((j.fail_streak ?? 0) >= FAIL_STREAK_ALERT) out.push({ name: j.name, kind: 'hibazik', streak: j.fail_streak, error: j.last_error });
  }
  return out;
}

export function heartbeatStale(heartbeat: string | null, now = new Date()): boolean {
  return !!heartbeat && now.getTime() - ms(heartbeat) > HEARTBEAT_STALE_MS;
}

export function issueText(i: JobIssue): string {
  return i.kind === 'elakadt' ? `${i.name}: ${i.minutes} perce fut, nem fejeződött be` : `${i.name}: ${i.streak} egymás utáni kör hibás`;
}

/** A worker indulásakor: az előző folyamat félbemaradt köreit ne lássuk „most futónak” (különben hamis „elakadt” jelzés). */
export async function resetRunningJobs(): Promise<void> {
  await q(`UPDATE worker_jobs SET started_at = NULL WHERE started_at IS NOT NULL AND (last_run_at IS NULL OR started_at > last_run_at)`).catch(() => {});
}

/**
 * Worker, 5 percenként: új gondnál az adminok egyszer kapnak értesítést (app + push), feladatonként és gond-fajtánként egyszer;
 * ha a feladat rendbe jött, a jelzés törlődik (a következő gondnál újra szól). Levelet nem küld. A hibaszöveg kulcs nélkül (scrubSecrets).
 */
export async function checkJobAlerts(now = new Date()): Promise<{ issues: number; notified: number; cleared: number }> {
  const jobs = await q<WorkerJob>(`SELECT ${JOB_COLS} FROM worker_jobs ORDER BY name`);
  const issues = jobIssues(jobs, { now, stopped: await workersStopped() });
  const byName = new Map(issues.map((i) => [i.name, i]));
  let notified = 0, cleared = 0;
  for (const j of jobs) {
    const i = byName.get(j.name);
    if (!i && j.alert_kind) {
      await q(`UPDATE worker_jobs SET alerted_at = NULL, alert_kind = NULL WHERE name = $1`, [j.name]);
      cleared++;
    } else if (i && j.alert_kind !== i.kind) {
      const { notifyAdmins } = await import('./rule-conflicts');
      const body = i.kind === 'elakadt'
        ? `${i.minutes} perce fut, és nem fejeződött be. Ha sokáig így marad, a worker újraindítása segíthet (Render). Részletek: Beállítások → Háttérfolyamatok állapota.`
        : `${i.streak} egymás utáni kör hibás.${i.error ? ` Utolsó hiba: ${scrubSecrets(i.error).slice(0, 200)}` : ''} Részletek: Beállítások → Háttérfolyamatok állapota.`;
      await notifyAdmins(`⚠ Háttérfeladat ${i.kind === 'elakadt' ? 'elakadt' : 'ismétlődően hibázik'}: ${j.name}`, body, '/beallitasok#hatter');
      await q(`UPDATE worker_jobs SET alerted_at = now(), alert_kind = $2 WHERE name = $1`, [j.name, i.kind]);
      notified++;
    }
  }
  return { issues: issues.length, notified, cleared };
}

/** Ma oldal / Beállítások: a mostani gondok (STOP alatt nincs) + a worker jelentkezése. */
export async function jobHealth(now = new Date()): Promise<{ issues: JobIssue[]; workerDown: boolean; heartbeat: string | null }> {
  const { heartbeat, jobs } = await workerJobs();
  return { issues: jobIssues(jobs, { now, stopped: await workersStopped() }), workerDown: heartbeatStale(heartbeat, now), heartbeat };
}
