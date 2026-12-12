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
 * Beállítás: Beállítások → Gmail-kapcsolat → „Feldolgozott levél automatikusan olvasott” (alapból KIKAPCSOLVA – a leírás szerint).
 */
export async function autoReadEnabled(): Promise<boolean> {
  // ALAPBÓL KIKAPCSOLVA: a V1.8 leírás (5., 5.1., 22.1.) szerint a levél csak sikeres küldés után vagy kézzel lesz olvasott,
  // a döntésre váró levél olvasatlan marad. Bekapcsolni csak az admin tudja, tudatos eltérésként (Dani, 2026-12-12: „minden a leírás szerint”).
  const r = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'inbox.auto_read'`);
  return r?.value === true;
}
export async function setAutoRead(on: boolean, userId: string) {
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('inbox.auto_read', $1, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(on), userId]);
  await audit({ userId, action: 'auto_read_set', entityType: 'setting', entityId: null, details: { on } });
}

/** Az olvasottra jelölhető (feldolgozott) olvasatlan levelezések. */
export function processedSql(external: boolean): string {
  const byDraft = external ? 'false' : `EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND d.reply_to_message_id = t.last_inbound_id
                                                  AND d.source IN ('ai', 'sablon') AND NOT d.ai_fallback)`;
  return `SELECT t.id FROM mail_threads t WHERE t.unread AND (
      t.hidden_at IS NOT NULL
      OR t.category = 'tajekoztato'
      OR t.state IN ('nem_igenyel', 'kesobbre', 'megvalaszolva')
      OR (t.state = 'valaszra_var'
          -- ugyanaz a határ, mint a chat „mire vár” listájában (pendingForChat): ami még AI-feldolgozásra vár, az olvasatlan marad
          AND (t.ai_pending_at IS NULL OR EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv'))
          AND (EXISTS (SELECT 1 FROM briefing_items b WHERE b.thread_id = t.id AND b.last_message_id = t.last_message_id)
               OR ${byDraft})))`;
}

/** Egy kör: legfeljebb `limit` levelezést jelöl olvasottnak (itt és a Gmailben). A worker percenként hívja, és a chat-betöltés után is. */
export async function autoReadTick(limit = 50): Promise<number> {
  if (!(await autoReadEnabled())) return 0;
  const rows = await q<{ id: string }>(`${processedSql(externalActive())} ORDER BY t.last_message_at DESC NULLS LAST LIMIT $1`, [limit]);
  for (const r of rows) await markThreadRead(r.id);
  if (rows.length) await audit({ action: 'auto_read', entityType: 'mail_thread', entityId: null, details: { n: rows.length } });
  return rows.length;
}
