import { q as dbq } from './db';
import { isTeamAddress, normEmail } from './email';

/**
 * Belső továbbítás: a közös postafiókból (info@) kiment levél, amelynek MINDEN címzettje a csapaté (pl. Dani továbbítja egy kollégának).
 * Ez nem válasz a partnernek, és nem új fejlemény a levelezésben (Battle Chicks, PR #90; Body Mind Games, 2026-12-26: „Nem tudok itt tovabb menni
 * es nem erkezett erre uj email csak en tovabbitottam”). EGY közös szabály – a levelezés állapota, a tervezet frissessége és a besorolás is ezt használja.
 * Csapattag saját címéről írt levelére nem vonatkozik.
 */
type Out = { direction: string; from_addr: string; to_addrs?: string[] | null; cc_addrs?: string[] | null; bcc_addrs?: string[] | null };
export function isInternalOut(m: Out, ourAddress: string): boolean {
  const rc = [...(m.to_addrs ?? []), ...(m.cc_addrs ?? []), ...(m.bcc_addrs ?? [])];
  return m.direction === 'out' && normEmail(m.from_addr) === normEmail(ourAddress) && rc.length > 0 && rc.every((a) => isTeamAddress(a));
}

type Runner = { query: (sql: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
type Row = Out & { id: string };

/** A levelezés utolsó érdemi levele (a belső továbbítások nélkül). Ha csak belső levél van benne: a legutolsó. */
export async function lastRealMessage(threadId: string, ourAddress: string, c?: Runner): Promise<string | null> {
  const rows = await messagesDesc(threadId, c);
  return (rows.find((m) => !isInternalOut(m, ourAddress)) ?? rows[0])?.id ?? null;
}

/** A megadott levél óta csak belső továbbítás került-e a levelezésbe (ismeretlen levélazonosítónál: nem). */
export async function onlyInternalSince(threadId: string, messageId: string, ourAddress: string, c?: Runner): Promise<boolean> {
  const rows = await messagesDesc(threadId, c);
  const i = rows.findIndex((m) => m.id === messageId);
  return i >= 0 && rows.slice(0, i).every((m) => isInternalOut(m, ourAddress));
}

async function messagesDesc(threadId: string, c?: Runner): Promise<Row[]> {
  const sql = `SELECT id, direction, from_addr, to_addrs, cc_addrs, bcc_addrs FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at DESC, created_at DESC`;
  return c ? (await c.query(sql, [threadId])).rows as Row[] : dbq<Row>(sql, [threadId]);
}

/** Azok a levelezések, amelyeknek a legutolsó levele belső továbbítás (egy lekérdezés az összesre). */
export async function forwardedThreads(threadIds: string[], ourAddress: string): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  const rows = await dbq<Out & { thread_id: string }>(`SELECT t.id AS thread_id, m.direction, m.from_addr, m.to_addrs, m.cc_addrs, m.bcc_addrs
    FROM mail_threads t JOIN mail_messages m ON m.id = t.last_message_id WHERE t.id = ANY($1)`, [threadIds]);
  return new Set(rows.filter((m) => isInternalOut(m, ourAddress)).map((m) => m.thread_id));
}
