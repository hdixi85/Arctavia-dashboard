import { audit } from './audit';
import { q, q1 } from './db';
import { externalActive } from './ai';
import { markThreadRead } from './inbox';

/**
 * Automatikus olvasottra jelölés (Dani döntése, 2026-12-12: „ne legyen olvasatlan levelem” – „Mindent, ha feldolgozta”).
 * Az app a feldolgozott levelezést olvasottá teszi – itt és a Gmailben is. Levelet NEM küld, a teendő a „válaszra vár” állapotban marad.
 * Feldolgozott:
 *  - hírlevél / tájékoztató, „Nem kell válasz”, „Később”, megválaszolt, és amit „Törlés innen”-nel kivettek;
 *  - válaszra váró levelezés, ha a legutolsó levélhez már elkészült az összefoglaló + választerv
 *    (külső AI módban: a chat (Claude) betöltötte; API / demó módban: van teljes AI-tervezet a legutolsó bejövő levélre).
 * Nem feldolgozott (olvasatlan marad): AI-feldolgozásra váró levelezés, csak kézi / tartalék / utánkövetési tervezettel rendelkező, és aminek a terve egy korábbi levélre szól.
 * Beállítás: Beállítások → Gmail-kapcsolat (Ki / Csak ami nem kell válasz / Minden feldolgozott). A leírás alapértéke KI; Dani 2026-12-15-én a „Csak ami nem kell”-t választotta (migráció 057).
 */
/**
 * Mód (Dani 2026-12-15: „szinkronban legyen … ha nem kell rá válasz, akkor simán tegye olvasottá” → „Csak ami nem kell”):
 *  - 'ki': semmi nem lesz magától olvasott (a V1.8 leírás alapértéke);
 *  - 'nem_kell': csak ami nem igényel választ (hírlevél / tájékoztató, „Nem kell válasz”, „Később”, megválaszolt, törölt) – a válaszra váró
 *    olvasatlan marad, amíg a válasz el nem megy (így a Gmailben olvasatlan = teendő van);
 *  - 'minden': a válaszra váró is, ha elkészült hozzá az összefoglaló + a választerv (Dani 2026-12-12: „Mindent, ha feldolgozta”).
 * Tárolás: false = 'ki', "nem_kell", true = 'minden' (a régi igen/nem érték így érvényes marad).
 */
export const AUTO_READ_MODES = ['ki', 'nem_kell', 'minden'] as const;
export type AutoReadMode = (typeof AUTO_READ_MODES)[number];
export async function autoReadMode(): Promise<AutoReadMode> {
  const r = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'inbox.auto_read'`);
  return r?.value === true ? 'minden' : r?.value === 'nem_kell' ? 'nem_kell' : 'ki';
}
export async function autoReadEnabled(): Promise<boolean> {
  return (await autoReadMode()) !== 'ki';
}
export async function setAutoRead(mode: AutoReadMode | boolean, userId: string) {
  const m: AutoReadMode = mode === true ? 'minden' : mode === false ? 'ki' : mode;
  const value = m === 'minden' ? true : m === 'nem_kell' ? 'nem_kell' : false;
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('inbox.auto_read', $1, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(value), userId]);
  await audit({ userId, action: 'auto_read_set', entityType: 'setting', entityId: null, details: { on: m !== 'ki', mode: m } });
}

/** Az olvasottra jelölhető (feldolgozott) olvasatlan levelezések. */
export function processedSql(external: boolean, mode: AutoReadMode = 'minden'): string {
  const byDraft = external ? 'false' : `EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND d.reply_to_message_id = t.last_inbound_id
                                                  AND d.source IN ('ai', 'sablon') AND NOT d.ai_fallback)`;
  // Dani 2026-12-17 (7A): kézzel olvasatlanra tett levelezés kimarad, amíg nem jön új levél
  return `SELECT t.id FROM mail_threads t WHERE t.unread AND t.manual_unread_msg IS DISTINCT FROM t.last_message_id AND (
      t.hidden_at IS NOT NULL
      OR t.category = 'tajekoztato'
      OR t.state IN ('nem_igenyel', 'kesobbre', 'megvalaszolva')
      OR (${mode === 'minden' ? 'true' : 'false'} AND t.state = 'valaszra_var'
          -- ugyanaz a határ, mint a chat „mire vár” listájában (pendingForChat): ami még AI-feldolgozásra vár, az olvasatlan marad
          AND (t.ai_pending_at IS NULL OR EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv'))
          AND (EXISTS (SELECT 1 FROM briefing_items b WHERE b.thread_id = t.id AND b.last_message_id = t.last_message_id)
               OR ${byDraft})))`;
}

/** Egy kör: legfeljebb `limit` levelezést jelöl olvasottnak (itt és a Gmailben). A worker percenként hívja, és a chat-betöltés után is. */
export async function autoReadTick(limit = 50): Promise<number> {
  const mode = await autoReadMode();
  if (mode === 'ki') return 0;
  const rows = await q<{ id: string }>(`${processedSql(externalActive(), mode)} ORDER BY t.last_message_at DESC NULLS LAST LIMIT $1`, [limit]);
  for (const r of rows) await markThreadRead(r.id);
  if (rows.length) await audit({ action: 'auto_read', entityType: 'mail_thread', entityId: null, details: { n: rows.length } });
  return rows.length;
}

/**
 * Megválaszolt levelezés olvasott – MINDIG BE (Dani döntése, 2026-12-14: „ha válasz van neki küldve, akkor olvasott legyen a levél”).
 * Az appból küldött válasznál ezt a küldés maga elvégzi (send.ts); ez a Gmailből vagy egy csapattag saját fiókjából küldött válaszra is
 * kiterjeszti: ha a levelezés legutolsó levele a miénk, a korábbi bejövők olvasottak lesznek – itt és a Gmailben is.
 * Levélenként egyszer (answered_read_msg): a kézi „Olvasatlannak jelölöm”-et nem írja felül. Levelet nem küld.
 */
export const ANSWERED_SQL = `SELECT t.id, t.last_message_id FROM mail_threads t JOIN mail_messages lm ON lm.id = t.last_message_id
  WHERE t.unread AND lm.direction = 'out' AND t.answered_read_msg IS DISTINCT FROM t.last_message_id
    AND t.state <> 'valaszra_var'   -- 2026-12-20 (átnézés): a csak csapatnak szóló belső továbbítás nem válasz (PR #90) – a levelezés olvasatlan marad
    AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' AND m.sent_at > lm.sent_at)`;
export async function answeredReadTick(limit = 50): Promise<number> {
  const rows = await q<{ id: string; last_message_id: string }>(`${ANSWERED_SQL} ORDER BY t.last_message_at DESC NULLS LAST LIMIT $1`, [limit]);
  for (const r of rows) {
    await markThreadRead(r.id);
    await q(`UPDATE mail_threads SET answered_read_msg = $2 WHERE id = $1`, [r.id, r.last_message_id]);
  }
  if (rows.length) await audit({ action: 'answered_read', entityType: 'mail_thread', entityId: null, details: { n: rows.length } });
  return rows.length;
}
