import { runBriefingItem } from './ai/index';
import { guardInventedFigures } from './ai/guard';
import type { BriefingItemAI } from './ai/types';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { deckTextsFor } from './decks';
import { draftTags } from './draft-tags';
import { defaultRecipients, type MessageRow, syncInbox } from './inbox';
import { getSendConfig } from './settings';
import { quoteFound } from './tracking';

/**
 * „Van új?” (csak gombnyomásra): az olvasatlan, válaszra váró levélszálakat az erősebb modell a játék TELJES előzményével
 * (minden szál, deck, Márk belső jegyzetei, adatlap) értékeli: prioritás, lényeg, javasolt teendő, kulcsszámok idézettel,
 * figyelmeztetések; és megírja a választ, ami a szál tervezete lesz (kézzel szerkesztett tervezetet nem ír felül).
 * Ugyanarra a levélre nem fut újra (költség). Kiküldés az „OK – mindet elküldöm” gombbal, egy megerősítéssel.
 */
export const MAX_ITEMS = 12;
export type BriefItem = BriefingItemAI & { threadId: string; lastMessageId: string; subject: string; gameId: string | null; gameName: string | null; draftId: string | null;
  draftEdited: boolean; links: { label: string; url: string }[]; stale?: boolean; reused?: boolean };

async function contextFor(threadId: string) {
  const t = await q1<{ id: string; subject: string; game_id: string | null; last_message_id: string }>(`SELECT id, subject, game_id, last_message_id FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) return null;
  const threadIds = t.game_id ? (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE game_id = $1`, [t.game_id])).map((r) => r.id) : [threadId];
  const msgs = await q<MessageRow & { internal: boolean; subj: string; thread_id: string }>(`SELECT m.*, th.internal, th.subject AS subj FROM mail_messages m JOIN mail_threads th ON th.id = m.thread_id
    WHERE m.thread_id = ANY($1) ORDER BY m.sent_at, m.created_at`, [threadIds]);
  const decks = (await Promise.all(threadIds.map((id) => deckTextsFor(id)))).flat();
  const game = t.game_id ? await q1<{ name: string; stage: string; next_step: string }>(`SELECT name, stage, next_step FROM games WHERE id = $1`, [t.game_id]) : null;
  const facts = t.game_id ? await q<{ field: string; value: string; kind: string }>(`SELECT field, value, kind FROM game_facts WHERE game_id = $1 AND superseded_at IS NULL`, [t.game_id]) : [];
  const recent = msgs.slice(-24);
  const text = [
    `Game: ${game?.name ?? t.subject}`, game ? `Current stage: ${game.stage}; next step: ${game.next_step || '-'}` : '',
    facts.length ? `<data>\n${facts.map((f) => `${f.field}: ${f.value} (${f.kind})`).join('\n')}\n</data>` : '',
    `THREAD TO ANSWER: "${t.subject}" (the last message in it is the new one)`,
    ...recent.map((m) => `<${m.internal ? 'note' : 'email'} thread="${m.thread_id === threadId ? 'THIS' : 'other'}" direction="${m.internal ? 'internal (Márk / team)' : m.direction === 'in' ? 'partner' : 'Arctavia'}" from="${m.from_addr.replace(/[<>"]/g, '')}" date="${new Date(m.sent_at).toISOString().slice(0, 10)}" subject="${m.subj.replace(/[<>"]/g, '')}">\n${m.body_text.slice(0, m.thread_id === threadId ? 6000 : 1500).replace(/<\/?(email|deck|data|note)[^>]*>/gi, '')}\n</${m.internal ? 'note' : 'email'}>`),
    ...decks.map((d) => `<deck file="${d.name.replace(/[<>"]/g, '')}">\n${d.text.slice(0, 8000).replace(/<\/?(email|deck|data|note)[^>]*>/gi, '')}\n</deck>`),
  ].filter(Boolean).join('\n\n');
  return { t, text, msgs, decks, game, sources: [...msgs.map((m) => m.body_text), ...decks.map((d) => d.text), ...facts.map((f) => f.value), t.subject] };
}

/** A választ a szál tervezetébe teszi (új verzió). Kézzel szerkesztett tervezetet nem ír felül. */
async function applyReply(threadId: string, body: string, lang: string, summary: string): Promise<{ draftId: string | null; edited: boolean }> {
  const cfg = await getSendConfig();
  return tx(async (c) => {
    const d = (await c.query<{ id: string; version: number; edited: boolean; to_addrs: string[]; cc_addrs: string[]; reply_all: boolean }>(`SELECT id, version, edited, to_addrs, cc_addrs, reply_all FROM drafts WHERE thread_id = $1 AND status = 'aktiv' FOR UPDATE`, [threadId])).rows[0];
    const pending = d ? (await c.query(`SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = $1 AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt')`, [d.id])).rowCount : 0;
    if (d && (d.edited || pending)) return { draftId: d.id, edited: true };
    if (d) {
      const v = d.version + 1;
      await c.query(`UPDATE drafts SET body = $2, lang = $3, summary = $4, version = $5, tags = $6, source = 'ai', updated_at = now() WHERE id = $1`, [d.id, body, lang, summary.slice(0, 300), v, draftTags(body)]);
      await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1,$2,$3,$4,$5,$6)`, [d.id, v, body, d.to_addrs, d.cc_addrs, d.reply_all]);
      return { draftId: d.id, edited: false };
    }
    const t = (await c.query<{ subject: string }>(`SELECT subject FROM mail_threads WHERE id = $1`, [threadId])).rows[0];
    const lastIn = (await c.query<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC LIMIT 1`, [threadId])).rows[0];
    if (!lastIn) return { draftId: null, edited: false };
    const r = defaultRecipients(lastIn, false, cfg.fromAddress);
    const ins = await c.query<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, source, tags)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,'ai',$9) RETURNING id`, [threadId, lastIn.id, lang, summary.slice(0, 300), /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`, body, r.to, r.cc, draftTags(body)]);
    await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1, 1, $2, $3, $4, false)`, [ins.rows[0].id, body, r.to, r.cc]);
    await c.query(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1 AND state <> 'valaszra_var'`, [threadId]);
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
  // csak ellenőrizhető szám / figyelmeztetés marad (szó szerinti idézet a levelekben vagy a deckben)
  const texts = [...ctx.msgs.map((m) => m.body_text), ...ctx.decks.map((d) => d.text)];
  const metrics = ai.metrics.filter((m) => m.quote && quoteFound(m.quote, texts));
  const warnings = ai.warnings.filter((w) => w.quote && quoteFound(w.quote, texts));
  const reply = ai.needsReply && ai.reply.trim() ? guardInventedFigures(ai.reply, ctx.sources, ai.replyLang || 'en').body : '';
  const applied = reply ? await applyReply(threadId, reply, ai.replyLang || 'en', ai.summary) : { draftId: null, edited: false };
  const links = (await q<{ kind: string; url: string }>(`SELECT kind, url FROM game_links WHERE game_id = $1 ORDER BY kind LIMIT 6`, [ctx.t.game_id])).map((l) => ({ label: l.kind, url: l.url }));
  const item: BriefItem = { ...ai, reply, metrics, warnings, threadId, lastMessageId: ctx.t.last_message_id, subject: ctx.t.subject, gameId: ctx.t.game_id, gameName: ctx.game?.name ?? null,
    draftId: applied.draftId, draftEdited: applied.edited, links };
  await q(`INSERT INTO briefing_items (thread_id, last_message_id, data, draft_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [threadId, ctx.t.last_message_id, JSON.stringify(item), applied.draftId]);
  return item;
}


/** „Van új?”: előbb szinkron, aztán az olvasatlan, válaszra váró szálak (legfeljebb 12) – párhuzamosan, 3-asával. */
export async function buildBriefing(userId: string): Promise<{ id: string; items: BriefItem[]; headline: string; skipped: number }> {
  try { await syncInbox(); } catch { /* a szinkron hibája ne akadályozza az összefoglalót */ }
  const rows = await q<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.unread AND t.state = 'valaszra_var' AND NOT t.internal
    ORDER BY t.last_message_at DESC LIMIT $1`, [MAX_ITEMS + 1]);
  const ids = rows.slice(0, MAX_ITEMS).map((r) => r.id);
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
  return { id: b!.id, items, headline, skipped: Math.max(0, rows.length - MAX_ITEMS) };
}

/** A legutóbbi összefoglaló a Ma oldalhoz – jelölve, ha közben új levél jött egy szálba (frissíteni kell). */
export async function latestBriefing(): Promise<{ id: string; created_at: string; headline: string; items: BriefItem[] } | null> {
  const b = await q1<{ id: string; created_at: string; headline: string; thread_ids: string[] }>(`SELECT id, created_at, headline, thread_ids FROM briefings ORDER BY created_at DESC LIMIT 1`);
  if (!b) return null;
  const items: (BriefItem & { _at: number })[] = [];
  for (const tid of b.thread_ids) {
    const it = await q1<{ data: BriefItem }>(`SELECT data FROM briefing_items WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [tid]);
    if (!it) continue;
    const t = await q1<{ last_message_id: string; state: string; hidden_at: string | null; last_message_at: string; last_dir: string | null }>(`SELECT t.last_message_id, t.state, t.hidden_at, t.last_message_at,
        (SELECT m.direction FROM mail_messages m WHERE m.id = t.last_message_id) AS last_dir FROM mail_threads t WHERE t.id = $1`, [tid]);
    const d = await q1<{ id: string; edited: boolean }>(`SELECT id, edited FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]);
    if (!t || t.hidden_at) continue;
    // „közben új levél érkezett”: csak ha a partnertől jött újabb levél (a saját elküldött válaszunk nem számít)
    const newer = await q1(`SELECT 1 FROM mail_messages WHERE thread_id = $1 AND direction = 'in' AND sent_at > (SELECT sent_at FROM mail_messages WHERE id = $2)`, [tid, it.data.lastMessageId]);
    // összhang a postafiókkal: ha a szál utolsó levele a miénk (válasz vagy továbbítás – az appból vagy közvetlenül a Gmailből), kész
    const handled = t.last_dir === 'out' && t.last_message_id !== it.data.lastMessageId;
    items.push({ ...it.data, draftId: handled ? null : d?.id ?? null, draftEdited: !!d?.edited, stale: !!newer, _at: new Date(t.last_message_at).getTime(),
      waitingFor: handled || t.state === 'megvalaszolva' ? 'Elküldve' : it.data.waitingFor });
  }
  items.sort((a, b) => b._at - a._at);     // a legfrissebb levél elöl
  return { id: b.id, created_at: b.created_at, headline: b.headline, items: items.map(({ _at, ...x }) => x) };
}
