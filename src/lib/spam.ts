import { q, q1 } from './db';
import { externalActive, runSpamCheck } from './ai/index';
import { audit } from './audit';
import { normEmail } from './email';
import { ConflictError } from './errors';
import { mailProvider } from './mail';
import type { SpamItem } from './mail/types';
import { pushToAll } from './push';
import { maskKeys } from './keys';
import { normTitle } from './market/sources';
import { z } from 'zod';

/**
 * A Gmail Spam mappájának átnézése: ami valószínűleg valódi, nekünk szóló levél (pl. játék-pitch, futó beszélgetés),
 * azt jelezzük. Áthelyezni csak kézzel lehet („Nem spam”) – adathalász levelet így nem hozunk be véletlenül.
 */
const SCAN_EVERY_MIN = 30;

export type SpamCandidate = { id: string; from_addr: string; from_name: string; subject: string; snippet: string; sent_at: string | null; reason: string; found_at: string };

/** Játékbeküldésre / creatorra utaló jel: ilyenkor a tömeges küldőprogrammal (List-Unsubscribe) érkezett levél is átnézésre kerül. */
export const PITCH_SIGNAL = /(store\.steampowered\.com|steamcommunity\.com|itch\.io|meta\.com\/experiences|oculus\.com\/experiences|\bpitch(ing)?\b|\bpublish(er|ing)\b|\bour (vr |indie |new |upcoming )?game\b|\bdemo\b|playable|\btrailer\b|wishlist|press ?kit|steam key|\bcreator\b|youtube\.com\/(@|c\/|channel))/i;

/**
 * Előszűrés AI nélkül – csak a biztosan nem nekünk szóló tömeges levél esik ki. Dani 2026-12-16: valódi levél került a spambe, és az app nem szólt,
 * mert a régi szűrő a nem közvetlenül nekünk címzett (BCC-s, sok kiadónak egyszerre küldött) és a küldőprogrammal küldött pitch-et is kidobta.
 * Most: akivel már leveleztünk → mindig; nem tömeges levél → mindig (címzettől függetlenül); tömeges levél → csak ha játékbeküldésre / creatorra utal.
 */
export async function prefilter(items: SpamItem[]): Promise<{ item: SpamItem; known: boolean }[]> {
  const known = new Set((await q<{ a: string }>(`SELECT DISTINCT lower(from_addr) AS a FROM mail_messages WHERE direction = 'in' UNION SELECT DISTINCT lower(unnest(to_addrs)) FROM mail_messages WHERE direction = 'out'`)).map((r) => r.a));
  return items
    .filter((i) => known.has(i.from) || !i.bulk || PITCH_SIGNAL.test(`${i.subject}\n${i.bodyText}`))
    .map((item) => ({ item, known: known.has(item.from) }));
}

export async function scanSpam(opts: { force?: boolean; days?: number; viaChat?: boolean } = {}): Promise<{ checked: number; flagged: number } | null> {
  const p = mailProvider();
  if (!p.fetchSpam) return null;
  if (!opts.force) {
    const last = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'spam.last_scan'`);
    if (last && Date.now() - new Date(String(last.value)).getTime() < SCAN_EVERY_MIN * 60_000) return null;
  }
  await q(`INSERT INTO app_settings (key, value) VALUES ('spam.last_scan', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(new Date().toISOString())]);
  // 2026-12-20 (átnézés): az appban ismert (futó) levelezéseket mindig letöltjük – ott levélenként figyelünk (a második spambe került válasz se vesszen el)
  const seen = new Set((await q<{ provider_thread_id: string }>(`SELECT c.provider_thread_id FROM spam_candidates c WHERE c.provider = $1
      AND NOT EXISTS (SELECT 1 FROM mail_threads t WHERE t.provider_thread_id = c.provider_thread_id AND t.hidden_at IS NULL AND NOT t.internal)`, [p.name])).map((r) => r.provider_thread_id));
  const all = await p.fetchSpam(opts.days ?? 14, seen);                 // a már átnézett (ismeretlen) szálakat le sem tölti
  const fresh0 = all.filter((i) => !seen.has(i.providerThreadId));
  // 2026-12-19 (DUSTWIRE): ismert levelezésbe érkezett, de a Spam mappába került levél ne vesszen el – az emlékeztető megáll, és szólunk
  const knownReplies = await knownThreadSpam(p.name, fresh0);
  const fresh = fresh0.filter((i) => !knownReplies.has(i.providerThreadId));
  const cands = await prefilter(fresh);
  let flagged = 0;
  // a kiszűrteket is megjegyezzük (legit=false), hogy ne nézzük át újra
  for (const i of fresh.filter((f) => !cands.some((c) => c.item.providerThreadId === f.providerThreadId))) {
    await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,false,'Tömeges levél, játékbeküldésre utaló jel nélkül.') ON CONFLICT DO NOTHING`,
      [p.name, i.providerThreadId, i.from, i.fromName, i.subject.slice(0, 300), i.bodyText.replace(/\s+/g, ' ').slice(0, 300), i.sentAt]);
  }
  // külső AI módban a szabályalapú szűrő helyett a chat (Claude) dönt: a jelöltek „chatre várnak” (legit = NULL), a következő futás nézi át
  if (opts.viaChat ?? externalActive()) {
    for (const { item, known } of cands)
      await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason, body_excerpt, known_sender)
               VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,'',$8,$9) ON CONFLICT DO NOTHING`,
        [p.name, item.providerThreadId, item.from, item.fromName, item.subject.slice(0, 300), item.bodyText.replace(/\s+/g, ' ').slice(0, 300), item.sentAt,
          maskKeys(item.bodyText).slice(0, 3000), known]);
    return { checked: fresh.length, flagged: 0 };
  }
  for (let k = 0; k < cands.length; k += 10) {
    const batch = cands.slice(k, k + 10);
    const r = await runSpamCheck(batch.map(({ item }) => ({ id: item.providerThreadId, from: item.from, subject: item.subject, body: item.bodyText, attachments: item.attachments })));
    if (!r) continue;                       // AI-hiba: a következő körben újra próbáljuk (nem jegyezzük meg)
    for (const { item, known } of batch) {
      const v = r.items.find((x) => x.id === item.providerThreadId);
      if (!v) continue;
      const legit = v.legit;
      const reason = (known && legit ? 'Korábban már leveleztünk ezzel a címmel. ' : '') + v.reason;
      await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
        [p.name, item.providerThreadId, item.from, item.fromName, item.subject.slice(0, 300), item.bodyText.replace(/\s+/g, ' ').slice(0, 300), item.sentAt, legit, reason.slice(0, 400)]);
      if (legit) flagged++;
    }
  }
  if (flagged) {
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/levelek?f=spam' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['Lehet fontos levél a spamben', `${flagged} levél valószínűleg nem spam – nézd át.`]).catch(() => {});
    await pushToAll({ title: 'Lehet fontos levél a spamben', body: `${flagged} levél valószínűleg nem spam.`, url: '/levelek?f=spam' }).catch(() => {});
  }
  return { checked: fresh.length, flagged };
}

/**
 * Ismert (az appban már meglévő) levelezésbe érkezett spam-címkés levél: a partner válasza lehet. Áthelyezni továbbra is csak ember dönt
 * („Nem spam”), de: (1) a levél a Spam-ellenőrzés listájára kerül „valószínűleg valódi” jelöléssel; (2) a levelezés ki nem küldött, kézzel nem átírt
 * emlékeztető-tervezete elavul, és erre a levelünkre nem készül új emlékeztető; (3) értesítés Admin / Csapattagnak.
 */
export async function knownThreadSpam(provider: string, items: SpamItem[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!items.length) return out;
  const known = await q<{ id: string; provider_thread_id: string; subject: string }>(`SELECT id, provider_thread_id, subject FROM mail_threads
     WHERE provider_thread_id = ANY($1) AND hidden_at IS NULL AND NOT internal`, [items.map((i) => i.providerThreadId)]);
  for (const t of known) {
    const i = items.find((x) => x.providerThreadId === t.provider_thread_id)!;
    out.add(t.provider_thread_id);
    const prev = await q1<{ message_id: string | null }>(`SELECT message_id FROM spam_candidates WHERE provider = $1 AND provider_thread_id = $2`, [provider, i.providerThreadId]);
    // a korábban (levélazonosító nélkül) rögzített sornál csak megjegyezzük a mostani levelet – nem jelzünk újra ugyanarról
    if (prev && prev.message_id === null) { await q(`UPDATE spam_candidates SET message_id = $3 WHERE provider = $1 AND provider_thread_id = $2`, [provider, i.providerThreadId, i.messageId ?? null]); continue; }
    if (prev && (!i.messageId || prev.message_id === i.messageId)) continue;   // ezt a levelet már jeleztük
    const ins = await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason, message_id) VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$9)
        ON CONFLICT (provider, provider_thread_id) DO UPDATE SET from_addr = EXCLUDED.from_addr, from_name = EXCLUDED.from_name, subject = EXCLUDED.subject, snippet = EXCLUDED.snippet,
          sent_at = EXCLUDED.sent_at, legit = true, reason = EXCLUDED.reason, message_id = EXCLUDED.message_id, status = 'uj', decided_by = NULL, decided_at = NULL, found_at = now()
        RETURNING id`, [provider, i.providerThreadId, i.from, i.fromName, i.subject.slice(0, 300), i.bodyText.replace(/\s+/g, ' ').slice(0, 300), i.sentAt,
        'Egy futó levelezésünkbe érkezett – valószínűleg a partner válasza. Tedd vissza („Nem spam”), hogy a levelezésben is megjelenjen.', i.messageId ?? null]);
    if (!ins.length) continue;
    await q(`UPDATE drafts SET status = 'elavult', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv' AND source = 'utankovetes' AND NOT edited`, [t.id]);
    await q(`UPDATE mail_threads SET followup_for_message_id = last_message_id WHERE id = $1`, [t.id]);
    await audit({ action: 'spam_known_thread', entityType: 'thread', entityId: t.id, details: { from: i.from } });
    const title = 'Válasz került a spambe';
    const body = `„${t.subject.slice(0, 80)}” – a partner levele a Spam mappába került. Az emlékeztetőt megállítottam; tedd vissza („Nem spam”).`;
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/levelek?f=spam' FROM users WHERE active AND role IN ('admin', 'csapattag')`, [title, body]).catch(() => {});
    await pushToAll({ title, body, url: '/levelek?f=spam' }).catch(() => {});
  }
  return out;
}

export async function openSpamCandidates(): Promise<SpamCandidate[]> {
  return q<SpamCandidate>(`SELECT id, from_addr, from_name, subject, snippet, sent_at, reason, found_at FROM spam_candidates WHERE status = 'uj' AND legit ORDER BY sent_at DESC NULLS LAST LIMIT 50`);
}

/** „Nem spam” → vissza a Beérkezőbe (a következő szinkron behozza), vagy „Valóban spam” → eltűnik a listából. */
export async function decideSpam(id: string, rescue: boolean, userId: string): Promise<void> {
  const c = await q1<{ provider_thread_id: string; status: string }>(`SELECT provider_thread_id, status FROM spam_candidates WHERE id = $1`, [id]);
  if (!c) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levél.');
  if (c.status !== 'uj') return;
  if (rescue) {
    const p = mailProvider();
    if (!p.rescueSpam) throw new ConflictError('NO_SUPPORT', 'Ez a postafiók nem támogatja.');
    try { await p.rescueSpam(c.provider_thread_id); } catch (e) { throw new ConflictError('PROVIDER', (e as Error).message); }
  }
  await q(`UPDATE spam_candidates SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, rescue ? 'kimentve' : 'spam', userId]);
  await audit({ userId, action: rescue ? 'spam_rescued' : 'spam_confirmed', entityType: 'spam', entityId: id });
}

// ---------------------------------------------------------------------------------------------
// A chat (Claude) spam-ellenőrzése (Dani 2026-12-15) – csak javaslat; áthelyezni / elrejteni csak ember dönt, a Gmailből semmi nem törlődik
// ---------------------------------------------------------------------------------------------
/** A Gmail Spam mappájából a chatre váró levelek (a szabályalapú előszűrésen átjutottak). */
export async function spamFolderForChat(limit = 30) {
  const rows = await q<{ id: string; from_addr: string; from_name: string; subject: string; body_excerpt: string; snippet: string; sent_at: string | null; known_sender: boolean }>(
    `SELECT id, from_addr, from_name, subject, body_excerpt, snippet, sent_at, known_sender FROM spam_candidates WHERE legit IS NULL AND status = 'uj' ORDER BY sent_at DESC NULLS LAST LIMIT $1`, [limit]);
  return rows.map((r) => ({ id: r.id, from: r.from_addr, fromName: r.from_name, subject: r.subject, sentAt: r.sent_at, knownSender: r.known_sender, body: r.body_excerpt || r.snippet }));
}
export async function spamFolderOpen(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM spam_candidates WHERE legit IS NULL AND status = 'uj'`))!.n;
}

export const SpamIngest = z.object({
  folder: z.array(z.object({ id: z.string().uuid(), legit: z.boolean(), reason: z.string().trim().min(3).max(400) })).max(60),
});
/** A chat ítélete a Spam mappa leveleiről: legit = valószínűleg valódi, nekünk szóló levél → a Spam-ellenőrzés fülön jelenik meg (áthelyezni csak kézzel). */
export async function ingestSpamFolder(input: z.infer<typeof SpamIngest>, keyId: string) {
  const results: { id: string; ok: boolean; reason?: string }[] = [];
  let flagged = 0;
  for (const it of input.folder) {
    const r = await q1<{ id: string }>(`UPDATE spam_candidates SET legit = $2, reason = $3 WHERE id = $1 AND legit IS NULL AND status = 'uj' RETURNING id`, [it.id, it.legit, it.reason]);
    results.push(r ? { id: it.id, ok: true } : { id: it.id, ok: false, reason: 'Nincs ilyen, chatre váró levél (lehet, hogy már eldöntötték).' });
    if (r && it.legit) flagged++;
  }
  if (flagged) {
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/levelek?f=spam' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['Lehet fontos levél a spamben', `${flagged} levél valószínűleg nem spam – nézd át.`]).catch(() => {});
    await pushToAll({ title: 'Lehet fontos levél a spamben', body: `${flagged} levél valószínűleg nem spam.`, url: '/levelek?f=spam' }).catch(() => {});
  }
  await audit({ action: 'ingest_spam_folder', entityType: 'ingest_key', entityId: keyId, details: { ok: results.filter((r) => r.ok).length, flagged } });
  return { results, flagged };
}

export const SpamSuggestion = z.object({ verdict: z.enum(['spam', 'ketes']), reason: z.string().trim().min(3).max(300),
  /** Dani 2026-12-19: ingyen példányt kér egy NEM általunk kiadott játékból – a kért játék neve, szó szerint a levélből (→ magától spam, lásd autoSpamFreeCopy) */
  freeCopyOf: z.string().trim().min(2).max(80).optional() });
/**
 * Beérkezett levél: a chat spam- vagy kétes-gyanút jelez (a választerv-betöltéssel együtt). null = nem spam → a még el nem döntött javaslat törlődik.
 * Amiről ember már döntött, azt nem írja felül.
 */
export async function setSpamSuggestion(threadId: string, s: z.infer<typeof SpamSuggestion> | null) {
  if (s) await q(`UPDATE mail_threads SET spam_verdict = $2, spam_reason = $3, spam_suggested_at = now() WHERE id = $1 AND spam_decided IS NULL`, [threadId, s.verdict, s.reason]);
  else await q(`UPDATE mail_threads SET spam_verdict = NULL, spam_reason = '', spam_suggested_at = NULL WHERE id = $1 AND spam_decided IS NULL`, [threadId]);
}

export type InboxSpam = { id: string; subject: string; from_addr: string; from_name: string; verdict: 'spam' | 'ketes'; reason: string; suggested_at: string; last_at: string | null };
export async function inboxSpamSuggestions(): Promise<InboxSpam[]> {
  return q<InboxSpam>(`SELECT t.id, t.subject, coalesce(m.from_addr, '') AS from_addr, coalesce(m.from_name, '') AS from_name, t.spam_verdict AS verdict, t.spam_reason AS reason,
      t.spam_suggested_at AS suggested_at, t.last_message_at AS last_at
     FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id
    WHERE t.spam_verdict IS NOT NULL AND t.spam_decided IS NULL AND t.hidden_at IS NULL AND t.category = 'normal'
    ORDER BY t.spam_verdict = 'spam' DESC, t.last_message_at DESC NULLS LAST LIMIT 100`);
}

/**
 * Ember dönt a beérkezett spam-gyanúról. Spam → elrejtve („Elrejtett (hírlevél, kéretlen)” fül, nem igényel választ); kérésre a feladó minden
 * levele is oda kerül (feladói szabály). Nem spam → a javaslat törlődik, és a chat nem jelzi újra. A Gmailből semmi nem törlődik.
 */
export async function decideInboxSpam(threadId: string, isSpam: boolean, alsoSender: boolean, userId: string): Promise<void> {
  const t = await q1<{ id: string; from_addr: string | null; spam_decided: string | null }>(
    `SELECT t.id, m.from_addr, t.spam_decided FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [threadId]);
  if (!t) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levelezés.');
  if (isSpam) {
    await q(`UPDATE mail_threads SET category = 'tajekoztato', state = CASE WHEN state_overridden THEN state ELSE 'nem_igenyel' END, spam_decided = 'spam',
               spam_decided_at = now(), spam_decided_by = $2, updated_at = now() WHERE id = $1`, [threadId, userId]);
    await q(`UPDATE drafts SET status = 'elvetve', updated_at = now() WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
    if (alsoSender && t.from_addr)
      await q(`INSERT INTO sender_rules (pattern, category, created_by) VALUES ($1, 'tajekoztato', $2) ON CONFLICT (pattern) DO UPDATE SET category = 'tajekoztato'`, [normEmail(t.from_addr), userId]);
  } else {
    await q(`UPDATE mail_threads SET spam_verdict = NULL, spam_reason = '', spam_decided = 'nem_spam', spam_decided_at = now(), spam_decided_by = $2 WHERE id = $1`, [threadId, userId]);
  }
  await audit({ userId, action: isSpam ? 'inbox_spam_confirmed' : 'inbox_spam_rejected', entityType: 'thread', entityId: threadId, details: { alsoSender: isSpam && alsoSender } });
}

/**
 * Dani 2026-12-19 („Tegye be a spambe” → „Igen”): ha valaki egy NEM általunk kiadott játékból (pl. GTA VI) kér ingyen példányt, kulcsot vagy ajándékot,
 * a levelezés magától spam lesz (elrejtve, „Nem igényel választ”, a tervezet elvetve) – kattintás nélkül. A Gmailből semmi nem törlődik és nem kerül
 * a Gmail Spam mappájába (az 30 nap után töröl). Szűk és óvatos: a chat ítéletén túl az app is ellenőrzi, hogy
 *  - még nem írtunk ennek a feladónak (és ebbe a levelezésbe sem);
 *  - a kért játék neve szó szerint szerepel a levélben;
 *  - a játék nem a miénk (saját eladási adat vagy kiadható kulcs tartozik hozzá) – creator kulcskérése a MI játékunkra soha nem kerül ide.
 * Ha bármelyik nem teljesül, csak a szokásos javaslat marad (ember dönt). Visszanyitható: Levelek → Elrejtett.
 */
export async function autoSpamFreeCopy(threadId: string, game: string, keyId: string): Promise<{ hidden: boolean; reason?: string }> {
  const owner = await q1<{ id: string }>(`SELECT u.id FROM ingest_keys k JOIN users u ON u.id = k.created_by WHERE k.id = $1 AND u.active AND u.role = 'admin'`, [keyId]);
  if (!owner) return { hidden: false, reason: 'Csak admin kulcsával rejt el magától.' };
  const t = await q1<{ category: string; hidden_at: string | null; spam_decided: string | null; subject: string; from_addr: string | null }>(
    `SELECT t.category, t.hidden_at, t.spam_decided, t.subject, m.from_addr FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [threadId]);
  if (!t || !t.from_addr || t.category !== 'normal' || t.hidden_at || t.spam_decided) return { hidden: false, reason: 'A levelezésről már döntöttek, vagy nincs bejövő levél.' };
  if (await q1(`SELECT 1 FROM mail_messages WHERE thread_id = $1 AND direction = 'out' LIMIT 1`, [threadId])) return { hidden: false, reason: 'Ebbe a levelezésbe már írtunk – ember dönt.' };
  const from = normEmail(t.from_addr);
  if (await q1(`SELECT 1 FROM mail_messages WHERE direction = 'out' AND ($1 = ANY(SELECT lower(trim(regexp_replace(x, '^.*<([^>]+)>.*$', '\\1'))) FROM unnest(to_addrs || cc_addrs) x)) LIMIT 1`, [from]))
    return { hidden: false, reason: 'Ennek a feladónak már írtunk – ember dönt.' };
  const g = normTitle(game);
  if (g.length < 3) return { hidden: false, reason: 'Túl rövid játéknév.' };
  const texts = (await q<{ body_text: string }>(`SELECT body_text FROM mail_messages WHERE thread_id = $1 AND direction = 'in'`, [threadId])).map((m) => m.body_text);
  if (![t.subject, ...texts].some((x) => ` ${normTitle(x)} `.includes(` ${g} `))) return { hidden: false, reason: 'A kért játék neve nem szerepel szó szerint a levélben.' };
  const own = await q<{ norm_name: string; aliases: string[] }>(`SELECT g.norm_name, g.aliases FROM games g
      WHERE EXISTS (SELECT 1 FROM sales_monthly s WHERE s.game_id = g.id) OR EXISTS (SELECT 1 FROM game_keys k WHERE k.game_id = g.id)`);
  const ownNames = own.flatMap((o) => [o.norm_name, ...o.aliases]).map(normTitle).filter((n) => n.length >= 3);
  if (ownNames.some((n) => ` ${g} `.includes(` ${n} `) || ` ${n} `.includes(` ${g} `))) return { hidden: false, reason: 'Saját játékunkra kér példányt – ember dönt.' };
  await decideInboxSpam(threadId, true, false, owner.id);
  await audit({ userId: owner.id, action: 'auto_spam_free_copy', entityType: 'thread', entityId: threadId, details: { game, keyId } });
  return { hidden: true };
}

/** Hány spam-gyanús levélről kell dönteni – pontosan annyi, amennyi a Levelek → Spam-ellenőrzés oldalon látszik (a Ma „Még rád vár” sorához). */
export const spamTodoCount = async (): Promise<number> => {
  const [folder, inbox] = await Promise.all([openSpamCandidates(), inboxSpamSuggestions()]);
  return folder.length + inbox.length;
};
