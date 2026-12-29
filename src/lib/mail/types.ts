// Cserélhető levelezőszolgáltató-adapter felülete.

export type ProviderAttachment = { name: string; size: number; mimeType: string };

export type ProviderMessage = {
  providerMessageId: string;
  providerThreadId: string;
  rfc822MessageId: string | null;
  direction: 'in' | 'out';
  from: string;
  fromName: string;
  replyTo: string | null;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  bodyText: string;
  attachments: ProviderAttachment[];
  isAutomated: boolean;
  sentAt: Date;
  /** a postafiókban olvasatlan (Gmail: UNREAD címke) */
  unread?: boolean;
};

export type ProviderThread = { providerThreadId: string; subject: string; messages: ProviderMessage[]; historyId?: string | null };
/** Szinkron eredménye: a megváltozott szálak; `limited` = a szolgáltató kvótája miatt félbehagyva (a következő körben folytatódik). */
export type FetchResult = { threads: ProviderThread[]; limited: boolean; skipped: number };
export class ProviderRateLimitError extends Error { constructor(msg = 'A levelezőszolgáltató kvótája átmenetileg kimerült.') { super(msg); this.name = 'ProviderRateLimitError'; } }

export type OutgoingMessage = {
  providerThreadId: string;
  inReplyTo: { providerMessageId: string; rfc822MessageId: string | null };
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  /** Egyedi azonosító; a levél fejlécébe kerül, ezzel ellenőrizzük vissza a bizonytalan küldést. */
  marker: string;
};

export type ProviderStatus = { provider: string; connected: boolean; account: string | null; detail: string };

/** Időtúllépés: a küldés eredménye bizonytalan, újrapróbálás előtt vissza kell ellenőrizni. */
export class ProviderTimeoutError extends Error {
  constructor(msg = 'A levelezőszolgáltató nem válaszolt időben.') { super(msg); this.name = 'ProviderTimeoutError'; }
}
/** Biztosan sikertelen küldés (a szolgáltató elutasította). */
export class ProviderSendError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ProviderSendError'; }
}

export interface MailProvider {
  readonly name: string;
  status(): Promise<ProviderStatus>;
  canSendAs(from: string): Promise<boolean>;
  /** Az inbox szálai (bejövő + saját válaszok) a megadott időszakból. */
  /** `known`: már letöltött szálak historyId-ja – a változatlanokat nem kell újra letölteni. */
  fetchThreads(opts: { sinceDays: number; known?: Map<string, string | null> }): Promise<FetchResult>;
  send(msg: OutgoingMessage): Promise<{ providerMessageId: string; providerThreadId: string }>;
  /** Visszaellenőrzés az elküldött levelek között a marker alapján. */
  findSentByMarker(marker: string, hint: { to: string[]; subject: string }): Promise<{ providerMessageId: string; providerThreadId?: string; sentAt?: Date } | null>;
  /** Teljes import: szálazonosítók lapozva (spam és kuka nélkül). */
  listThreadIds?(pageToken: string | null): Promise<{ ids: string[]; next: string | null; estimate: number | null }>;
  /** Egy szál letöltése (null, ha már nem létezik). */
  fetchThread?(providerThreadId: string): Promise<ProviderThread | null>;
  /** Változáskövetés (Gmail History API): a jelenlegi pont, és a megváltozott szálak egy pont óta (null = a pont túl régi). */
  currentCursor?(): Promise<string>;
  changesSince?(cursor: string): Promise<{ threadIds: string[]; cursor: string } | null>;
  /** Olvasatlannak jelölés (kézi művelet). */
  markUnread?(providerThreadId: string, providerMessageId: string): Promise<boolean>;
  /** Olvasottnak jelölés a postafiókban (Gmail: gmail.modify jogosultság kell). */
  /** messageIds: csak ezek a levelek (2026-12-20: a még be nem szinkronizált új levél ne legyen olvasott) */
  markRead?(providerThreadId: string, messageIds?: string[]): Promise<boolean>;
  /** Naptáresemény Meet-linkkel, meghívóval (Google Naptár: calendar.events jogosultság kell). */
  createEvent?(ev: CalendarEventInput): Promise<CalendarEventResult>;
  /** A Spam mappa friss levelei (csak olvasás, ellenőrzéshez). */
  /** skip: a már átnézett szálak – ezeket le sem kell tölteni */
  fetchSpam?(sinceDays: number, skip?: Set<string>): Promise<SpamItem[]>;
  /** „Nem spam”: vissza a Beérkező levelek közé (Gmail: gmail.modify kell). */
  rescueSpam?(providerThreadId: string): Promise<boolean>;
  /** Egy melléklet tartalma név alapján (pl. PDF pitch deck), méretkorláttal. */
  fetchAttachment?(providerMessageId: string, name: string, maxBytes: number, /** azonos nevűek közül hányadik (0-tól) */ nth?: number): Promise<Uint8Array | null>;
  /** Megvannak-e a csatlakoztatáskor megadott jogosultságok. */
  scopes?(): Promise<{ modify: boolean; calendar: boolean }>;
}

export type CalendarEventInput = { requestId: string; title: string; description: string; start: string; end: string; timeZone: string; attendees: string[] };
export type CalendarEventResult = { eventId: string; htmlLink: string | null; meetLink: string | null };

export type SpamItem = { providerThreadId: string; /** a legutolsó (spam) levél azonosítója – levélenkénti figyeléshez */ messageId?: string; from: string; fromName: string; to: string[]; cc: string[]; subject: string; bodyText: string; sentAt: Date; bulk: boolean; attachments: string[] };
