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

export type WorkerJob = { name: string; last_run_at: string | null; last_ok_at: string | null; last_error: string | null; last_error_at: string | null; runs: number; failures: number; skipped_at: string | null };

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
  const store = { errors: [] as string[] };
  let result: T | undefined;
  try {
    result = await als.run(store, fn);
  } catch (e) {
    store.errors.push(scrubSecrets((e as Error)?.message ?? String(e)).slice(0, 300));
    console.error(new Date().toISOString(), `${name} hiba:`, store.errors.at(-1));
  }
  if (store.errors.length) {
    await q(`INSERT INTO worker_jobs (name, last_run_at, last_error, last_error_at, runs, failures) VALUES ($1, now(), $2, now(), 1, 1)
      ON CONFLICT (name) DO UPDATE SET last_run_at = now(), last_error = $2, last_error_at = now(), runs = worker_jobs.runs + 1, failures = worker_jobs.failures + 1`,
    [name, store.errors.join(' | ').slice(0, 500)]).catch(() => {});
  } else {
    await q(`INSERT INTO worker_jobs (name, last_run_at, last_ok_at, runs) VALUES ($1, now(), now(), 1)
      ON CONFLICT (name) DO UPDATE SET last_run_at = now(), last_ok_at = now(), runs = worker_jobs.runs + 1`, [name]).catch(() => {});
  }
  return result;
}

export async function workerJobs(): Promise<{ heartbeat: string | null; jobs: WorkerJob[] }> {
  const hb = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'worker.heartbeat'`);
  const jobs = await q<WorkerJob>(`SELECT name, last_run_at, last_ok_at, last_error, last_error_at, runs::int AS runs, failures::int AS failures, skipped_at FROM worker_jobs ORDER BY name`);
  return { heartbeat: hb?.value ?? null, jobs };
}
