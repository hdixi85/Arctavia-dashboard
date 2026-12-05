import { q, q1 } from './db';
import { withBackoff } from './ai/budget';
import { runSummary } from './ai/index';
import type { MessageRow, ThreadSummary } from './inbox';

/** Legalább ennyi levél kell az automatikus összefoglalóhoz (rövid szálnál a levél maga is áttekinthető). */
export const SUMMARY_MIN_MESSAGES = 3;

/** Összefoglaló a szálhoz (lényeg, nyitott kérdések, mit jó lenne megtudni); a legutolsó levélig naprakész. */
export async function summarizeThread(threadId: string, force = false): Promise<ThreadSummary | null> {
  const t = await q1<{ subject: string; last_message_id: string | null; summary: ThreadSummary | null }>(`SELECT subject, last_message_id, summary FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t?.last_message_id) return null;
  if (!force && t.summary?.messageId === t.last_message_id) return t.summary;
  const msgs = await q<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at`, [threadId]);
  const s = await runSummary(t.subject, msgs.slice(-12).map((m) => ({
    direction: m.direction, from: m.from_addr, fromName: m.from_name, sentAt: new Date(m.sent_at), bodyText: m.body_text.slice(0, 4000), isAutomated: m.is_automated, attachments: m.attachments,
  })), threadId);
  if (!s) return t.summary;
  const out: ThreadSummary = { points: s.points, open: s.open, learn: s.learn, messageId: t.last_message_id, at: new Date().toISOString() };
  await q(`UPDATE mail_threads SET summary = $2 WHERE id = $1`, [threadId, JSON.stringify(out)]);
  return out;
}

/** A worker hívja: a legalább 3 levelű, az utóbbi 60 napban mozgott, nem tájékoztató szálak összefoglalója (ami elavult). */
export async function summarizePending(limit = 5): Promise<number> {
  const rows = await q<{ id: string; last_message_id: string }>(`SELECT t.id, t.last_message_id FROM mail_threads t
    WHERE t.category = 'normal' AND t.last_message_at > now() - interval '60 days'
      AND (t.summary IS NULL OR t.summary->>'messageId' IS DISTINCT FROM t.last_message_id::text)
      AND (SELECT count(*) FROM mail_messages m WHERE m.thread_id = t.id) >= $2
      AND NOT EXISTS (SELECT 1 FROM ai_backoff b WHERE b.key = 'summary:' || t.id || ':' || t.last_message_id AND (b.fails >= 5 OR b.retry_at > now()))
    ORDER BY t.last_message_at DESC LIMIT $1`, [limit, SUMMARY_MIN_MESSAGES]);
  let n = 0;
  for (const r of rows) if (await withBackoff(`summary:${r.id}:${r.last_message_id}`, () => summarizeThread(r.id))) n++;
  return n;
}
