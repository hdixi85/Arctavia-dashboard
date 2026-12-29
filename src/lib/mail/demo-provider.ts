import { q, q1 } from '../db';
import { isTeamAddress, normEmail } from '../email';
import {
  type MailProvider, type OutgoingMessage, type ProviderMessage, type ProviderThread,
  ProviderSendError, ProviderTimeoutError, type FetchResult, type CalendarEventInput, type CalendarEventResult, type SpamItem } from './types';

/**
 * Demó levelezőszolgáltató: a „postafiók” a demo_mailbox táblában van, a küldés oda kerül
 * elküldött elemként. Hibák szimulálása a címzett alapján (csak demóban):
 *   - ha bármely címzett local-része „timeout”: a levél „elmegy”, de időtúllépést jelzünk
 *   - ha „fail”: a szolgáltató elutasítja a küldést
 */
export class DemoMailProvider implements MailProvider {
  readonly name = 'demo';
  constructor(private account = 'info@arctavia.games') {}

  async status() {
    return { provider: 'demo', connected: true, account: this.account, detail: 'Demó postafiók – mesterséges adatok, a küldés szimulált.' };
  }

  async canSendAs(from: string) {
    return normEmail(from) === this.account;
  }

  private async rows(where: string, params: unknown[]): Promise<ProviderThread[]> {
    const rows = await q<{
      provider_message_id: string; provider_thread_id: string; direction: 'in' | 'out'; from_addr: string; from_name: string;
      reply_to: string | null; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[]; subject: string; body_text: string;
      attachments: ProviderMessage['attachments']; headers: Record<string, string>; sent_at: Date; unread: boolean;
    }>(`SELECT * FROM demo_mailbox WHERE NOT spam AND provider_thread_id NOT LIKE 'sent-%' AND ${where} ORDER BY provider_thread_id, sent_at`, params);
    const byThread = new Map<string, ProviderThread>();
    for (const r of rows) {
      const t = byThread.get(r.provider_thread_id) ?? { providerThreadId: r.provider_thread_id, subject: r.subject, messages: [] };
      t.messages.push({
        providerMessageId: r.provider_message_id, providerThreadId: r.provider_thread_id,
        rfc822MessageId: r.headers['Message-ID'] ?? `<${r.provider_message_id}@demo.arctavia>`,
        direction: r.direction === 'in' && isTeamAddress(r.from_addr) ? 'out' : r.direction, from: r.from_addr, fromName: r.from_name, replyTo: r.reply_to,
        to: r.to_addrs, cc: r.cc_addrs, bcc: r.bcc_addrs, subject: r.subject, bodyText: r.body_text,
        attachments: (r.attachments ?? []).map((a) => ({ name: a.name, size: a.size ?? 0, mimeType: a.mimeType ?? 'application/octet-stream' })),
        isAutomated: !!(r.headers['List-Unsubscribe'] || r.headers['Auto-Submitted'] || /no-?reply/i.test(r.from_addr)),
        sentAt: new Date(r.sent_at),
        unread: r.direction === 'in' && r.unread,
      });
      byThread.set(r.provider_thread_id, t);
    }
    // a Gmail historyId-jának megfelelője: üzenetszám + utolsó üzenet azonosítója + olvasatlanok száma
    return [...byThread.values()].map((t) => ({ ...t, historyId: `${t.messages.length}:${t.messages[t.messages.length - 1]?.providerMessageId}:${t.messages.filter((m) => m.unread).length}` }));
  }

  async fetchThreads({ sinceDays, known }: { sinceDays: number; known?: Map<string, string | null> }): Promise<FetchResult> {
    const all = await this.rows(`provider_thread_id IN (SELECT provider_thread_id FROM demo_mailbox GROUP BY provider_thread_id HAVING max(sent_at) >= now() - ($1 || ' days')::interval)`, [String(sinceDays)]);
    const changed = all.filter((t) => !known || known.get(t.providerThreadId) !== t.historyId);
    return { threads: changed, limited: false, skipped: all.length - changed.length };
  }

  /** Teljes import (demó): 5-ös lapokban, hogy a lapozás is ki legyen próbálva. */
  async listThreadIds(pageToken: string | null) {
    const off = Number(pageToken ?? 0);
    const ids = (await q<{ id: string }>(`SELECT provider_thread_id AS id FROM demo_mailbox WHERE NOT spam AND provider_thread_id NOT LIKE 'sent-%'
      GROUP BY provider_thread_id ORDER BY min(sent_at), provider_thread_id OFFSET $1 LIMIT 6`, [off])).map((r) => r.id);
    const total = (await q1<{ n: number }>(`SELECT count(DISTINCT provider_thread_id)::int AS n FROM demo_mailbox WHERE NOT spam AND provider_thread_id NOT LIKE 'sent-%'`))!.n;
    return { ids: ids.slice(0, 5), next: ids.length > 5 ? String(off + 5) : null, estimate: total };
  }

  async fetchThread(providerThreadId: string) {
    return (await this.rows('provider_thread_id = $1', [providerThreadId]))[0] ?? null;
  }

  async send(m: OutgoingMessage) {
    const all = [...m.to, ...m.cc, ...m.bcc].map(normEmail);
    if (all.some((a) => a.split('@')[0] === 'fail')) throw new ProviderSendError('A szolgáltató elutasította a küldést (demó: „fail” címzett).');
    const id = 'demo-out-' + m.marker;
    const th = m.providerThreadId || 'sent-' + m.marker;      // új levél (pl. továbbítás): csak az Elküldöttekben van, a beérkezőben nem
    await q(
      `INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, headers, sent_at)
       VALUES ($1,$2,'out',$3,'Arctavia',$4,$5,$6,$7,$8,$9, now())
       ON CONFLICT (provider_message_id) DO NOTHING`,
      [id, th, m.from, m.to, m.cc, m.bcc, m.subject, m.body,
        JSON.stringify({ 'X-Arctavia-Send-Id': m.marker, 'In-Reply-To': m.inReplyTo.rfc822MessageId ?? '', 'Message-ID': `<${m.marker}@arctavia-desk>` })],
    );
    if (all.some((a) => a.split('@')[0] === 'timeout')) throw new ProviderTimeoutError('Időtúllépés (demó: „timeout” címzett) – a levél valójában elment.');
    return { providerMessageId: id, providerThreadId: th };
  }

  async findSentByMarker(marker: string) {
    const rows = await q<{ provider_message_id: string; provider_thread_id: string; sent_at: Date }>(
      `SELECT provider_message_id, provider_thread_id, sent_at FROM demo_mailbox WHERE direction = 'out' AND headers->>'X-Arctavia-Send-Id' = $1`, [marker]);
    return rows[0] ? { providerMessageId: rows[0].provider_message_id, providerThreadId: rows[0].provider_thread_id, sentAt: new Date(rows[0].sent_at) } : null;
  }

  async scopes() { return { modify: true, calendar: true }; }
  async markRead(providerThreadId: string, messageIds?: string[]) {
    await q(`UPDATE demo_mailbox SET unread = false WHERE provider_thread_id = $1 AND ($2::text[] IS NULL OR provider_message_id = ANY($2))`, [providerThreadId, messageIds ?? null]);
    return true;
  }
  async markUnread(_providerThreadId: string, providerMessageId: string) {
    await q(`UPDATE demo_mailbox SET unread = true WHERE provider_message_id = $1`, [providerMessageId]);
    return true;
  }
  /** Demó: nem hív külső szolgáltatást, csak visszaad egy kitalált azonosítót (a felületen „demó” jelöléssel). */
  async createEvent(ev: CalendarEventInput): Promise<CalendarEventResult> {
    return { eventId: 'demo-' + ev.requestId, htmlLink: null, meetLink: null };
  }
  async fetchSpam(sinceDays: number): Promise<SpamItem[]> {
    const rows = await q<{ provider_message_id: string; provider_thread_id: string; from_addr: string; from_name: string; to_addrs: string[]; cc_addrs: string[]; subject: string; body_text: string; sent_at: Date; headers: Record<string, string>; attachments: { name: string }[] }>(
      `SELECT DISTINCT ON (provider_thread_id) * FROM demo_mailbox WHERE spam AND sent_at >= now() - ($1 || ' days')::interval ORDER BY provider_thread_id, sent_at DESC`, [String(sinceDays)]);
    return rows.map((r) => ({ providerThreadId: r.provider_thread_id, messageId: r.provider_message_id, from: r.from_addr, fromName: r.from_name, to: r.to_addrs, cc: r.cc_addrs, subject: r.subject, bodyText: r.body_text,
      sentAt: new Date(r.sent_at), bulk: !!r.headers['List-Unsubscribe'], attachments: (r.attachments ?? []).map((a) => a.name) }));
  }
  async rescueSpam(providerThreadId: string) {
    await q(`UPDATE demo_mailbox SET spam = false, unread = true WHERE provider_thread_id = $1`, [providerThreadId]);
    return true;
  }
  /** Demó: a melléklet tartalma a demo_mailbox attachments mezőjében (base64), ha van. */
  async fetchAttachment(providerMessageId: string, name: string, maxBytes: number, nth = 0) {
    const r = await q<{ attachments: { name: string; data?: string }[] }>(`SELECT attachments FROM demo_mailbox WHERE provider_message_id = $1`, [providerMessageId]);
    const a = r[0]?.attachments?.filter((x) => x.name === name)[nth];
    if (!a?.data) return null;
    const buf = Buffer.from(a.data, 'base64');
    return buf.length > maxBytes ? null : new Uint8Array(buf);
  }
}
