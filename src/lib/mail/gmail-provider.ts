import { htmlToText } from './html-text';
import { headerAddrs, isTeamAddress, normEmail } from '../email';
import { SCOPE_CALENDAR, SCOPE_MODIFY, storedGmail } from './gmail-oauth';
import {
  type MailProvider, type OutgoingMessage, type ProviderMessage, type ProviderThread,
  ProviderSendError, ProviderTimeoutError, ProviderRateLimitError, type FetchResult, type CalendarEventInput, type CalendarEventResult, type SpamItem,
} from './types';

/**
 * Gmail / Google Workspace adapter (REST API, OAuth 2.0 refresh token).
 * Szükséges scope-ok: gmail.readonly, gmail.send (a visszaellenőrzéshez az olvasás kell).
 * Beállítás: docs/ELES-BEALLITAS.md. Céges hozzáférés nélkül ezt az adaptert nem lehetett élesben tesztelni.
 */
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TIMEOUT_MS = 30_000;

type GHeader = { name: string; value: string };
type GPart = { mimeType?: string; filename?: string; body?: { data?: string; size?: number; attachmentId?: string }; parts?: GPart[]; headers?: GHeader[] };
type GMessage = { id: string; threadId: string; labelIds?: string[]; internalDate?: string; payload?: GPart };

function b64urlDecode(s: string): string {
  // a NUL karaktert a PostgreSQL nem tárolja (pl. UTF-16 szövegrész) – egy ilyen levél miatt ne álljon meg a szinkron (2026-12-17)
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8').replace(/\u0000/g, '');
}
function b64urlEncode(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function header(p: GPart | undefined, name: string): string {
  return (p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '').replace(/\u0000/g, '');
}
function extractText(p: GPart | undefined): string {
  if (!p) return '';
  // üres (csak szóköz / sortörés) szöveges rész nem tartalom: ilyenkor a HTML-rész számít (2026-12-28)
  if (p.mimeType === 'text/plain' && p.body?.data) { const t = b64urlDecode(p.body.data); return t.trim() ? t : ''; }
  for (const c of p.parts ?? []) { const t = extractText(c); if (t.trim()) return t; }
  if (p.mimeType === 'text/html' && p.body?.data) return htmlToText(b64urlDecode(p.body.data));
  return '';
}
const sentAtOf = (m: GMessage | null): Date | undefined => (Number(m?.internalDate) > 0 ? new Date(Number(m!.internalDate)) : undefined);
function attachments(p: GPart | undefined, out: ProviderMessage['attachments'] = []) {
  if (!p) return out;
  if (p.filename && p.body?.attachmentId) out.push({ name: p.filename, size: p.body.size ?? 0, mimeType: p.mimeType ?? 'application/octet-stream' });
  for (const c of p.parts ?? []) attachments(c, out);
  return out;
}
/** RFC 2047 fejléc-kódolás nem-ASCII tárgyhoz */
function encodeHeader(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

export class GmailProvider implements MailProvider {
  readonly name = 'gmail';
  private token: { value: string; exp: number } | null = null;
  private profileCache: { email: string; at: number } | null = null;
  /** A fiók címe – 10 percig gyorsítótárazva, hogy az oldalbetöltések ne fogyasszák a kvótát. */
  private async profileEmail(): Promise<string> {
    if (this.profileCache && Date.now() - this.profileCache.at < 600_000) return this.profileCache.email;
    const p = await this.api<{ emailAddress: string }>('/profile');
    this.profileCache = { email: normEmail(p.emailAddress), at: Date.now() };
    return this.profileCache.email;
  }

  constructor(private cfg = {
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN ?? '',
  }) {}

  /** Refresh token: környezeti változóból, vagy az alkalmazásban csatlakoztatott fiókból (titkosítva az adatbázisban). */
  private async creds() {
    if (!this.cfg.refreshToken) { const s = await storedGmail(); if (s) return { ...this.cfg, refreshToken: s.refreshToken }; }
    return this.cfg;
  }
  private async configured() { const c = await this.creds(); return !!(c.clientId && c.clientSecret && c.refreshToken); }
  /** Új csatlakoztatás után a gyorsítótárazott hozzáférési tokent el kell dobni. */
  resetToken() { this.token = null; this.profileCache = null; }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    if (!(await this.configured())) throw new ProviderSendError('A Gmail nincs csatlakoztatva (Beállítások → Gmail csatlakoztatása).');
    const c = await this.creds();
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) throw new ProviderSendError(`OAuth tokenfrissítés sikertelen (${r.status}).`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  private async api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(API + path, { ...init, signal: ctl.signal, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' } });
      if (!r.ok) {
        const txt = (await r.text()).slice(0, 600);
        // kvótatúllépés: ne „kapcsolati hibaként” kezeljük, hanem lassítsunk
        if (r.status === 429 || (r.status === 403 && /rateLimitExceeded|userRateLimitExceeded|Quota exceeded|RESOURCE_EXHAUSTED/i.test(txt))) throw new ProviderRateLimitError();
        throw new ProviderSendError(`Gmail API hiba ${r.status}: ${txt.slice(0, 300)}`);
      }
      return (await r.json()) as T;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new ProviderTimeoutError();
      throw e;
    } finally { clearTimeout(t); }
  }

  async status() {
    if (!(await this.configured())) return { provider: 'gmail', connected: false, account: null,
      detail: !this.cfg.clientId || !this.cfg.clientSecret ? 'Hiányzik a GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET a szerver beállításaiból.' : 'A Gmail még nincs csatlakoztatva – Beállítások → „Gmail csatlakoztatása”.' };
    try {
      const email = await this.profileEmail();
      return { provider: 'gmail', connected: true, account: email, detail: 'Gmail / Google Workspace kapcsolat él.' };
    } catch (e) {
      if ((e as Error).name === 'ProviderRateLimitError') {
        const s = await storedGmail();
        return { provider: 'gmail', connected: true, account: s?.email ?? this.profileCache?.email ?? null, detail: 'Csatlakoztatva; a Google kvótája átmenetileg kimerült, a szinkron pár perc múlva folytatódik.' };
      }
      return { provider: 'gmail', connected: false, account: null, detail: (e as Error).message };
    }
  }

  async canSendAs(from: string) {
    // A fiók elsődleges címéről mindig lehet küldeni (ehhez elég a gmail.readonly profil-lekérése);
    // más feladói címnél (alias) a „Send mail as” listát nézzük.
    try {
      if ((await this.profileEmail()) === normEmail(from)) return true;
    } catch (e) {
      // kvótahiba esetén a tárolt (a csatlakoztatáskor ellenőrzött) fiókcím dönt
      if ((e as Error).name === 'ProviderRateLimitError') { const st = await storedGmail(); return !!st && normEmail(st.email) === normEmail(from); }
      return false;
    }
    try {
      const r = await this.api<{ sendAs: { sendAsEmail: string; isPrimary?: boolean; verificationStatus?: string }[] }>('/settings/sendAs');
      return r.sendAs.some((s) => normEmail(s.sendAsEmail) === normEmail(from) && (s.isPrimary || s.verificationStatus === 'accepted'));
    } catch { return false; }
  }

  /** Egy Gmail-szál átalakítása; a piszkozat, spam és kuka levelek kimaradnak. */
  private mapThread(t: { id: string; historyId?: string; messages?: GMessage[] }, me: string, historyId?: string | null): ProviderThread {
    const messages: ProviderMessage[] = (t.messages ?? []).filter((m) => !(m.labelIds ?? []).some((l) => l === 'DRAFT' || l === 'SPAM' || l === 'TRASH')).map((m) => {
      const p = m.payload;
      const fromRaw = header(p, 'From');
      const fromName = fromRaw.replace(/<[^>]+>/, '').replace(/"/g, '').trim();
      const isOut = (m.labelIds ?? []).includes('SENT') || normEmail(fromRaw) === normEmail(me) || isTeamAddress(fromRaw);   // csapattag (pl. Márk) levele is „miénk”
      return {
        providerMessageId: m.id, providerThreadId: m.threadId, rfc822MessageId: header(p, 'Message-ID') || null,
        direction: isOut ? 'out' : 'in', from: normEmail(fromRaw), fromName,
        replyTo: header(p, 'Reply-To') ? normEmail(header(p, 'Reply-To')) : null,
        to: headerAddrs(header(p, 'To')), cc: headerAddrs(header(p, 'Cc')), bcc: headerAddrs(header(p, 'Bcc')),
        subject: header(p, 'Subject'), bodyText: extractText(p), attachments: attachments(p),
        isAutomated: !!(header(p, 'List-Unsubscribe') || /auto-/i.test(header(p, 'Auto-Submitted')) || /no-?reply/i.test(fromRaw)),
        sentAt: new Date(Number(m.internalDate ?? Date.now())),
        unread: (m.labelIds ?? []).includes('UNREAD'),
      };
    });
    return { providerThreadId: t.id, subject: messages[0]?.subject ?? '', messages, historyId: t.historyId ?? historyId ?? null };
  }

  /**
   * Rendszeres szinkron (amíg nincs History-pont): a teljes postafiók (beérkezett, elküldött, archivált – spam és kuka nélkül)
   * utolsó N napja, lapozva. A telefonról / Gmailből küldött levelek is bekerülnek.
   */
  async fetchThreads({ sinceDays, known }: { sinceDays: number; known?: Map<string, string | null> }): Promise<FetchResult> {
    const me = await this.profileEmail();
    const out: ProviderThread[] = [];
    let skipped = 0, limited = false, pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const list = await this.api<{ threads?: { id: string; historyId?: string }[]; nextPageToken?: string }>(
        `/threads?maxResults=100&q=${encodeURIComponent(`-in:spam -in:trash newer_than:${sinceDays}d`)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
      for (const { id, historyId } of list.threads ?? []) {
        if (known && historyId && known.get(id) === historyId) { skipped++; continue; }
        let t: { id: string; historyId?: string; messages: GMessage[] };
        try { t = await this.api(`/threads/${id}?format=full`); }
        catch (e) { if ((e as Error).name === 'ProviderRateLimitError') { limited = true; break; } throw e; }
        await new Promise((r) => setTimeout(r, 200));
        out.push(this.mapThread(t, me, historyId));
      }
      if (limited || !list.nextPageToken) break;
      pageToken = list.nextPageToken;
    }
    return { threads: out, limited, skipped };
  }

  /** Teljes import: szálazonosítók lapozva (spam és kuka nélkül). */
  async listThreadIds(pageToken: string | null): Promise<{ ids: string[]; next: string | null; estimate: number | null }> {
    const r = await this.api<{ threads?: { id: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(
      `/threads?maxResults=100&q=${encodeURIComponent('-in:spam -in:trash')}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    return { ids: (r.threads ?? []).map((t) => t.id), next: r.nextPageToken ?? null, estimate: r.resultSizeEstimate ?? null };
  }

  /** Egy szál letöltése; null, ha már nem létezik. */
  async fetchThread(providerThreadId: string): Promise<ProviderThread | null> {
    const me = await this.profileEmail();
    try {
      const t = await this.api<{ id: string; historyId?: string; messages?: GMessage[] }>(`/threads/${encodeURIComponent(providerThreadId)}?format=full`);
      return this.mapThread(t, me);
    } catch (e) {
      if (/Gmail API hiba 404/.test((e as Error).message)) return null;
      throw e;
    }
  }

  /** A postafiók jelenlegi History-pontja (innen követjük a változásokat). */
  async currentCursor(): Promise<string> {
    return String((await this.api<{ historyId: string }>('/profile')).historyId);
  }

  /**
   * Változások egy History-pont óta (új levél, olvasott/olvasatlan, archiválás, törlés) – a megváltozott szálak azonosítói.
   * null: a pont túl régi (Gmail 404), ilyenkor teljes listázás kell. Forrás: developers.google.com/gmail/api/guides/sync
   */
  async changesSince(cursor: string): Promise<{ threadIds: string[]; cursor: string } | null> {
    const ids = new Set<string>();
    let pageToken: string | undefined, latest = cursor;
    try {
      for (let page = 0; page < 20; page++) {
        const r = await this.api<{ history?: { messages?: { threadId: string }[] }[]; historyId?: string; nextPageToken?: string }>(
          `/history?startHistoryId=${encodeURIComponent(cursor)}&historyTypes=messageAdded&historyTypes=messageDeleted&historyTypes=labelAdded&historyTypes=labelRemoved&maxResults=500${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
        for (const h of r.history ?? []) for (const m of h.messages ?? []) ids.add(m.threadId);
        if (r.historyId) latest = String(r.historyId);
        if (!r.nextPageToken) break;
        pageToken = r.nextPageToken;
      }
    } catch (e) {
      if (/Gmail API hiba 404/.test((e as Error).message)) return null;
      throw e;
    }
    return { threadIds: [...ids], cursor: latest };
  }

  async scopes() {
    const s = (await storedGmail())?.scope ?? '';
    return { modify: s.includes(SCOPE_MODIFY), calendar: s.includes(SCOPE_CALENDAR) };
  }

  /** Olvasottnak jelöli a szálat a postafiókban (UNREAD címke le). Jogosultság nélkül csendben nem csinál semmit. */
  async markRead(providerThreadId: string, messageIds?: string[]): Promise<boolean> {
    if (!(await this.scopes()).modify) return false;
    try {
      // 2026-12-20 (átnézés): csak az appban már meglévő leveleket – a szálra kiadott parancs a közben érkezett, még be nem töltött levelet is olvasottá tenné
      if (messageIds) {
        for (let i = 0; i < messageIds.length; i += 500)
          await this.api(`/messages/batchModify`, { method: 'POST', body: JSON.stringify({ ids: messageIds.slice(i, i + 500), removeLabelIds: ['UNREAD'] }) });
        return true;
      }
      await this.api(`/threads/${encodeURIComponent(providerThreadId)}/modify`, { method: 'POST', body: JSON.stringify({ removeLabelIds: ['UNREAD'] }) });
      return true;
    } catch { return false; }
  }
  /** Olvasatlannak jelöli a megadott levelet (UNREAD címke fel) – kézi „Olvasatlannak jelölöm”. */
  async markUnread(providerThreadId: string, providerMessageId: string): Promise<boolean> {
    if (!(await this.scopes()).modify) return false;
    try {
      await this.api(`/messages/${encodeURIComponent(providerMessageId)}/modify`, { method: 'POST', body: JSON.stringify({ addLabelIds: ['UNREAD'] }) });
      return true;
    } catch { return false; }
  }


  /**
   * Google Naptár-esemény a csatlakoztatott fiók (info@) naptárában, új Google Meet-linkkel; a meghívót a Google küldi ki (sendUpdates=all).
   * Forrás: developers.google.com/workspace/calendar/api/guides/create-events
   */
  async createEvent(ev: CalendarEventInput): Promise<CalendarEventResult> {
    if (!(await this.scopes()).calendar) throw new ProviderSendError('A naptárhoz nincs jogosultság – Beállítások → Gmail újracsatlakoztatása.');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all', {
        method: 'POST', signal: ctl.signal,
        headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: ev.title, description: ev.description,
          start: { dateTime: ev.start, timeZone: ev.timeZone }, end: { dateTime: ev.end, timeZone: ev.timeZone },
          attendees: ev.attendees.map((email) => ({ email })),
          conferenceData: { createRequest: { requestId: ev.requestId, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
        }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string; htmlLink?: string; hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] }; error?: { message?: string } };
      if (!r.ok || !j.id) throw new ProviderSendError(`Google Naptár hiba ${r.status}: ${j.error?.message ?? 'ismeretlen'}`);
      const meet = j.hangoutLink ?? j.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')?.uri ?? null;
      return { eventId: j.id, htmlLink: j.htmlLink ?? null, meetLink: meet };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new ProviderTimeoutError();
      throw e;
    } finally { clearTimeout(t); }
  }

  /** Spam mappa (a legutóbbi legfeljebb 200 szál; a már átnézetteket nem tölti le, egy körben legfeljebb 60 újat; csak a legutolsó levél kell). */
  async fetchSpam(sinceDays: number, skip: Set<string> = new Set()): Promise<SpamItem[]> {
    const ids: string[] = [];
    let pageToken = '';
    for (let page = 0; page < 2; page++) {
      const list = await this.api<{ threads?: { id: string }[]; nextPageToken?: string }>(`/threads?maxResults=100&includeSpamTrash=true&q=${encodeURIComponent(`in:spam newer_than:${sinceDays}d`)}${pageToken ? `&pageToken=${pageToken}` : ''}`);
      ids.push(...(list.threads ?? []).map((t) => t.id));
      if (!list.nextPageToken) break;
      pageToken = encodeURIComponent(list.nextPageToken);
    }
    const out: SpamItem[] = [];
    for (const id of ids.filter((x) => !skip.has(x)).slice(0, 60)) {
      const t = await this.api<{ id: string; messages: GMessage[] }>(`/threads/${id}?format=full`);
      await new Promise((r) => setTimeout(r, 150));
      const m = t.messages[t.messages.length - 1];
      if (!m) continue;
      const p = m.payload;
      const fromRaw = header(p, 'From');
      out.push({
        providerThreadId: t.id, messageId: m.id, from: normEmail(fromRaw), fromName: fromRaw.replace(/<[^>]+>/, '').replace(/"/g, '').trim(),
        to: headerAddrs(header(p, 'To')), cc: headerAddrs(header(p, 'Cc')), subject: header(p, 'Subject'),
        bodyText: extractText(p).slice(0, 6000), sentAt: new Date(Number(m.internalDate ?? Date.now())),
        bulk: !!(header(p, 'List-Unsubscribe') || /bulk|list|junk/i.test(header(p, 'Precedence')) || /auto-/i.test(header(p, 'Auto-Submitted'))),
        attachments: attachments(p).map((a) => a.name),
      });
    }
    return out;
  }

  /** „Nem spam”: SPAM címke le, INBOX fel – utána a szokásos szinkron behozza. */
  async rescueSpam(providerThreadId: string): Promise<boolean> {
    if (!(await this.scopes()).modify) throw new ProviderSendError('Ehhez új jogosultság kell – Beállítások → Gmail újracsatlakoztatása.');
    await this.api(`/threads/${encodeURIComponent(providerThreadId)}/modify`, { method: 'POST', body: JSON.stringify({ removeLabelIds: ['SPAM'], addLabelIds: ['INBOX', 'UNREAD'] }) });
    return true;
  }

  async fetchAttachment(providerMessageId: string, name: string, maxBytes: number, nth = 0): Promise<Uint8Array | null> {
    const m = await this.api<GMessage>(`/messages/${encodeURIComponent(providerMessageId)}?format=full`);
    let left = nth;   // azonos nevű mellékletek közül hányadik (több beillesztett „image.png”)
    const find = (p: GPart | undefined): GPart | null => { if (!p) return null; if (p.filename === name && left-- === 0) return p; for (const c of p.parts ?? []) { const f = find(c); if (f) return f; } return null; };
    const part = find(m.payload);
    if (!part || (part.body?.size ?? 0) > maxBytes) return null;
    const data = part.body?.data ?? (part.body?.attachmentId
      ? (await this.api<{ data?: string }>(`/messages/${encodeURIComponent(providerMessageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`)).data : undefined);
    if (!data) return null;
    return new Uint8Array(Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
  }

  async send(m: OutgoingMessage) {
    const lines = [
      `From: ${m.from}`,
      `To: ${m.to.join(', ')}`,
      m.cc.length ? `Cc: ${m.cc.join(', ')}` : '',
      m.bcc.length ? `Bcc: ${m.bcc.join(', ')}` : '',
      `Subject: ${encodeHeader(m.subject)}`,
      `Message-ID: <${m.marker}@arctavia-desk>`,
      `X-Arctavia-Send-Id: ${m.marker}`,
      m.inReplyTo.rfc822MessageId ? `In-Reply-To: ${m.inReplyTo.rfc822MessageId}` : '',
      m.inReplyTo.rfc822MessageId ? `References: ${m.inReplyTo.rfc822MessageId}` : '',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
    ].filter(Boolean);
    const raw = b64urlEncode(lines.join('\r\n') + '\r\n\r\n' + m.body);
    await this.accessToken();   // ha a belépés nem megy, a levél biztosan nem indult el – ez „sikertelen”, nem bizonytalan
    let r: { id: string; threadId: string };
    try {
      r = await this.api('/messages/send', { method: 'POST', body: JSON.stringify(m.providerThreadId ? { raw, threadId: m.providerThreadId } : { raw }) });   // üres szálazonosító = új levél (pl. továbbítás)
      if (!r?.id) throw new Error('a válaszban nincs levélazonosító');
    } catch (e) {
      // 2026-12-28 (működési átnézés): megszakadt kapcsolat, 5xx vagy olvashatatlan válasz után nem tudjuk, elment-e – ez nem „sikertelen” (az újraküldés
      // másodszor is elküldené), hanem „ellenőrzés alatt”. Biztosan nem ment el: a Google érdemi elutasítása (4xx) vagy a kvóta.
      const err = e as Error;
      if (err.name === 'ProviderTimeoutError' || err.name === 'ProviderRateLimitError' || (err.name === 'ProviderSendError' && !/Gmail API hiba 5\d\d/.test(err.message))) throw e;
      throw new ProviderTimeoutError(`A küldés közben megszakadt a kapcsolat: ${err.message.slice(0, 200)}`);
    }
    return { providerMessageId: r.id, providerThreadId: r.threadId };
  }

  async findSentByMarker(marker: string, hint: { to: string[]; subject: string }) {
    // 1) saját Message-ID alapján; 2) tartalék: elküldött levelek a címzettnek, ellenőrizve a fejlécet
    const byId = await this.api<{ messages?: { id: string; threadId?: string }[] }>(`/messages?q=${encodeURIComponent(`rfc822msgid:${marker}@arctavia-desk`)}`);
    const hit = byId.messages?.[0];
    if (hit) {
      // a tényleges küldési idő kell (nem a visszaellenőrzésé) – ha nem kérhető le, a hívó a jóváhagyás idejével számol
      const m = await this.api<GMessage>(`/messages/${hit.id}?format=metadata&metadataHeaders=X-Arctavia-Send-Id`).catch(() => null);
      return { providerMessageId: hit.id, providerThreadId: hit.threadId ?? m?.threadId, sentAt: sentAtOf(m) };
    }
    const cand = await this.api<{ messages?: { id: string }[] }>(`/messages?maxResults=10&q=${encodeURIComponent(`in:sent newer_than:2d to:${hint.to[0] ?? ''}`)}`);
    for (const { id } of cand.messages ?? []) {
      const m = await this.api<GMessage>(`/messages/${id}?format=metadata&metadataHeaders=X-Arctavia-Send-Id`);
      if (header(m.payload, 'X-Arctavia-Send-Id') === marker) return { providerMessageId: id, providerThreadId: m.threadId, sentAt: sentAtOf(m) };
    }
    return null;
  }
}
