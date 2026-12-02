import { randomUUID } from 'node:crypto';
import { q1 } from './db';
import { audit } from './audit';
import { isValidEmail, normEmail } from './email';
import { ConflictError } from './errors';
import type { MessageRow } from './inbox';
import { maskKeys } from './keys';
import { mailProvider } from './mail';
import { baseUrl } from './mail/gmail-oauth';
import { teamAttendees } from './meetings';
import { addEvent } from './projects';
import { getSendConfig } from './settings';

/**
 * „Továbbítás Márknak”: belső továbbítás az info@ címről Márknak (új levélként), egy rövid megjegyzéssel és az app-linkkel.
 * Csak a felhasználó kifejezett kérésére (megerősítés után) megy ki; partnernek nem küld semmit.
 */
export async function forwardToTeam(threadId: string, note: string, userId: string): Promise<{ to: string[] }> {
  const t = await q1<{ subject: string; project_id: string | null; key_points: string[] }>(`SELECT subject, project_id, key_points FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) throw new ConflictError('NOT_FOUND', 'A szál nem található.');
  const m = await q1<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC LIMIT 1`, [threadId])
    ?? await q1<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at DESC LIMIT 1`, [threadId]);
  if (!m) throw new ConflictError('EMPTY', 'Nincs továbbítható levél.');
  const to = teamAttendees();
  if (!to.length) throw new ConflictError('NO_TEAM', 'Nincs beállítva Márk címe (MEETING_TEAM_ATTENDEES).');
  const cfg = await getSendConfig();
  if (!isValidEmail(cfg.fromAddress)) throw new ConflictError('FROM_INVALID', 'Érvénytelen feladói cím.');
  const when = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(m.sent_at));
  const body = [
    note.trim(),
    t.key_points?.length ? 'Lényeg:\n' + t.key_points.map((p) => '- ' + p).join('\n') : '',
    `Az appban: ${baseUrl()}/levelek/${threadId}`,
    '---------- Továbbított levél ----------',
    `Feladó: ${m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr}`,
    `Dátum: ${when}`, `Tárgy: ${m.subject || t.subject}`,
    m.attachments.length ? `Mellékletek (az eredeti levélben): ${m.attachments.map((a) => a.name).join(', ')}` : '',
    maskKeys(m.body_text),           // a kulcsot csak admin látja – továbbításban sem megy ki
  ].filter(Boolean).join('\n\n');
  const marker = 'fwd-' + randomUUID();
  await mailProvider().send({
    providerThreadId: '', inReplyTo: { providerMessageId: '', rfc822MessageId: null },
    from: normEmail(cfg.fromAddress), to, cc: [], bcc: [], subject: `Fwd: ${(m.subject || t.subject).replace(/^((fw|fwd)\s*:\s*)+/i, '')}`, body, marker,
  });
  await audit({ userId, action: 'forwarded_to_team', entityType: 'thread', entityId: threadId, details: { to } });
  if (t.project_id) await addEvent(null, { projectId: t.project_id, userId, kind: 'level', substantive: false, text: `Továbbítva Márknak: „${t.subject}”${note.trim() ? ` – ${note.trim().slice(0, 200)}` : ''}`, data: { threadId } });
  return { to };
}
