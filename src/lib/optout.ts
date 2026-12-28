import { audit } from './audit';
import { q, q1 } from './db';
import { isTeamAddress, isValidEmail, normEmail } from './email';
import { ConflictError } from './errors';
import { pushToUsers } from './push';

/**
 * Leiratkozási lista (opt-out). Aki kérte, hogy ne keressük, annak:
 *  - creator-megkeresés nem készül és nem megy ki (a sorból sem),
 *  - utánkövető tervezet nem készül,
 *  - válaszlevél csak egyenként, tudatos megerősítéssel küldhető (pl. ha ő írt nekünk egy kérdéssel).
 * A bejövő levelekben felismert kérés csak JAVASLAT: ember hagyja jóvá (az app magától nem dönt, és nem válaszol rá).
 * Bejegyzés: teljes cím (anna@studio.com) vagy egész domain (@studio.com) – ingyenes levelezőnél domain nem adható meg.
 */
export type OptoutStatus = 'javaslat' | 'aktiv' | 'elvetve' | 'visszavonva';
export type Optout = { id: string; pattern: string; status: OptoutStatus; source: 'kezi' | 'valasz'; note: string; excerpt: string;
  thread_id: string | null; thread_subject: string | null; created_at: string; created_by_name: string | null; decided_at: string | null; decided_by_name: string | null };

/** Nyilvános (ingyenes) levelezők: itt egész domain tiltása mindenkit letiltana. */
const PUBLIC_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.ru', 'yandex.ru', 'qq.com', '163.com', 'freemail.hu', 'citromail.hu', 'vipmail.hu', 't-online.hu', 't-online.de']);

/** Bevitt cím / domain ellenőrzése és egységesítése. */
export function normalizePattern(input: string): string {
  const s = input.trim().toLowerCase().replace(/^mailto:/, '');
  if (s.startsWith('@') || /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s)) {
    const d = s.replace(/^@/, '');
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d)) throw new ConflictError('BAD_PATTERN', 'Érvénytelen domain.');
    if (PUBLIC_DOMAINS.has(d)) throw new ConflictError('PUBLIC_DOMAIN', `Ingyenes levelezőnél (@${d}) egész domain nem tiltható – add meg a teljes címet.`);
    if (isTeamAddress('x@' + d)) throw new ConflictError('TEAM', 'A saját csapat domainje nem tehető a listára.');
    return '@' + d;
  }
  const e = normEmail(s);
  if (!isValidEmail(e)) throw new ConflictError('BAD_PATTERN', 'Érvénytelen e-mail-cím.');
  if (isTeamAddress(e)) throw new ConflictError('TEAM', 'Csapattag címe nem tehető a listára.');
  return e;
}

// ---------------------------------------------------------------------------------------------
// Felismerés a levél szövegében (csak az új rész: az idézett előzményt és az aláírást levágjuk)
const QUOTE_START = [
  /^on .{3,200}wrote:\s*$/i, /^-{2,}\s*original message/i, /^_{5,}\s*$/, /^-{2,}\s*eredeti üzenet/i,
  /^(from|feladó|von|de|sent|küldve):\s/i, /írta:\s*$/i, /^-- ?$/,
];
export function newPartOf(body: string): string {
  const out: string[] = [];
  for (const line of body.replace(/\r/g, '').split('\n')) {
    if (QUOTE_START.some((r) => r.test(line.trim()))) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').trim().slice(0, 4000);
}
const OPTOUT_RE: RegExp[] = [
  // angol – első személyű kérés (a hírlevelek „unsubscribe” lábléce önmagában nem elég)
  /\bunsubscribe me\b/i, /\bplease unsubscribe\b/i, /\bopt me out\b/i,
  /\b(?:remove|take) (?:me|us) (?:off|from) (?:your |this |the |any |all )?(?:mailing |email |e-mail |contact |press |distribution |outreach )?(?:list|lists|database)\b/i,
  /\bi(?:'d| would)? (?:like|want|wish) to (?:unsubscribe|opt[ -]?out)\b/i,
  /\b(?:do not|don't|dont|stop|never) (?:contact|email|e-mail|emailing|e-mailing|contacting|messaging|message) (?:me|us)\b/i,
  /\bstop sending (?:me|us)\b/i, /\bno (?:more|further) (?:emails|e-mails|messages)\b/i,
  // magyar
  /leiratkoz(?:ni szeretnék|nék|om magam|tatni kér)|iratkoztass(?:on|anak) le/i,
  /töröl(?:jön|jenek|jék)[^.!?\n]{0,40}listá/i,
  /\bne (?:keressen|keressenek|írjon|írjanak|küldjön|küldjenek|zaklasson|zaklassanak)\b/i,
  /\bnem kérek (?:több |további )?(?:levelet|leveleket|e-?mailt|e-?maileket|megkeresést)/i,
];
/** A felismert kérés mondata (max. 200 karakter), vagy null. */
export function detectOptOut(body: string): string | null {
  const t = newPartOf(body);
  if (/^(?:unsubscribe|stop|remove me|leiratkozás|leiratkozom)[.!]*$/i.test(t)) return t;
  for (const re of OPTOUT_RE) {
    const m = re.exec(t);
    if (!m) continue;
    const start = Math.max(t.lastIndexOf('\n', m.index), t.lastIndexOf('. ', m.index)) + 1;
    const endN = t.indexOf('\n', m.index + m[0].length);
    const end = endN < 0 ? t.length : endN;
    return t.slice(start, end).trim().slice(0, 200);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
/** A megadott címek közül azok, amelyek (címmel vagy domainnel) aktívan a listán vannak. */
export async function optedOutAmong(addrs: string[]): Promise<string[]> {
  const list = [...new Set(addrs.map(normEmail).filter((a) => a.includes('@')))];
  if (!list.length) return [];
  const keys = [...new Set(list.flatMap((a) => [a, '@' + a.split('@')[1]]))];
  const rows = await q<{ pattern: string }>(`SELECT pattern FROM contact_optouts WHERE status = 'aktiv' AND pattern = ANY($1::text[])`, [keys]);
  const hit = new Set(rows.map((r) => r.pattern));
  return list.filter((a) => hit.has(a) || hit.has('@' + a.split('@')[1]));
}
/** Van-e a címre még eldöntetlen leiratkozási kérés – magától induló levél addig nem mehet neki (2026-12-28). */
export async function isOptoutSuggested(addr: string | null): Promise<boolean> {
  if (!addr) return false;
  const a = normEmail(addr);
  return !!(await q1(`SELECT 1 FROM contact_optouts WHERE status = 'javaslat' AND pattern = ANY($1::text[])`, [[a, '@' + a.split('@')[1]]]));
}
export async function isOptedOut(addr: string): Promise<boolean> { return (await optedOutAmong([addr])).length > 0; }
/** A creator e-mail-címe(i) közül van-e leiratkozott (üzleti cím, ill. e-mailnek látszó egyéb kontakt). */
export async function creatorOptedOut(creatorId: string): Promise<string | null> {
  const r = await q1<{ emails: string[] }>(`SELECT array_remove(array_cat(ARRAY[c.business_email],
      coalesce((SELECT array_agg(k.value) FROM creator_contacts k WHERE k.creator_id = c.id AND k.value LIKE '%@%'), '{}')), NULL) AS emails
    FROM creators c WHERE c.id = $1`, [creatorId]);
  const hit = await optedOutAmong((r?.emails ?? []).filter((e) => isValidEmail(normEmail(e))));
  return hit[0] ?? null;
}

/**
 * Egy szál bejövő leveleinek átnézése: felismert leiratkozási kérésből javaslat lesz (ugyanabból a levélből csak egyszer).
 * Automatikus levél (hírlevél, no-reply) és csapattag levele kimarad. Visszaadja az új javaslatok számát.
 */
export async function scanThreadForOptOuts(threadId: string, opts: { notify?: boolean } = {}): Promise<number> {
  const msgs = await q<{ id: string; from_addr: string; body_text: string }>(`SELECT m.id, m.from_addr, m.body_text FROM mail_messages m
    WHERE m.thread_id = $1 AND m.direction = 'in' AND NOT m.is_automated
      AND NOT EXISTS (SELECT 1 FROM contact_optouts o WHERE o.message_id = m.id) ORDER BY m.sent_at`, [threadId]);
  let created = 0;
  for (const m of msgs) {
    if (!isValidEmail(m.from_addr) || isTeamAddress(m.from_addr)) continue;
    const excerpt = detectOptOut(m.body_text);
    if (!excerpt) continue;
    const r = await q(`INSERT INTO contact_optouts (pattern, status, source, excerpt, thread_id, message_id) VALUES ($1, 'javaslat', 'valasz', $2, $3, $4)
      ON CONFLICT DO NOTHING RETURNING id`, [normEmail(m.from_addr), excerpt, threadId, m.id]);
    if (r.length) {
      created++;
      await audit({ action: 'optout_suggested', entityType: 'optout', entityId: (r[0] as { id: string }).id, details: { threadId } });
    }
  }
  if (created && opts.notify !== false) {
    const ids = (await q<{ id: string }>(`SELECT id FROM users WHERE active AND role IN ('admin', 'csapattag')`)).map((u) => u.id);
    const title = 'Leiratkozási kérés érkezett';
    const body = 'Valaki azt írta, hogy ne keressük többet. Nézd át, és hagyd jóvá (Beállítások → Leiratkozott címek).';
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT unnest($1::uuid[]), $2, $3, '/beallitasok/leiratkozas'`, [ids, title, body]).catch(() => {});
    await pushToUsers(ids, { title, body, url: '/beallitasok/leiratkozas' }).catch(() => {});
  }
  return created;
}

// ---------------------------------------------------------------------------------------------
// Kezelés (Admin és Csapattag)
export async function listOptouts(): Promise<Optout[]> {
  return q<Optout>(`SELECT o.id, o.pattern, o.status, o.source, o.note, o.excerpt, o.thread_id, t.subject AS thread_subject, o.created_at,
      cu.name AS created_by_name, o.decided_at, du.name AS decided_by_name
    FROM contact_optouts o LEFT JOIN mail_threads t ON t.id = o.thread_id LEFT JOIN users cu ON cu.id = o.created_by LEFT JOIN users du ON du.id = o.decided_by
    WHERE o.status IN ('javaslat', 'aktiv') OR o.decided_at > now() - interval '90 days'
    ORDER BY (o.status = 'javaslat') DESC, (o.status = 'aktiv') DESC, coalesce(o.decided_at, o.created_at) DESC LIMIT 500`);
}
export async function pendingOptoutCount(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM contact_optouts WHERE status = 'javaslat'`))?.n ?? 0;
}
/** A szálhoz tartozó élő javaslat / aktív bejegyzés (a levélnézet jelzéséhez). */
export async function threadOptouts(threadId: string, participants: string[]): Promise<{ suggestion: Optout | null; active: string[] }> {
  const s = await q1<Optout>(`SELECT o.id, o.pattern, o.status, o.source, o.note, o.excerpt, o.thread_id, NULL AS thread_subject, o.created_at,
      NULL AS created_by_name, o.decided_at, NULL AS decided_by_name FROM contact_optouts o WHERE o.thread_id = $1 AND o.status = 'javaslat' ORDER BY o.created_at LIMIT 1`, [threadId]);
  return { suggestion: s ?? null, active: await optedOutAmong(participants) };
}

/** Kézi felvétel: azonnal aktív. Ha ugyanerre élő javaslat volt, azt hagyja jóvá. */
export async function addOptout(input: string, note: string, userId: string): Promise<string> {
  const pattern = normalizePattern(input);
  const live = await q1<{ id: string; status: OptoutStatus }>(`SELECT id, status FROM contact_optouts WHERE pattern = $1 AND status IN ('javaslat', 'aktiv')`, [pattern]);
  if (live?.status === 'aktiv') throw new ConflictError('EXISTS', `${pattern} már a listán van.`);
  if (live) { await decideOptout(live.id, true, userId); return live.id; }
  const r = await q1<{ id: string }>(`INSERT INTO contact_optouts (pattern, status, source, note, created_by, decided_by, decided_at) VALUES ($1, 'aktiv', 'kezi', $2, $3, $3, now()) RETURNING id`,
    [pattern, note.trim().slice(0, 300), userId]);
  await audit({ userId, action: 'optout_added', entityType: 'optout', entityId: r!.id, details: { pattern } });
  return r!.id;
}
/** Javaslat jóváhagyása / elvetése. */
export async function decideOptout(id: string, approve: boolean, userId: string) {
  const r = await q1<{ pattern: string }>(`UPDATE contact_optouts SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'javaslat' RETURNING pattern`,
    [id, approve ? 'aktiv' : 'elvetve', userId]);
  if (!r) throw new ConflictError('NOT_PENDING', 'Ezt a javaslatot közben már elbírálták – frissítsd az oldalt.');
  await audit({ userId, action: approve ? 'optout_approved' : 'optout_rejected', entityType: 'optout', entityId: id, details: { pattern: r.pattern } });
}
/** Levétel a listáról (pl. tévedés, vagy újra kéri a kapcsolatot). */
export async function removeOptout(id: string, userId: string) {
  const r = await q1<{ pattern: string }>(`UPDATE contact_optouts SET status = 'visszavonva', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'aktiv' RETURNING pattern`, [id, userId]);
  if (!r) throw new ConflictError('NOT_ACTIVE', 'Ez a cím már nincs a listán.');
  await audit({ userId, action: 'optout_removed', entityType: 'optout', entityId: id, details: { pattern: r.pattern } });
}
