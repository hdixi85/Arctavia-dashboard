import { z } from 'zod';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { maskKeys } from './keys';
import { incompleteParts } from './placeholders';
import { addEvent } from './projects';

/**
 * A chat (Claude) két ellenőrző feladata a reggeli futásban (külső AI mód):
 *  1. 🧵 „Eddig” – rövid összefoglaló a hosszú (RECAP_MIN_MESSAGES+ levelű) válaszra váró levelezésekről;
 *  2. a romló-deal („negatív fejlemény”) jelzések átnézése: valós → 1–3 szavas címke; téves → a jelzés visszavonása.
 * Az app mindent ellenőriz: elavult összefoglalót, kitöltendő részt és a levelekben nem szereplő számot nem fogad el.
 */
export const RECAP_MIN_MESSAGES = 4;

const digits = (s: string) => s.replace(/\D/g, '').replace(/^0+/, '');
/** A szövegben lévő számok közül azok, amelyek a forrásokban (levelek, tárgy) nem szerepelnek – kitalált szám nem lehet benne. */
export function unknownFigures(text: string, sources: string[]): string[] {
  const known = new Set<string>();
  for (const src of sources) for (const m of src.matchAll(/\d[\d\s.,]*/g)) {
    const d = digits(m[0]); if (d) known.add(d);
    for (const part of m[0].split(/[\s.,]+/)) { const p = digits(part); if (p) known.add(p); }   // „12 000” és „12” is ismert
  }
  const out: string[] = [];
  for (const m of text.matchAll(/\d(?:[\d.,]*\d)?(?:\s\d{3}(?!\d))*/g)) { const d = digits(m[0]); if (d && !known.has(d)) out.push(m[0].trim()); }
  return [...new Set(out)];
}

export type Msg = { thread_id: string; provider_message_id: string; direction: 'in' | 'out'; from_addr: string; from_name: string; sent_at: string; body_text: string };
export const lastMessages = (ids: string[], n: number) => ids.length ? q<Msg>(
  `SELECT * FROM (SELECT m.thread_id, m.provider_message_id, m.direction, m.from_addr, m.from_name, m.sent_at, m.body_text,
          row_number() OVER (PARTITION BY m.thread_id ORDER BY m.sent_at DESC, m.created_at DESC) AS rn
     FROM mail_messages m WHERE m.thread_id = ANY($1)) x WHERE rn <= $2 ORDER BY sent_at, rn DESC`, [ids, n]) : Promise.resolve([] as Msg[]);
export const forChat = (m: Msg, len: number) => ({ providerMessageId: m.provider_message_id, direction: m.direction, from: m.from_addr, fromName: m.from_name, sentAt: m.sent_at, body: maskKeys(m.body_text).slice(0, len) });

/** Hosszú levelezések, amelyekhez nincs (vagy elavult) az „Eddig” összefoglaló. */
export async function pendingRecaps(limit = 15) {
  const ts = await q<{ id: string; provider_thread_id: string; subject: string; last_pmid: string; n: number }>(
    `SELECT t.id, t.provider_thread_id, t.subject, lm.provider_message_id AS last_pmid, c.n
       FROM mail_threads t JOIN mail_messages lm ON lm.id = t.last_message_id
       CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM mail_messages m WHERE m.thread_id = t.id) c
      WHERE t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal' AND t.state = 'valaszra_var' AND c.n >= $1
        AND (t.recap IS NULL OR t.recap->>'messageId' IS DISTINCT FROM t.last_message_id::text)
      ORDER BY t.last_message_at DESC LIMIT $2`, [RECAP_MIN_MESSAGES, limit]);
  const msgs = await lastMessages(ts.map((t) => t.id), 12);
  return ts.map((t) => ({ providerThreadId: t.provider_thread_id, subject: t.subject, messageCount: t.n, lastMessageId: t.last_pmid,
    messages: msgs.filter((m) => m.thread_id === t.id).map((m) => forChat(m, 2500)) }));
}

/** Ellenőrizetlen romló-deal jelzések a projekt leveleivel. */
export async function pendingNegatives(limit = 10) {
  const ps = await q<{ id: string; name: string; deal_issue: string; deal_quote: string; deal_flagged_at: string | null }>(
    `SELECT id, name, deal_issue, deal_quote, deal_flagged_at FROM projects
      WHERE deleted_at IS NULL AND status = 'aktiv' AND deal_health = 'romlik' AND deal_checked_at IS NULL ORDER BY deal_flagged_at DESC NULLS LAST LIMIT $1`, [limit]);
  const out = [];
  for (const p of ps) {
    const tids = (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE project_id = $1 AND hidden_at IS NULL ORDER BY last_message_at DESC NULLS LAST LIMIT 3`, [p.id])).map((x) => x.id);
    const msgs = (await lastMessages(tids, 6)).slice(-8);
    out.push({ projectId: p.id, project: p.name, issue: p.deal_issue, quote: p.deal_quote, flaggedAt: p.deal_flagged_at, messages: msgs.map((m) => forChat(m, 2500)) });
  }
  return out;
}

export const ReviewIngest = z.object({
  recaps: z.array(z.object({ providerThreadId: z.string().min(5).max(64), lastMessageId: z.string().min(1).max(64), text: z.string().trim().min(20).max(700) })).max(30).default([]),
  negatives: z.array(z.object({ projectId: z.string().uuid(), verdict: z.enum(['valos', 'teves']), label: z.string().trim().max(40).default(''), reason: z.string().trim().max(400).default('') })).max(30).default([]),
}).refine((x) => x.recaps.length + x.negatives.length > 0, { message: 'Üres csomag.' });

type Res = { id: string; ok: boolean; reason?: string };

export async function ingestRecap(r: { providerThreadId: string; lastMessageId: string; text: string }): Promise<Res> {
  const t = await q1<{ id: string; subject: string; last_message_id: string; last_pmid: string; n: number }>(
    `SELECT t.id, t.subject, t.last_message_id, lm.provider_message_id AS last_pmid, (SELECT count(*)::int FROM mail_messages m WHERE m.thread_id = t.id) AS n
       FROM mail_threads t JOIN mail_messages lm ON lm.id = t.last_message_id WHERE t.provider_thread_id = $1 AND t.hidden_at IS NULL`, [r.providerThreadId]);
  if (!t) return { id: r.providerThreadId, ok: false, reason: 'Nincs ilyen levelezés.' };
  if (t.last_pmid !== r.lastMessageId) return { id: r.providerThreadId, ok: false, reason: 'Közben új levél jött – kérd le újra.' };
  if (t.n < RECAP_MIN_MESSAGES) return { id: r.providerThreadId, ok: false, reason: `Rövid levelezés (${RECAP_MIN_MESSAGES}-nél kevesebb levél).` };
  const inc = incompleteParts(r.text);
  if (inc.length) return { id: r.providerThreadId, ok: false, reason: `Kitöltendő rész van benne: ${inc.join(', ')}` };
  const bodies = (await q<{ body_text: string }>(`SELECT body_text FROM mail_messages WHERE thread_id = $1`, [t.id])).map((m) => m.body_text);
  const bad = unknownFigures(r.text, [t.subject, ...bodies]);
  if (bad.length) return { id: r.providerThreadId, ok: false, reason: `A levelekben nem szereplő szám: ${bad.join(', ')} – írd meg szám nélkül vagy a levélben szereplő számmal.` };
  const recap = { text: maskKeys(r.text), messageId: t.last_message_id, count: t.n, at: new Date().toISOString(), by: 'chat' };
  await q(`UPDATE mail_threads SET recap = $2 WHERE id = $1`, [t.id, JSON.stringify(recap)]);
  return { id: r.providerThreadId, ok: true };
}

export async function ingestNegative(n: { projectId: string; verdict: 'valos' | 'teves'; label: string; reason: string }): Promise<Res> {
  return tx(async (c) => {
    const p = (await c.query<{ id: string; deal_flagged_at: string | null }>(
      `SELECT id, deal_flagged_at FROM projects WHERE id = $1 AND deleted_at IS NULL AND deal_health = 'romlik' AND deal_checked_at IS NULL FOR UPDATE`, [n.projectId])).rows[0];
    if (!p) return { id: n.projectId, ok: false, reason: 'Nincs ellenőrizetlen negatív jelzés ennél a projektnél.' };
    if (n.verdict === 'valos') {
      const words = n.label.split(/\s+/).filter(Boolean);
      if (!n.label || words.length > 3 || n.label.length > 30 || /\d/.test(n.label)) return { id: n.projectId, ok: false, reason: 'A címke 1–3 szó legyen, szám nélkül (pl. „alacsonyabb díj”).' };
      await c.query(`UPDATE projects SET deal_label = $2, deal_checked_at = now() WHERE id = $1`, [p.id, n.label]);
      await addEvent(c, { projectId: p.id, kind: 'allapot', substantive: false, text: `Claude-ellenőrzés: a romló-deal jelzés valós – ${n.label}.${n.reason ? `\n${n.reason}` : ''}`, data: { auto: true, review: 'valos' } });
    } else {
      if (n.reason.length < 5) return { id: n.projectId, ok: false, reason: 'Téves jelzésnél írd le röviden, miért téves.' };
      await c.query(`UPDATE projects SET deal_health = 'rendben', deal_issue = '', deal_quote = '', deal_label = '', deal_checked_at = now(), updated_at = now() WHERE id = $1`, [p.id]);
      // a jelzéssel együtt keletkezett AI-döntés („Elfogadjuk az új feltételt…?”) is lezárul
      await c.query(`UPDATE project_decisions SET status = 'elvetve', outcome = 'Téves negatív jelzés (Claude-ellenőrzés).', closed_at = now()
                      WHERE project_id = $1 AND status = 'nyitott' AND source = 'ai' AND created_at >= coalesce($2::timestamptz, '-infinity'::timestamptz) - interval '1 minute'`, [p.id, p.deal_flagged_at]);
      await addEvent(c, { projectId: p.id, kind: 'allapot', substantive: false, text: `Claude-ellenőrzés: a romló-deal jelzés téves volt, visszavonva.\n${n.reason}`, data: { auto: true, review: 'teves' } });
    }
    await audit({ action: 'negative_reviewed', entityType: 'project', entityId: p.id, details: { verdict: n.verdict, label: n.label } }, c);
    return { id: n.projectId, ok: true };
  });
}

export async function ingestReview(input: z.infer<typeof ReviewIngest>, keyId: string) {
  const recaps: Res[] = [];
  for (const r of input.recaps) recaps.push(await ingestRecap(r));
  const negatives: Res[] = [];
  for (const n of input.negatives) negatives.push(await ingestNegative(n));
  await audit({ action: 'ingest_review', entityType: 'ingest_key', entityId: keyId,
    details: { recaps: recaps.filter((x) => x.ok).length, negatives: negatives.filter((x) => x.ok).length, rejected: [...recaps, ...negatives].filter((x) => !x.ok).length } });
  return { recaps, negatives };
}
