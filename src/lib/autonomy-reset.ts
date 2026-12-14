import type { Tx } from './db';
import { q } from './db';

/**
 * 5.3: a kapu az „utolsó érdemi szabályváltozás óta” számolt eseteket nézi. Hogy mi érdemi, gép nem dönti el, ezért
 * minden közös szabályváltozás (bekapcsolás, szerkesztés, kikapcsolás, visszaállítás) újraindítja a számlálást (óvatos olvasat).
 * A már bekapcsolt AUTO kategória nem kapcsol ki tőle – azt a szúrópróba figyeli.
 */
export async function restartCounting(reason: string, c?: Tx) {
  const sql = `UPDATE autonomy_categories SET count_from = now(), count_reason = $1`;
  if (c) await c.query(sql, [reason]); else await q(sql, [reason]);
}
