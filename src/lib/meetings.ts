import { randomUUID } from 'node:crypto';
import { q, q1 } from './db';
import { runMeetingTime } from './ai/index';
import { audit } from './audit';
import { isTeamAddress, isValidEmail, normEmail } from './email';
import { ConflictError } from './errors';
import type { MessageRow } from './inbox';
import { mailProvider } from './mail';
import { addEvent } from './projects';
import { pushToAll } from './push';
import { summarizeThread } from './thread-summary';
import { budapestDay } from './time';
import { quoteFound } from './tracking';

/**
 * Meeting a levelezésből: Google Naptár-esemény az info@ naptárában, új Google Meet-linkkel; a meghívót a Google küldi
 * Márknak és a partnernek. Csak a felhasználó kifejezett jóváhagyására jön létre. A meghívó leírása semleges –
 * a belső felkészítő anyag (összefoglaló, nyitott kérdések) csak a csapatnak megy értesítésben.
 */
export const teamAttendees = () => (process.env.MEETING_TEAM_ATTENDEES ?? 'mark.ablonczy@arctavia.games').split(',').map((x) => normEmail(x)).filter(isValidEmail);

/** A megadott időzónában értelmezett helyi időpont → UTC. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  let t = guess - off(guess);
  t = guess - off(t);
  return new Date(t);
}
export function validTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
/** Helyi idő (YYYY-MM-DDTHH:MM:00) + perc, a naptárnak időzónával együtt. */
function addMinutesLocal(date: string, time: string, min: number): string {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const x = new Date(Date.UTC(y, mo - 1, d, h, mi + min));
  return x.toISOString().slice(0, 16) + ':00';
}

export type MeetingDefaults = {
  title: string; date: string | null; time: string | null; timeZone: string; durationMin: number; quote: string; agreed: boolean;
  partners: string[]; team: string[]; meetings: MeetingRow[];
};
export type MeetingRow = { id: string; title: string; start_at: string; end_at: string; time_zone: string; attendees: string[]; html_link: string | null; meet_link: string | null; created_at: string; brief: unknown };

export async function listMeetings(threadId: string): Promise<MeetingRow[]> {
  return q<MeetingRow>(`SELECT id, title, start_at, end_at, time_zone, attendees, html_link, meet_link, created_at, brief FROM meetings WHERE thread_id = $1 ORDER BY start_at DESC`, [threadId]);
}

export async function meetingDefaults(threadId: string): Promise<MeetingDefaults> {
  const t = await q1<{ subject: string; topic: string | null; participants: string[]; project_id: string | null; pname: string | null; partner: string | null }>(
    `SELECT t.subject, t.topic, t.participants, t.project_id, p.name AS pname, p.partner FROM mail_threads t LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = $1`, [threadId]);
  if (!t) throw new ConflictError('NOT_FOUND', 'A szál nem található.');
  const msgs = await q<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at`, [threadId]);
  const partners = [...new Set(msgs.filter((m) => m.direction === 'in' && !isTeamAddress(m.from_addr) && !m.is_automated).map((m) => normEmail(m.reply_to || m.from_addr)))].filter(isValidEmail).slice(0, 5);
  const ai = await runMeetingTime(budapestDay(new Date()), msgs.slice(-10).map((m) => ({ direction: m.direction, from: m.from_addr, fromName: m.from_name, sentAt: new Date(m.sent_at), bodyText: m.body_text.slice(0, 4000), isAutomated: m.is_automated, attachments: m.attachments })), threadId);
  // csak a levelekben szó szerint szereplő időpontot fogadjuk el
  const ok = !!ai?.date && !!ai.time && quoteFound(ai.quote, msgs.map((m) => m.body_text));
  const name = t.pname || t.topic || t.subject.replace(/^((re|fw|fwd)\s*:\s*)+/i, '');
  return {
    title: `Arctavia × ${t.partner ? `${t.partner} – ` : ''}${name}`.slice(0, 120),
    date: ok ? ai!.date : null, time: ok ? ai!.time : null,
    timeZone: ok && ai!.timeZone && validTimeZone(ai!.timeZone) ? ai!.timeZone : 'Europe/Budapest',
    durationMin: ok && ai!.durationMin ? ai!.durationMin : 30, quote: ok ? ai!.quote : '', agreed: ok && ai!.agreed,
    partners, team: teamAttendees(), meetings: await listMeetings(threadId),
  };
}

export type MeetingInput = { title: string; date: string; time: string; timeZone: string; durationMin: number; attendees: string[]; requestKey: string };

export async function createMeeting(threadId: string, m: MeetingInput, userId: string): Promise<MeetingRow & { demo: boolean }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date) || !/^\d{2}:\d{2}$/.test(m.time)) throw new ConflictError('BAD_TIME', 'Adj meg dátumot és időpontot.');
  if (!validTimeZone(m.timeZone)) throw new ConflictError('BAD_TZ', 'Ismeretlen időzóna.');
  const start = zonedToUtc(m.date, m.time, m.timeZone);
  if (start.getTime() < Date.now() - 5 * 60_000) throw new ConflictError('PAST', 'Az időpont a múltban van.');
  const attendees = [...new Set(m.attendees.map(normEmail))].filter(isValidEmail);
  const own = normEmail(process.env.MAIL_FROM_ADDRESS || 'info@arctavia.games');
  const guests = attendees.filter((a) => a !== own);              // az info@ a szervező, magától bekerül a naptárába
  if (!guests.length) throw new ConflictError('NO_GUESTS', 'Legalább egy meghívott kell.');
  if (guests.length > 10) throw new ConflictError('TOO_MANY', 'Legfeljebb 10 meghívott lehet.');
  const t = await q1<{ project_id: string | null; subject: string }>(`SELECT project_id, subject FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) throw new ConflictError('NOT_FOUND', 'A szál nem található.');
  const end = new Date(start.getTime() + m.durationMin * 60_000);
  // dupla koppintás ellen: ugyanazzal a kulccsal csak egyszer jön létre
  const ins = await q1<{ id: string }>(`INSERT INTO meetings (thread_id, project_id, title, start_at, end_at, time_zone, attendees, request_key, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (request_key) DO NOTHING RETURNING id`,
    [threadId, t.project_id, m.title.trim().slice(0, 200) || t.subject, start, end, m.timeZone, guests, m.requestKey.slice(0, 80), userId]);
  if (!ins) throw new ConflictError('DUPLICATE', 'Ez a meeting már létrejött.');
  const provider = mailProvider();
  if (!provider.createEvent) { await q(`DELETE FROM meetings WHERE id = $1`, [ins.id]); throw new ConflictError('NO_CALENDAR', 'A naptár nem érhető el.'); }
  let ev;
  try {
    ev = await provider.createEvent({
      requestId: randomUUID(), title: m.title.trim() || t.subject,
      description: `Meeting az Arctaviával – ${t.subject.replace(/^((re|fw|fwd)\s*:\s*)+/i, '')}`,
      start: `${m.date}T${m.time}:00`, end: addMinutesLocal(m.date, m.time, m.durationMin), timeZone: m.timeZone, attendees: guests,
    });
  } catch (e) {
    await q(`DELETE FROM meetings WHERE id = $1`, [ins.id]);
    throw new ConflictError('CALENDAR', (e as Error).message);
  }
  // belső felkészítő anyag: friss összefoglaló (csak a csapatnak, nem kerül a meghívóba)
  const brief = await summarizeThread(threadId).catch(() => null);
  await q(`UPDATE meetings SET event_id = $2, html_link = $3, meet_link = $4, brief = $5 WHERE id = $1`, [ins.id, ev.eventId, ev.htmlLink, ev.meetLink, brief ? JSON.stringify(brief) : null]);
  const when = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(start);
  if (t.project_id) await addEvent(null, { projectId: t.project_id, userId, kind: 'meeting', text: `Meeting: ${m.title} – ${when} (budapesti idő)${ev.meetLink ? `\n${ev.meetLink}` : ''}\nMeghívva: ${guests.join(', ')}`, data: { meetingId: ins.id, threadId } });
  const body = brief ? [`${when} · ${guests.join(', ')}`, ...brief.points.slice(0, 3).map((p) => '• ' + p), ...brief.open.slice(0, 2).map((p) => '? ' + p)].join('\n') : `${when} · ${guests.join(', ')}`;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, $3 FROM users WHERE active AND role IN ('admin', 'csapattag')`, [`Meeting: ${m.title}`, body.slice(0, 900), `/levelek/${threadId}#meeting`]).catch(() => {});
  await pushToAll({ title: `Meeting: ${m.title}`, body: `${when} – felkészítő a levelezésnél`, url: `/levelek/${threadId}#meeting` }).catch(() => {});
  await audit({ userId, action: 'meeting_created', entityType: 'thread', entityId: threadId, details: { meetingId: ins.id, attendees: guests, start: start.toISOString(), demo: ev.eventId.startsWith('demo-') } });
  const row = (await listMeetings(threadId)).find((x) => x.id === ins.id)!;
  return { ...row, demo: ev.eventId.startsWith('demo-') };
}
