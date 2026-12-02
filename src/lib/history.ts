import { q1 } from './db';

/** „Tiszta lap” határidő (2026.12.02. 18:00): az ennél korábbi bejövő levélre nem készül automatikus tervezet / utánkövetés. */
export async function historyCutoff(): Promise<Date> {
  if (process.env.HISTORY_CUTOFF && !Number.isNaN(new Date(process.env.HISTORY_CUTOFF).getTime())) return new Date(process.env.HISTORY_CUTOFF);
  const r = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'history.cutoff'`);
  const d = r ? new Date(String(r.value)) : new Date(0);
  return Number.isNaN(d.getTime()) ? new Date(0) : d;
}
