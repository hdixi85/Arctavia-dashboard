import { q } from './db';

/**
 * „Elsiklott” bejövő levél (működési átnézés, 2026-12-28): a partner levele a mi levelünk ELŐTT íródott (sent_at), de az appba csak a mi levelünk UTÁN
 * került be (created_at) – pl. épp egyszerre írtunk, vagy a Spam mappából került vissza. A levelezés vége ilyenkor a mi levelünk, ezért „megválaszolt” maradt,
 * olvasottá vált, és senki nem látta a partner levelét. Amíg a bekerülése óta nem írtunk, ez a levél megválaszolatlan.
 * Az egyszerre betöltött levelek (első letöltés, import) created_at-je azonos, ezért azok nem számítanak ide.
 */
const missed = (m: string) => `${m}.direction = 'in' AND NOT ${m}.is_automated
  AND EXISTS (SELECT 1 FROM mail_messages mo WHERE mo.thread_id = ${m}.thread_id AND mo.direction = 'out' AND mo.sent_at >= ${m}.sent_at AND mo.created_at < ${m}.created_at)
  AND NOT EXISTS (SELECT 1 FROM mail_messages mo WHERE mo.thread_id = ${m}.thread_id AND mo.direction = 'out' AND mo.created_at >= ${m}.created_at)`;
/** SQL: van-e a levelezésben (t) elsiklott bejövő levél. */
export const MISSED_INBOUND_SQL = (t = 't') => `EXISTS (SELECT 1 FROM mail_messages mm WHERE mm.thread_id = ${t}.id AND ${missed('mm')})`;

type M = { id: string; direction: 'in' | 'out'; sent_at: string | Date; is_automated: boolean; created_at?: string | Date };
/** Ugyanez a már betöltött levelekre (a belső továbbítások nélkül) – a legutolsó elsiklott levél. */
export function missedInbound<T extends M>(visible: T[]): T | null {
  const ms = (x: string | Date | undefined) => new Date(x ?? 0).getTime();
  const outs = visible.filter((m) => m.direction === 'out');
  return [...visible].reverse().find((m) => m.direction === 'in' && !m.is_automated
    && outs.some((o) => ms(o.sent_at) >= ms(m.sent_at) && ms(o.created_at) < ms(m.created_at)) && !outs.some((o) => ms(o.created_at) >= ms(m.created_at))) ?? null;
}

/**
 * Worker, egyszer (app_settings kapcsolóval): az utolsó 21 nap „megválaszolt” levelezései közül azok újranyitása, amelyekben elsiklott bejövő levél van.
 * Levelet nem küld – a levelezés visszakerül a válaszra várók közé.
 */
export async function reopenMissedOnce(): Promise<number> {
  const first = await q(`INSERT INTO app_settings (key, value) VALUES ('mail.missed_inbound_backfill', to_jsonb(now()::text)) ON CONFLICT (key) DO NOTHING RETURNING key`);
  if (!first.length) return 0;
  const rows = await q<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.state = 'megvalaszolva' AND t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal'
    AND t.last_message_at > now() - interval '21 days' AND ${MISSED_INBOUND_SQL('t')} ORDER BY t.last_message_at DESC LIMIT 50`);
  const { processThread } = await import('./inbox');
  for (const r of rows) await processThread(r.id).catch((e) => console.error('elsiklott levél újranyitása:', (e as Error).message));
  return rows.length;
}
