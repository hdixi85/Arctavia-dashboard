import { isInternalOut, lastRealMessage } from './internal-out';
import { asksFinishedGameData, asksQuest, ignoresReceivedKey, KEY_IGNORED_ERROR, NO_BUILD_ERROR, noBuildThreads, PC_QUEST_ERROR, pcOnlyThreads } from './build-detect';
import { runBriefingItem } from './ai/index';
import { guardInventedFigures } from './ai/guard';
import type { BriefingItemAI } from './ai/types';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { deckTextsFor } from './decks';
import { draftTags } from './draft-tags';
import { CLEAR_PENDING, defaultRecipients, type MessageRow, syncInbox } from './inbox';
import { incompleteParts } from './placeholders';
import { draftAbout } from './reply-gist';
import { getSendConfig } from './settings';
import { aiGate } from './ai/budget';
import { quoteFound } from './tracking';
import { companyRuleLines, RULES_HEADER } from './reply-rules';

/**
 * „Van új?” (csak gombnyomásra): az olvasatlan, válaszra váró levélszálakat az erősebb modell a játék TELJES előzményével
 * (minden szál, deck, Márk belső jegyzetei, adatlap) értékeli: prioritás, lényeg, javasolt teendő, kulcsszámok idézettel,
 * figyelmeztetések; és megírja a választ, ami a szál tervezete lesz (kézzel szerkesztett tervezetet nem ír felül).
 * Ugyanarra a levélre nem fut újra (költség). Kiküldés a Ma oldal „Minden OK” gombjával, egy megerősítéssel.
 */
export const MAX_ITEMS = 12;
export type BriefItem = BriefingItemAI & { threadId: string; lastMessageId: string; subject: string; gameId: string | null; gameName: string | null; draftId: string | null;
  draftEdited: boolean; links: { label: string; url: string }[]; stale?: boolean; reused?: boolean;
  /** a választervben kitöltetlen rész maradt → nem lett tervezet, a szál AI-feldolgozásra vár */
  replyIncomplete?: string[] };

export async function contextFor(threadId: string) {
  const t = await q1<{ id: string; subject: string; game_id: string | null; last_message_id: string }>(`SELECT id, subject, game_id, last_message_id FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) return null;
  const threadIds = t.game_id ? (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE game_id = $1`, [t.game_id])).map((r) => r.id) : [threadId];
  const msgs = await q<MessageRow & { internal: boolean; subj: string; thread_id: string }>(`SELECT m.*, th.internal, th.subject AS subj FROM mail_messages m JOIN mail_threads th ON th.id = m.thread_id
    WHERE m.thread_id = ANY($1) ORDER BY m.sent_at, m.created_at`, [threadIds]);
  const decks = (await Promise.all(threadIds.map((id) => deckTextsFor(id)))).flat();
  const game = t.game_id ? await q1<{ name: string; stage: string; next_step: string }>(`SELECT name, stage, next_step FROM games WHERE id = $1`, [t.game_id]) : null;
  const facts = t.game_id ? await q<{ field: string; value: string; kind: string }>(`SELECT field, value, kind FROM game_facts WHERE game_id = $1 AND superseded_at IS NULL`, [t.game_id]) : [];
  const recent = msgs.slice(-24);
  const rules = await companyRuleLines();
  const text = [
    rules.length ? `${RULES_HEADER}\n${rules.join('\n')}` : '',
    `Game: ${game?.name ?? t.subject}`, game ? `Current stage: ${game.stage}; next step: ${game.next_step || '-'}` : '',
    facts.length ? `<data>\n${facts.map((f) => `${f.field}: ${f.value} (${f.kind})`).join('\n')}\n</data>` : '',
    `THREAD TO ANSWER: "${t.subject}" (the last message in it is the new one)`,
    ...recent.map((m) => `<${m.internal ? 'note' : 'email'} thread="${m.thread_id === threadId ? 'THIS' : 'other'}" direction="${m.internal ? 'internal (Márk / team)' : m.direction === 'in' ? 'partner' : 'Arctavia'}" from="${m.from_addr.replace(/[<>"]/g, '')}" date="${new Date(m.sent_at).toISOString().slice(0, 10)}" subject="${m.subj.replace(/[<>"]/g, '')}">\n${m.body_text.slice(0, m.thread_id === threadId ? 6000 : 1500).replace(/<\/?(email|deck|data|note)[^>]*>/gi, '')}\n</${m.internal ? 'note' : 'email'}>`),
    ...decks.map((d) => `<deck file="${d.name.replace(/[<>"]/g, '')}">\n${d.text.slice(0, 8000).replace(/<\/?(email|deck|data|note)[^>]*>/gi, '')}\n</deck>`),
  ].filter(Boolean).join('\n\n');
  return { t, text, msgs, decks, game, sources: [...msgs.map((m) => m.body_text), ...decks.map((d) => d.text), ...facts.map((f) => f.value), t.subject] };
}

/** A választ a szál tervezetébe teszi (új verzió). Kézzel szerkesztett tervezetet nem ír felül. Az utánkövetés az marad (különben a küldés elavultnak látná). */
async function applyReply(threadId: string, body: string, lang: string, summary: string, expectInbound?: string | null): Promise<{ draftId: string | null; edited: boolean; stale?: boolean }> {
  const cfg = await getSendConfig();
  return tx(async (c) => {
    // QA 2026-12-18: a chat a régebbi levélre írt választ – ha közben új bejövő levél jött, a zár alatt is ellenőrizzük (különben a régi levélre írt
    // szöveg az újra menne ki). expectInbound = a chat által látott utolsó bejövő levél Gmail-azonosítója.
    // zárolási sorrend: előbb a tervezet, utána a szál – ugyanaz, mint a küldésnél (approveAndSend), hogy ne akadjanak össze
    const d = (await c.query<{ id: string; version: number; edited: boolean; to_addrs: string[]; cc_addrs: string[]; reply_all: boolean; reply_to_message_id: string; source: string }>(
      `SELECT id, version, edited, to_addrs, cc_addrs, reply_all, reply_to_message_id, source FROM drafts WHERE thread_id = $1 AND status = 'aktiv' FOR UPDATE`, [threadId])).rows[0];
    if (expectInbound !== undefined) {
      const cur = (await c.query<{ p: string | null }>(`SELECT (SELECT m.provider_message_id FROM mail_messages m WHERE m.id = t.last_inbound_id) AS p FROM mail_threads t WHERE t.id = $1 FOR UPDATE`, [threadId])).rows[0];
      if ((cur?.p ?? null) !== (expectInbound ?? null)) return { draftId: null, edited: false, stale: true };
    }
    const pending = d ? (await c.query(`SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = $1 AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt')`, [d.id])).rowCount : 0;
    if (d && (d.edited || pending)) return { draftId: d.id, edited: true };
    // a válasz mindig a szál legutolsó bejövő levelére szól (ugyanaz, amit a küldés frissnek tekint: mail_threads.last_inbound_id)
    const lastIn = (await c.query<MessageRow>(`SELECT m.* FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [threadId])).rows[0];
    // QA 2. rész (2026-12-20): nyitott tesztelés utáni visszajelzésnél, ha a levelezés utolsó levele a miénk (pl. „kipróbáljuk”), és az a visszajelzés
    // előtt ment ki, a tervezet arra épül (mint az emlékeztető) – különben a küldés „új levél érkezett” miatt tiltva maradna. Címzett: a partner (lastIn).
    const fbAt = (await c.query<{ at: string | null }>(`SELECT max(created_at) AS at FROM qa_feedback WHERE thread_id = $1 AND status = 'var'`, [threadId])).rows[0]?.at ?? null;
    const fbTarget = fbAt ? (await c.query<{ id: string }>(`SELECT m.id FROM mail_messages m WHERE m.id = $1 AND m.direction = 'out' AND m.sent_at <= $2`,
        [await lastRealMessage(threadId, cfg.fromAddress, c), fbAt])).rows[0]?.id ?? null : null;   // belső továbbításra nem épülhet (2026-12-26)
    if (d) {
      const v = d.version + 1;
      // 2026-12-15 (Battle Chicks): az átírt tervezet eddig a régi levélre és a régi címzettekre szólt → a küldés „elavult” miatt tiltva maradt.
      // Ha közben újabb bejövő levél jött, a tervezet arra szóljon, a rendszer által adott címzettekkel (kézzel szerkesztetthez nem nyúlunk – lásd fent).
      const target = fbTarget ?? lastIn?.id;
      const retarget = d.source !== 'utankovetes' && !!lastIn && d.reply_to_message_id !== target;
      const r = retarget ? defaultRecipients(lastIn, false, cfg.fromAddress) : { to: d.to_addrs, cc: d.cc_addrs };
      const replyAll = retarget ? false : d.reply_all;
      await c.query(`UPDATE drafts SET body = $2, lang = $3, summary = $4, version = $5, tags = $6, source = CASE WHEN source IN ('utankovetes', 'kezi') THEN source ELSE 'ai' END, ai_fallback = false,
          auto_category = NULL, closing = NULL, reply_to_message_id = $7, to_addrs = $8, cc_addrs = $9, reply_all = $10,
          -- 2026-12-19: a kockázati jelölés és a döntési határidő a régi bejövő levélé volt – új levélre szóló tervezetnél nem marad rajta
          -- (az új levelet a szerveroldali jogi / pénzügyi ellenőrzés a küldés előtt ugyanúgy megnézi). Ugyanarra a levélre írt szövegnél megmarad.
          risk_flags = CASE WHEN $11 THEN '{}'::text[] ELSE risk_flags END, risk_note = CASE WHEN $11 THEN '' ELSE risk_note END,
          decision_deadline = CASE WHEN $11 THEN NULL ELSE decision_deadline END, updated_at = now() WHERE id = $1`,
        [d.id, body, lang, summary.slice(0, 300), v, draftTags(body), retarget ? target : d.reply_to_message_id, r.to, r.cc, replyAll, retarget]);
      await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1,$2,$3,$4,$5,$6)`, [d.id, v, body, r.to, r.cc, replyAll]);
      if (retarget) await audit({ action: 'draft_retargeted', entityType: 'draft', entityId: d.id, details: { from: d.reply_to_message_id, to: target } }, c);
      await c.query(`UPDATE mail_threads SET ${CLEAR_PENDING} WHERE id = $1`, [threadId]);
      return { draftId: d.id, edited: false };
    }
    const t = (await c.query<{ subject: string; state: string; state_overridden: boolean; last_message_id: string | null; last_inbound_id: string | null }>(
      `SELECT subject, state, state_overridden, last_message_id, last_inbound_id FROM mail_threads WHERE id = $1 FOR UPDATE`, [threadId])).rows[0];
    if (!lastIn) return { draftId: null, edited: false };
    // 2026-12-17: amíg a chat dolgozott, válaszoltunk (pl. a Gmailből), vagy ember lezárta a levelezést → nem nyitjuk újra, nem készül új tervezet
    // 2026-12-20 (átnézés): a csak csapatnak szóló belső továbbítás (az info@-ról) nem válasz (PR #90) – különben a chat válasza minden futásban elveszne
    // QA 2. rész (2026-12-20): nyitott tesztelés utáni visszajelzésnél a visszajelzés létrejötte ELŐTT küldött levelünk (pl. „kipróbáljuk”) nem válasz rá
    const outs = t.last_message_id !== t.last_inbound_id ? (await c.query<{ from_addr: string; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[] }>(
      `SELECT from_addr, to_addrs, cc_addrs, bcc_addrs FROM mail_messages WHERE thread_id = $1 AND direction = 'out' AND sent_at >= $2 AND ($3::timestamptz IS NULL OR sent_at > $3)
          -- 2026-12-28: a partner levele előtt rögzített levelünk nem válasz rá (egyszerre írtunk, vagy a levele a spamből került elő)
          AND created_at >= (SELECT li.created_at FROM mail_messages li WHERE li.id = $4)`,
      [threadId, lastIn.sent_at, fbAt, lastIn.id])).rows : [];
    const realReply = outs.some((m) => !isInternalOut({ ...m, direction: 'out' }, cfg.fromAddress));
    if (realReply || (t.state_overridden && t.state !== 'valaszra_var')) return { draftId: null, edited: true };
    const r = defaultRecipients(lastIn, false, cfg.fromAddress);
    const ins = await c.query<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, source, tags)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,'ai',$9) RETURNING id`, [threadId, fbTarget ?? lastIn.id, lang, summary.slice(0, 300), /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`, body, r.to, r.cc, draftTags(body)]);
    await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1, 1, $2, $3, $4, false)`, [ins.rows[0].id, body, r.to, r.cc]);
    await c.query(`UPDATE mail_threads SET state = 'valaszra_var', ${CLEAR_PENDING} WHERE id = $1`, [threadId]);
    return { draftId: ins.rows[0].id, edited: false };
  });
}

async function briefThread(threadId: string): Promise<BriefItem | null> {
  const ctx = await contextFor(threadId);
  if (!ctx) return null;
  const prev = await q1<{ data: BriefItem }>(`SELECT data FROM briefing_items WHERE thread_id = $1 AND last_message_id = $2`, [threadId, ctx.t.last_message_id]);
  if (prev) {
    const d = await q1<{ id: string; edited: boolean }>(`SELECT id, edited FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
    return { ...prev.data, draftId: d?.id ?? null, draftEdited: !!d?.edited, reused: true };
  }
  const ai = await runBriefingItem(ctx.text, threadId);
  if (!ai) return null;
  return storeBriefItem(threadId, ctx, ai, 'app');
}

/** Az AI (az app vagy a chat) eredményének ellenőrzött tárolása – ugyanazok a szabályok, bárhonnan jön. */
async function storeBriefItem(threadId: string, ctx: NonNullable<Awaited<ReturnType<typeof contextFor>>>, ai: BriefingItemAI, source: 'app' | 'chat', expectInbound?: string | null): Promise<BriefItem & { stale?: boolean; written?: boolean }> {
  // csak ellenőrizhető szám / figyelmeztetés marad (szó szerinti idézet a levelekben vagy a deckben)
  const texts = [...ctx.msgs.map((m) => m.body_text), ...ctx.decks.map((d) => d.text)];
  const metrics = ai.metrics.filter((m) => m.quote && quoteFound(m.quote, texts));
  const warnings = ai.warnings.filter((w) => w.quote && quoteFound(w.quote, texts));
  const guarded = ai.needsReply && ai.reply.trim() ? guardInventedFigures(ai.reply, ctx.sources, ai.replyLang || 'en').body : '';
  // V1.8: kitöltetlen rész (pl. [date], [amount] a kitalált szám helyén) nem kerülhet tervezetbe – a szál AI-feldolgozásra vár
  const incomplete = guarded ? incompleteParts(guarded) : [];
  // Dani 2026-12-26: PC-s játéknál a Quest-build kérése hibás válasz – a Claude újraírja (mint a kitöltetlen részt)
  if (guarded && asksQuest(guarded) && (await pcOnlyThreads([threadId])).has(threadId)) incomplete.push(PC_QUEST_ERROR);
  // Dani 2026-12-26: ötlet-szakaszban lévő projekttől nem kérünk olyat, ami még nem létezhet
  if (guarded && asksFinishedGameData(guarded) && (await noBuildThreads([threadId])).has(threadId)) incomplete.push(NO_BUILD_ERROR);
  // Dani 2026-12-26 (Minta Stúdió): kaptunk promókódot, a válasz mégis buildet kért, és a kódot nem is említette
  if (guarded && await ignoresReceivedKey(threadId, guarded)) incomplete.push(KEY_IGNORED_ERROR);
  const reply = incomplete.length ? '' : guarded;
  if (incomplete.length) {
    await q(`UPDATE mail_threads SET ai_pending_at = now(), ai_pending_reason = 'nem_teljes',
        ai_pending_attempts = CASE WHEN ai_pending_message_id = last_inbound_id THEN ai_pending_attempts + 1 ELSE 1 END, ai_pending_message_id = last_inbound_id
      WHERE id = $1 AND state = 'valaszra_var' AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = $1 AND d.status = 'aktiv')`, [threadId]);
    await audit({ action: 'ai_pending', entityType: 'thread', entityId: threadId, details: { reason: 'nem_teljes', source, parts: incomplete.slice(0, 5) } });
  }
  const applied: { draftId: string | null; edited: boolean; stale?: boolean } = reply ? await applyReply(threadId, reply, ai.replyLang || 'en', draftAbout(reply, ai.replySummary, ai.summary), expectInbound) : { draftId: null, edited: false };
  // közben új levél jött: semmit nem tárolunk – a szál a következő körben az új levéllel együtt kerül a chathez
  if (applied.stale) return { ...ai, reply: '', metrics, warnings, threadId, lastMessageId: ctx.t.last_message_id, subject: ctx.t.subject, gameId: ctx.t.game_id, gameName: ctx.game?.name ?? null,
    draftId: null, draftEdited: false, links: [], stale: true };
  const links = (await q<{ kind: string; url: string }>(`SELECT kind, url FROM game_links WHERE game_id = $1 ORDER BY kind LIMIT 6`, [ctx.t.game_id])).map((l) => ({ label: l.kind, url: l.url }));
  const item: BriefItem = { ...ai, reply, metrics, warnings, threadId, lastMessageId: ctx.t.last_message_id, subject: ctx.t.subject, gameId: ctx.t.game_id, gameName: ctx.game?.name ?? null,
    draftId: applied.draftId, draftEdited: applied.edited, links, ...(incomplete.length ? { replyIncomplete: incomplete } : {}) };
  await q(`INSERT INTO briefing_items (thread_id, last_message_id, data, draft_id, source) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (thread_id, last_message_id) DO UPDATE SET data = EXCLUDED.data, draft_id = EXCLUDED.draft_id, source = EXCLUDED.source, created_at = now()`,
    [threadId, ctx.t.last_message_id, JSON.stringify(item), applied.draftId, source]);
  // written: ez a betöltés írta a tervezet szövegét (csak ilyenkor kaphat témát – QA 2026-12-18)
  return { ...item, written: !!applied.draftId && !applied.edited };
}

/**
 * Külső AI mód: a chat által írt összefoglaló + választerv betöltése egy szálhoz (Gmail-szál azonosító szerint).
 * Ugyanazok az ellenőrzések, mint az appban: a kulcsszám / figyelmeztetés csak szó szerinti idézettel marad, a kitalált összeg
 * nem kerül tervezetbe (a szál AI-feldolgozásra vár, és a chat újra megkapja), a címzettet a rendszer adja, kézzel szerkesztett tervezetet nem ír felül. Ha közben új levél jött, kihagyja.
 */
export async function ingestBriefItem(providerThreadId: string, expectLastInbound: string | null, ai: BriefingItemAI): Promise<{ ok: boolean; reason?: string; threadId?: string; stored?: boolean; noReply?: boolean;
  /** a chat szövege NEM került a tervezetbe (kézzel átírt / küldés alatt lévő tervezet, vagy közben válaszoltunk) – ilyenkor a chat témája sem vonatkozhat rá */
  draftKept?: boolean;
  /** ez a betöltés írta a tervezet szövegét – csak ilyenkor kaphat témát (QA 2026-12-18) */
  written?: boolean; draftId?: string }> {
  const t = await q1<{ id: string; last_inbound_provider: string | null; hidden_at: string | null }>(`SELECT t.id, t.hidden_at,
      (SELECT m.provider_message_id FROM mail_messages m WHERE m.id = t.last_inbound_id) AS last_inbound_provider FROM mail_threads t WHERE t.provider_thread_id = $1`, [providerThreadId]);
  if (!t) return { ok: false, reason: 'Ismeretlen szál (még nincs szinkronizálva az appba).' };
  if (t.hidden_at) return { ok: false, reason: 'A szál el van rejtve az appban.', threadId: t.id };
  if ((expectLastInbound ?? null) !== (t.last_inbound_provider ?? null)) return { ok: false, reason: 'Közben új levél jött a szálba – újra kell írni.', threadId: t.id };
  const ctx = await contextFor(t.id);
  if (!ctx) return { ok: false, reason: 'A szál nem olvasható.', threadId: t.id };
  const item = await storeBriefItem(t.id, ctx, ai, 'chat', expectLastInbound);
  if (item.stale) return { ok: false, reason: 'Közben új levél jött a szálba – újra kell írni.', threadId: t.id };
  if (!ai.needsReply) {
    // az elavult (régebbi levélre szóló, kézzel nem szerkesztett) tervezet nem küldhető, és nem kell válasz → elavult lesz
    await q(`UPDATE drafts d SET status = 'elavult', updated_at = now() FROM mail_threads t WHERE d.thread_id = $1 AND t.id = d.thread_id AND d.status = 'aktiv'
        AND NOT d.edited AND d.source <> 'utankovetes' AND d.reply_to_message_id IS DISTINCT FROM t.last_inbound_id
        AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`, [t.id]);
    // Dani 2026-12-16: „ha nem igényel választ … eltűnik tőlünk, és a levelezésünkben olvasott lesz”. A chat saját, kézzel nem szerkesztett
    // tervezete (source = 'ai') a mostani döntéssel elvetett lesz – a „Visszasorolom” visszaállítja. Ember írta / átírta, emlékeztető vagy
    // küldés alatt lévő tervezethez nem nyúl, és a kézzel visszanyitott levelezéshez sem.
    await q(`UPDATE drafts d SET status = 'elvetve', updated_at = now() FROM mail_threads t WHERE d.thread_id = $1 AND t.id = d.thread_id AND d.status = 'aktiv'
        AND NOT d.edited AND d.source = 'ai' AND NOT t.state_overridden
        AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`, [t.id]);
    // Hibajavítás (Dani 2026-12-18): az emlékeztető-tervezet (source = 'utankovetes') is elvetett lesz, ha a chat szerint nem kell –
    // pl. a levelünk elutasítás / lezárás volt. Ember átírta, küldés alatt lévő, vagy kézzel visszanyitott levelezésnél nem nyúl hozzá.
    await q(`UPDATE drafts d SET status = 'elvetve', updated_at = now() FROM mail_threads t WHERE d.thread_id = $1 AND t.id = d.thread_id AND d.status = 'aktiv'
        AND NOT d.edited AND d.source = 'utankovetes' AND NOT t.state_overridden
        AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`, [t.id]);
    // A chat szerint nem kell válasz → ugyanaz, mint az app saját feldolgozásánál: „Nem igényel választ” JAVASLAT (ember visszanyithatja),
    // és már nem „AI-feldolgozásra vár”. Nem nyúl hozzá, ha ember kézzel nyitotta vissza, vagy ha még van élő (ember írta / emlékeztető) tervezet.
    // Az olvasottságot az automatikus olvasottság intézi („Csak ami nem kell” módban olvasott lesz, itt és a Gmailben).
    const moved = await q(`UPDATE mail_threads SET state = 'nem_igenyel', no_reply_suggested = true, no_reply_reason = $2, ${CLEAR_PENDING}, updated_at = now()
        WHERE id = $1 AND state = 'valaszra_var' AND NOT state_overridden AND category = 'normal'
          AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = $1 AND d.status = 'aktiv') RETURNING id`,
      [t.id, (ai.suggestedAction || ai.waitingFor || 'A chat szerint nem kell válasz.').slice(0, 300)]);
    if (moved.length) await audit({ action: 'chat_no_reply_suggested', entityType: 'thread', entityId: t.id, details: {} });
    return { ok: true, threadId: t.id, noReply: moved.length > 0 };
  }
  if (item.replyIncomplete?.length)
    return { ok: false, reason: 'A választerv nem teljes vagy hibás (' + item.replyIncomplete.join(', ') + '). Teljes, azonnal küldhető szöveget küldj – az összefoglaló betöltődött.', threadId: t.id, stored: true };
  return { ok: true, threadId: t.id, ...(item.draftEdited ? { draftKept: true } : {}), ...(item.written && ai.needsReply ? { written: true, draftId: item.draftId ?? undefined } : {}) };
}


/** „Van új?”: előbb szinkron, aztán az olvasatlan, válaszra váró szálak (legfeljebb 12) – párhuzamosan, 3-asával. */
export async function buildBriefing(userId: string): Promise<{ id: string; items: BriefItem[]; headline: string; skipped: number; aiPaused?: string; syncError?: string; external?: boolean; newMessages?: number; busy?: boolean }> {
  let syncError: string | undefined;
  let sync: { newMessages?: number; busy?: boolean } = {};
  try { const r = await syncInbox(); sync = { newMessages: r.newMessages, busy: r.busy }; } catch (e) { syncError = (e as Error).message.slice(0, 200); /* a szinkron hibája ne akadályozza az összefoglalót, de jelezzük */ }
  const rows = await q<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.unread AND t.state = 'valaszra_var' AND NOT t.internal
    ORDER BY t.last_message_at DESC LIMIT $1`, [MAX_ITEMS + 1]);
  const ids = rows.slice(0, MAX_ITEMS).map((r) => r.id);
  // AI nélkül (keret / elfogyott kredit) nem próbálkozik levelenként – a táblázat ettől még a postafiók szerint frissül
  const { aiProvider, externalActive } = await import('./ai');
  if (externalActive()) {
    // külső AI mód: az összefoglalót a chat írja (reggel magától, vagy ha a chatben szólsz) – itt csak a postafiók frissül
    const b0 = await q1<{ id: string }>(`INSERT INTO briefings (created_by, headline, thread_ids) VALUES ($1,$2,$3) RETURNING id`, [userId, 'Postafiók frissítve', ids]);
    return { id: b0!.id, items: [], headline: '', skipped: Math.max(0, rows.length - MAX_ITEMS), external: true, syncError, ...sync };
  }
  if (aiProvider().name !== 'demo') {
    const gate = await aiGate('van_uj');
    if (!gate.ok) {
      const b0 = await q1<{ id: string }>(`INSERT INTO briefings (created_by, headline, thread_ids) VALUES ($1,$2,$3) RETURNING id`, [userId, 'AI nélkül frissítve', ids]);
      return { id: b0!.id, items: [], headline: '', skipped: Math.max(0, rows.length - MAX_ITEMS), aiPaused: gate.message, syncError, ...sync };
    }
  }
  const items: BriefItem[] = [];
  for (let i = 0; i < ids.length; i += 3) {
    const part = await Promise.all(ids.slice(i, i + 3).map((id) => briefThread(id).catch(() => null)));
    for (const p of part) if (p) items.push(p);
  }
  // a legfrissebb levél elöl (a Levelek listával összhangban); a prioritás a sorban látszik
  items.sort((a, b) => ids.indexOf(a.threadId) - ids.indexOf(b.threadId));
  const projects = new Set(items.map((x) => x.gameId ?? x.threadId)).size;
  const headline = items.length ? `${items.length} új olvasatlan levél, ${projects} projektről.` : 'Nincs új, válaszra váró olvasatlan levél.';
  const b = await q1<{ id: string }>(`INSERT INTO briefings (created_by, headline, thread_ids) VALUES ($1,$2,$3) RETURNING id`, [userId, headline, items.map((x) => x.threadId)]);
  await audit({ userId, action: 'briefing_built', entityType: 'briefing', entityId: b!.id, details: { items: items.length } });
  return { id: b!.id, items, headline, skipped: Math.max(0, rows.length - MAX_ITEMS), syncError, ...sync };
}

/** A Ma oldal „Van új?” táblázata – ÉLŐ, a postafiók aktuális állapota szerint (nem csak a gombnyomáskori pillanatkép):
 *  - minden olvasatlan, válaszra váró levél benne van, a legfrissebb elöl – az is, ami a gombnyomás után jött (akkor még AI-összefoglaló nélkül);
 *  - ami közben megválaszolva / továbbítva lett (az appból vagy közvetlenül a Gmailből), az „Megválaszolva / továbbítva” jelölést kap;
 *  - az AI-összefoglalót (prioritás, teendő, kulcsszámok) csak akkor mutatja, ha ugyanarra a levélre készült. */
const PRIO_MAP = { surgos: 'nagyon_magas', fontos: 'magas', alacsony: 'alacsony' } as const;
export const LIVE_MAX = 15;
export async function latestBriefing(): Promise<{ id: string; created_at: string; headline: string; items: BriefItem[] } | null> {
  const b = await q1<{ id: string; created_at: string; thread_ids: string[] }>(`SELECT id, created_at, thread_ids FROM briefings ORDER BY created_at DESC LIMIT 1`);
  const anchor = b?.thread_ids ?? [];
  const rows = await q<{ id: string; subject: string; priority: 'surgos' | 'fontos' | 'alacsony'; gist: string; topic: string | null; state: string; unread: boolean; game_id: string | null; game_name: string | null;
      last_message_id: string; last_inbound_id: string | null; last_message_at: string; last_dir: string | null; draft_id: string | null; draft_edited: boolean | null }>(
    `SELECT t.id, t.subject, t.priority, t.gist, t.topic, t.state, t.unread, t.game_id, g.name AS game_name, t.last_message_id, t.last_inbound_id, t.last_message_at,
        (SELECT m.direction FROM mail_messages m WHERE m.id = t.last_message_id) AS last_dir, d.id AS draft_id, d.edited AS draft_edited
       FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id LEFT JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
      WHERE t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal'
        AND ((t.state = 'valaszra_var' AND t.unread) OR t.id = ANY($1::uuid[]))
      ORDER BY t.last_message_at DESC NULLS LAST LIMIT $2`, [anchor, LIVE_MAX]);
  if (!rows.length && !b) return null;
  const items: BriefItem[] = [];
  for (const t of rows) {
    const it = (await q1<{ data: BriefItem }>(`SELECT data FROM briefing_items WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.id]))?.data ?? null;
    const handled = t.last_dir === 'out' && (!it || t.last_message_id !== it.lastMessageId);
    const done = handled || t.state === 'megvalaszolva';
    // az AI-összefoglaló a mostani utolsó bejövő levélre készült-e (ha nem: közben új levél jött → nincs róla összefoglaló)
    const fresh = !!it && (it.lastMessageId === t.last_message_id || it.lastMessageId === t.last_inbound_id);
    if (it && (fresh || done)) {
      items.push({ ...it, subject: t.subject, gameName: t.game_name ?? it.gameName, draftId: done ? null : t.draft_id, draftEdited: !!t.draft_edited, stale: false,
        waitingFor: done ? 'Elküldve' : it.waitingFor });
      continue;
    }
    items.push({
      threadId: t.id, lastMessageId: t.last_message_id, subject: t.subject, gameId: t.game_id, gameName: t.game_name, draftId: done ? null : t.draft_id, draftEdited: !!t.draft_edited, links: [],
      priority: PRIO_MAP[t.priority] ?? 'kozepes', summary: t.gist || '', isNewGame: false, metrics: [], warnings: [], reply: '', replyLang: '',
      needsReply: !done && t.state === 'valaszra_var', waitingFor: done ? 'Elküldve' : t.state === 'valaszra_var' ? '' : 'Most nem kell válasz.',
      suggestedAction: 'Új levél – még nincs róla AI-összefoglaló.', stale: !!it && !done,
    });
  }
  const open = items.filter((x) => x.needsReply && x.waitingFor !== 'Elküldve').length;
  const answered = items.filter((x) => x.waitingFor === 'Elküldve').length;
  const headline = open ? `${open} válaszra váró olvasatlan levél${answered ? `, ${answered} már megválaszolva` : ''}.` : answered ? `Minden megválaszolva (${answered}).` : 'Nincs új, válaszra váró olvasatlan levél.';
  return { id: b?.id ?? 'elo', created_at: b?.created_at ?? new Date().toISOString(), headline, items };
}
