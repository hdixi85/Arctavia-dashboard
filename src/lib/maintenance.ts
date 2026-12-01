import { audit } from './audit';
import { q, q1, tx } from './db';
import { teamDomains } from './email';
import { processThread, recomputeThread } from './inbox';

export const AUTO_CLOSE_DAYS = () => Number(process.env.AUTO_CLOSE_DAYS ?? 7);

/**
 * Csendes szálak automatikus lezárása: ha N napja nincs új levél a szálban és válaszra vár, „Nem igényel választ” (Lezárt) lesz.
 * Kivétel: kézzel visszasorolt szál, aktív utánkövetés, folyamatban lévő küldés. Új bejövő levél újra megnyitja.
 */
export async function autoCloseQuiet(now = new Date()): Promise<number> {
  const days = AUTO_CLOSE_DAYS();
  if (!(days > 0)) return 0;
  const r = await q<{ id: string }>(`
    UPDATE mail_threads t SET state = 'nem_igenyel', state_overridden = false, updated_at = now(),
           priority_reason = 'Automatikusan lezárva: ' || $2 || ' napja nincs új levél.'
    WHERE t.state IN ('valaszra_var', 'uj') AND NOT t.state_overridden AND t.last_message_at < $1::timestamptz - ($2 || ' days')::interval
      AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND d.source = 'utankovetes')
      AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.thread_id = t.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))
    RETURNING t.id`, [now, String(days)]);
  if (r.length) {
    await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE status = 'aktiv' AND thread_id = ANY($1)`, [r.map((x) => x.id)]);
    await audit({ action: 'auto_closed', entityType: 'mailbox', details: { count: r.length, days } });
  }
  return r.length;
}

/**
 * Egyszeri újrasorolás (v2): a csapattagok (@arctavia.games) levelei „miénk”, a régi csendes szálak lezárulnak,
 * a még nyitott szálakat az új, szigorúbb szabályokkal újra besorolja. Kézzel szerkesztett tervezethez nem nyúl.
 */
export async function retriageV2(): Promise<{ fixed: number; closed: number; retriaged: number } | null> {
  const done = await q1(`SELECT 1 FROM app_settings WHERE key = 'migration.retriage_v2'`);
  if (done) return null;
  const doms = teamDomains();
  const fixedRows = await q<{ thread_id: string }>(`UPDATE mail_messages SET direction = 'out'
    WHERE direction = 'in' AND split_part(from_addr, '@', 2) = ANY($1) RETURNING thread_id`, [doms]);
  const touched = [...new Set(fixedRows.map((x) => x.thread_id))];
  for (const id of touched) await tx((c) => recomputeThread(c, id));
  for (const id of touched) await processThread(id);              // utolsó levél a miénk → megválaszolt, tervezet elavul
  const closed = await autoCloseQuiet();
  // nyitott, nem kézzel szerkesztett tervezetű szálak újrabesorolása
  const open = await q<{ id: string }>(`SELECT t.id FROM mail_threads t
    WHERE t.state IN ('valaszra_var', 'uj') AND t.category = 'normal'
      AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND (d.edited OR d.source <> 'ai'))
      AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.thread_id = t.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`);
  let retriaged = 0;
  for (const { id } of open) {
    await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv'`, [id]);
    await processThread(id);
    retriaged++;
  }
  await q(`INSERT INTO app_settings (key, value) VALUES ('migration.retriage_v2', $1) ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify({ at: new Date().toISOString(), fixed: touched.length, closed, retriaged })]);
  await audit({ action: 'retriage_v2', entityType: 'mailbox', details: { fixed: touched.length, closed, retriaged } });
  return { fixed: touched.length, closed, retriaged };
}

/**
 * Egyszeri javítás (v3):
 * 1) Amit a felhasználó „Nem igényel választ”-ra tett, de egy korábbi újrafeldolgozás visszanyitott, az visszakerül Lezártba
 *    (kivéve, ha azóta kézzel visszasorolta).
 * 2) A nyitott szálak újrabesorolása, hogy a „Nincs válasz” javaslat (kéretlen ajánlatok) megjelenjen.
 */
export async function retriageV3(): Promise<{ restored: number; retriaged: number } | null> {
  if (await q1(`SELECT 1 FROM app_settings WHERE key = 'migration.retriage_v3'`)) return null;
  const restored = await q<{ id: string }>(`
    WITH last_close AS (
      SELECT entity_id::uuid AS thread_id, max(at) AS at FROM audit_log WHERE action = 'thread_nem_igenyel' AND entity_type = 'thread' GROUP BY entity_id)
    UPDATE mail_threads t SET state = 'nem_igenyel', state_overridden = true, no_reply_suggested = false, updated_at = now()
    FROM last_close lc
    WHERE lc.thread_id = t.id AND t.state = 'valaszra_var'
      AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_id = t.id::text AND a.action = 'thread_visszasorol' AND a.at > lc.at)
    RETURNING t.id`);
  if (restored.length) await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE status = 'aktiv' AND thread_id = ANY($1)`, [restored.map((r) => r.id)]);
  const retriaged = 0;   // az újrabesorolást a v4 végzi (téma, összefoglaló, linkek is), hogy ne fusson kétszer
  await q(`INSERT INTO app_settings (key, value) VALUES ('migration.retriage_v3', $1) ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify({ at: new Date().toISOString(), restored: restored.length, retriaged })]);
  await audit({ action: 'retriage_v3', entityType: 'mailbox', details: { restored: restored.length, retriaged } });
  return { restored: restored.length, retriaged };
}

/** Egyszeri (v4): a nyitott szálak újrabesorolása, hogy témát, rövid összefoglalót és linkeket kapjanak. */
export async function retriageV4(): Promise<{ retriaged: number } | null> {
  if (await q1(`SELECT 1 FROM app_settings WHERE key = 'migration.retriage_v4'`)) return null;
  const open = await q<{ id: string }>(`SELECT t.id FROM mail_threads t
    WHERE t.state = 'valaszra_var' AND t.category = 'normal'
      AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND (d.edited OR d.source <> 'ai'))
      AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.thread_id = t.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`);
  let retriaged = 0;
  for (const { id } of open) {
    await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv'`, [id]);
    await processThread(id);
    retriaged++;
  }
  await q(`INSERT INTO app_settings (key, value) VALUES ('migration.retriage_v4', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify({ at: new Date().toISOString(), retriaged })]);
  return { retriaged };
}

/** Egyszeri (v5): a nyitott szálak újrabesorolása az új „nem igényel választ” szabályokkal (köszönő levél, kéretlen ajánlat → nincs tervezet). */
export async function retriageV5(): Promise<{ retriaged: number; closed: number } | null> {
  if (await q1(`SELECT 1 FROM app_settings WHERE key = 'migration.retriage_v5'`)) return null;
  await q(`INSERT INTO app_settings (key, value) VALUES ('migration.retriage_v5', '"fut"') ON CONFLICT (key) DO NOTHING`);
  const open = await q<{ id: string }>(`SELECT t.id FROM mail_threads t
    WHERE t.state = 'valaszra_var' AND t.category = 'normal' AND NOT t.state_overridden
      AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND (d.edited OR d.source <> 'ai'))
      AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.thread_id = t.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`);
  let retriaged = 0;
  for (const { id } of open) {
    await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv'`, [id]);
    await processThread(id);
    retriaged++;
  }
  const closed = open.length ? (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads WHERE id = ANY($1) AND state = 'nem_igenyel'`, [open.map((o) => o.id)]))!.n : 0;
  await q(`UPDATE app_settings SET value = $1, updated_at = now() WHERE key = 'migration.retriage_v5'`, [JSON.stringify({ at: new Date().toISOString(), retriaged, closed })]);
  return { retriaged, closed };
}
