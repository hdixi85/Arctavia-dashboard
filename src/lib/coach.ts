import { z } from 'zod';
import { audit } from './audit';
import { guardInventedFigures } from './ai/guard';
import { contextFor } from './briefing';
import { forChat, lastMessages } from './chat-review';
import { q, q1, tx, type Tx } from './db';
import { draftTags } from './draft-tags';
import { ConflictError } from './errors';
import { CLEAR_PENDING, defaultRecipients, type MessageRow } from './inbox';
import { isAdmin, type Who as PWho } from './permissions';
import { incompleteParts } from './placeholders';
import { getSendConfig } from './settings';
import { restartCounting } from './autonomy-reset';
import { ConflictRef, insertConflict, staleConflictsFor, verifyConflictRefs, type StoredConflictRef } from './rule-conflicts';

/**
 * 5.2 – beszélgetéses iteráció és utasítások megjegyzése.
 *  - Kártyánként „Mit változtassak?” (többkörös), és egy közös utasítássor több kártyára.
 *  - Külső AI módban a kérést a chat (Claude) dolgozza fel (`/api/ingest/coach`): új tervezet-verzió + rövid magyar válasz
 *    + ha a kérés „mindig / mostantól” jellegű, menthető szabályjavaslat.
 *  - Az app ellenőriz: teljes szöveg (V1.8), kitalált szám nincs, a tervezetet közben nem módosították, a címzett nem változhat.
 *  - Semmi nem küld levelet: a kiküldés továbbra is külön jóváhagyás.
 * Szabályok: közös (Arctavia, csak admin aktiválja) és személyes (a saját kéréseidre). Elsőbbség: hard policy > közös szabály > a levélre
 * jogosult ember utasítása > személyes stílus > modelljavaslat.
 */
export const QUICK_ASKS = ['Rövidebben', 'Barátságosabban', 'Kérj store linket', 'Ne ajánlj még semmit'];
const MAX_OPEN_PER_USER = 30;
type Who = PWho & { id: string };

const textOk = (s: string, max = 1500) => {
  const t = s.trim();
  if (t.length < 2) throw new ConflictError('BAD_TEXT', 'Írd le, mit változtassak.');
  if (t.length > max) throw new ConflictError('BAD_TEXT', `Túl hosszú (legfeljebb ${max} karakter).`);
  return t;
};
async function openLimit(userId: string) {
  const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM coach_requests WHERE user_id = $1 AND status = 'var'`, [userId]))!.n;
  if (n >= MAX_OPEN_PER_USER) throw new ConflictError('TOO_MANY', `Már ${n} kérésed vár feldolgozásra – előbb ezek készüljenek el.`);
}

/** „Mit változtassak?” egy kártyán. A kéréskor látott tervezet-verzióra vonatkozik. */
/** max: az app által összeállított kérés (tesztelés utáni levél) hosszabb lehet, mint a kézzel írt. */
export async function requestCoach(threadId: string, text: string, user: Who, opts: { max?: number } = {}): Promise<string> {
  const t = textOk(text, opts.max);
  const th = await q1<{ id: string; hidden_at: string | null; internal: boolean }>(`SELECT id, hidden_at, internal FROM mail_threads WHERE id = $1`, [threadId]);
  if (!th || th.hidden_at) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levélszál.');
  if (th.internal) throw new ConflictError('INTERNAL', 'Belső levelezéshez nem készül választerv.');
  await openLimit(user.id);
  const d = await q1<{ id: string; version: number }>(`SELECT id, version FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
  const r = await q1<{ id: string }>(`INSERT INTO coach_requests (thread_id, draft_id, draft_version, user_id, text) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [threadId, d?.id ?? null, d?.version ?? null, user.id, t]);
  await audit({ userId: user.id, action: 'coach_requested', entityType: 'thread', entityId: threadId, details: { requestId: r!.id, draftVersion: d?.version ?? null } });
  return r!.id;
}

/** Közös utasítássor: több kártyára (a kijelöltekre, vagy ha nincs kijelölés, a chat választja ki a nyitottak közül). */
export async function requestCommand(text: string, user: Who, targets: string[] = []): Promise<string> {
  const t = textOk(text);
  await openLimit(user.id);
  const ok = targets.length ? (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE id = ANY($1::uuid[]) AND hidden_at IS NULL AND NOT internal`, [targets])).map((x) => x.id) : [];
  if (targets.length && ok.length !== new Set(targets).size) throw new ConflictError('NOT_FOUND', 'A kijelölt levelek közül valamelyik már nem elérhető – frissítsd az oldalt.');
  const r = await q1<{ id: string }>(`INSERT INTO coach_requests (thread_id, targets, user_id, text) VALUES (NULL, $1, $2, $3) RETURNING id`, [ok, user.id, t]);
  await audit({ userId: user.id, action: 'coach_command', entityType: 'coach', entityId: r!.id, details: { targets: ok.length } });
  return r!.id;
}

/** Saját, még feldolgozatlan kérés visszavonása. */
export async function cancelCoach(id: string, user: Who) {
  const r = await q(`UPDATE coach_requests SET status = 'visszavonva', answered_at = now() WHERE id = $1 AND user_id = $2 AND status = 'var' RETURNING id`, [id, user.id]);
  if (!r.length) throw new ConflictError('ALREADY', 'Ez a kérés már nem vonható vissza (elkészült, vagy nem a tiéd).');
  await audit({ userId: user.id, action: 'coach_cancelled', entityType: 'coach', entityId: id });
}

export type CoachItem = { id: string; thread_id: string | null; user_name: string; text: string; status: string; answer: string; result: { threadId: string; ok: boolean; version?: number; reason?: string }[];
  created_at: string; answered_at: string | null; draft_version: number | null; mine: boolean };
export type RuleSuggestion = { id: string; text: string; scope: string; exceptions: string; kind: string; status: string; proposed_by: string; source_request_id: string | null };

/** A kártya beszélgetése: a saját kérései + a közös utasítások, amelyek ezt a levelet érintették (vagy kijelölték). */
export async function coachForThread(threadId: string, userId: string): Promise<{ items: CoachItem[]; suggestions: RuleSuggestion[] }> {
  const items = await q<CoachItem>(`SELECT r.id, r.thread_id, u.name AS user_name, r.text, r.status, r.answer, r.result, r.created_at, r.answered_at, r.draft_version, (r.user_id = $2) AS mine
      FROM coach_requests r JOIN users u ON u.id = r.user_id
     WHERE r.thread_id = $1 OR (r.thread_id IS NULL AND ($1 = ANY(r.targets) OR r.result @> jsonb_build_array(jsonb_build_object('threadId', $1::text))))
     ORDER BY r.created_at LIMIT 60`, [threadId, userId]);
  const suggestions = items.length ? await q<RuleSuggestion>(`SELECT id, text, scope, exceptions, kind, status, proposed_by, source_request_id FROM reply_rules
     WHERE source_request_id = ANY($1::uuid[]) AND status = 'javaslat' ORDER BY created_at`, [items.map((i) => i.id)]) : [];
  return { items, suggestions };
}

/** A legutóbbi közös utasítások (a Levelek oldal tetejére). */
export async function recentCommands(userId: string, limit = 5): Promise<CoachItem[]> {
  return q<CoachItem>(`SELECT r.id, r.thread_id, u.name AS user_name, r.text, r.status, r.answer, r.result, r.created_at, r.answered_at, r.draft_version, (r.user_id = $1) AS mine
      FROM coach_requests r JOIN users u ON u.id = r.user_id WHERE r.thread_id IS NULL ORDER BY r.created_at DESC LIMIT $2`, [userId, limit]);
}

/** A tervezet verziói (visszanézhető: ki/mi írta, mikor, mi volt a szöveg). */
export async function draftHistory(draftId: string) {
  return q<{ version: number; body: string; source: string; summary: string; editor: string | null; created_at: string; coach_request_id: string | null }>(
    `SELECT v.version, v.body, v.source, v.summary, u.name AS editor, v.created_at, v.coach_request_id FROM draft_versions v LEFT JOIN users u ON u.id = v.edited_by
      WHERE v.draft_id = $1 ORDER BY v.version DESC LIMIT 30`, [draftId]);
}

// ---------------------------------------------------------------------------------------------
// A chat (Claude) oldala – betöltési kulccsal
// ---------------------------------------------------------------------------------------------
const OPEN_THREADS = `t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal' AND t.state = 'valaszra_var'`;

/** A feldolgozásra váró kérések a döntéshez szükséges adatokkal (levelek kulcs kitakarva, a jelenlegi tervezet, az előzmények, a szabályok). */
export async function openCoachForChat(limit = 10) {
  const reqs = await q<{ id: string; thread_id: string | null; targets: string[]; text: string; created_at: string; user_id: string; user_name: string; role: string }>(
    `SELECT r.id, r.thread_id, r.targets, r.text, r.created_at, r.user_id, u.name AS user_name, u.role FROM coach_requests r JOIN users u ON u.id = r.user_id
      WHERE r.status = 'var' ORDER BY r.created_at LIMIT $1`, [limit]);
  const out = [];
  for (const r of reqs) {
    const personal = await q<{ text: string; scope: string; exceptions: string }>(`SELECT text, scope, exceptions FROM reply_rules WHERE kind = 'szemelyes' AND status = 'aktiv' AND owner_id = $1 ORDER BY created_at`, [r.user_id]);
    const base = { requestId: r.id, kind: r.thread_id ? 'kartya' : 'kozos', instruction: r.text, requestedBy: { name: r.user_name, role: r.role }, requestedAt: r.created_at, personalRules: personal };
    if (r.thread_id) {
      const th = await threadForChat(r.thread_id, 8, 3000);
      const history = await q<{ text: string; answer: string; at: string }>(`SELECT text, answer, created_at AS at FROM coach_requests WHERE thread_id = $1 AND status = 'kesz' AND id <> $2 ORDER BY created_at DESC LIMIT 5`, [r.thread_id, r.id]);
      out.push({ ...base, thread: th, earlierInstructions: history.reverse() });
    } else {
      const ids = r.targets.length ? r.targets
        : (await q<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE ${OPEN_THREADS} ORDER BY t.last_message_at DESC LIMIT 25`)).map((x) => x.id);
      const threads = [];
      for (const id of ids) { const th = await threadForChat(id, 2, 1500); if (th) threads.push(th); }
      out.push({ ...base, selected: r.targets.length > 0, threads });
    }
  }
  return out;
}

async function threadForChat(threadId: string, n: number, len: number) {
  const t = await q1<{ id: string; provider_thread_id: string; subject: string; last_inbound: string | null; game: string | null }>(
    `SELECT t.id, t.provider_thread_id, t.subject, (SELECT m.provider_message_id FROM mail_messages m WHERE m.id = t.last_inbound_id) AS last_inbound, g.name AS game
       FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id WHERE t.id = $1`, [threadId]);
  if (!t) return null;
  const d = await q1<{ version: number; summary: string; body: string; lang: string; to_addrs: string[] }>(`SELECT version, summary, body, lang, to_addrs FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
  const msgs = await lastMessages([threadId], n);
  return { threadId: t.id, providerThreadId: t.provider_thread_id, subject: t.subject, game: t.game, lastInboundMessageId: t.last_inbound,
    draft: d ? { version: d.version, summary: d.summary, body: d.body, lang: d.lang, to: d.to_addrs } : null, messages: msgs.map((m) => forChat(m, len)) };
}

export const CoachIngest = z.object({
  items: z.array(z.object({
    requestId: z.string().uuid(),
    answer: z.string().trim().min(2).max(800),
    drafts: z.array(z.object({
      threadId: z.string().uuid(),
      expectVersion: z.number().int().positive().nullable(),
      lastInboundMessageId: z.string().max(64).nullable().optional(),
      summary: z.string().trim().min(3).max(300),
      body: z.string().min(1).max(20000),
      lang: z.enum(['en', 'hu']).default('en'),
    })).max(25).default([]),
    rule: z.object({ text: z.string().trim().min(5).max(500), scope: z.string().trim().max(200).default(''), exceptions: z.string().trim().max(300).default(''),
      /** ütközés egy meglévő aktív közös szabállyal (V1.8 P12 „conflict”) – szó szerinti idézettel mindkettőből; az app ellenőrzi */
      conflictsWith: z.array(ConflictRef).max(5).optional() }).nullable().optional(),
  })).min(1).max(20),
});
type DraftIn = z.infer<typeof CoachIngest>['items'][number]['drafts'][number];

/** A chat eredményeinek ellenőrzött betöltése. Kérésenként: új tervezet-verzió(k), rövid válasz, opcionális szabályjavaslat. */
export async function ingestCoach(input: z.infer<typeof CoachIngest>, keyId: string) {
  const results: { requestId: string; ok: boolean; reason?: string; drafts?: { threadId: string; ok: boolean; version?: number; reason?: string }[] }[] = [];
  for (const it of input.items) {
    const r = await q1<{ id: string; thread_id: string | null; targets: string[]; status: string; user_id: string; role: string }>(
      `SELECT r.id, r.thread_id, r.targets, r.status, r.user_id, u.role FROM coach_requests r JOIN users u ON u.id = r.user_id WHERE r.id = $1`, [it.requestId]);
    if (!r) { results.push({ requestId: it.requestId, ok: false, reason: 'Nincs ilyen kérés.' }); continue; }
    if (r.status !== 'var') { results.push({ requestId: it.requestId, ok: false, reason: 'Ez a kérés már lezárult (elkészült vagy visszavonták).' }); continue; }
    if (r.thread_id && it.drafts.length > 1) { results.push({ requestId: it.requestId, ok: false, reason: 'Kártyás kérésre egy tervezet jöhet.' }); continue; }
    const drafts: { threadId: string; ok: boolean; version?: number; reason?: string }[] = [];
    for (const d of it.drafts) drafts.push({ threadId: d.threadId, ...(await applyCoachDraft(r, d)) });
    const anyOk = drafts.some((d) => d.ok);
    const status = !it.drafts.length || anyOk ? 'kesz' : 'hiba';
    const conflicts = it.rule ? await verifyConflictRefs(it.rule.text, it.rule.conflictsWith) : [];
    await tx(async (c) => {
      await c.query(`UPDATE coach_requests SET status = $2, answer = $3, result = $4, answered_at = now() WHERE id = $1 AND status = 'var'`, [r.id, status, it.answer, JSON.stringify(drafts)]);
      if (it.rule) {
        const ins = await c.query<{ id: string }>(`INSERT INTO reply_rules (text, scope, exceptions, kind, owner_id, status, proposed_by, source_request_id, conflicts) VALUES ($1,$2,$3,$4,$5,'javaslat','ai',$6,$7) RETURNING id`,
          [it.rule.text, it.rule.scope, it.rule.exceptions, r.role === 'admin' ? 'vallalati' : 'szemelyes', r.user_id, r.id, JSON.stringify(conflicts)]);
        await ruleVersion(c, ins.rows[0].id, null);
      }
    });
    // tesztelés utáni levél (Dani 2026-12-28): szólunk annak, aki döntött
    if (r.thread_id) await (await import('./qa-decision')).tellLetterReady(r.id, anyOk).catch(() => undefined);
    results.push({ requestId: r.id, ok: status === 'kesz', drafts, ...(status === 'hiba' ? { reason: 'Egyik tervezet sem ment át az ellenőrzésen.' } : {}) });
  }
  await audit({ action: 'ingest_coach', entityType: 'ingest_key', entityId: keyId, details: { requests: results.length, ok: results.filter((x) => x.ok).length } });
  return { results };
}

/** Egy tervezet: a kéréshez tartozik-e, közben jött-e új levél, teljes-e, nincs-e benne kitalált szám, a verzió stimmel-e. */
async function applyCoachDraft(r: { id: string; thread_id: string | null; targets: string[] }, d: DraftIn): Promise<{ ok: boolean; version?: number; reason?: string }> {
  if (r.thread_id ? d.threadId !== r.thread_id : r.targets.length ? !r.targets.includes(d.threadId) : false)
    return { ok: false, reason: 'Ez a levél nem tartozik a kéréshez.' };
  const th = await q1<{ ok: boolean; last_inbound: string | null }>(`SELECT (${OPEN_THREADS}) AS ok, (SELECT m.provider_message_id FROM mail_messages m WHERE m.id = t.last_inbound_id) AS last_inbound
      FROM mail_threads t WHERE t.id = $1`, [d.threadId]);
  if (!th) return { ok: false, reason: 'Nincs ilyen levélszál.' };
  if (!th.ok) return { ok: false, reason: 'A levél már nem vár válaszra (megválaszolták, lezárták vagy elrejtették).' };
  if (d.lastInboundMessageId && th.last_inbound && d.lastInboundMessageId !== th.last_inbound) return { ok: false, reason: 'Közben új levél jött – kérd le újra.' };
  const ctx = await contextFor(d.threadId);
  if (!ctx) return { ok: false, reason: 'A szál nem olvasható.' };
  const guarded = guardInventedFigures(d.body, ctx.sources, d.lang).body;
  const inc = incompleteParts(guarded);
  if (inc.length) return { ok: false, reason: `A tervezet nem teljes, vagy olyan szám van benne, ami a levelekben nem szerepel (${inc.slice(0, 3).join(', ')}).` };
  const cfg = await getSendConfig();
  return tx(async (c) => {
    const cur = (await c.query<{ id: string; version: number; to_addrs: string[]; cc_addrs: string[]; reply_all: boolean }>(
      `SELECT id, version, to_addrs, cc_addrs, reply_all FROM drafts WHERE thread_id = $1 AND status = 'aktiv' FOR UPDATE`, [d.threadId])).rows[0];
    if (cur) {
      const pending = (await c.query(`SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = $1 AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt')`, [cur.id])).rowCount;
      if (pending) return { ok: false, reason: 'A levél küldése folyamatban – most nem módosítható.' };
      if (d.expectVersion !== cur.version) return { ok: false, reason: `A tervezetet közben módosították (most ${cur.version}. verzió) – kérd le újra.` };
      const v = cur.version + 1;
      // a címzett nem változik (a chat nem adhat hozzá címzettet); kézi szerkesztésként védett, a következő összefoglaló nem írja felül
      await c.query(`UPDATE drafts SET body = $2, lang = $3, summary = $4, version = $5, tags = $6, edited = true, ai_fallback = false, updated_at = now(),
          -- a Claude a legutolsó bejövő levelet is látta: a tervezet mostantól arra válaszol (2026-12-28)
          reply_to_message_id = CASE WHEN source = 'utankovetes' THEN reply_to_message_id ELSE coalesce((SELECT last_inbound_id FROM mail_threads WHERE id = drafts.thread_id), reply_to_message_id) END WHERE id = $1`,
        [cur.id, guarded, d.lang, d.summary, v, draftTags(guarded)]);
      await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all, source, coach_request_id, summary) VALUES ($1,$2,$3,$4,$5,$6,'coach',$7,$8)`,
        [cur.id, v, guarded, cur.to_addrs, cur.cc_addrs, cur.reply_all, r.id, d.summary]);
      return { ok: true, version: v };
    }
    if (d.expectVersion !== null) return { ok: false, reason: 'Ennek a levélnek már nincs aktív tervezete – kérd le újra.' };
    const t = (await c.query<{ subject: string }>(`SELECT subject FROM mail_threads WHERE id = $1`, [d.threadId])).rows[0];
    const lastIn = (await c.query<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC LIMIT 1`, [d.threadId])).rows[0];
    if (!lastIn) return { ok: false, reason: 'Nincs bejövő levél, amire válaszolni lehetne.' };
    const rc = defaultRecipients(lastIn, false, cfg.fromAddress);
    const ins = await c.query<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, source, tags, edited)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,'ai',$9,true) RETURNING id`, [d.threadId, lastIn.id, d.lang, d.summary, /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`, guarded, rc.to, rc.cc, draftTags(guarded)]);
    await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all, source, coach_request_id, summary) VALUES ($1,1,$2,$3,$4,false,'coach',$5,$6)`,
      [ins.rows[0].id, guarded, rc.to, rc.cc, r.id, d.summary]);
    await c.query(`UPDATE mail_threads SET ${CLEAR_PENDING} WHERE id = $1`, [d.threadId]);
    return { ok: true, version: 1 };
  });
}

// ---------------------------------------------------------------------------------------------
// Válaszszabályok (verziózott)
// ---------------------------------------------------------------------------------------------
export type Rule = { id: string; text: string; scope: string; exceptions: string; kind: 'vallalati' | 'szemelyes'; owner_id: string | null; owner_name: string | null; status: string; version: number;
  proposed_by: string; approved_by_name: string | null; approved_at: string | null; created_at: string; updated_at: string;
  /** a javításokból jött javaslat forrása (rule-suggest.ts) és a jelzett ütközés */
  evidence: { kind: string; id: string; quote: string; threadId: string | null; subject: string }[]; conflicts: StoredConflictRef[] };

export async function ruleVersion(c: Tx, ruleId: string, userId: string | null) {
  await c.query(`INSERT INTO reply_rule_versions (rule_id, version, text, scope, exceptions, status, changed_by) SELECT id, version, text, scope, exceptions, status, $2 FROM reply_rules WHERE id = $1`, [ruleId, userId]);
}

/** Közös szabályok (mindenki látja) + a saját személyes szabályaid. */
export async function listRules(userId: string): Promise<Rule[]> {
  return q<Rule>(`SELECT r.*, o.name AS owner_name, a.name AS approved_by_name FROM reply_rules r LEFT JOIN users o ON o.id = r.owner_id LEFT JOIN users a ON a.id = r.approved_by
     WHERE r.status <> 'elvetve' AND (r.kind = 'vallalati' OR r.owner_id = $1) ORDER BY (r.status = 'aktiv') DESC, r.kind, r.updated_at DESC`, [userId]);
}

/** Verziótörténet: közös szabálynál bárki, személyesnél csak a gazdája láthatja. */
export async function ruleVersions(id: string, userId: string) {
  const ok = await q<{ id: string }>(`SELECT id FROM reply_rules WHERE id = $1 AND (kind = 'vallalati' OR owner_id = $2)`, [id, userId]);
  if (!ok.length) return null;
  return q<{ version: number; text: string; scope: string; exceptions: string; status: string; changed_by_name: string | null; changed_at: string }>(
    `SELECT v.version, v.text, v.scope, v.exceptions, v.status, u.name AS changed_by_name, v.changed_at FROM reply_rule_versions v LEFT JOIN users u ON u.id = v.changed_by WHERE v.rule_id = $1 ORDER BY v.version DESC`, [id]);
}

async function lockRule(c: Tx, id: string) {
  const r = (await c.query<{ id: string; kind: string; owner_id: string | null; status: string; version: number; proposed_by: string; scope: string }>(`SELECT id, kind, owner_id, status, version, proposed_by, scope FROM reply_rules WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!r) throw new ConflictError('NOT_FOUND', 'Nincs ilyen szabály.');
  return r;
}
const mayEdit = (r: { kind: string; owner_id: string | null }, u: Who) => r.kind === 'vallalati' ? isAdmin(u) : r.owner_id === u.id;

/** A chat szabályjavaslata: közösnek (admin aktiválja; Csapattag csak javasolhatja), sajátnak, vagy elvetés. */
export async function decideSuggestion(id: string, action: 'kozos' | 'sajat' | 'elvet', u: Who) {
  await tx(async (c) => {
    const r = await lockRule(c, id);
    if (r.status !== 'javaslat') throw new ConflictError('ALREADY', 'Erről a javaslatról már döntöttek.');
    if (r.kind === 'szemelyes' && r.owner_id !== u.id) throw new ConflictError('FORBIDDEN', 'Ez más személyes javaslata.');
    if (r.proposed_by === 'ai' && r.owner_id !== u.id && !isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Erről a javaslatról az dönt, aki a változtatást kérte (vagy admin).');
    if (r.kind === 'vallalati' && r.proposed_by === 'ember' && !isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Közös szabályt csak admin aktiválhat.');
    if (action === 'elvet') await c.query(`UPDATE reply_rules SET status = 'elvetve', version = version + 1, updated_at = now() WHERE id = $1`, [id]);
    else if (action === 'sajat') await c.query(`UPDATE reply_rules SET kind = 'szemelyes', owner_id = $2, status = 'aktiv', version = version + 1, approved_by = $2, approved_at = now(), updated_at = now() WHERE id = $1`, [id, u.id]);
    else if (isAdmin(u)) {
      await c.query(`UPDATE reply_rules SET kind = 'vallalati', status = 'aktiv', version = version + 1, approved_by = $2, approved_at = now(), updated_at = now() WHERE id = $1`, [id, u.id]);
      await restartCounting('Új közös szabály', c, [r.scope]);
      await openSuggestedConflicts(c, id, r.version + 1);
    }
    else await c.query(`UPDATE reply_rules SET kind = 'vallalati', owner_id = $2, proposed_by = 'ember', version = version + 1, updated_at = now() WHERE id = $1`, [id, u.id]);   // az adminhoz kerül jóváhagyásra
    await ruleVersion(c, id, u.id);
    await audit({ userId: u.id, action: 'reply_rule_suggestion', entityType: 'reply_rule', entityId: id, details: { action } }, c);
  });
}

/** Új szabály kézzel. Admin: közös (rögtön aktív) vagy saját. Csapattag: saját, vagy közös javaslat (az admin aktiválja). */
export async function createRule(u: Who, p: { text: string; scope?: string; exceptions?: string; kind: 'vallalati' | 'szemelyes' }): Promise<string> {
  const text = p.text.trim();
  if (text.length < 5 || text.length > 500) throw new ConflictError('BAD_TEXT', 'A szabály 5–500 karakter legyen.');
  const status = p.kind === 'szemelyes' || isAdmin(u) ? 'aktiv' : 'javaslat';
  return tx(async (c) => {
    const r = await c.query<{ id: string }>(`INSERT INTO reply_rules (text, scope, exceptions, kind, owner_id, status, proposed_by, approved_by, approved_at) VALUES ($1,$2,$3,$4,$5,$6,'ember',$7,$8) RETURNING id`,
      [text, (p.scope ?? '').trim().slice(0, 200), (p.exceptions ?? '').trim().slice(0, 300), p.kind, u.id, status, status === 'aktiv' ? u.id : null, status === 'aktiv' ? new Date() : null]);
    await ruleVersion(c, r.rows[0].id, u.id);
    if (p.kind === 'vallalati' && status === 'aktiv') await restartCounting('Új közös szabály', c, [p.scope ?? '']);
    await audit({ userId: u.id, action: 'reply_rule_created', entityType: 'reply_rule', entityId: r.rows[0].id, details: { kind: p.kind, status } }, c);
    return r.rows[0].id;
  });
}

/** Szerkesztés (új verzió). Közös szabály: csak admin; személyes: csak a tulajdonos. */
export async function updateRule(id: string, u: Who, p: { text: string; scope: string; exceptions: string; expectVersion: number }) {
  const text = p.text.trim();
  if (text.length < 5 || text.length > 500) throw new ConflictError('BAD_TEXT', 'A szabály 5–500 karakter legyen.');
  await tx(async (c) => {
    const r = await lockRule(c, id);
    if (!mayEdit(r, u)) throw new ConflictError('FORBIDDEN', r.kind === 'vallalati' ? 'Közös szabályt csak admin módosíthat.' : 'Ez más személyes szabálya.');
    if (r.version !== p.expectVersion) throw new ConflictError('VERSION_CONFLICT', 'A szabályt közben módosították – frissítsd az oldalt.');
    await c.query(`UPDATE reply_rules SET text = $2, scope = $3, exceptions = $4, version = version + 1, updated_at = now() WHERE id = $1`, [id, text, p.scope.trim().slice(0, 200), p.exceptions.trim().slice(0, 300)]);
    await staleConflictsFor(c, id);
    if (r.kind === 'vallalati' && r.status === 'aktiv') await restartCounting('Közös szabály módosult', c, [r.scope, p.scope]);
    await ruleVersion(c, id, u.id);
    await audit({ userId: u.id, action: 'reply_rule_updated', entityType: 'reply_rule', entityId: id, details: { version: r.version + 1 } }, c);
  });
}

/** A javaslatnál jelzett (és akkor ellenőrzött) ütközés bekapcsoláskor nyitott ütközés lesz – megállítja az érintett témák önálló küldését,
 *  amíg az admin nem dönt. Ha a másik szabály azóta változott, az idézet-ellenőrzés kiszűri (azt a rendszeres ellenőrzés nézi újra). */
async function openSuggestedConflicts(c: Tx, id: string, version: number) {
  const refs = (await c.query<{ conflicts: StoredConflictRef[] }>(`SELECT conflicts FROM reply_rules WHERE id = $1`, [id])).rows[0]?.conflicts ?? [];
  for (const x of refs) await insertConflict(c, { id, version, quote: x.newQuote }, { id: x.ruleId, version: x.version, quote: x.quote }, x.explanation, 'javaslat');
}

/** Be- / kikapcsolás. Közös szabály bekapcsolása (a Csapattag javaslatáé is): csak admin. */
export async function setRuleStatus(id: string, u: Who, status: 'aktiv' | 'inaktiv') {
  await tx((c) => setRuleStatusIn(c, id, u, status));
}

async function setRuleStatusIn(c: Tx, id: string, u: Who, status: 'aktiv' | 'inaktiv') {
  const r = await lockRule(c, id);
  if (!mayEdit(r, u)) throw new ConflictError('FORBIDDEN', r.kind === 'vallalati' ? 'Közös szabályt csak admin kapcsolhat.' : 'Ez más személyes szabálya.');
  if (r.status === 'elvetve') throw new ConflictError('ALREADY', 'Elvetett szabály nem kapcsolható be.');
  await c.query(`UPDATE reply_rules SET status = $2, version = version + 1, updated_at = now(), approved_by = CASE WHEN $2 = 'aktiv' THEN $3::uuid ELSE approved_by END,
      approved_at = CASE WHEN $2 = 'aktiv' THEN now() ELSE approved_at END WHERE id = $1`, [id, status, u.id]);
  if (r.kind === 'vallalati' && r.status !== status) await restartCounting(status === 'aktiv' ? 'Közös szabály bekapcsolva' : 'Közös szabály kikapcsolva', c, [r.scope]);
  await staleConflictsFor(c, id);
  if (r.kind === 'vallalati' && status === 'aktiv') await openSuggestedConflicts(c, id, r.version + 1);
  await ruleVersion(c, id, u.id);
  await audit({ userId: u.id, action: 'reply_rule_status', entityType: 'reply_rule', entityId: id, details: { status } }, c);
}

/**
 * Ütköző szabályok döntése (csak admin; Dani 2026-12-19): az egyik kikapcsolása, vagy „nem ütközik”. Az átírás a szokásos szerkesztés –
 * akkor a jelzés magától lezárul, és a következő ellenőrzés újranézi.
 */
export async function decideConflict(id: string, action: 'a_ki' | 'b_ki' | 'nem_utkozes', u: Who) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Ütköző szabályokról csak admin dönt.');
  await tx(async (c) => {
    const k = (await c.query<{ status: string; rule_a: string; rule_b: string; version_a: number; version_b: number }>(
      `SELECT status, rule_a, rule_b, version_a, version_b FROM rule_conflicts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!k) throw new ConflictError('NOT_FOUND', 'Nincs ilyen ütközés.');
    if (k.status !== 'nyitott') throw new ConflictError('ALREADY', 'Erről az ütközésről már döntöttek, vagy valamelyik szabály közben megváltozott.');
    const cur = (await c.query<{ id: string; version: number; status: string }>(`SELECT id, version, status FROM reply_rules WHERE id = ANY($1) FOR UPDATE`, [[k.rule_a, k.rule_b]])).rows;
    const fresh = [[k.rule_a, k.version_a], [k.rule_b, k.version_b]].every(([rid, v]) => cur.some((x) => x.id === rid && x.version === v && x.status === 'aktiv'));
    if (!fresh) throw new ConflictError('STALE', 'Valamelyik szabály közben megváltozott – frissítsd az oldalt.');
    await c.query(`UPDATE rule_conflicts SET status = $2, decision = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [id, action === 'nem_utkozes' ? 'nem_utkozes' : 'megoldva', action, u.id]);
    if (action !== 'nem_utkozes') await setRuleStatusIn(c, action === 'a_ki' ? k.rule_a : k.rule_b, u, 'inaktiv');
    await audit({ userId: u.id, action: 'rule_conflict_decided', entityType: 'rule_conflict', entityId: id, details: { action } }, c);
  });
}

/** Korábbi verzió visszaállítása (új verzióként). */
export async function restoreRuleVersion(id: string, version: number, u: Who) {
  await tx(async (c) => {
    const r = await lockRule(c, id);
    if (!mayEdit(r, u)) throw new ConflictError('FORBIDDEN', 'Ehhez a szabályhoz nincs jogod.');
    const v = (await c.query<{ text: string; scope: string; exceptions: string }>(`SELECT text, scope, exceptions FROM reply_rule_versions WHERE rule_id = $1 AND version = $2`, [id, version])).rows[0];
    if (!v) throw new ConflictError('NOT_FOUND', 'Nincs ilyen verzió.');
    await c.query(`UPDATE reply_rules SET text = $2, scope = $3, exceptions = $4, version = version + 1, updated_at = now() WHERE id = $1`, [id, v.text, v.scope, v.exceptions]);
    await staleConflictsFor(c, id);
    if (r.kind === 'vallalati' && r.status === 'aktiv') await restartCounting('Közös szabály visszaállítva', c, [r.scope, v.scope]);
    await ruleVersion(c, id, u.id);
    await audit({ userId: u.id, action: 'reply_rule_restored', entityType: 'reply_rule', entityId: id, details: { from: version } }, c);
  });
}

/** Aktív közös szabályok – a chat minden választervnél megkapja. */
export async function activeCompanyRules() {
  return q<{ id: string; text: string; scope: string; exceptions: string; version: number }>(`SELECT id, text, scope, exceptions, version FROM reply_rules WHERE kind = 'vallalati' AND status = 'aktiv' ORDER BY approved_at`);
}

/** Admin teendő: Csapattag által közösnek javasolt szabályok száma. */
export async function pendingCompanyProposals(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM reply_rules WHERE kind = 'vallalati' AND status = 'javaslat' AND proposed_by = 'ember'`))!.n;
}
