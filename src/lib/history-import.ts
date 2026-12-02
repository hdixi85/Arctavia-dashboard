import { aiCostSince } from './ai/index';
import { audit } from './audit';
import { q, q1 } from './db';
import { ingestThread, withMailLock } from './inbox';
import { mailProvider } from './mail';
import { historyCutoff } from './history';

/**
 * Teljes levelezési előzmény importja (E1): a postafiók MINDEN szála (beérkezett, elküldött, archivált; spam és kuka nélkül),
 * időbeli és darabszám-korlát nélkül, lapozva. Háttérben, kis adagokban fut (a worker percenként lép egyet), megszakítás után
 * ott folytatja, ahol abbahagyta (várólista az adatbázisban). Levelet nem küld, olvasottságot nem változtat, a régi levelekre
 * nem készít tervezetet. Sikertelen elemet automatikusan újrapróbál (legfeljebb 5×, növekvő várakozással).
 */
export type ImportState = {
  status: 'fut' | 'kesz' | 'szunetel'; pageToken: string | null; listingDone: boolean; estimate: number | null;
  startedAt: string; finishedAt: string | null; pausedReason: string | null;
};
const KEY = 'import.state';
export const MAX_ATTEMPTS = 5;
export const importBudgetUsd = () => Number(process.env.IMPORT_AI_BUDGET_USD ?? 30);

export async function importState(): Promise<ImportState | null> {
  return (await q1<{ value: ImportState }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]))?.value ?? null;
}
async function saveState(s: ImportState) {
  await q(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [KEY, JSON.stringify(s)]);
}

/** Indítás (vagy újraindítás: a már feldolgozott szálakat nem tölti le újra – csak az újakat és a hibásakat). */
export async function startImport(userId: string | null): Promise<ImportState> {
  const cur = await importState();
  if (cur?.status === 'fut') return cur;
  const s: ImportState = { status: 'fut', pageToken: null, listingDone: false, estimate: cur?.estimate ?? null, startedAt: new Date().toISOString(), finishedAt: null, pausedReason: null };
  await saveState(s);
  await audit({ userId, action: 'history_import_started', entityType: 'import' });
  return s;
}

/** A worker hívja: egy lap listázása + legfeljebb `batch` szál feldolgozása. */
export async function importStep(batch = 25): Promise<{ listed: number; processed: number; failed: number; finished: boolean } | null> {
  const p = mailProvider();
  if (!p.listThreadIds || !p.fetchThread) return null;
  const st = await importState();
  if (!st || st.status !== 'fut') return null;
  const spent = await aiCostSince(new Date(st.startedAt));
  if (spent !== null && spent >= importBudgetUsd()) {
    await saveState({ ...st, status: 'szunetel', pausedReason: `Elérte az AI-költségkeretet (${importBudgetUsd()} USD). A folytatáshoz nyomd meg az „Import folytatása” gombot.` });
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/beallitasok/import' FROM users WHERE active AND role = 'admin'`,
      ['Import szünetel', `Az előzmény-import elérte a ${importBudgetUsd()} USD AI-keretet.`]);
    return { listed: 0, processed: 0, failed: 0, finished: false };
  }
  return withMailLock(async () => {
    let listed = 0, processed = 0, failed = 0;
    let s = st;
    try {
      if (!s.listingDone) {
        const r = await p.listThreadIds!(s.pageToken);
        for (const id of r.ids) listed += (await q(`INSERT INTO import_queue (provider_thread_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING 1`, [id])).length;
        s = { ...s, pageToken: r.next, listingDone: !r.next, estimate: r.estimate ?? s.estimate };
        await saveState(s);
      }
      const rows = await q<{ provider_thread_id: string; attempts: number }>(`SELECT provider_thread_id, attempts FROM import_queue
        WHERE (status = 'var' OR (status = 'hiba' AND attempts < $2 AND updated_at < now() - (attempts * attempts || ' minutes')::interval))
        ORDER BY status = 'hiba', updated_at LIMIT $1`, [batch, MAX_ATTEMPTS]);
      const t0 = Date.now();
      for (const r of rows) {
        if (Date.now() - t0 > 45_000) break;                 // egy lépés legfeljebb ~45 mp (a worker percenként hívja)
        try {
          const t = await p.fetchThread!(r.provider_thread_id);
          if (!t || !t.messages.length) { await q(`UPDATE import_queue SET status = 'kihagyva', error = 'Üres vagy törölt szál.', updated_at = now() WHERE provider_thread_id = $1`, [r.provider_thread_id]); continue; }
          const res = await ingestThread(p.name, t, { imported: true });
          await q(`UPDATE import_queue SET status = $2, error = NULL, updated_at = now() WHERE provider_thread_id = $1`, [r.provider_thread_id, res.skipped ? 'kihagyva' : 'kesz']);
          processed++;
        } catch (e) {
          if ((e as Error).name === 'ProviderRateLimitError') throw e;
          failed++;
          await q(`UPDATE import_queue SET status = 'hiba', attempts = attempts + 1, error = $2, updated_at = now() WHERE provider_thread_id = $1`, [r.provider_thread_id, (e as Error).message.slice(0, 300)]);
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'ProviderRateLimitError') throw e;      // kvóta: a következő percben folytatja
    }
    const left = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM import_queue WHERE status = 'var' OR (status = 'hiba' AND attempts < $1)`, [MAX_ATTEMPTS]);
    const finished = s.listingDone && !left!.n;
    if (finished) {
      await saveState({ ...s, status: 'kesz', finishedAt: new Date().toISOString() });
      await audit({ action: 'history_import_finished', entityType: 'import' });
    }
    return { listed, processed, failed, finished };
  }, { listed: 0, processed: 0, failed: 0, finished: false, busy: true });
}

/** Kézi újrapróbálás: a véglegesen hibás elemek újra sorba kerülnek. */
export async function retryFailed(userId: string): Promise<number> {
  const n = (await q(`UPDATE import_queue SET status = 'var', attempts = 0, updated_at = now() - interval '1 hour' WHERE status = 'hiba' RETURNING 1`)).length;
  const st = await importState();
  if (n && st && st.status !== 'fut') await saveState({ ...st, status: 'fut', finishedAt: null, pausedReason: null });
  await audit({ userId, action: 'history_import_retry', entityType: 'import', details: { n } });
  return n;
}

/** Folytatás szünet után (pl. költségkeret): új költségszámlálás indul. */
export async function resumeImport(userId: string): Promise<void> {
  const st = await importState();
  if (!st) { await startImport(userId); return; }
  await saveState({ ...st, status: 'fut', pausedReason: null, startedAt: new Date().toISOString() });
  await audit({ userId, action: 'history_import_resumed', entityType: 'import' });
}

export type ImportStats = {
  state: ImportState | null; queue: { total: number; done: number; skipped: number; pending: number; failed: number; failedFinal: number };
  percent: number | null; threads: { total: number; internal: number; unread: number; hidden: number };
  messages: { inbound: number; outbound: number; first: string | null; last: string | null };
  attachments: { pdf: number; read: number; unreadable: number; other: number };
  projects: { active: number; closed: number }; lastSync: string | null; cutoff: string; aiUsd: number | null; budgetUsd: number;
  failures: { providerThreadId: string; subject: string | null; error: string | null; attempts: number }[];
};

export async function importStats(): Promise<ImportStats> {
  const state = await importState();
  const qq = await q1<{ total: number; done: number; skipped: number; pending: number; failed: number; failed_final: number }>(`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status = 'kesz')::int AS done, count(*) FILTER (WHERE status = 'kihagyva')::int AS skipped,
    count(*) FILTER (WHERE status = 'var')::int AS pending, count(*) FILTER (WHERE status = 'hiba' AND attempts < $1)::int AS failed,
    count(*) FILTER (WHERE status = 'hiba' AND attempts >= $1)::int AS failed_final FROM import_queue`, [MAX_ATTEMPTS]);
  const th = await q1<{ total: number; internal: number; unread: number; hidden: number }>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE internal)::int AS internal,
    count(*) FILTER (WHERE unread AND hidden_at IS NULL)::int AS unread, count(*) FILTER (WHERE hidden_at IS NOT NULL)::int AS hidden FROM mail_threads`);
  const ms = await q1<{ inbound: number; outbound: number; first: string | null; last: string | null }>(`SELECT count(*) FILTER (WHERE direction = 'in')::int AS inbound,
    count(*) FILTER (WHERE direction = 'out')::int AS outbound, min(sent_at) AS first, max(sent_at) AS last FROM mail_messages`);
  const at = await q1<{ pdf: number; other: number }>(`SELECT count(*) FILTER (WHERE lower(a->>'name') LIKE '%.pdf' OR a->>'mimeType' = 'application/pdf')::int AS pdf,
    count(*) FILTER (WHERE NOT (lower(a->>'name') LIKE '%.pdf' OR a->>'mimeType' = 'application/pdf'))::int AS other FROM mail_messages m, jsonb_array_elements(m.attachments) a`);
  const ax = await q1<{ read: number; unreadable: number }>(`SELECT count(*) FILTER (WHERE status = 'kesz')::int AS read, count(*) FILTER (WHERE status <> 'kesz')::int AS unreadable FROM attachment_texts`);
  const pr = await q1<{ active: number; closed: number }>(`SELECT count(*) FILTER (WHERE status = 'aktiv')::int AS active, count(*) FILTER (WHERE status <> 'aktiv')::int AS closed FROM projects WHERE deleted_at IS NULL`);
  const ls = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'mail.last_sync'`);
  const failures = await q<{ providerThreadId: string; subject: string | null; error: string | null; attempts: number }>(`SELECT i.provider_thread_id AS "providerThreadId", t.subject, i.error, i.attempts
    FROM import_queue i LEFT JOIN mail_threads t ON t.provider_thread_id = i.provider_thread_id WHERE i.status = 'hiba' ORDER BY i.updated_at DESC LIMIT 20`);
  const processed = qq!.done + qq!.skipped + qq!.failed_final;
  return {
    state, queue: { total: qq!.total, done: qq!.done, skipped: qq!.skipped, pending: qq!.pending, failed: qq!.failed, failedFinal: qq!.failed_final },
    percent: state?.listingDone && qq!.total ? Math.round((processed / qq!.total) * 100) : state?.status === 'kesz' ? 100 : null,
    threads: th!, messages: ms!, attachments: { pdf: at!.pdf, other: at!.other, read: ax!.read, unreadable: ax!.unreadable },
    projects: pr!, lastSync: ls ? String(ls.value) : null, cutoff: (await historyCutoff()).toISOString(),
    aiUsd: state ? await aiCostSince(new Date(state.startedAt)) : null, budgetUsd: importBudgetUsd(), failures,
  };
}
