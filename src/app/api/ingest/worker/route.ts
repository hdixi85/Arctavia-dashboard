import { authIngest } from '@/lib/ingest';
import { stopsView } from '@/lib/stops';
import { heartbeatStale, jobIssues, scrubSecrets, workerJobs } from '@/lib/worker-jobs';

/**
 * Háttérfolyamatok állapota a Claude-nak (Dani 2026-12-28) – csak olvasás, betöltési kulccsal; ugyanaz, mint a Beállítások → „Háttérfolyamatok állapota”.
 * Így egy jelzett hiba okát képernyőkép nélkül is meg lehet nézni. Kulcs, token nincs benne.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const [{ heartbeat, jobs }, stops] = await Promise.all([workerJobs(), stopsView()]);
  return Response.json({ now: new Date().toISOString(), heartbeat, workerDown: heartbeatStale(heartbeat), stopped: stops.workers.on,
    issues: jobIssues(jobs, { stopped: stops.workers.on }),
    jobs: jobs.map((j) => ({ ...j, last_error: j.last_error ? scrubSecrets(j.last_error) : null })) }, { headers: { 'Cache-Control': 'no-store' } });
}
