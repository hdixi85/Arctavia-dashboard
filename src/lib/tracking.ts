import { historyCutoff } from './history';
import { withBackoff } from './ai/budget';
import { pool, q, q1, tx, type Tx } from './db';
import { runTrack } from './ai/index';
import type { Track } from './ai/types';
import { audit } from './audit';
import { isFreeMailDomain, isTeamAddress, normEmail } from './email';
import { addEvent, createProject } from './projects';
import { pushToAll } from './push';
import { requestAnalysis } from './market';
import { recordDecision } from './learning';
import { TOPIC_KEY_SQL } from './topics';
import { topicFromSubject } from './topics-util';
import { budapestDay } from './time';
import { BALL_LABEL, STATUS_LABEL } from './labels';
import type { MessageRow, ThreadRow } from './inbox';

/**
 * AI-projektkövetés. Minden új levél után (a mi válaszunk után is) frissíti a kapcsolt projektet:
 *  - labda / következő lépés / felelős / határidő / külső döntéshozó: automatikusan, idővonalon visszavonható bejegyzéssel;
 *  - üres projektadatok (partner, műfaj, platformok, üzleti modell, leírás) kitöltése a levelekből – kitöltött mezőt nem ír felül;
 *  - státusz: Elvetett (Asztalon) / Lezárt (futó), ha mi utasítjuk el vagy a partner lép vissza – csak szó szerint ellenőrzött idézettel;
 *  - romló deal: jelzés a projekten + kérdés a csapatnak (döntés), a státusz nem zárul le magától;
 *  - kapcsolatlan szálnál, ha érdeklődve válaszoltunk egy megkeresésre: új Asztalon-projekt + piacelemzés indul.
 */

const FIELD_LABEL: Record<string, string> = { ball: 'Labda', next_step: 'Következő lépés', next_step_owner: 'Ki lépi meg', next_step_due: 'Határidő', external_decider: 'Külső döntéshozó',
  partner: 'Partner', genre: 'Műfaj', platforms: 'Platformok', business_model: 'Üzleti modell', description: 'Leírás', status: 'Állapot', deal_health: 'Deal állapota' };
const TRACKED = ['ball', 'next_step', 'next_step_owner', 'next_step_due', 'external_decider', 'partner', 'genre', 'platforms', 'business_model', 'description', 'status', 'deal_health', 'deal_issue', 'deal_quote'] as const;

const norm = (s: string) => s.normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”„]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
/** Az AI által adott idézet tényleg szerepel-e szó szerint (szóközöktől eltekintve) a megadott levelekben. */
export function quoteFound(quote: string, texts: string[]): boolean {
  const qn = norm(quote);
  if (qn.length < 8) return false;
  return texts.some((t) => norm(t).includes(qn));
}

type P = {
  id: string; name: string; kind: 'futo' | 'asztalon'; status: string; deleted_at: string | null; ball: string; next_step: string; next_step_owner: string;
  next_step_due: string | null; external_decider: string; partner: string | null; genre: string; platforms: string[]; business_model: string; description: string;
  deal_health: string; deal_issue: string; deal_quote: string; auto_created: boolean; internal_owner: string;
};
export type TrackOutcome = { tracked: boolean; projectId?: string; created?: boolean; statusChanged?: string; dealFlagged?: boolean; fields?: string[] };

const disp = (k: string, v: unknown) => k === 'ball' ? (BALL_LABEL as Record<string, string>)[String(v)] ?? String(v) : k === 'status' ? (STATUS_LABEL as Record<string, string>)[String(v)] ?? String(v)
  : Array.isArray(v) ? v.join(', ') : v === null || v === '' ? '—' : String(v);

async function notifyAll(title: string, body: string, url: string) {
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, $3 FROM users WHERE active AND role IN ('admin', 'csapattag')`, [title, body, url]).catch(() => {});
  await pushToAll({ title, body, url }).catch(() => {});
}
const projectUrl = (p: { id: string; kind: string }) => `/${p.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${p.id}`;

async function markTracked(threadId: string, messageId: string | null) {
  await q(`UPDATE mail_threads SET tracked_message_id = $2 WHERE id = $1`, [threadId, messageId]);
}

/** A még nem követett, követendő szálak (kapcsolt projekt, vagy a legutolsó levél a miénk) – a worker percenként hívja. */
export async function trackPending(limit = 10): Promise<TrackOutcome[]> {
  // egyszerre csak egy követés fusson (worker + kézi frissítés), különben duplán írnánk az idővonalra
  const lc = await pool().connect();
  let drop = true;   // sikertelen feloldásnál a kapcsolat (és vele a zár) eldobva
  try {
    if (!(await lc.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(717172) AS ok')).rows[0].ok) { drop = false; return []; }
    try { return await trackPendingInner(limit); } finally { await lc.query('SELECT pg_advisory_unlock(717172)').then(() => { drop = false; }, () => undefined); }
  } finally { lc.release(drop); }
}
async function trackPendingInner(limit: number): Promise<TrackOutcome[]> {
  // a teljes importból jött régi szálak nem indítanak automatikus projektkövetést / projektlétrehozást / piacelemzést
  // (a projektek felépítése az előzményekből külön lépés); csak a határidő utáni új levélnél kezdődik a követés
  await q(`UPDATE mail_threads t SET tracked_message_id = t.last_message_id FROM mail_messages m
    WHERE m.id = t.last_message_id AND t.imported AND m.sent_at < $1 AND t.tracked_message_id IS DISTINCT FROM t.last_message_id`, [await historyCutoff()]);
  const rows = await q<{ id: string; last_message_id: string }>(`SELECT t.id, t.last_message_id FROM mail_threads t JOIN mail_messages m ON m.id = t.last_message_id
    WHERE t.tracked_message_id IS DISTINCT FROM t.last_message_id AND (t.project_id IS NOT NULL OR m.direction = 'out')
      AND NOT EXISTS (SELECT 1 FROM ai_backoff b WHERE b.key = 'track:' || t.id || ':' || t.last_message_id AND (b.fails >= 5 OR b.retry_at > now()))
    ORDER BY t.last_message_at LIMIT $1`, [limit]);
  const out: TrackOutcome[] = [];
  for (const r of rows) { const o = await withBackoff(`track:${r.id}:${r.last_message_id}`, () => trackThread(r.id)); if (o) out.push(o); }
  return out;
}

export async function trackThread(threadId: string, opts: { quiet?: boolean; allowCreate?: boolean; force?: boolean } = {}): Promise<TrackOutcome> {
  const allowCreate = opts.allowCreate ?? true;
  const t = await q1<ThreadRow & { tracked_message_id: string | null; topic?: string; gist?: string }>(`SELECT * FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t?.last_message_id || (!opts.force && t.tracked_message_id === t.last_message_id)) return { tracked: false };
  const lastId = t.last_message_id;
  const messages = await q<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at`, [threadId]);
  const last = messages[messages.length - 1];
  const p = t.project_id ? await q1<P>(`SELECT * FROM projects WHERE id = $1`, [t.project_id]) : null;
  const external = messages.filter((m) => m.direction === 'in' && !isTeamAddress(m.from_addr));

  // csak élő projekt, vagy kapcsolatlan, nem belső, nem tájékoztató szál, amire mi írtunk utoljára
  const eligibleLinked = !!p && !p.deleted_at && p.status === 'aktiv';
  const dismissed = !p && (await q1(`SELECT 1 FROM topic_dismissals d, mail_threads t WHERE t.id = $1 AND d.topic_key = ${TOPIC_KEY_SQL}`, [threadId]));
  const eligibleCreate = !p && allowCreate && last.direction === 'out' && t.category === 'normal' && external.length > 0 && !dismissed;
  if (!eligibleLinked && !eligibleCreate) { await markTracked(threadId, lastId); return { tracked: false }; }

  const r = await runTrack({
    today: budapestDay(new Date()), subject: t.subject,
    messages: messages.slice(-8).map((m) => ({ direction: m.direction, from: m.from_addr, fromName: m.from_name, sentAt: new Date(m.sent_at), bodyText: m.body_text.slice(0, 5000), isAutomated: m.is_automated, attachments: m.attachments })),
    project: eligibleLinked ? { name: p!.name, kind: p!.kind, ball: p!.ball, nextStep: p!.next_step, nextStepOwner: p!.next_step_owner, nextStepDue: p!.next_step_due, externalDecider: p!.external_decider, dealHealth: p!.deal_health, dealIssue: p!.deal_issue } : null,
  }, threadId);
  if (!r || r.fallback || !r.value) {
    await audit({ action: 'tracking_failed', entityType: 'thread', entityId: threadId, details: { error: r?.error ?? 'ismeretlen' } });
    await markTracked(threadId, lastId);
    return { tracked: false };
  }
  const v = r.value;
  const ours = messages.filter((m) => m.direction === 'out').map((m) => m.body_text);
  const theirs = external.map((m) => m.body_text);
  const ok = {
    decline: v.ourStance === 'elutasitjuk' && quoteFound(v.ourStanceQuote, ours),
    interest: v.ourStance === 'erdeklodunk' && quoteFound(v.ourStanceQuote, last.direction === 'out' ? [last.body_text] : []),
    withdrew: v.partnerStance === 'lemondott' && quoteFound(v.partnerStanceQuote, theirs),
    worse: v.deal === 'romlik' && quoteFound(v.dealQuote, theirs),
  };

  let out: TrackOutcome;
  if (eligibleLinked) out = await applyToProject(p!, t, lastId, v, ok, !!opts.quiet);
  else if (ok.interest) out = await createFromThread(t, messages, v, !!opts.quiet);
  else out = { tracked: true };
  await markTracked(threadId, lastId);
  return out;
}

async function applyToProject(p: P, t: ThreadRow, messageId: string, v: Track, ok: { decline: boolean; withdrew: boolean; worse: boolean }, quiet: boolean): Promise<TrackOutcome> {
  let learn: { name: string; projectId: string } | null = null;
  const out = await tx(async (c): Promise<TrackOutcome> => {
    const cur = (await c.query<P>(`SELECT * FROM projects WHERE id = $1 FOR UPDATE`, [p.id])).rows[0];
    if (!cur || cur.deleted_at || cur.status !== 'aktiv') return { tracked: true };
    const after: Record<string, unknown> = {};
    const u = v.update;
    if (u.ball && u.ball !== cur.ball) after.ball = u.ball;
    if (u.nextStep?.trim() && u.nextStep.trim() !== cur.next_step) after.next_step = u.nextStep.trim().slice(0, 300);
    if (u.nextStepOwner?.trim() && u.nextStepOwner.trim() !== cur.next_step_owner) after.next_step_owner = u.nextStepOwner.trim();
    if (u.nextStepDue && u.nextStepDue !== cur.next_step_due) after.next_step_due = u.nextStepDue;
    if (u.externalDecider?.trim() && u.externalDecider.trim() !== cur.external_decider) after.external_decider = u.externalDecider.trim();
    // üres mezők kitöltése a levelekből (kitöltöttet nem írunk felül)
    const i = v.info;
    const neverFilled = !cur.genre && !(cur.platforms ?? []).length;
    if (!cur.partner && i.partner.trim()) after.partner = i.partner.trim();
    if (!cur.genre && i.genre.trim()) after.genre = i.genre.trim();
    if (!(cur.platforms ?? []).length && i.platforms.length) after.platforms = i.platforms.map((x) => x.trim()).filter(Boolean);
    if (neverFilled && i.businessModel && i.businessModel !== cur.business_model) after.business_model = i.businessModel;
    if (!cur.description && i.description.trim()) after.description = i.description.trim();

    let statusTo: 'elvetett' | 'lezart' | null = null;
    let statusQuote = '';
    if (ok.decline) { statusTo = cur.kind === 'asztalon' ? 'elvetett' : 'lezart'; statusQuote = v.ourStanceQuote; }
    else if (ok.withdrew) { statusTo = cur.kind === 'asztalon' ? 'elvetett' : 'lezart'; statusQuote = v.partnerStanceQuote; }
    if (statusTo) after.status = statusTo;

    let flagged = false;
    if (!statusTo && ok.worse && (cur.deal_health !== 'romlik' || cur.deal_quote !== v.dealQuote)) {
      flagged = true;
      Object.assign(after, { deal_health: 'romlik', deal_issue: v.dealIssue.trim() || 'A deal a számunkra kedvezőtlen irányba mozdult.', deal_quote: v.dealQuote.trim(), ball: 'nalunk' });
      if (after.ball === cur.ball) delete after.ball;
    } else if (v.deal === 'helyreallt' && cur.deal_health === 'romlik') Object.assign(after, { deal_health: 'rendben', deal_issue: '', deal_quote: '' });

    const keys = Object.keys(after);
    if (!keys.length) return { tracked: true, projectId: cur.id };
    const before = Object.fromEntries(keys.map((k) => [k, (cur as unknown as Record<string, unknown>)[k]]));
    await c.query(`UPDATE projects SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')}${flagged ? ", deal_flagged_at = now(), deal_label = '', deal_checked_at = NULL" : after.deal_health === 'rendben' ? ", deal_label = '', deal_checked_at = NULL" : ''}, updated_at = now() WHERE id = $1`,
      [cur.id, ...keys.map((k) => after[k])]);

    const shown = keys.filter((k) => k !== 'deal_issue' && k !== 'deal_quote');
    const changes = shown.filter((k) => k !== 'status' && k !== 'deal_health').map((k) => `${FIELD_LABEL[k]}: ${disp(k, before[k])} → ${disp(k, after[k])}`);
    const data = { auto: true, before, after, threadId: t.id, messageId, quote: statusQuote || (flagged ? v.dealQuote : '') };
    if (changes.length) await addEvent(c, { projectId: cur.id, kind: 'allapot', substantive: false, data: statusTo || flagged ? { auto: true, threadId: t.id } : data,
      text: `AI-követés („${t.subject}”): ${v.summary}\n${changes.join('\n')}` });
    if (statusTo) {
      await addEvent(c, { projectId: cur.id, kind: 'allapot', data, text: `AI-követés: ${STATUS_LABEL[statusTo]} – ${ok.decline ? 'mi jeleztük, hogy nem folytatjuk' : 'a partner visszalépett'}.\nIdézet: „${statusQuote}”` });
      await c.query(`UPDATE reminders SET status = 'torolve', updated_at = now() WHERE status = 'aktiv' AND target_type = 'project' AND target_id = $1`, [cur.id]);
    }
    if (flagged) {
      await addEvent(c, { projectId: cur.id, kind: 'allapot', data, text: `AI-követés: ⚠ romló deal – ${after.deal_issue}\nIdézet: „${v.dealQuote}”` });
      const qn = v.question.trim();
      if (qn) {
        const dup = (await c.query(`SELECT 1 FROM project_decisions WHERE project_id = $1 AND status = 'nyitott' AND source = 'ai' AND title = $2`, [cur.id, qn])).rowCount;
        if (!dup) await c.query(`INSERT INTO project_decisions (project_id, title, side, decider, owner, source) VALUES ($1,$2,'nalunk','Arctavia csapat',$3,'ai')`, [cur.id, qn.slice(0, 300), cur.internal_owner ?? '']);
      }
    }
    if (after.deal_health === 'rendben') await addEvent(c, { projectId: cur.id, kind: 'allapot', data, text: 'AI-követés: a korábban jelzett deal-probléma rendeződött.' });
    await audit({ action: 'project_tracked', entityType: 'project', entityId: cur.id, details: { threadId: t.id, messageId, fields: keys } }, c);
    if (statusTo === 'elvetett') learn = { name: cur.name, projectId: cur.id };
    if (!quiet && statusTo) await notifyAll(`${cur.name}: ${STATUS_LABEL[statusTo]}`, `AI-követés: ${statusQuote.slice(0, 140)}`, projectUrl(cur));
    if (!quiet && flagged) await notifyAll(`⚠ Romló deal: ${cur.name}`, String(v.question || after.deal_issue).slice(0, 160), projectUrl(cur));
    return { tracked: true, projectId: cur.id, statusChanged: statusTo ?? undefined, dealFlagged: flagged, fields: keys };
  });
  if (learn) await recordDecision({ name: (learn as { name: string }).name, outcome: 'elutasit', source: 'elvetve', projectId: (learn as { projectId: string }).projectId, threadId: t.id }).catch(() => {});
  return out;
}

async function createFromThread(t: ThreadRow & { topic?: string; gist?: string }, messages: MessageRow[], v: Track, quiet: boolean): Promise<TrackOutcome> {
  const name = (v.info.gameName.trim() || t.topic || topicFromSubject(t.subject)).slice(0, 120);
  const ext = messages.find((m) => m.direction === 'in' && !isTeamAddress(m.from_addr));
  const raw = ext ? normEmail(ext.from_addr).split('@')[1] ?? '' : '';
  const domain = raw && !isFreeMailDomain(raw) ? raw : '';   // gmail stb. nem partner domain (bárki írhat róla)
  // azonos nevű élő projekt → csak kapcsoljuk
  const same = await q1<{ id: string; kind: string }>(`SELECT id, kind FROM projects WHERE deleted_at IS NULL AND lower(name) = lower($1) LIMIT 1`, [name]);
  if (same) {
    await q(`UPDATE mail_threads SET project_id = $2, project_suggestion = NULL, linked_at = now() WHERE id = $1 AND project_id IS NULL`, [t.id, same.id]);
    await addEvent(null, { projectId: same.id, kind: 'level', text: `Levélszál kapcsolva (érdeklődő válaszunk alapján): „${t.subject}”`, data: { threadId: t.id } });
    return { tracked: true, projectId: same.id };
  }
  const key = (await q1<{ key: string }>(`SELECT ${TOPIC_KEY_SQL} AS key FROM mail_threads t WHERE t.id = $1`, [t.id]))!.key;
  const u = v.update;
  const id = await createProject('asztalon', {
    name, partner: v.info.partner.trim() || (ext?.from_name ?? ''), keywords: [name], partner_domains: domain ? [domain] : [],
    genre: v.info.genre.trim(), platforms: v.info.platforms.map((x) => x.trim()).filter(Boolean), business_model: v.info.businessModel ?? 'premium',
    description: (v.info.description.trim() || t.gist || '').slice(0, 600), ball: u.ball ?? 'naluk',
    next_step: u.nextStep?.trim() ?? '', next_step_owner: u.nextStepOwner?.trim() ?? '', next_step_due: u.nextStepDue, external_decider: u.externalDecider?.trim() ?? '',
  }, null, { fromThreadId: t.id });
  await q(`UPDATE projects SET auto_created = true WHERE id = $1`, [id]);
  // ugyanannak a témának a többi kapcsolatlan szála is ide kerül
  const others = await q<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.project_id IS NULL AND t.id <> $2 AND ${TOPIC_KEY_SQL} = $1`, [key, t.id]);
  for (const o of others) await q(`UPDATE mail_threads SET project_id = $2, project_suggestion = NULL, linked_at = now() WHERE id = $1 AND project_id IS NULL`, [o.id, id]);
  await addEvent(null, { projectId: id, kind: 'allapot', data: { auto: true, threadId: t.id },
    text: `AI-követés: automatikusan az Asztalra került, mert érdeklődve válaszoltunk.\nIdézet: „${v.ourStanceQuote}”${others.length ? `\n${others.length} további levélszál kapcsolva.` : ''}` });
  let analysis = '';
  try { await requestAnalysis(id, null); analysis = ' A piacelemzés elindult.'; } catch { /* ha nem indítható, a projekt ettől még létrejön */ }
  await audit({ action: 'project_auto_created', entityType: 'project', entityId: id, details: { threadId: t.id } });
  if (!quiet) await notifyAll(`Új lehetőség az Asztalon: ${name}`, `Érdeklődő válaszunk alapján automatikusan létrehozva.${analysis}`, `/asztalon/${id}`);
  return { tracked: true, projectId: id, created: true };
}

/**
 * „Nincs válasz” egy projekthez kapcsolt szálon: ha a projektnek nincs más nyitott (válaszra váró / későbbre tett) szála,
 * a projekt Elvetett (Asztalon) / Lezárt (futó) lesz. Újranyitással visszaállítható.
 */
export async function onNoReply(c: Tx, threadId: string, userId: string): Promise<string | null> {
  const t = (await c.query<{ project_id: string | null; subject: string }>(`SELECT project_id, subject FROM mail_threads WHERE id = $1`, [threadId])).rows[0];
  if (!t?.project_id) return null;
  const p = (await c.query<P>(`SELECT * FROM projects WHERE id = $1 FOR UPDATE`, [t.project_id])).rows[0];
  if (!p || p.deleted_at || p.status !== 'aktiv') return null;
  const open = (await c.query(`SELECT 1 FROM mail_threads WHERE project_id = $1 AND id <> $2 AND state IN ('valaszra_var', 'kesobbre')`, [p.id, threadId])).rowCount;
  if (open) return null;
  const to = p.kind === 'asztalon' ? 'elvetett' : 'lezart';
  await c.query(`UPDATE projects SET status = $2, updated_at = now() WHERE id = $1`, [p.id, to]);
  await c.query(`UPDATE reminders SET status = 'torolve', updated_at = now() WHERE status = 'aktiv' AND target_type = 'project' AND target_id = $1`, [p.id]);
  await addEvent(c, { projectId: p.id, userId, kind: 'allapot', data: { auto: true, before: { status: 'aktiv' }, after: { status: to }, threadId },
    text: `${STATUS_LABEL[to]}: „Nincs válasz” döntés a(z) „${t.subject}” levélnél, és nincs más nyitott levélszál.` });
  return p.id;
}

/** Az AI-követés egy bejegyzésének visszavonása: csak azok a mezők állnak vissza, amelyek azóta nem változtak. */
export async function undoTracking(projectId: string, eventId: number, userId: string): Promise<{ reverted: string[] }> {
  return tx(async (c) => {
    const e = (await c.query<{ data: { auto?: boolean; before?: Record<string, unknown>; after?: Record<string, unknown>; undone?: boolean } }>(
      `SELECT data FROM project_events WHERE id = $1 AND project_id = $2 FOR UPDATE`, [eventId, projectId])).rows[0];
    if (!e?.data?.auto || !e.data.before || !e.data.after || e.data.undone) return { reverted: [] };
    const cur = (await c.query<Record<string, unknown>>(`SELECT * FROM projects WHERE id = $1 FOR UPDATE`, [projectId])).rows[0];
    if (!cur) return { reverted: [] };
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || (a instanceof Date && String(b).startsWith(a.toISOString().slice(0, 10)));
    const keys = Object.keys(e.data.after).filter((k) => (TRACKED as readonly string[]).includes(k) && same(cur[k] instanceof Date ? (cur[k] as Date).toISOString().slice(0, 10) : cur[k], e.data.after![k]));
    if (!keys.length) return { reverted: [] };
    await c.query(`UPDATE projects SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [projectId, ...keys.map((k) => e.data.before![k])]);
    await c.query(`UPDATE project_events SET data = data || '{"undone": true}' WHERE id = $1`, [eventId]);
    await addEvent(c, { projectId, userId, kind: 'allapot', text: `AI-követés visszavonva: ${keys.filter((k) => FIELD_LABEL[k]).map((k) => FIELD_LABEL[k]).join(', ')}` });
    return { reverted: keys };
  });
}

/**
 * Egyszeri pótlás a régi levelekre (csendben, egy összesítő értesítéssel):
 *  1) minden aktív projekt legutóbbi kapcsolt szála alapján frissít (adatok, labda, lezárás, romló deal);
 *  2) a kapcsolatlan szálak közül, ahol az utolsó levél a miénk és érdeklődtünk (az utóbbi 60 napban), Asztalon-projekt lesz.
 */
export async function trackingBackfillV1(days = 60): Promise<{ projects: number; changed: number; closed: number; flagged: number; created: number } | null> {
  const done = await q1(`SELECT 1 FROM app_settings WHERE key = 'tracking.backfill_v1'`);
  if (done) return null;
  await q(`INSERT INTO app_settings (key, value) VALUES ('tracking.backfill_v1', '"fut"') ON CONFLICT (key) DO NOTHING`);
  // a percenkénti követés ne fusson közben ugyanazon a szálon
  const lc = await pool().connect();
  let drop = true;
  try {
    await lc.query('SELECT pg_advisory_lock(717172)');
    try { return await backfillInner(days); } finally { await lc.query('SELECT pg_advisory_unlock(717172)').then(() => { drop = false; }, () => undefined); }
  } finally { lc.release(drop); }
}
async function backfillInner(days: number) {
  const res = { projects: 0, changed: 0, closed: 0, flagged: 0, created: 0 };
  const rows = await q<{ thread_id: string }>(`SELECT DISTINCT ON (p.id) t.id AS thread_id FROM projects p JOIN mail_threads t ON t.project_id = p.id
    WHERE p.deleted_at IS NULL AND p.status = 'aktiv' ORDER BY p.id, t.last_message_at DESC NULLS LAST`);
  res.projects = rows.length;
  for (const r of rows) {
    const o = await trackThread(r.thread_id, { quiet: true, allowCreate: false, force: true }).catch(() => ({ tracked: false } as TrackOutcome));
    if (o.fields?.length) res.changed++;
    if (o.statusChanged) res.closed++;
    if (o.dealFlagged) res.flagged++;
  }
  // régi, kapcsolatlan szálak, amikre érdeklődve válaszoltunk – a régebbiektől az újabbak felé (az azonos témájúak egy projektbe kerülnek)
  const unlinked = await q<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN mail_messages m ON m.id = t.last_message_id
    WHERE t.project_id IS NULL AND m.direction = 'out' AND t.category = 'normal' AND t.last_message_at > now() - make_interval(days => $1)
    ORDER BY t.last_message_at`, [days]);
  for (const u of unlinked) {
    if (await q1(`SELECT 1 FROM mail_threads WHERE id = $1 AND project_id IS NOT NULL`, [u.id])) continue;   // közben egy korábbi témával kapcsolódott
    const o = await trackThread(u.id, { quiet: true, allowCreate: true, force: true }).catch(() => ({ tracked: false } as TrackOutcome));
    if (o.created) res.created++;
  }
  await q(`UPDATE app_settings SET value = $1, updated_at = now() WHERE key = 'tracking.backfill_v1'`, [JSON.stringify(res)]);
  const parts = [res.changed ? `${res.changed} projekt adatai frissültek` : '', res.closed ? `${res.closed} lezárva/elvetve` : '', res.flagged ? `${res.flagged} romló deal` : '',
    res.created ? `${res.created} új lehetőség került az Asztalra (piacelemzéssel)` : ''].filter(Boolean);
  if (parts.length) await notifyAll('Projektkövetés a régi levelekre', parts.join(', ') + '. Részletek a projektek idővonalán.', res.created ? '/asztalon' : '/projektek');
  return res;
}

/** „Kezeltük” – a romló deal jelzésének törlése kézzel. */
export async function clearDealFlag(projectId: string, userId: string) {
  await tx(async (c) => {
    const r = await c.query(`UPDATE projects SET deal_health = 'rendben', deal_issue = '', deal_quote = '', deal_label = '', deal_checked_at = NULL, updated_at = now() WHERE id = $1 AND deal_health = 'romlik'`, [projectId]);
    if (r.rowCount) await addEvent(c, { projectId, userId, kind: 'allapot', text: 'Romló deal jelzése lezárva (kezeltük).' });
  });
}
