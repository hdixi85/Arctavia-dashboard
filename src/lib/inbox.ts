import { runningVersion } from './health';
import { isInternalOut } from './internal-out';
import { missedInbound } from './missed-inbound';
import { workersStopped } from './stops';
import { detectKeys, maskKeys, type GameKey } from './keys';
import { isOwnDigestThread } from './digest-util';
import { externalActive, runTriage } from './ai';
import { companyRuleLines } from './reply-rules';
import { guardInventedFigures } from './ai/guard';
import { extractLinks, topicFromSubject } from './topics-util';
import type { Triage } from './ai/types';
import { audit } from './audit';
import { pool, q, q1, tx, type Tx } from './db';
import { isTeamAddress, normEmail, uniq } from './email';
import { mailProvider } from './mail';
import type { ProviderThread } from './mail/types';
import { getSendConfig } from './settings';
import { budapestDay } from './time';
import { BLOCKING_FIRST_CONTACT, draftTags } from './draft-tags';
import { onNoReply, trackPending } from './tracking';
import { recordDecision } from './learning';
import { historyCutoff } from './history';
import { incompleteParts } from './placeholders';
import { scanThreadForOptOuts } from './optout';
export { historyCutoff } from './history';

// ---------------------------------------------------------------------------------------------
// Típusok
// ---------------------------------------------------------------------------------------------
export type ThreadRow = {
  id: string; provider_thread_id: string; subject: string; participants: string[];
  last_message_id: string | null; last_inbound_id: string | null; last_message_at: string | null;
  category: 'normal' | 'tajekoztato'; priority: 'surgos' | 'fontos' | 'alacsony'; priority_reason: string; priority_overridden: boolean;
  state: 'uj' | 'valaszra_var' | 'kesobbre' | 'nem_igenyel' | 'megvalaszolva'; state_overridden: boolean;
  snooze_until: string | null; project_id: string | null; project_suggestion: string | null;
};
export type MessageRow = {
  id: string; thread_id: string; provider_message_id: string; rfc822_message_id: string | null; direction: 'in' | 'out';
  from_addr: string; from_name: string; reply_to: string | null; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[];
  subject: string; body_text: string; attachments: { name: string; size: number; mimeType: string }[]; is_automated: boolean; sent_at: string;
};
export type DraftRow = {
  id: string; thread_id: string; reply_to_message_id: string; status: 'aktiv' | 'elavult' | 'elkuldve' | 'elvetve'; version: number;
  lang: string; summary: string; subject: string; body: string; to_addrs: string[]; cc_addrs: string[]; reply_all: boolean;
  risk_flags: string[]; risk_note: string; decision_deadline: string | null; source: string; edited: boolean; ready_at: string; updated_at: string;
};

export const PRIORITY_LABEL: Record<ThreadRow['priority'], string> = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' };
export const STATE_LABEL: Record<ThreadRow['state'], string> = {
  uj: 'Új', valaszra_var: 'Válaszra vár', kesobbre: 'Későbbre', nem_igenyel: 'Nem igényel választ', megvalaszolva: 'Megválaszolva',
};
export const RISK_LABEL: Record<string, string> = { jogi: 'Jogi', penzugyi: 'Pénzügyi', szerzodes: 'Szerződéses', vallalas: 'Vállalás', tisztazatlan: 'Tisztázatlan' };

// ---------------------------------------------------------------------------------------------
// Címzettek – mindig az alkalmazás számolja a levél fejléceiből, soha nem az AI vagy a levéltörzs.
// ---------------------------------------------------------------------------------------------
export function defaultRecipients(replyTo: Pick<MessageRow, 'from_addr' | 'reply_to' | 'to_addrs' | 'cc_addrs'>, replyAll: boolean, ourAddress: string) {
  const primary = normEmail(replyTo.reply_to || replyTo.from_addr);
  const to = [primary];
  const cc = replyAll ? uniq([...replyTo.to_addrs, ...replyTo.cc_addrs], [ourAddress, primary]) : [];
  return { to, cc };
}

export { PLACEHOLDER_RE, placeholders } from './placeholders';
/** „AI-feldolgozásra vár” állapot törlése (kész a tervezet, vagy nem kell válasz). */
export const CLEAR_PENDING = `ai_pending_at = NULL, ai_pending_reason = '', ai_pending_attempts = 0, ai_pending_message_id = NULL`;

// ---------------------------------------------------------------------------------------------
// Szinkronizálás: szolgáltató → adatbázis, majd háttérfeldolgozás (rangsor, tervezet, társítás)
// ---------------------------------------------------------------------------------------------
export type SyncResult = { threads: number; newMessages: number; draftsCreated: number; draftsInvalidated: number; unsnoozed: number; skipped?: number; limited?: boolean; busy?: boolean;
  /** ennyi levelezést hiba miatt kihagyott (a többi bejött) */ failedThreads?: number };

/** A szinkronból kihagyott (saját összefoglaló) szálak utolsó historyId-je – a worker folyamatában él. */
const ignoredThreads = new Map<string, string | null>();
const HISTORY_REASON = 'Előzmény: a „tiszta lap” határidő előtti levél, nem válaszoltunk rá.';


async function setSettingValue(key: string, value: unknown) {
  await q(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)]);
}

/**
 * Egy letöltött szál feldolgozása – a rendszeres szinkron és a teljes import közös útja. Ugyanaz a szál/levél soha nem
 * kerül be kétszer (szolgáltatói azonosító szerint). Üres szál (törölve / csak spam) → az appból is eltűnik.
 */
export async function ingestThread(providerName: string, t: ProviderThread, opts: { imported?: boolean } = {}): Promise<{ newMessages: number; draftCreated: boolean; invalidated: number; skipped: boolean }> {
  const none = { newMessages: 0, draftCreated: false, invalidated: 0, skipped: true };
  if (isOwnDigestThread(t)) { ignoredThreads.set(t.providerThreadId, t.historyId ?? null); return none; }   // saját csapat-összefoglalónk
  // saját creator-megkeresésünk, amíg nem jött rá válasz: nem kerül a Levelek közé (a Megkeresések fülön látszik)
  if (t.messages.length && t.messages.every((m) => m.direction === 'out') && await q1(`SELECT 1 FROM outreach_drafts WHERE provider_thread_id = $1`, [t.providerThreadId])) {
    ignoredThreads.set(t.providerThreadId, t.historyId ?? null); return none;
  }
  if (!t.messages.length) {
    await q(`UPDATE mail_threads SET hidden_at = coalesce(hidden_at, now()) WHERE provider = $1 AND provider_thread_id = $2`, [providerName, t.providerThreadId]);
    return none;
  }
  const r = await upsertThread(providerName, t, !!opts.imported);
  if (r.newMessages > 0) {
    await touchLinkedProject(r.threadId);
    // leiratkozási kérés felismerése → csak javaslat (ember hagyja jóvá); előzmény-importnál értesítés nélkül
    await scanThreadForOptOuts(r.threadId, { notify: !opts.imported }).catch((e) => console.error('optout scan', e));
  }
  const p = r.changed ? await processThread(r.threadId) : { draftCreated: false, invalidated: 0 };
  // az elsikló levélről külön szólunk: a levelezés vége a mi levelünk, a listában könnyen megválaszoltnak tűnne
  if (r.late && !opts.imported) await notifyLateMail(r.threadId).catch((e) => console.error('elsiklott levél jelzése:', (e as Error).message));
  // teszt utáni, még el nem küldött levél: az új levéllel együtt íratjuk újra (Dani 2026-12-28)
  if (r.changed) await (await import('./qa-decision')).renewLetter(r.threadId).catch((e) => console.error('teszt utáni levél frissítése:', (e as Error).message));
  // a historyId-t csak a sikeres feldolgozás után mentjük → hiba esetén a következő kör újrapróbálja
  await q(`UPDATE mail_threads SET provider_history_id = $3 WHERE provider = $1 AND provider_thread_id = $2`, [providerName, t.providerThreadId, t.historyId ?? null]);
  return { newMessages: r.newMessages, ...p, skipped: false };
}

export async function syncInbox(opts: { sinceDays?: number } = {}): Promise<SyncResult> {
  const provider = mailProvider();
  const res: SyncResult = { threads: 0, newMessages: 0, draftsCreated: 0, draftsInvalidated: 0, unsnoozed: 0 };
  // egyszerre csak egy szinkron (worker + kézi „Frissítés” + import) – ne fogyassza kétszer a kvótát
  return withSyncLock(async () => {
    const until = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'mail.rate_limited_until'`);
    if (until && new Date(String(until.value)) > new Date()) { res.limited = true; res.unsnoozed = await wakeSnoozed(); return res; }
    const add = (r: Awaited<ReturnType<typeof ingestThread>>) => { res.newMessages += r.newMessages; res.draftsCreated += r.draftCreated ? 1 : 0; res.draftsInvalidated += r.invalidated; };
    // 2026-12-17: egy hibás levelezés (pl. nem tárolható karakter) ne állítsa meg az egész szinkront – kihagyjuk, a többi bejön, és a következő változásakor újra próbálja
    const ingest = async (t: Parameters<typeof ingestThread>[1]) => {
      try { add(await ingestThread(provider.name, t)); } catch (e) {
        res.failedThreads = (res.failedThreads ?? 0) + 1;
        console.error(`[szinkron] levelezés kihagyva (${t.providerThreadId}): ${(e as Error).message.slice(0, 200)}`);
      }
    };
    const cursor = provider.changesSince && provider.fetchThread
      ? (await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'mail.history_cursor'`))?.value ?? null : null;
    let done = false;
    try {
      if (cursor) {
        // változáskövetés: csak ami a legutóbbi pont óta változott (új levél bármelyik mappában, olvasottság, archiválás, törlés)
        const ch = await provider.changesSince!(String(cursor));
        if (ch) {
          res.threads = ch.threadIds.length;
          for (const id of ch.threadIds) {
            const t = await provider.fetchThread!(id);
            await ingest(t ?? { providerThreadId: id, subject: '', messages: [] });
          }
          await setSettingValue('mail.history_cursor', ch.cursor);
          done = true;
        }
      }
      if (!done) {
        const startCursor = provider.currentCursor ? await provider.currentCursor() : null;
        const known = new Map((await q<{ provider_thread_id: string; provider_history_id: string | null }>(
          `SELECT provider_thread_id, provider_history_id FROM mail_threads WHERE provider = $1`, [provider.name])).map((r) => [r.provider_thread_id, r.provider_history_id]));
        for (const [id, h] of ignoredThreads) if (h) known.set(id, h);    // a kihagyott saját leveleket ne töltsük le újra, amíg nem változnak
        const fetched = await provider.fetchThreads({ sinceDays: opts.sinceDays ?? 30, known });
        res.threads = fetched.threads.length; res.skipped = fetched.skipped; res.limited = fetched.limited;
        for (const t of fetched.threads) await ingest(t);
        if (!fetched.limited && startCursor) await setSettingValue('mail.history_cursor', startCursor);
      }
    } catch (e) {
      if ((e as Error).name !== 'ProviderRateLimitError') {
        // látható legyen a Ma oldalon (ne csak a szerver naplójában): miért nem frissül a postafiók
        await setSettingValue('mail.last_error', { message: (e as Error).message.slice(0, 300), at: new Date().toISOString() }).catch(() => {});
        throw e;
      }
      res.limited = true;
    }
    if (res.limited) await setSettingValue('mail.rate_limited_until', new Date(Date.now() + 2 * 60_000).toISOString());
    else { await setSettingValue('mail.last_sync', new Date().toISOString()); await q(`DELETE FROM app_settings WHERE key = 'mail.last_error'`); }
    res.unsnoozed = await wakeSnoozed();
    // AI-projektkövetés az új levelekre (a worker percenként is futtatja; egyszerre csak egy fut)
    // 2026-12-20 (átnézés): háttérfolyamat-STOP alatt a feldolgozás szünetel (projektkövetés, új projekt, értesítés) – csak a levelek beolvasása fut
    if (!(await workersStopped())) { try { await trackPending(10); } catch (e) { console.error('projektkövetés hiba:', (e as Error).message); } }
    return res;
  }, res);
}

/** A háttérfolyamat életjele (a worker minden szinkron-ütemnél beírja). */
export async function workerHeartbeat() {
  await setSettingValue('worker.heartbeat', new Date().toISOString());
  await setSettingValue('worker.version', runningVersion() ?? '');   // melyik változat fut (élesítés ellenőrzése, health.ts)
}

export type SyncStatus = { lastSync: string | null; lastError: { message: string; at: string } | null; heartbeat: string | null; limitedUntil: string | null; importing: boolean; /** mikor kérdeztük le – a riasztás ehhez mér, nem a nyitva hagyott oldal órájához */ at: string };
/** A Ma oldal szinkron-jelzéséhez: mikor frissült utoljára a postafiókból, és ha nem, miért. */
export async function syncStatus(): Promise<SyncStatus> {
  const rows = await q<{ key: string; value: unknown }>(`SELECT key, value FROM app_settings WHERE key IN ('mail.last_sync','mail.last_error','worker.heartbeat','mail.rate_limited_until','import.state')`);
  const v = (k: string) => rows.find((r) => r.key === k)?.value ?? null;
  const imp = v('import.state') as { status?: string } | null;
  return { lastSync: v('mail.last_sync') as string | null, lastError: v('mail.last_error') as SyncStatus['lastError'], heartbeat: v('worker.heartbeat') as string | null,
    limitedUntil: v('mail.rate_limited_until') as string | null, importing: !!imp && imp.status === 'fut', at: new Date().toISOString() };
}

/** A szinkronzár alatt fut (import), hogy a rendszeres szinkronnal ne ütközzön. */
export async function withMailLock<T>(fn: () => Promise<T>, busy: T & { busy?: boolean }): Promise<T> { return withSyncLock(fn, busy); }

async function withSyncLock<T>(fn: () => Promise<T>, busy: T & { busy?: boolean }): Promise<T> {
  const c = await pool().connect();
  let drop = true;   // ha a zár feloldása nem sikerült, a kapcsolatot eldobjuk – különben a zárral együtt kerülne vissza, és a szinkron csendben állna
  try {
    const got = (await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(717171) AS ok')).rows[0].ok;
    if (!got) { drop = false; return { ...busy, busy: true }; }
    try { return await fn(); } finally { await c.query('SELECT pg_advisory_unlock(717171)').then(() => { drop = false; }, () => undefined); }
  } finally { c.release(drop); }
}

/** A szál összesített mezői (utolsó levél, utolsó bejövő, résztvevők) újraszámolva. */
export async function recomputeThread(c: Tx, threadId: string) {
  const agg = await c.query<{ last_id: string; last_at: string; last_in: string | null; participants: string[] }>(
    `SELECT
       (SELECT id FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at DESC, created_at DESC LIMIT 1) AS last_id,
       (SELECT max(sent_at) FROM mail_messages WHERE thread_id = $1) AS last_at,
       (SELECT id FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC, created_at DESC LIMIT 1) AS last_in,
       (SELECT coalesce(array_agg(DISTINCT a), '{}') FROM (
          SELECT from_addr AS a FROM mail_messages WHERE thread_id = $1
          UNION SELECT reply_to FROM mail_messages WHERE thread_id = $1 AND reply_to IS NOT NULL
          UNION SELECT unnest(to_addrs) FROM mail_messages WHERE thread_id = $1
          UNION SELECT unnest(cc_addrs) FROM mail_messages WHERE thread_id = $1) s) AS participants`,
    [threadId],
  );
  const a = agg.rows[0];
  await c.query(
    `UPDATE mail_threads SET last_message_id = $2, last_message_at = $3, last_inbound_id = $4, participants = $5, updated_at = now() WHERE id = $1`,
    [threadId, a.last_id, a.last_at, a.last_in, a.participants],
  );
  return a;
}

/**
 * Van-e a postafiókban ehhez a levelezéshez olyan levél, amit az app még nem látott (vagy most nem ellenőrizhető)? Magától induló küldés előtt
 * hívjuk: a percenkénti szinkron lemaradhat, és a partner új levelére a régi válasz ment volna ki. Ilyenkor a küldés a következő körben újra sorra kerül.
 */
export async function unseenInMailbox(threadId: string): Promise<boolean> {
  const p = mailProvider();
  if (!p.fetchThread) return false;
  const t = await q1<{ provider: string; provider_thread_id: string }>(`SELECT provider, provider_thread_id FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t || t.provider !== p.name) return false;
  try {
    const now = await p.fetchThread(t.provider_thread_id);
    if (!now) return p.name !== 'demo';   // a Gmailből törölt levelezésre nem írunk (a demó postafiókban nincs meg minden tesztlevél)
    const known = new Set((await q<{ id: string }>(`SELECT provider_message_id AS id FROM mail_messages WHERE thread_id = $1`, [threadId])).map((m) => m.id));
    return now.messages.some((m) => m.direction === 'in' && !known.has(m.providerMessageId));
  } catch (e) {
    console.error('a postafiók küldés előtti ellenőrzése nem sikerült:', (e as Error).message);
    return true;
  }
}

async function notifyLateMail(threadId: string) {
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT u.id, 'Egyszerre írtatok: a partner levele válaszra vár', left(t.subject, 200) || ' – a partner a mi levelünkkel egy időben írt, erre még nem válaszoltunk.', '/levelek/' || t.id
    FROM mail_threads t, users u WHERE t.id = $1 AND t.state = 'valaszra_var' AND t.category = 'normal' AND u.active AND u.role IN ('admin', 'csapattag')`, [threadId]);
}

async function upsertThread(provider: string, t: ProviderThread, imported = false): Promise<{ threadId: string; newMessages: number; changed: boolean; late: boolean }> {
  return tx(async (c) => {
    const ins = await c.query<{ id: string }>(
      `INSERT INTO mail_threads (provider, provider_thread_id, subject, imported) VALUES ($1,$2,$3,$4)
       ON CONFLICT (provider, provider_thread_id) DO UPDATE SET subject = mail_threads.subject
       RETURNING id`,
      [provider, t.providerThreadId, t.subject, imported],
    );
    const threadId = ins.rows[0].id;
    await c.query('SELECT id FROM mail_threads WHERE id = $1 FOR UPDATE', [threadId]);
    let newMessages = 0, late = false;
    for (const m of t.messages) {
      const r = await c.query(
        `INSERT INTO mail_messages (thread_id, provider_message_id, rfc822_message_id, direction, from_addr, from_name, reply_to, to_addrs, cc_addrs, bcc_addrs, subject, body_text, attachments, is_automated, sent_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (thread_id, provider_message_id) DO NOTHING`,
        [threadId, m.providerMessageId, m.rfc822MessageId, m.direction, normEmail(m.from), m.fromName, m.replyTo ? normEmail(m.replyTo) : null,
          m.to.map(normEmail), m.cc.map(normEmail), m.bcc.map(normEmail), m.subject, m.bodyText, JSON.stringify(m.attachments), m.isAutomated, m.sentAt],
      );
      newMessages += r.rowCount ?? 0;
      // a mi már rögzített levelünk előtt írt, de csak most bekerült levél: a szál vége nem változik, mégis új fejlemény (missed-inbound.ts)
      if (r.rowCount && m.direction === 'in' && !late) late = !!(await c.query(`SELECT 1 FROM mail_messages WHERE thread_id = $1 AND direction = 'out' AND sent_at >= $2 AND created_at < now() LIMIT 1`, [threadId, m.sentAt])).rowCount;
      // új bejövő levél egy „Törlés innen” szálba → újra megjelenik (új fejlemény)
      if (r.rowCount && m.direction === 'in') await c.query(`UPDATE mail_threads SET hidden_at = NULL WHERE id = $1 AND hidden_at IS NOT NULL AND hidden_at < $2`, [threadId, m.sentAt]);
      // olvasottság a postafiókból (a Gmailben elolvasott levél itt is olvasott)
      if (m.unread !== undefined) await c.query(`UPDATE mail_messages SET unread = $3 WHERE thread_id = $1 AND provider_message_id = $2 AND unread IS DISTINCT FROM $3`, [threadId, m.providerMessageId, m.unread]);
    }
    // olvasatlan, ha bármelyik levele olvasatlan a postafiókban (a saját elküldött levél sosem az; Márk levele igen)
    const internal = t.messages.every((m) => [m.from, ...m.to, ...m.cc].filter(Boolean).every((a) => isTeamAddress(a)));
    await c.query(`UPDATE mail_threads SET unread = EXISTS (SELECT 1 FROM mail_messages WHERE thread_id = $1 AND unread), internal = $2 WHERE id = $1`, [threadId, internal]);
    const before = await c.query<{ last_message_id: string | null }>('SELECT last_message_id FROM mail_threads WHERE id = $1', [threadId]);
    const a = await recomputeThread(c, threadId);
    return { threadId, newMessages, late, changed: late || before.rows[0].last_message_id !== a.last_id };
  });
}

/**
 * Háttérfeldolgozás egy szálra. Egy szálhoz egy aktuális tervezet tartozik:
 * új bejövő levélnél a régi tervezet érvénytelenné válik és új készül;
 * ha a legutolsó levél a miénk (pl. Gmailből válaszoltak), a szál megválaszolt.
 */
export async function processThread(threadId: string, opts: { ignoreHistory?: boolean } = {}): Promise<{ draftCreated: boolean; invalidated: number }> {
  const cfg = await getSendConfig();
  const thread = await q1<ThreadRow & { internal: boolean; unread: boolean }>('SELECT * FROM mail_threads WHERE id = $1', [threadId]);
  if (!thread || !thread.last_message_id) return { draftCreated: false, invalidated: 0 };
  const messages = await q<MessageRow>('SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at', [threadId]);
  // 2026-12-19 (Battle Chicks): a csak a csapatnak szóló kimenő levél (pl. belső továbbítás a kollégáknak) nem válasz a partnernek –
  // a levelezés állapota a többi levél szerint dől el (különben „megválaszolt” lett, és a kollégáknak ment volna emlékeztető)
  // (csak a közös postafiókból – info@ – küldött levélre; egy csapattag saját címéről írt válaszát nem vizsgáljuk át)
  const internalOut = (m: MessageRow) => isInternalOut(m, cfg.fromAddress);
  const visible = messages.filter((m) => !internalOut(m));
  // 2026-12-28 (működési átnézés): a mi levelünkkel egy időben írt, utólag bekerült partnerlevél megválaszolatlan – akkor is, ha a szál vége a miénk
  const last = missedInbound(visible) ?? visible[visible.length - 1] ?? messages[messages.length - 1];
  const lastIn = [...messages].reverse().find((m) => m.direction === 'in');

  // Csapaton belüli levelezés (pl. Márk visszajelzése): nem kell rá válasz, nincs AI-tervezet; a projektépítés használja
  if (thread.internal) {
    return tx(async (c) => {
      const active = (await c.query<{ id: string }>(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv' RETURNING id`, [threadId])).rows;
      await c.query(`UPDATE mail_threads SET category = 'tajekoztato', state = CASE WHEN state_overridden THEN state ELSE 'nem_igenyel' END,
          no_reply_reason = 'Belső levelezés (csapaton belül).', topic = coalesce(topic, $2), ${CLEAR_PENDING}, updated_at = now() WHERE id = $1`, [threadId, topicFromSubject(thread.subject)]);
      return { draftCreated: false, invalidated: active.length };
    });
  }
  // „Tiszta lap”: a határidő előtti bejövő levél előzmény – besoroljuk, de nem készül rá tervezet
  const history = !opts.ignoreHistory && !!lastIn && new Date(lastIn.sent_at) < (await historyCutoff());

  // Az AI-hívás a tranzakción kívül fut (lassú lehet); a tranzakcióban újraellenőrizzük az állapotot.
  const current = await q1<DraftRow>(`SELECT * FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
  if (last.direction === 'in' && lastIn && current && current.reply_to_message_id === lastIn.id) return { draftCreated: false, invalidated: 0 };
  let triage: Triage | null = null;
  let aiMeta: { provider: string; fallback: boolean; error?: string } = { provider: 'demo', fallback: false };
  let rule: 'tajekoztato' | 'normal' | null = null;
  if (last.direction === 'in' && lastIn) {
    rule = await senderRule(lastIn.from_addr);
    const projects = await q<{ id: string; name: string; partner: string | null; keywords: string[]; partner_domains: string[] }>(
      'SELECT id, name, partner, keywords, partner_domains FROM projects WHERE deleted_at IS NULL AND status <> \'archivalt\'');
    const lp = thread.project_id ? await q1<{ id: string; name: string; ball: 'nalunk' | 'naluk' | 'kulso'; next_step: string; next_step_owner: string; next_step_due: string | null; external_decider: string }>(
      `SELECT id, name, ball, next_step, next_step_owner, next_step_due, external_decider FROM projects WHERE id = $1 AND deleted_at IS NULL AND status = 'aktiv'`, [thread.project_id]) : null;
    const r = await runTriage({
      subject: thread.subject, ourAddress: cfg.fromAddress, today: budapestDay(new Date()),
      messages: messages.slice(-8).map((m) => ({
        direction: m.direction, from: m.from_addr, fromName: m.from_name, sentAt: new Date(m.sent_at),
        bodyText: m.body_text.slice(0, 6000), isAutomated: rule === 'normal' ? false : m.is_automated, attachments: m.attachments,
      })),
      projects: projects.map((p) => ({ id: p.id, name: p.name, partner: p.partner, keywords: p.keywords, partnerDomains: p.partner_domains })),
      linkedProject: lp ? { id: lp.id, name: lp.name, ball: lp.ball, nextStep: lp.next_step, nextStepOwner: lp.next_step_owner, nextStepDue: lp.next_step_due, externalDecider: lp.external_decider } : null,
      companyRules: await companyRuleLines(),
    }, { threadId, skipExternal: rule === 'tajekoztato' || (rule !== 'normal' && lastIn.is_automated) });
    triage = r.value;
    aiMeta = { provider: r.provider, fallback: r.fallback, error: r.error };
    if (rule === 'tajekoztato') triage = { ...triage, category: 'tajekoztato', needsReply: false, priority: 'alacsony', priorityReason: 'Feladói szabály: mindig Tájékoztató.', draftBody: '', projectUpdate: null };
    if (rule === 'normal' && triage.category === 'tajekoztato') triage = { ...triage, category: 'normal' };
    // Dani 2026-12-26 („a levelet értelmezni és úgy megírni a választ”): külső AI módban a szabályalapú sablon soha nem válasz – nem érti a levelet
    // (egy ötlet-szakaszban lévő projekttől videót, csapatméretet, eladást kért). A választ a Claude írja; addig a levelezés „AI-feldolgozásra vár”.
    if (triage.needsReply && aiMeta.provider === 'demo' && externalActive()) triage = { ...triage, draftBody: '' };
    if (triage.needsReply && triage.draftBody) {
      const g = guardInventedFigures(triage.draftBody, [thread.subject, ...messages.map((m) => m.body_text)], triage.lang);
      if (g.replaced.length) triage = { ...triage, draftBody: g.body };
      (triage as Triage & { _guarded?: string[] })._guarded = g.replaced;
    }
  }

  return tx(async (c) => {
    let invalidated = 0;
    const active = (await c.query<DraftRow>(`SELECT * FROM drafts WHERE thread_id = $1 AND status = 'aktiv' FOR UPDATE`, [threadId])).rows[0];

    // Saját válasz a végén → megválaszolva, a tervezet elavult
    if (last.direction === 'out') {
      // ha a tervezet a saját levelünk UTÁN készült (teszt utáni levél, kézi válasz), nem az a válasz rá – marad (2026-12-28)
      if (active && (await c.query(`SELECT 1 FROM drafts d JOIN mail_messages m ON m.id = $2 WHERE d.id = $1 AND d.source <> 'utankovetes' AND m.created_at < d.created_at`, [active.id, last.id])).rowCount)
        return { draftCreated: false, invalidated };
      if (active) { await c.query(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE id = $1`, [active.id]); invalidated++; }
      // a korábbi „Nem igényel választ” javaslat már nem érvényes (különben a később készülő emlékeztető is beragadna – 2026-12-17)
      await c.query(`UPDATE mail_threads SET state = 'megvalaszolva', state_overridden = false, no_reply_suggested = false, ${CLEAR_PENDING}, updated_at = now() WHERE id = $1`, [threadId]);
      if (active) await audit({ action: 'draft_invalidated', entityType: 'draft', entityId: active.id, details: { reason: 'saját válasz érkezett a szálba' } }, c);
      return { draftCreated: false, invalidated };
    }
    if (!lastIn || !triage) return { draftCreated: false, invalidated };
    if (active && active.reply_to_message_id === lastIn.id) return { draftCreated: false, invalidated }; // közben elkészült

    if (active) {
      await c.query(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE id = $1`, [active.id]);
      await audit({ action: 'draft_invalidated', entityType: 'draft', entityId: active.id, details: { reason: 'új levél érkezett a szálba' } }, c);
      invalidated++;
    }

    // Kézi felülbírálat elsőbbséget élvez
    const priority = thread.priority_overridden ? thread.priority : triage.priority;
    const reason = thread.priority_overridden ? thread.priority_reason : triage.priorityReason;
    const autoProject = triage.projectMatch?.confidence === 'biztos' ? triage.projectMatch.projectId : null;
    const suggestion = triage.projectMatch?.confidence === 'valoszinu' ? triage.projectMatch.projectId : null;
    // Dani 2026-12-17 (3A): a kézzel lezárt levelezésbe jött új levél újra megnyitja, ha választ igényel (eddig csak a Magas prioritású nyitotta újra).
    // Ha az új levél sem igényel választ, a triázs szerint ugyanúgy „Nem igényel választ” marad.
    const keepClosed = false;
    // előzmény: csak az olvasatlan, választ igénylő marad „válaszra vár” (tervezet nélkül); a többi nem kerül elénk újként
    const state = keepClosed ? 'nem_igenyel' : history ? (thread.unread && triage.needsReply ? 'valaszra_var' : 'nem_igenyel') : triage.needsReply ? 'valaszra_var' : 'nem_igenyel';
    const noReplyReason = history && state === 'nem_igenyel' && triage.needsReply ? HISTORY_REASON : triage.noReplyReason ?? '';
    await c.query(
      `UPDATE mail_threads SET category = $2, priority = $3, priority_reason = $4, state = $5, state_overridden = $8, snooze_until = NULL,
         no_reply_suggested = $9, no_reply_reason = $10, topic = coalesce(nullif($11, ''), topic), gist = $12, links = $13, key_points = $14, is_pitch = (is_pitch OR $15) AND coalesce(mail_kind NOT IN ('adatlicenc', 'szolgaltatas'), true),   -- Dani 2026-12-19: nem játékról szóló ajánlat nem játékbeküldés
         project_id = coalesce(project_id, $6), project_suggestion = CASE WHEN project_id IS NULL AND $6::uuid IS NULL THEN $7::uuid ELSE NULL END,
         followup_count = 0, followup_for_message_id = NULL, ai_pending_at = NULL, ai_pending_reason = '', updated_at = now()
       WHERE id = $1`,
      [threadId, triage.category, priority, reason, state, autoProject, suggestion, keepClosed, triage.noReplySuggested && !keepClosed && !history, noReplyReason,
        (triage.topic || topicFromSubject(thread.subject)).slice(0, 80), maskKeys(triage.gist ?? ''),
        JSON.stringify(extractLinks([...messages].reverse().filter((m) => m.direction === 'in').map((m) => m.body_text).join('\n'))), JSON.stringify((triage.keyPoints ?? []).map(maskKeys)), !!triage.isGamePitch],
    );
    if (autoProject && !thread.project_id) {
      await c.query(`UPDATE mail_threads SET linked_at = now() WHERE id = $1`, [threadId]);
      await c.query(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'level', $2, $3)`,
        [autoProject, `Levélszál automatikusan kapcsolva (biztos egyezés): „${thread.subject}”`, JSON.stringify({ threadId })]);
      await audit({ action: 'thread_linked_auto', entityType: 'thread', entityId: threadId, details: { projectId: autoProject } }, c);
    }

    if (aiMeta.fallback) await audit({ action: 'ai_fallback', entityType: 'thread', entityId: threadId, details: { error: aiMeta.error ?? '' } }, c);

    // A kapcsolt projekt frissítését az AI-projektkövetés végzi (tracking.ts) – bejövő és kimenő levél után is.

    if (!triage.needsReply || keepClosed || history) {
      await c.query(`UPDATE mail_threads SET ${CLEAR_PENDING} WHERE id = $1`, [threadId]);
      return { draftCreated: false, invalidated };
    }

    // V1.8: csak teljes, azonnal küldhető választerv kerülhet a felhasználó elé. Ha nincs ilyen (az AI nem volt elérhető,
    // a tartalék-szabály nem tud érdemi választ írni, vagy a kimenetben kitöltetlen / kitalált szám helyére tett rész maradt),
    // a szál „AI-feldolgozásra vár” – nem kézi kitöltés, és nem számít döntésnek.
    const incomplete = !triage.draftBody.trim() || incompleteParts(triage.draftBody).length > 0;
    if (incomplete) {
      const why = aiMeta.fallback ? 'ai_hiba' : aiMeta.provider === 'demo' ? 'ai_kell' : 'nem_teljes';
      await c.query(`UPDATE mail_threads SET ai_pending_at = now(), ai_pending_reason = $2,
          ai_pending_attempts = CASE WHEN ai_pending_message_id = $3 THEN ai_pending_attempts + 1 ELSE 1 END, ai_pending_message_id = $3 WHERE id = $1`,
        [threadId, why, lastIn.id]);
      await audit({ action: 'ai_pending', entityType: 'thread', entityId: threadId, details: { reason: why, provider: aiMeta.provider } }, c);
      return { draftCreated: false, invalidated };
    }
    await c.query(`UPDATE mail_threads SET ${CLEAR_PENDING} WHERE id = $1`, [threadId]);

    // első megkeresés (még nem írtunk nekik): a pénzügyi/vállalási jelölés nem „döntés”, csak címke; a jogi, szerződéses
    // és a gyanús (pl. utasítást tartalmazó) levél továbbra is külön jóváhagyást kér
    const firstContact = !messages.some((m) => m.direction === 'out');
    const blocking = firstContact ? triage.riskFlags.filter((f) => BLOCKING_FIRST_CONTACT.has(f)) : triage.riskFlags;
    const tags = [...new Set([...draftTags(triage.draftBody), ...(triage.riskFlags.includes('penzugyi') ? ['penzugy'] : [])])];
    const rcpt = defaultRecipients(lastIn, false, cfg.fromAddress);
    const subject = /^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`;
    const d = await c.query<{ id: string }>(
      `INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, risk_flags, risk_note, decision_deadline, source, ai_fallback, guarded, tags)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,$9,$10,$11,'ai',$12,$13,$14) RETURNING id`,
      [threadId, lastIn.id, triage.lang, triage.summary, subject, triage.draftBody, rcpt.to, rcpt.cc, blocking, blocking.length ? triage.riskNote : '', triage.decisionDeadline,
        aiMeta.fallback, JSON.stringify((triage as Triage & { _guarded?: string[] })._guarded ?? []), tags],
    );
    await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1, 1, $2, $3, $4, false)`,
      [d.rows[0].id, triage.draftBody, rcpt.to, rcpt.cc]);
    await audit({ action: 'draft_created', entityType: 'draft', entityId: d.rows[0].id, details: { threadId, source: 'ai', ai: aiMeta.provider, fallback: aiMeta.fallback } }, c);
    return { draftCreated: true, invalidated };
  });
}

/** Feladói szabály: pontos cím, vagy @domain (aldomain is). */
export async function senderRule(addr: string): Promise<'tajekoztato' | 'normal' | null> {
  const a = normEmail(addr);
  const dom = a.split('@')[1] ?? '';
  const parts = dom.split('.');
  const doms = parts.map((_, i) => '@' + parts.slice(i).join('.')).filter((d) => d.split('.').length >= 2);
  const r = await q1<{ category: 'tajekoztato' | 'normal' }>(
    `SELECT category FROM sender_rules WHERE pattern = ANY($1) ORDER BY length(pattern) DESC LIMIT 1`, [[a, ...doms]]);
  return r?.category ?? null;
}

type Upd = NonNullable<Triage['projectUpdate']>;
export async function suggestProjectUpdate(c: import('pg').PoolClient, projectId: string, threadId: string, messageId: string, u: Upd) {
  const p = (await c.query<{ ball: string; next_step: string; next_step_owner: string; next_step_due: string | null; external_decider: string; status: string; deleted_at: string | null }>(
    'SELECT ball, next_step, next_step_owner, next_step_due, external_decider, status, deleted_at FROM projects WHERE id = $1', [projectId])).rows[0];
  if (!p || p.deleted_at || p.status !== 'aktiv') return;
  const changes: Record<string, string> = {};
  if (u.ball && u.ball !== p.ball) changes.ball = u.ball;
  if (u.nextStep?.trim() && u.nextStep.trim() !== p.next_step) changes.next_step = u.nextStep.trim();
  if (u.nextStepOwner?.trim() && u.nextStepOwner.trim() !== p.next_step_owner) changes.next_step_owner = u.nextStepOwner.trim();
  if (u.nextStepDue && u.nextStepDue !== p.next_step_due) changes.next_step_due = u.nextStepDue;
  if (u.externalDecider?.trim() && u.externalDecider.trim() !== p.external_decider) changes.external_decider = u.externalDecider.trim();
  if (!Object.keys(changes).length) return;
  // a korábbi, még nyitott javaslatok elavulnak – mindig a legfrissebb levél alapján döntsön a felhasználó
  await c.query(`UPDATE project_suggestions SET status = 'elavult' WHERE project_id = $1 AND status = 'nyitott'`, [projectId]);
  await c.query(`INSERT INTO project_suggestions (project_id, thread_id, message_id, changes, reason) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (project_id, message_id) DO NOTHING`,
    [projectId, threadId, messageId, JSON.stringify(changes), u.reason.slice(0, 300)]);
}

/** Kapcsolt projekt idővonala: új levél a szálban = érdemi aktivitás. */
async function touchLinkedProject(threadId: string) {
  const t = await q1<{ project_id: string | null; subject: string; from_addr: string | null }>(
    `SELECT t.project_id, t.subject, m.from_addr FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_message_id WHERE t.id = $1`, [threadId]);
  if (!t?.project_id) return;
  await q(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'level', $2, $3)`,
    [t.project_id, `Új levél a szálban: „${t.subject}”${t.from_addr ? ` (${t.from_addr})` : ''}`, JSON.stringify({ threadId })]);
  await q(`UPDATE projects SET last_activity_at = now() WHERE id = $1`, [t.project_id]);
}

/** A „Későbbre” tett szálak a megadott időpontban visszakerülnek a válaszra várók közé. Ember tette későbbre, ezért ő dönt: magától nem megy ki rá levél (2026-12-28). */
export async function wakeSnoozed(): Promise<number> {
  const r = await q<{ id: string }>(
    `UPDATE mail_threads SET state = 'valaszra_var', state_overridden = true, updated_at = now() WHERE state = 'kesobbre' AND snooze_until <= now() RETURNING id`);
  return r.length;
}

// ---------------------------------------------------------------------------------------------
// Lekérdezések a felülethez
// ---------------------------------------------------------------------------------------------
export type Card = ThreadRow & {
  from_addr: string | null; from_name: string | null; last_inbound_at: string | null;
  draft_id: string | null; draft_version: number | null; draft_summary: string | null; draft_to: string[] | null; draft_cc: string[] | null;
  draft_risk_flags: string[] | null; draft_reply_to_message_id: string | null; draft_body: string | null; draft_lang: string | null;
  draft_decision_deadline: string | null; draft_risk_note: string | null; project_name: string | null; suggestion_name: string | null;
  snooze_overdue: boolean; ai_pending: boolean; ai_pending_reason: string; topic: string | null; gist: string; links: { label: string; url: string }[]; no_reply_suggested: boolean; no_reply_reason: string; draft_source: string | null; draft_ai_fallback: boolean | null; draft_guarded: string[] | null;
  unread: boolean; summary: ThreadSummary | null; store_check: StoreCheck | null; draft_tags: string[] | null; draft_bcc_on: boolean | null; key_points: string[];
  is_pitch: boolean; hidden_at: string | null;
  /** 🧵 „Eddig”: a chat által írt összefoglaló a hosszú levelezésről (migráció 040) */
  recap: Recap | null;
};
export type Recap = { text: string; messageId: string; count: number; at: string; by: string };
export type ThreadSummary = { points: string[]; open: string[]; learn: string[]; messageId: string; at: string };
export type StoreCheck = {
  key: string; at: string; verdict: 'erdemes' | 'nem' | 'bizonytalan'; reason: string; similar: { name: string; outcome: string }[];
  items: { store: string; url: string; steam?: import('./market/sources').SteamData | null; quest?: import('./market/sources').QuestData | null; charts?: import('./market/sources').ChartsData | null; sq?: import('./market/sidequest').SqData | null }[];
  feedback?: { up: boolean; by: string; at: string } | null;
};

export const CARD_SQL_PUBLIC = `
  SELECT t.*, m.from_addr, m.from_name, m.sent_at AS last_inbound_at,
         d.id AS draft_id, d.version AS draft_version, d.summary AS draft_summary, d.to_addrs AS draft_to, d.cc_addrs AS draft_cc,
         d.risk_flags AS draft_risk_flags, d.reply_to_message_id AS draft_reply_to_message_id, d.body AS draft_body, d.lang AS draft_lang,
         d.decision_deadline AS draft_decision_deadline, d.risk_note AS draft_risk_note,
         d.source AS draft_source, d.ai_fallback AS draft_ai_fallback, d.guarded AS draft_guarded, d.tags AS draft_tags, d.bcc_on AS draft_bcc_on,
         p.name AS project_name, ps.name AS suggestion_name,
         (t.state = 'kesobbre' AND t.snooze_until <= now()) AS snooze_overdue,
         (t.ai_pending_at IS NOT NULL AND t.state = 'valaszra_var' AND d.id IS NULL) AS ai_pending
  FROM mail_threads t
  LEFT JOIN mail_messages m ON m.id = t.last_inbound_id
  LEFT JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
  LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN projects ps ON ps.id = t.project_suggestion`;

/** A szál AI-feldolgozásra vár: nincs kész, teljes tervezete (mail_threads sorára, alias nélkül). */
export const PENDING_SQL = `ai_pending_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM drafts pd WHERE pd.thread_id = mail_threads.id AND pd.status = 'aktiv')`;

const PRIO_ORDER = `CASE t.priority WHEN 'surgos' THEN 0 WHEN 'fontos' THEN 1 ELSE 2 END`;

export type CardFilter = 'uj' | 'dontes' | 'osszes' | 'tajekoztato' | 'kesobbre' | 'lezart' | 'torolt';
/** Kártyák egy nézethez – mobilon lapozva (alapból 40), hogy gyorsan töltsön. */
/** További szűrők a Levelek oldalon (V1.8 5.1): keresés, ki válaszolt, csak a mai, időrend. Mentett szűrőként is eltehetők. */
export type CardOpts = { q?: string; ki?: 'ai' | 'ember'; ma?: boolean; ido?: boolean };
export function parseCardOpts(sp: { q?: string; ki?: string; ma?: string; rend?: string }): CardOpts {
  const q = (sp.q ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return { q: q || undefined, ki: sp.ki === 'ai' || sp.ki === 'ember' ? sp.ki : undefined, ma: sp.ma === '1', ido: sp.rend === 'ido' };
}
// „AI megválaszolta”: a levelezésben van önállóan (jóváhagyás nélkül) kiment válasz; „Ember megválaszolta”: van kimenő levél, de önálló küldés nincs
const AI_SENT = `EXISTS (SELECT 1 FROM auto_sends a WHERE a.thread_id = t.id AND a.status = 'elkuldve')`;
const HAS_OUT = `EXISTS (SELECT 1 FROM mail_messages mo2 WHERE mo2.thread_id = t.id AND mo2.direction = 'out')`;
export async function listCards(filter: CardFilter, limit = 200, opts: CardOpts = {}): Promise<Card[]> {
  const where = {
    // „Új”: a postafiókban olvasatlan, válaszra váró levelek; alattuk (külön, összecsukva) az elolvasott, de még megválaszolatlan új megkeresések
    uj: `t.state = 'valaszra_var' AND t.category = 'normal' AND (t.unread OR t.priority = 'surgos' OR NOT EXISTS (SELECT 1 FROM mail_messages mo WHERE mo.thread_id = t.id AND mo.direction = 'out'))`,
    dontes: `t.state = 'valaszra_var' AND t.category = 'normal'`,
    osszes: `t.category = 'normal' AND t.state <> 'nem_igenyel'`,
    // elrejtett: hírlevél, automatikus értesítés, és a kéretlen ajánlat, amit az AI „nem igényel választ”-nak sorolt
    tajekoztato: `t.category = 'tajekoztato' OR (t.state = 'nem_igenyel' AND t.no_reply_suggested AND NOT t.state_overridden)`,
    kesobbre: `t.state = 'kesobbre'`,
    // a hírlevelek / automatikus értesítések nem jelennek meg (csak az „Elrejtett hírlevelek” nézetben)
    lezart: `t.state IN ('megvalaszolva', 'nem_igenyel') AND t.category = 'normal' AND NOT (t.state = 'nem_igenyel' AND t.no_reply_suggested AND NOT t.state_overridden)`,
    torolt: `true`,
  }[filter];
  // a „Törlés innen” levelek csak a Törölt nézetben látszanak (a postafiókban megmaradnak)
  const visible = filter === 'torolt' ? 't.hidden_at IS NOT NULL' : 't.hidden_at IS NULL';
  const params: unknown[] = [Math.min(Math.max(limit, 1), 500)];
  const extra: string[] = [];
  if (opts.q) {
    params.push(`%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const p = `$${params.length}`;
    extra.push(`(t.subject ILIKE ${p} OR m.from_addr ILIKE ${p} OR m.from_name ILIKE ${p} OR p.name ILIKE ${p})`);
  }
  if (opts.ki === 'ai') extra.push(AI_SENT);
  if (opts.ki === 'ember') extra.push(`${HAS_OUT} AND NOT ${AI_SENT}`);
  // „Ma”: a mai (Europe/Budapest) napon érkezett vagy ment levél
  if (opts.ma) extra.push(`t.last_message_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest')`);
  const order = opts.ido ? 't.last_message_at DESC NULLS LAST' : `${filter === 'uj' ? `(t.priority = 'surgos') DESC, t.unread DESC, ` : ''}${PRIO_ORDER}, t.last_message_at DESC NULLS LAST`;
  return q<Card>(`${CARD_SQL_PUBLIC} WHERE (${where}) AND ${visible}${extra.map((x) => ` AND ${x}`).join('')} ORDER BY ${order} LIMIT $1`, params);
}

export async function counts() {
  const r = await q1<{ dontes: string; uj: string; magas: string; osszes: string; tajekoztato: string; kesobbre: string; lejart: string; ellenorzes: string; ai_pending: string }>(`
    SELECT
      -- a technikai ok miatt AI-feldolgozásra váró levél nem döntés (V1.8 5.6.4)
      count(*) FILTER (WHERE state = 'valaszra_var' AND category = 'normal' AND NOT (${PENDING_SQL})) AS dontes,
      count(*) FILTER (WHERE state = 'valaszra_var' AND category = 'normal' AND ${PENDING_SQL}) AS ai_pending,
      count(*) FILTER (WHERE state = 'valaszra_var' AND category = 'normal' AND unread) AS uj,
      count(*) FILTER (WHERE state = 'valaszra_var' AND category = 'normal' AND priority = 'surgos') AS magas,
      count(*) FILTER (WHERE category = 'normal' AND state <> 'nem_igenyel') AS osszes,
      count(*) FILTER (WHERE category = 'tajekoztato' OR (state = 'nem_igenyel' AND no_reply_suggested AND NOT state_overridden)) AS tajekoztato,
      count(*) FILTER (WHERE state = 'kesobbre') AS kesobbre,
      count(*) FILTER (WHERE state = 'kesobbre' AND snooze_until <= now()) AS lejart,
      (SELECT count(*) FROM send_jobs WHERE status IN ('ellenorzes_alatt', 'sikertelen')) AS ellenorzes
    FROM mail_threads WHERE hidden_at IS NULL`);
  return Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, Number(v)])) as Record<string, number>;
}

/**
 * Olvasottra állítás itt és a postafiókban is: kézi „Olvasottnak jelölöm”, jóváhagyott, sikeresen elküldött válasz után, és
 * (Dani döntése, 2026-12-12) az automatikus olvasottság a feldolgozott levelezésre (src/lib/auto-read.ts, kikapcsolható).
 * A megnyitás nem változtat az olvasottságon.
 */
export async function markThreadRead(id: string): Promise<void> {
  const t = await q1<{ provider_thread_id: string; unread: boolean }>(`SELECT provider_thread_id, unread FROM mail_threads WHERE id = $1`, [id]);
  if (!t?.unread) return;
  const known = (await q<{ provider_message_id: string }>(`SELECT provider_message_id FROM mail_messages WHERE thread_id = $1 AND direction = 'in'`, [id])).map((m) => m.provider_message_id);
  await q(`UPDATE mail_messages SET unread = false WHERE thread_id = $1 AND unread`, [id]);
  await q(`UPDATE mail_threads SET unread = false WHERE id = $1`, [id]);
  if (known.length) await mailProvider().markRead?.(t.provider_thread_id, known).catch(() => false);
}

/** Kézi „Olvasatlannak jelölöm”: a legutolsó beérkezett levél olvasatlan lesz (itt és a postafiókban). */
export async function markThreadUnread(id: string): Promise<void> {
  const t = await q1<{ provider_thread_id: string }>(`SELECT provider_thread_id FROM mail_threads WHERE id = $1`, [id]);
  if (!t) return;
  const m = await q1<{ id: string; provider_message_id: string }>(`SELECT id, provider_message_id FROM mail_messages WHERE thread_id = $1
    ORDER BY (direction = 'in') DESC, sent_at DESC LIMIT 1`, [id]);
  if (!m) return;
  await q(`UPDATE mail_messages SET unread = true WHERE id = $1`, [m.id]);
  await q(`UPDATE mail_threads SET unread = true, manual_unread_msg = last_message_id WHERE id = $1`, [id]);   // 7A: az automatikus olvasottság nem írja felül
  await mailProvider().markUnread?.(t.provider_thread_id, m.provider_message_id).catch(() => false);
}

/** Egy szál részletei. A kulcsokat (Steam/Quest) csak admin látja; másnak kitakarva. */
export async function getThread(id: string, opts: { admin?: boolean } = {}) {
  const card = await q1<Card>(`${CARD_SQL_PUBLIC} WHERE t.id = $1`, [id]);
  if (!card) return null;
  const messages = await q<MessageRow>('SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at', [id]);
  const jobs = await q<{ id: string; status: string; last_error: string | null; approved_at: string; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[]; draft_version: number }>(
    `SELECT j.id, j.status, j.last_error, a.approved_at, a.to_addrs, a.cc_addrs, a.bcc_addrs, a.draft_version
     FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.thread_id = $1 ORDER BY a.approved_at DESC`, [id]);
  const projects = await q<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE deleted_at IS NULL ORDER BY name`);
  const meetings = await q<{ id: string; title: string; start_at: string; time_zone: string; attendees: string[]; html_link: string | null; meet_link: string | null; brief: ThreadSummary | null }>(
    `SELECT id, title, start_at, time_zone, attendees, html_link, meet_link, brief FROM meetings WHERE thread_id = $1 ORDER BY start_at DESC`, [id]);
  const evaluation = (await q1<{ data: import('./evaluation').Evaluation }>(`SELECT data FROM game_evaluations WHERE thread_id = $1`, [id]))?.data ?? null;
  const keys: GameKey[] = [];
  for (const m of messages) if (m.direction === 'in') for (const k of detectKeys(m.body_text)) if (!keys.some((x) => x.code === k.code)) keys.push(k);
  if (!opts.admin) {
    for (const m of messages) m.body_text = maskKeys(m.body_text);
    keys.length = 0;
  }
  const decks = await q<{ message_id: string; name: string; status: string; pages: number | null; error: string | null }>(
    `SELECT x.message_id, x.name, x.status, x.pages, x.error FROM attachment_texts x JOIN mail_messages m ON m.id = x.message_id WHERE m.thread_id = $1`, [id]);
  const P = await import('./publisher-score');
  const ps = await P.latestScore(id);
  const ctl = ps ? await q1<{ ps_profile: string; ps_rights_ok_at: string | null; ps_business_na: string }>(`SELECT ps_profile, ps_rights_ok_at, ps_business_na FROM mail_threads WHERE id = $1`, [id]) : null;
  const gate = ps ? await P.gateFor(id, ps) : null;
  const decisions = ps ? await P.decisionsFor(id) : [];
  const publisherScore = ps ? {
    // a saját (bizalmas) kalibráció és a becsült számok csak adminnak
    ...(opts.admin ? ps : P.publicScore(ps)), thresholds: await P.getThresholds(), dimsMeta: P.DIMS.map((d) => ({ key: d.key, label: d.label, weight: d.weight })),
    autoMeta: P.AUTO_DIMS.map((d) => ({ key: d.key, label: d.label, weight: d.weight })), gate: { status: gate!.status, items: gate!.items, gameId: gate!.gameId },
    decisions, next: await (await import('./next-step')).nextStepFor(id, ps, gate!.status, decisions[0]?.decision ?? null, !!opts.admin), canDecide: !!opts.admin, rightsOk: !!ctl?.ps_rights_ok_at, businessNa: ctl?.ps_business_na ?? '',
    // döntési kártya – 3. rész (USD, 30k, javaslat + 24 óra, QA, versenytársak, videó): csak admin (pénzügyi adat)
    card: opts.admin ? await (await import('./ps-proposal')).cardExtras(id) : null,
  } : null;
  return { card, messages, jobs, projects, meetings, evaluation, publisherScore, keys, decks };
}

// ---------------------------------------------------------------------------------------------
// Felhasználói műveletek
// ---------------------------------------------------------------------------------------------
import { ConflictError } from './errors';
export { ConflictError };

/** Tervezet szerkesztése: optimista zárolás a verzión, minden mentés új verzió. */
export async function updateDraft(draftId: string, expectedVersion: number, patch: { body: string; to: string[]; cc: string[]; replyAll: boolean; bccOn?: boolean }, userId: string) {
  return tx(async (c: Tx) => {
    const d = (await c.query<DraftRow>('SELECT * FROM drafts WHERE id = $1 FOR UPDATE', [draftId])).rows[0];
    if (!d) throw new ConflictError('NOT_FOUND', 'A tervezet nem található.');
    if (d.status !== 'aktiv') throw new ConflictError('DRAFT_INACTIVE', 'A tervezet már nem aktuális (közben új levél érkezett vagy elküldték).');
    if (d.version !== expectedVersion) throw new ConflictError('VERSION_CONFLICT', 'A tervezetet közben módosították. Frissítsd az oldalt.');
    const pending = await c.query(`SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id
                                   WHERE a.draft_id = $1 AND j.status IN ('sorban', 'kuldes_alatt', 'ellenorzes_alatt')`, [draftId]);
    if (pending.rowCount) throw new ConflictError('PENDING_SEND', 'A levél küldése folyamatban vagy ellenőrzés alatt van – most nem szerkeszthető.');
    const v = d.version + 1;
    await c.query(`UPDATE drafts SET body = $2, to_addrs = $3, cc_addrs = $4, reply_all = $5, version = $6, edited = true, source = CASE WHEN source = 'ai' THEN 'ai' ELSE source END,
                     tags = (SELECT ARRAY(SELECT DISTINCT unnest($7::text[] || CASE WHEN 'penzugyi' = ANY(risk_flags) THEN ARRAY['penzugy'] ELSE ARRAY[]::text[] END))),
                     bcc_on = coalesce($8, bcc_on), updated_at = now() WHERE id = $1`,
      [draftId, patch.body, patch.to, patch.cc, patch.replyAll, v, draftTags(patch.body), patch.bccOn ?? null]);
    await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all, edited_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [draftId, v, patch.body, patch.to, patch.cc, patch.replyAll, userId]);
    await audit({ userId, action: 'draft_edited', entityType: 'draft', entityId: draftId, details: { version: v } }, c);
    return { version: v };
  });
}

export type ThreadAction =
  | { type: 'kesobbre'; until: string }
  | { type: 'nem_igenyel' }
  | { type: 'visszasorol' }
  | { type: 'kezi_valasz' }
  | { type: 'priority'; value: ThreadRow['priority']; reason?: string }
  | { type: 'category'; value: ThreadRow['category'] }
  | { type: 'link'; projectId: string | null }
  | { type: 'torles' }
  | { type: 'visszaallit' };

/** Üres, kézi választervezet a szál utolsó bejövő levelére (a címzettet a rendszer adja). */
async function insertManualDraft(c: Tx, t: ThreadRow): Promise<void> {
  const m = (await c.query<MessageRow>('SELECT * FROM mail_messages WHERE id = $1', [t.last_inbound_id])).rows[0];
  const cfg = await getSendConfig();
  const r = defaultRecipients(m, false, cfg.fromAddress);
  const subj = /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`;
  const d = await c.query<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, summary, subject, body, to_addrs, cc_addrs, source) VALUES ($1,$2,'Kézi válasz – írd meg a szöveget.',$3,'',$4,$5,'kezi') RETURNING id`, [t.id, m.id, subj, r.to, r.cc]);
  await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1,1,'',$2,$3,false)`, [d.rows[0].id, r.to, r.cc]);
}

export async function threadAction(threadId: string, a: ThreadAction, userId: string): Promise<{ closedProject: string | null }> {
  let closedProject: string | null = null;
  let noReplyLearn = false;
  await tx(async (c) => {
    const t = (await c.query<ThreadRow>('SELECT * FROM mail_threads WHERE id = $1 FOR UPDATE', [threadId])).rows[0];
    if (!t) throw new ConflictError('NOT_FOUND', 'A szál nem található.');
    switch (a.type) {
      case 'kesobbre':
        if (isNaN(Date.parse(a.until)) || Date.parse(a.until) <= Date.now()) throw new ConflictError('BAD_DATE', 'A „Későbbre” időpontja a jövőben legyen.');
        await c.query(`UPDATE mail_threads SET state = 'kesobbre', snooze_until = $2, state_overridden = true, updated_at = now() WHERE id = $1`, [threadId, a.until]);
        break;
      case 'torles':
        // csak az appból tűnik el; a Gmailben nem változik semmi
        await c.query(`UPDATE mail_threads SET hidden_at = now(), updated_at = now() WHERE id = $1`, [threadId]);
        await c.query(`UPDATE drafts SET status = 'elvetve', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
        break;
      case 'visszaallit':
        await c.query(`UPDATE mail_threads SET hidden_at = NULL, updated_at = now() WHERE id = $1`, [threadId]);
        break;
      case 'nem_igenyel':
        await c.query(`UPDATE mail_threads SET state = 'nem_igenyel', state_overridden = true, no_reply_suggested = false, ${CLEAR_PENDING}, updated_at = now() WHERE id = $1`, [threadId]);
        await c.query(`UPDATE drafts SET status = 'elvetve', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
        closedProject = await onNoReply(c, threadId, userId);
        noReplyLearn = !!(t.project_id || (t as ThreadRow & { store_check?: unknown }).store_check);
        break;
      case 'visszasorol': {
        // Tájékoztatóból / Nem igényel választ állapotból vissza a normál levelek közé
        // a „Nem igényel választ” javaslat is törlődik – különben a visszaállított tervezet sem a „Minden OK”-ban, sem önállóan nem menne (2026-12-17)
        await c.query(`UPDATE mail_threads SET category = 'normal', state = 'valaszra_var', state_overridden = true, snooze_until = NULL, no_reply_suggested = false, updated_at = now() WHERE id = $1`, [threadId]);
        const hasActive = (await c.query(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId])).rowCount;
        if (!hasActive && t.last_inbound_id) {
          // elvetett tervezet visszaállítása, ha a szál azóta nem változott; különben kézi tervezet
          const prev = (await c.query<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'elvetve' AND reply_to_message_id = $2 ORDER BY updated_at DESC LIMIT 1`, [threadId, t.last_inbound_id])).rows[0];
          // QA 2026-12-18: a visszaállított tervezet nem megy ki magától (ember nyitotta vissza, ő nézi át) – a téma törlődik
          if (prev) await c.query(`UPDATE drafts SET status = 'aktiv', auto_category = NULL, ready_at = now(), updated_at = now() WHERE id = $1`, [prev.id]);
          else await insertManualDraft(c, t);
        }
        break;
      }
      case 'kezi_valasz': {
        // AI-feldolgozásra váró (vagy tervezet nélküli) levélre saját, kézi válasz – nem kötelező, a chat / AI ettől még kitöltheti
        if (t.state !== 'valaszra_var' || !t.last_inbound_id) throw new ConflictError('NO_REPLY_NEEDED', 'Erre a levélre most nem vár válasz.');
        const hasActive = (await c.query(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId])).rowCount;
        if (!hasActive) await insertManualDraft(c, t);
        break;
      }
      case 'priority':
        await c.query(`UPDATE mail_threads SET priority = $2, priority_reason = $3, priority_overridden = true, updated_at = now() WHERE id = $1`,
          [threadId, a.value, a.reason?.trim() || 'Kézi felülbírálat']);
        break;
      case 'category':
        await c.query(`UPDATE mail_threads SET category = $2, state = CASE WHEN $2 = 'tajekoztato' THEN 'nem_igenyel' ELSE state END, updated_at = now() WHERE id = $1`, [threadId, a.value]);
        break;
      case 'link':
        await c.query(`UPDATE mail_threads SET project_id = $2, project_suggestion = NULL, linked_at = CASE WHEN $2::uuid IS NULL THEN NULL ELSE now() END, updated_at = now() WHERE id = $1`, [threadId, a.projectId]);
        // kézi átállítás lezárja a nyitott „lehet, hogy rossz projekt” ellenőrzést (project-links.ts)
        await c.query(`UPDATE project_link_reviews SET decided_at = now(), decided_by = $2, outcome = CASE WHEN project_id = $3::uuid THEN 'marad' ELSE 'levalasztva' END
                        WHERE thread_id = $1 AND decided_at IS NULL`, [threadId, userId, a.projectId]);
        if (a.projectId) {
          await c.query(`INSERT INTO project_events (project_id, user_id, kind, text, data) VALUES ($1, $2, 'level', $3, $4)`,
            [a.projectId, userId, `Levélszál kapcsolva: „${t.subject}”`, JSON.stringify({ threadId })]);
          await c.query(`UPDATE projects SET last_activity_at = now() WHERE id = $1`, [a.projectId]);
        }
        break;
    }
    await audit({ userId, action: 'thread_' + a.type, entityType: 'thread', entityId: threadId, details: a as unknown as Record<string, unknown> }, c);
  });
  if (noReplyLearn) {
    const t = await q1<{ topic: string | null; subject: string; project_id: string | null; pname: string | null }>(`SELECT t.topic, t.subject, t.project_id, p.name AS pname FROM mail_threads t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = $1`, [threadId]);
    if (t) await recordDecision({ name: t.pname || t.topic || t.subject, outcome: 'elutasit', source: 'nincs_valasz', threadId, projectId: t.project_id }).catch(() => {});
  }
  return { closedProject };
}

/** Legfeljebb ennyiszer próbálja újra automatikusan az AI-t egy levélre (költségvédelem, V1.8 5.6.2). */
export const MAX_PENDING_ATTEMPTS = 5;

/**
 * Automatikus helyreállítás (csak API módban, ha az AI-kapu nyitva van):
 * 1) „AI-feldolgozásra vár” szálak: új próbálkozás, növekvő várakozással (5, 10, 20, 40 perc), legfeljebb MAX_PENDING_ATTEMPTS-szor;
 * 2) a régebbi, szabályalapú tartalék-tervezetek (ha nem szerkesztetted őket) cseréje valódi AI-tervezetre.
 * Költségvédelem: tételenként visszalép, ha újra hibázik. Jóváhagyott / sorban álló tervezetet nem ír felül.
 */
export async function regenerateFallbackDrafts(limit = 5): Promise<number> {
  const { aiProvider } = await import('./ai');
  if (aiProvider().name === 'demo' || externalActive()) return 0;
  const { aiGate, withBackoff } = await import('./ai/budget');
  if (!(await aiGate('triage')).ok) return 0;
  let n = 0;
  const pending = await q<{ id: string; last_inbound_id: string }>(
    `SELECT t.id, t.last_inbound_id FROM mail_threads t
      WHERE t.ai_pending_at IS NOT NULL AND t.state = 'valaszra_var' AND t.hidden_at IS NULL AND t.last_inbound_id IS NOT NULL
        AND t.ai_pending_attempts < $2
        AND t.ai_pending_at < now() - make_interval(mins => 5 * power(2, greatest(t.ai_pending_attempts - 1, 0))::int)
        AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv')
      ORDER BY t.last_message_at DESC LIMIT $1`, [limit, MAX_PENDING_ATTEMPTS]);
  for (const r of pending) {
    const out = await withBackoff(`pending:${r.id}:${r.last_inbound_id}`, async () => (await processThread(r.id, { ignoreHistory: true })).draftCreated);
    if (out) n++;
  }
  const rows = await q<{ id: string; thread_id: string; reply_to_message_id: string }>(
    `SELECT d.id, d.thread_id, d.reply_to_message_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
      WHERE d.status = 'aktiv' AND d.ai_fallback AND NOT d.edited AND t.hidden_at IS NULL AND t.state = 'valaszra_var' AND t.last_inbound_id = d.reply_to_message_id AND d.created_at > now() - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id)
      ORDER BY t.last_message_at DESC LIMIT $1`, [limit]);
  for (const r of rows) {
    const out = await withBackoff(`regen:${r.thread_id}:${r.reply_to_message_id}`, async () => {
      await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE id = $1 AND status = 'aktiv'`, [r.id]);
      let res: { draftCreated: boolean } = { draftCreated: false };
      try { res = await processThread(r.thread_id, { ignoreHistory: true }); }
      finally {
        // ha nem lett új tervezet, a régi (teljes) tartalék marad meg (ne tűnjön el a válasz lehetősége)
        if (!res.draftCreated) {
          const back = await q(`UPDATE drafts SET status = 'aktiv', updated_at = now() WHERE id = $1
            AND NOT EXISTS (SELECT 1 FROM drafts x WHERE x.thread_id = $2 AND x.status = 'aktiv')
            AND EXISTS (SELECT 1 FROM mail_threads t WHERE t.id = $2 AND t.state = 'valaszra_var' AND t.last_inbound_id = $3) RETURNING id`, [r.id, r.thread_id, r.reply_to_message_id]);
          if (back.length) await q(`UPDATE mail_threads SET ${CLEAR_PENDING} WHERE id = $1`, [r.thread_id]);
        }
      }
      return res.draftCreated;
    });
    if (out) n++;
  }
  return n;
}
