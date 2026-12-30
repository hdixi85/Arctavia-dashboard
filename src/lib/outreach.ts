import { createHash } from 'node:crypto';
import { externalActive, runOutreach } from './ai/index';
import { guardInventedFigures } from './ai/guard';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { isValidEmail, normEmail, teamDomains } from './email';
import { ConflictError } from './errors';
import { FIELD_LABEL } from './games/util';
import { mailProvider } from './mail';
import { ProviderTimeoutError } from './mail/types';
import { FOLLOWUP_DAYS, type Goal, GOAL_LABEL, MAX_FOLLOWUPS } from './outreach-goals';
import { embargoText, hasMissing, renderTemplate, type TemplateField } from './outreach-template';
import { creatorOptedOut, isOptedOut } from './optout';
import { incompleteParts } from './placeholders';
import { getSendConfig } from './settings';
import { emailStopped } from './stops';

/**
 * Creator-megkeresések. Alapállapot a piszkozat; jóváhagyni csak az aktuális verziót lehet, minden módosítás új jóváhagyást kér.
 * E-mail: a jóváhagyott verzió a te külön indításodra kerül sorba, és a worker egyesével küldi el (napi limit, szünetekkel),
 * minden creatornak külön levélben (nincs közös címzettlista, nincs BCC). Bizonytalan kimenetnél visszaellenőrzés, nem újraküldés.
 * X / Instagram / Discord / TikTok: automatikus küldés nincs (ezek API-ja nem enged hideg üzenetet, ill. fizetős) –
 * a szöveg kimásolható, a profil megnyitható, és te jelölöd „Elküldtem kézzel”-ként.
 * Árat / együttműködési összeget az AI nem ígérhet. Leiratkozási mondat nincs (kézi gyűjtés, nem hírlevél); tiltólista van.
 */
export { GOAL_LABEL, type Goal } from './outreach-goals';
export const BRAND_LABEL = { arctavia: 'Arctavia', xreal: 'XREAL Games' } as const;
export type Brand = keyof typeof BRAND_LABEL;
export const CHANNEL_KINDS = ['email', 'x', 'instagram', 'discord', 'tiktok', 'egyeb'] as const;
export type OutreachChannel = (typeof CHANNEL_KINDS)[number];
export const OUTREACH_CHANNEL_LABEL: Record<OutreachChannel, string> = { email: 'E-mail', x: 'X (Twitter)', instagram: 'Instagram', discord: 'Discord', tiktok: 'TikTok', egyeb: 'Egyéb' };
export type Mode = 'ai' | 'sablon' | 'sablon_ai';
export const SIGNATURE: Record<Brand, string> = { arctavia: 'Best regards,\nThe Arctavia Team', xreal: 'Best regards,\nThe XREAL Games Team' };
export const PRICE = /(\$|€|£|\b(usd|eur|huf)\b|\d\s?(ft|huf)\b|\bfee\b.*\d|\d+\s?(k|ezer)\b)/i;   // teljes szóként: a „left / soft / Minecraft / Europe” nem ár (2026-12-18)
/** AI-val egyszerre ennyi készülhet (idő és költség); szó szerinti sablonnal ennyi. */
export const MAX_AI_BATCH = 20, MAX_TEMPLATE_BATCH = 200;
export const RECENT_DAYS = 30, REMINDER_DAYS = 7;
export const dailyLimit = () => Math.max(1, Number(process.env.OUTREACH_DAILY_LIMIT ?? 25) || 25);

export type OutreachDraft = { id: string; creator_id: string; creator_name: string; game_id: string; game_name: string; goal: Goal; brand: Brand; to_email: string | null;
  subject: string; body: string; example_url: string | null; example_title: string; key_note: string; embargo_at: string | null; version: number; status: string;
  approved_version: number | null; approved_at: string | null; recent_outreach: number; channel: OutreachChannel; to_contact: string | null; contact_url: string | null; cc: string[];
  mode: Mode; template_id: string | null; queued_at: string | null; sent_at: string | null; sent_manually: boolean; last_error: string | null; replied_at: string | null;
  reply_thread_id: string | null; provider_thread_id: string | null; reminder_due: boolean; creator_blocked: boolean; auto_send_at: string | null; auto_queued_at: string | null };

export async function gameContext(gameId: string) {
  const g = await q1<{ name: string; genre: string; platforms: string[]; developer: string; release_state: string }>(`SELECT name, genre, platforms, developer, release_state FROM games WHERE id = $1`, [gameId]);
  if (!g) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  const facts = await q<{ field: string; value: string }>(`SELECT field, value FROM game_facts WHERE game_id = $1 AND superseded_at IS NULL AND kind IN ('teny', 'allitas') AND field IN ('megjelenes', 'ar', 'fejlesztesi_allapot')`, [gameId]);
  const link = await q1<{ url: string }>(`SELECT url FROM game_links WHERE game_id = $1 AND kind IN ('steam', 'quest', 'store') ORDER BY kind LIMIT 1`, [gameId]);
  const about = [g.genre, g.platforms.join(', ') && `for ${g.platforms.join(', ')}`].filter(Boolean).join(' ');
  return { g, facts, link: link?.url ?? '', about, sources: [g.name, g.genre, g.platforms.join(' '), ...facts.map((f) => f.value)] };
}

/** A példavideó választásának kulcsszavai: a játék neve, műfaja, VR-nél „vr” / „quest”. */
export const exampleTerms = (ctx: { g: { name: string; genre: string; platforms: string[] } }) =>
  [ctx.g.name, ...ctx.g.genre.toLowerCase().split(/[,/ ]+/), ...(ctx.g.platforms.some((p) => /vr|quest/i.test(p)) ? ['vr', 'quest'] : [])].map((x) => x.toLowerCase());

/** Választott videó a csatornapéldához: a játék műfajához / platformjához illő, különben a legfrissebb. */
export async function exampleVideo(creatorId: string, terms: string[]) {
  const vids = await q<{ title: string; url: string }>(`SELECT v.title, v.url FROM channel_videos v JOIN creator_channels ch ON ch.id = v.channel_id WHERE ch.creator_id = $1 AND v.title <> '' ORDER BY v.published_at DESC NULLS LAST LIMIT 50`, [creatorId]);
  return vids.find((v) => terms.some((t) => t.length >= 3 && v.title.toLowerCase().includes(t))) ?? vids[0] ?? null;
}

export const ensureSignature = (body: string, brand: Brand) => {
  const sigName = SIGNATURE[brand].split('\n').pop()!;
  return body.includes(sigName) ? body : `${body.trimEnd()}\n\n${SIGNATURE[brand]}`;
};

export async function draftText(creatorId: string, gameId: string, goal: Goal, brand: Brand, embargo: string | null,
  tpl?: { subject: string; body: string } | null, mode: Mode = 'ai'): Promise<{ subject: string; body: string; ex: { title: string; url: string } | null; mode: Mode }> {
  const c = await q1<{ name: string; languages: string[] }>(`SELECT name, languages FROM creators WHERE id = $1`, [creatorId]);
  const ctx = await gameContext(gameId);
  const ex = await exampleVideo(creatorId, exampleTerms(ctx));
  if (tpl && mode !== 'ai') {
    const ch = await q1<{ handle: string; url: string }>(`SELECT handle, url FROM creator_channels WHERE creator_id = $1 ORDER BY followers DESC NULLS LAST LIMIT 1`, [creatorId]);
    const data: Partial<Record<TemplateField, string | null>> = { nev: c!.name, csatorna: ch?.handle || null, peldavideo: ex?.title ?? null, peldavideo_link: ex?.url ?? null,
      jatek: ctx.g.name, store_link: ctx.link || null, alairas: SIGNATURE[brand], embargo: embargoText(embargo) };
    const subj = renderTemplate(tpl.subject, data), body = renderTemplate(tpl.body, data);
    const verbatim = { subject: subj.text.slice(0, 140), body: ensureSignature(body.text, brand), ex, mode: 'sablon' as Mode };
    // hiányzó adatnál nincs AI: a jelölés látható marad, és jóváhagyás előtt kézzel kell pótolni
    if (mode === 'sablon' || subj.missing.length || body.missing.length) return verbatim;
    const ai = await runOutreach(`<data>\nGame: ${ctx.g.name}\nAbout: ${ctx.about}\nCreator: ${c!.name}\nExample video title: ${ex?.title ?? '(none – do not reference a video)'}\nGoal: ${goal} (${GOAL_LABEL[goal]})\nSignature: ${SIGNATURE[brand]}\n</data>\n<template>\nSubject: ${verbatim.subject}\n${verbatim.body}\n</template>`);
    if (!ai) throw new Error('Az AI most nem érhető el – próbáld újra, vagy válaszd a „szó szerint” módot.');
    let b = guardInventedFigures(ai.body, [...ctx.sources, ex?.title ?? '', embargo ?? '', verbatim.body], 'en').body;
    if (goal === 'fizetett' && PRICE.test(b) && !PRICE.test(verbatim.body)) b = b.split('\n').filter((l) => !PRICE.test(l)).join('\n');
    return { subject: (ai.subject || verbatim.subject).slice(0, 140), body: ensureSignature(b, brand), ex, mode: 'sablon_ai' };
  }
  const data = [`Game: ${ctx.g.name}`, `About: ${ctx.about}`, ...ctx.facts.map((f) => `${FIELD_LABEL[f.field] ?? f.field}: ${f.value}`), `Store link: ${ctx.link}`,
    `Creator: ${c!.name}`, `Creator language: ${c!.languages.join(', ') || 'unknown'}`, `Example video title: ${ex?.title ?? '(none – do not reference a video)'}`,
    `Goal: ${goal} (${GOAL_LABEL[goal]})`, `Embargo: ${embargo ? new Date(embargo).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''}`, `Signature: ${SIGNATURE[brand]}`].join('\n');
  const ai = await runOutreach(`<data>\n${data}\n</data>`);
  if (!ai) throw new Error('Az AI most nem érhető el – próbáld újra.');
  // videó nélkül nem hivatkozhat videóra (az utasítás szövege sem kerülhet bele); kitalált szám / ár nem maradhat benne
  ai.body = ai.body.split('\n').filter((l) => !/\(none – do not reference/i.test(l)).join('\n');
  let body = guardInventedFigures(ai.body, [...ctx.sources, ex?.title ?? '', embargo ?? ''], 'en').body;
  if (goal === 'fizetett' && PRICE.test(body)) body = body.split('\n').filter((l) => !PRICE.test(l)).join('\n');
  return { subject: ai.subject.slice(0, 140), body: ensureSignature(body, brand), ex, mode: 'ai' };
}

export type CreateOpts = { channel?: OutreachChannel; templateId?: string | null; mode?: Mode; ccMark?: boolean };

export { FOLLOWUP_DAYS };

/**
 * Miért nem készülhet megkeresés (null = készülhet): tiltólista, leiratkozás, nyitott megkeresés / chatre váró kérés ehhez a játékhoz, 30 napon belüli megkeresés.
 * Cél szerint (V1.8 11.): az utánkövetés csak elküldött, válasz nélküli megkeresés után mehet, egyszer, a 12. napon (Dani 2026-12-19);
 * a köszönet csak annak, akit ehhez a játékhoz már megkerestünk (rá nem vonatkozik a 30 napos szünet).
 */
export async function outreachSkipReason(cid: string, gameId: string, goal: Goal = 'bemutatkozas'): Promise<string | null> {
  const c = await q1<{ blocked: boolean; name: string }>(`SELECT blocked, name FROM creators WHERE id = $1 AND deleted_at IS NULL`, [cid]);
  if (!c) return 'Nincs ilyen creator.';
  if (c.blocked) return `${c.name}: tiltólistán.`;
  const out = await creatorOptedOut(cid);
  if (out) return `${c.name}: leiratkozott (${out}) – kérte, hogy ne keressük.`;
  const open = await q1(`SELECT 1 FROM outreach_drafts WHERE creator_id = $1 AND game_id = $2 AND status IN ('piszkozat', 'jovahagyva', 'kezi_atvetel', 'sorban', 'kuldes_alatt', 'ellenorizendo')`, [cid, gameId]);
  if (open) return `${c.name}: ehhez a játékhoz már van nyitott megkeresése.`;
  const req = await q1(`SELECT 1 FROM outreach_requests WHERE creator_id = $1 AND game_id = $2 AND status = 'chatre_var'`, [cid, gameId]);
  if (req) return `${c.name}: ehhez a játékhoz a Claude már írja a megkeresést.`;
  if (goal === 'utankovetes' || goal === 'koszonet') {
    const h = await q1<{ first_sent: string | null; followups: number; replied: boolean }>(`SELECT min(sent_at) FILTER (WHERE goal <> 'utankovetes') AS first_sent,
        count(*) FILTER (WHERE goal = 'utankovetes' AND sent_at IS NOT NULL)::int AS followups,
        bool_or(replied_at IS NOT NULL OR status = 'valaszolt') AS replied
      FROM outreach_drafts WHERE creator_id = $1 AND game_id = $2 AND sent_at IS NOT NULL`, [cid, gameId]);
    if (!h?.first_sent) return `${c.name}: ehhez a játékhoz még nem ment ki megkeresés – ${goal === 'utankovetes' ? 'utánkövetés' : 'köszönet'} csak utána.`;
    if (goal === 'koszonet') return null;
    if (h.replied) return `${c.name}: már válaszolt – utánkövetés nem kell.`;
    if (h.followups >= MAX_FOLLOWUPS) return `${c.name}: már kiment ${MAX_FOLLOWUPS === 1 ? 'az' : MAX_FOLLOWUPS} utánkövetés – több nem.`;
    const days = FOLLOWUP_DAYS[h.followups];
    const due = new Date(new Date(h.first_sent).getTime() + days * 86_400_000);
    if (due.getTime() > Date.now()) return `${c.name}: ${MAX_FOLLOWUPS === 1 ? 'az' : `a(z) ${h.followups + 1}.`} utánkövetés az első megkeresés után ${days} nappal mehet (${due.toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' })}).`;
    return null;
  }
  const recent = await q1<{ sent_at: string }>(`SELECT sent_at FROM outreach_drafts WHERE creator_id = $1 AND sent_at > now() - make_interval(days => $2) ORDER BY sent_at DESC LIMIT 1`, [cid, RECENT_DAYS]);
  if (recent) return `${c.name}: ${RECENT_DAYS} napon belül már megkerestük (${new Date(recent.sent_at).toLocaleDateString('hu-HU')}).`;
  return null;
}

/** Kontakt a nem e-mailes csatornához (null = nincs ilyen kontakt). */
async function channelContact(cid: string, channel: OutreachChannel) {
  if (channel === 'email') return { toContact: null, contactUrl: null };
  const k = await q1<{ value: string; url: string | null }>(`SELECT value, url FROM creator_contacts WHERE creator_id = $1 AND kind = $2 ORDER BY created_at LIMIT 1`, [cid, channel]);
  return k ? { toContact: k.value, contactUrl: k.url } : null;
}

/** Márk CC-je (V1.8): creator-megkeresésnél CC, ha be van állítva és kéri. */
export async function markCc(channel: OutreachChannel, ccMark: boolean | undefined) {
  const cfg = channel === 'email' && ccMark !== false ? await getSendConfig() : null;
  return cfg && isValidEmail(cfg.bccAddress) ? [normEmail(cfg.bccAddress)] : [];
}

/** Egy piszkozat mentése (közös: a kézi / sablonos készítés és a Claude által írt levél). Semmi nem megy ki. */
export async function insertOutreachDraft(p: { cid: string; gameId: string; goal: Goal; brand: Brand; embargo: string | null; userId: string | null; channel: OutreachChannel;
  toContact: string | null; contactUrl: string | null; cc: string[]; templateId: string | null; mode: Mode; subject: string; body: string; ex: { title: string; url: string } | null }): Promise<string> {
  const c = await q1<{ business_email: string | null }>(`SELECT business_email FROM creators WHERE id = $1`, [p.cid]);
  const toEmail = p.channel === 'email' ? c?.business_email ?? null : null;
  const status = p.channel === 'email' && !toEmail ? 'kezi_atvetel' : 'piszkozat';
  const r = await q1<{ id: string }>(`INSERT INTO outreach_drafts (creator_id, game_id, goal, brand, to_email, subject, body, example_url, example_title, embargo_at, status, created_by,
      channel, to_contact, contact_url, cc, template_id, mode)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
  [p.cid, p.gameId, p.goal, p.brand, toEmail, p.subject, p.body, p.ex?.url ?? null, p.ex?.title ?? '', p.embargo, status, p.userId, p.channel, p.toContact, p.contactUrl,
    p.channel === 'email' ? p.cc : [], p.templateId, p.mode]);
  await q(`INSERT INTO creator_outreach (creator_id, game_id, status, note, created_by) VALUES ($1,$2,'piszkozat',$3,$4)`, [p.cid, p.gameId, `${GOAL_LABEL[p.goal]} (${BRAND_LABEL[p.brand]}, ${OUTREACH_CHANNEL_LABEL[p.channel]})`, p.userId]);
  return r!.id;
}

/**
 * Egyenként látható piszkozat minden kijelölt creatornak (nincs vak tömegküldés). Kihagyjuk: tiltólistás; ehhez a játékhoz nyitott
 * megkeresése van; az elmúlt 30 napban már ment neki megkeresés; a választott csatornán nincs kontaktja (e-mailnél: kézi átvétel).
 * Külső AI módban (Dani 2026-12-18) az AI-s szöveget nem a demó-író készíti: a kérés a Claude-ra vár (outreach_requests), ő írja meg,
 * az app ellenőrzi, és piszkozatként kerül eléd. A „sablon szó szerint” mód ilyenkor is azonnal kész.
 */
export async function createOutreachDrafts(creatorIds: string[], gameId: string, goal: Goal, brand: Brand, embargo: string | null, userId: string, opts: CreateOpts = {}) {
  const channel = opts.channel ?? 'email';
  if (goal === 'embargo' && !embargo) throw new ConflictError('EMBARGO', 'Embargós anyaghoz add meg az embargó időpontját.');
  let mode: Mode = opts.mode ?? 'ai';
  const tpl = opts.templateId ? await q1<{ id: string; subject: string; body: string }>(`SELECT id, subject, body FROM outreach_templates WHERE id = $1 AND deleted_at IS NULL`, [opts.templateId]) : null;
  if (opts.templateId && !tpl) throw new ConflictError('NOT_FOUND', 'Nincs ilyen sablon.');
  if (!tpl) mode = 'ai';
  const ids = [...new Set(creatorIds)];
  const toChat = externalActive() && mode !== 'sablon';
  const max = mode === 'sablon' || toChat ? MAX_TEMPLATE_BATCH : MAX_AI_BATCH;
  if (ids.length > max) throw new ConflictError('TOO_MANY', mode === 'sablon' || toChat ? `Egyszerre legfeljebb ${max} megkeresés készülhet.` : `AI-val egyszerre legfeljebb ${max} megkeresés készülhet – szűkíts, vagy válaszd a „sablon szó szerint” módot.`);
  const cc = await markCc(channel, opts.ccMark);
  const created: string[] = [];
  const requested: string[] = [];
  const skipped: { creatorId: string; reason: string }[] = [];
  for (const cid of ids) {
    const why = await outreachSkipReason(cid, gameId, goal);
    if (why) { skipped.push({ creatorId: cid, reason: why }); continue; }
    const k = await channelContact(cid, channel);
    if (!k) { const n = await q1<{ name: string }>(`SELECT name FROM creators WHERE id = $1`, [cid]); skipped.push({ creatorId: cid, reason: `${n?.name ?? ''}: nincs ${OUTREACH_CHANNEL_LABEL[channel]}-kontaktja.` }); continue; }
    if (toChat) {
      const r = await q1<{ id: string }>(`INSERT INTO outreach_requests (creator_id, game_id, goal, brand, channel, cc_mark, template_id, embargo_at, requested_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`, [cid, gameId, goal, brand, channel, opts.ccMark !== false, tpl?.id ?? null, embargo, userId]);
      if (r) requested.push(r.id);
      continue;
    }
    const t = await draftText(cid, gameId, goal, brand, embargo, tpl, mode);
    created.push(await insertOutreachDraft({ cid, gameId, goal, brand, embargo, userId, channel, toContact: k.toContact, contactUrl: k.contactUrl, cc, templateId: tpl?.id ?? null, mode: t.mode,
      subject: t.subject, body: t.body, ex: t.ex }));
  }
  await audit({ userId, action: 'outreach_drafts_created', entityType: 'game', entityId: gameId, details: { created: created.length, requested: requested.length, skipped: skipped.length, channel, mode } });
  return { created, requested, skipped };
}

const LOCKED = ['sorban', 'kuldes_alatt', 'elkuldve', 'ellenorizendo', 'valaszolt'];

/** Leiratkozott-e a megkeresés címzettje (a megadott cím vagy a creator bármely e-mail-címe). */
async function draftOptedOut(creatorId: string, toEmail: string | null): Promise<string | null> {
  if (toEmail && await isOptedOut(toEmail)) return normEmail(toEmail);
  return creatorOptedOut(creatorId);
}
const OPTED_OUT_MSG = (a: string) => `A címzett leiratkozott (${a}) – kérte, hogy ne keressük. Nem küldhető.`;

/** Szerkesztés: új verzió, a jóváhagyás elvész. Játékcserénél a szöveg újra készül az új játékkal. */
export async function updateOutreach(id: string, expectedVersion: number, p: { subject?: string; body?: string; keyNote?: string; embargoAt?: string | null; gameId?: string; cc?: string[] }, userId: string) {
  const d = await q1<{ version: number; status: string; game_id: string; creator_id: string; goal: Goal; brand: Brand; embargo_at: string | null; template_id: string | null; mode: Mode }>(
    `SELECT version, status, game_id, creator_id, goal, brand, embargo_at, template_id, mode FROM outreach_drafts WHERE id = $1`, [id]);
  if (!d) throw new ConflictError('NOT_FOUND', 'Nincs ilyen megkeresés.');
  if (d.version !== expectedVersion) throw new ConflictError('VERSION_CONFLICT', 'Közben módosult – frissítsd az oldalt.');
  if (LOCKED.includes(d.status)) throw new ConflictError('LOCKED', 'Sorban álló vagy elküldött megkeresés nem módosítható.');
  const cc = p.cc === undefined ? null : [...new Set(p.cc.map(normEmail))];
  if (cc?.some((x) => !isValidEmail(x))) throw new ConflictError('CC_INVALID', 'Érvénytelen másolat-cím.');
  let subject = p.subject, body = p.body;
  let ex: { url: string; title: string } | null = null;
  const embargo = p.embargoAt === undefined ? d.embargo_at : p.embargoAt;
  if (p.gameId && p.gameId !== d.game_id) {
    // külső AI módban az AI-s szöveget nem írhatja újra a demó-író (Dani 2026-12-18) – a „sablon szó szerint” csere marad
    if (externalActive() && d.mode !== 'sablon') throw new ConflictError('EXTERNAL_AI', 'Játékcserénél a levelet a Claude írja újra: vesd el ezt a piszkozatot, és kérj újat az új játékkal (Lista fül vagy a keresési találat „OK” gombja).');
    const tpl = d.template_id ? await q1<{ subject: string; body: string }>(`SELECT subject, body FROM outreach_templates WHERE id = $1`, [d.template_id]) : null;
    const t = await draftText(d.creator_id, p.gameId, d.goal, d.brand, embargo, tpl, tpl ? d.mode : 'ai'); subject = t.subject; body = t.body; ex = t.ex;
  }
  const r = await q(`UPDATE outreach_drafts SET subject = coalesce($3, subject), body = coalesce($4, body), key_note = coalesce($5, key_note), embargo_at = $6,
      game_id = coalesce($7, game_id), example_url = CASE WHEN $8::text IS NOT NULL THEN $8 ELSE example_url END, example_title = CASE WHEN $8::text IS NOT NULL THEN $9 ELSE example_title END,
      cc = coalesce($10, cc), version = version + 1,
      status = CASE WHEN channel = 'email' AND to_email IS NULL THEN 'kezi_atvetel' ELSE 'piszkozat' END, approved_version = NULL, approved_by = NULL, approved_at = NULL, last_error = NULL, auto_send_at = NULL, updated_at = now()
    WHERE id = $1 AND version = $2 RETURNING version`,
  [id, expectedVersion, subject?.slice(0, 140) ?? null, body?.slice(0, 5000) ?? null, p.keyNote?.slice(0, 300) ?? null, embargo, p.gameId ?? null, ex?.url ?? null, ex?.title ?? '', cc]);
  if (!r.length) throw new ConflictError('VERSION_CONFLICT', 'Közben módosult – frissítsd az oldalt.');
  await audit({ userId, action: 'outreach_edited', entityType: 'outreach', entityId: id, details: { gameChanged: !!p.gameId && p.gameId !== d.game_id, cc } });
  return (r[0] as { version: number }).version;
}

/** Jóváhagyás – csak a megtekintett verzióra; kétszeri kattintás nem hoz létre második jóváhagyást. Kontakt nélkül és hiányzó adattal nem hagyható jóvá. */
export async function approveOutreach(id: string, version: number, userId: string | null) {
  const d = await q1<{ version: number; status: string; to_email: string | null; channel: OutreachChannel; to_contact: string | null; subject: string; body: string; blocked: boolean; creator_id: string; goal: Goal; embargo_at: string | null }>(
    `SELECT d.version, d.status, d.to_email, d.channel, d.to_contact, d.subject, d.body, c.blocked, d.creator_id, d.goal, d.embargo_at FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE d.id = $1`, [id]);
  if (!d) throw new ConflictError('NOT_FOUND', 'Nincs ilyen megkeresés.');
  const oo = await draftOptedOut(d.creator_id, d.to_email);
  if (oo) throw new ConflictError('OPTED_OUT', OPTED_OUT_MSG(oo));
  if (d.channel === 'email' && d.to_email && await q1(`SELECT 1 FROM undeliverable_emails WHERE email = $1 AND cleared_at IS NULL`, [normEmail(d.to_email)]))
    throw new ConflictError('UNDELIVERABLE', 'A cím kézbesíthetetlen (korábban visszapattant) – adj meg másik címet a creatornál.');
  if (d.status === 'jovahagyva' && d.version === version) return { already: true };
  if (d.version !== version) throw new ConflictError('VERSION_CONFLICT', 'A szöveg közben változott – nézd át újra, és az új verziót hagyd jóvá.');
  if (d.blocked) throw new ConflictError('BLOCKED', 'A creator tiltólistán van.');
  if (d.channel === 'email' ? !d.to_email : !d.to_contact) throw new ConflictError('NO_CONTACT', 'Nincs hiteles, nyilvános kontakt – kézi átvétel kell.');
  if (d.goal === 'embargo' && !d.embargo_at) throw new ConflictError('EMBARGO', 'Embargós anyagnál az embargó időpontja kötelező – add meg, és mentsd.');
  if (hasMissing(d.subject) || hasMissing(d.body)) throw new ConflictError('MISSING_DATA', 'A szövegben hiányzó adat van ([[HIÁNYZIK: …]]) – pótold vagy töröld, és mentsd.');
  const ph = incompleteParts(d.subject + '\n' + d.body);
  if (ph.length) throw new ConflictError('INCOMPLETE', 'Kitöltetlen sablonrész maradt a szövegben: ' + ph.join(', ') + ' – javítsd, és mentsd.');
  const r = await q(`UPDATE outreach_drafts SET status = 'jovahagyva', approved_version = version, approved_by = $3, approved_at = now(), auto_send_at = NULL, updated_at = now()
    WHERE id = $1 AND version = $2 AND status = 'piszkozat' RETURNING id`, [id, version, userId]);
  if (!r.length) throw new ConflictError('VERSION_CONFLICT', 'Ez a megkeresés most nem hagyható jóvá – frissítsd az oldalt.');
  await q(`UPDATE creator_outreach SET status = 'jóváhagyva' WHERE id = (SELECT id FROM creator_outreach WHERE creator_id = (SELECT creator_id FROM outreach_drafts WHERE id = $1) ORDER BY at DESC LIMIT 1)`, [id]);
  await audit({ userId, action: 'outreach_approved', entityType: 'outreach', entityId: id, details: { version } });
  return { already: false };
}

export async function discardOutreach(id: string, userId: string) {
  await q(`UPDATE outreach_drafts SET status = 'elvetve', auto_send_at = NULL, updated_at = now() WHERE id = $1 AND status NOT IN ('sorban', 'kuldes_alatt', 'elkuldve', 'ellenorizendo', 'valaszolt')`, [id]);
  await audit({ userId, action: 'outreach_discarded', entityType: 'outreach', entityId: id });
}

/**
 * Küldés indítása (csak e-mail): a megtekintett verziók jóváhagyása (ha még nem) és sorba állítása. Minden tétel a saját
 * verziójával jön a kliensről – ha közben változott, kimarad. A worker egyesével küldi, napi limittel és szünetekkel.
 */
export async function queueOutreach(items: { id: string; version: number }[], userId: string | null) {
  const queued: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const it of items.slice(0, MAX_TEMPLATE_BATCH)) {
    const d = await q1<{ status: string; version: number; channel: string; name: string; creator_id: string; to_email: string | null }>(`SELECT d.status, d.version, d.channel, c.name, d.creator_id, d.to_email FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id WHERE d.id = $1`, [it.id]);
    if (!d) { skipped.push({ id: it.id, reason: 'Nincs ilyen megkeresés.' }); continue; }
    const oo = await draftOptedOut(d.creator_id, d.to_email);
    if (oo) { skipped.push({ id: it.id, reason: `${d.name}: ${OPTED_OUT_MSG(oo)}` }); continue; }
    if (d.channel !== 'email') { skipped.push({ id: it.id, reason: `${d.name}: nem e-mail – kézzel kell elküldeni.` }); continue; }
    try { if (d.status === 'piszkozat') await approveOutreach(it.id, it.version, userId); }
    catch (e) { skipped.push({ id: it.id, reason: `${d.name}: ${(e as Error).message}` }); continue; }
    const marker = `outreach-${it.id}-v${it.version}`;
    const r = await q(`UPDATE outreach_drafts SET status = 'sorban', queued_at = clock_timestamp(), queued_by = $3, marker = $4, last_error = NULL, updated_at = now()
      WHERE id = $1 AND version = $2 AND approved_version = version AND status IN ('jovahagyva', 'sikertelen') RETURNING id`, [it.id, it.version, userId, marker]);
    if (r.length) queued.push(it.id); else skipped.push({ id: it.id, reason: `${d.name}: ${d.status === 'sorban' ? 'már sorban van.' : 'közben változott vagy nem küldhető – frissítsd az oldalt.'}` });
  }
  if (queued.length) await audit({ userId, action: 'outreach_queued', entityType: 'outreach', entityId: queued[0], details: { count: queued.length } });
  return { queued, skipped };
}

/** Sorból kivétel (még nem ment el): vissza jóváhagyott állapotba. */
export async function unqueueOutreach(id: string, userId: string) {
  const r = await q(`UPDATE outreach_drafts SET status = 'jovahagyva', queued_at = NULL, updated_at = now() WHERE id = $1 AND status = 'sorban' RETURNING id`, [id]);
  if (!r.length) throw new ConflictError('NOT_QUEUED', 'Ez már nincs sorban (lehet, hogy épp elment).');
  await audit({ userId, action: 'outreach_unqueued', entityType: 'outreach', entityId: id });
}

/** Nem e-mail csatorna: te küldöd el kézzel, utána itt jelölöd. Csak jóváhagyott verzióra. */
export async function markManualSent(id: string, version: number, userId: string) {
  const cur = await q1<{ creator_id: string; to_email: string | null }>(`SELECT creator_id, to_email FROM outreach_drafts WHERE id = $1`, [id]);
  const oo = cur ? await draftOptedOut(cur.creator_id, cur.to_email) : null;
  if (oo) throw new ConflictError('OPTED_OUT', OPTED_OUT_MSG(oo));
  const r = await q(`UPDATE outreach_drafts SET status = 'elkuldve', sent_at = now(), sent_manually = true, updated_at = now()
    WHERE id = $1 AND version = $2 AND approved_version = version AND status = 'jovahagyva' AND channel <> 'email' RETURNING creator_id, game_id`, [id, version]);
  if (!r.length) throw new ConflictError('NOT_APPROVED', 'Előbb hagyd jóvá ezt a verziót (csak nem e-mail csatornánál jelölhető kézi küldésnek).');
  const row = r[0] as { creator_id: string; game_id: string };
  await q(`INSERT INTO creator_outreach (creator_id, game_id, status, note, created_by) VALUES ($1,$2,'elküldve','kézzel',$3)`, [row.creator_id, row.game_id, userId]);
  await audit({ userId, action: 'outreach_sent_manually', entityType: 'outreach', entityId: id, details: { version } });
}

/** A következő küldés legkorábbi ideje: az előző után 2–4 perc (tételenként rögzített, nem véletlenszerűen ugráló). */
export function gapSeconds(id: string): number {
  const h = createHash('sha256').update(id).digest()[0];
  return 120 + Math.round((h / 255) * 120);
}

/** Worker: egy sorban álló e-mail kiküldése, ha a napi limit és a szünet engedi. Visszaadja, küldött-e. */
/**
 * A napi megkeresési keret felhasználása az utolsó 24 órában: creator- ÉS fejlesztő-megkeresés együtt (CLAUDE.md: napi max. 25 megkeresés), a küldés alattiakkal;
 * last = a legutóbbi küldés (a két küldés közti szünethez).
 */
export async function outreachUsage(now = new Date()): Promise<{ n: number; last: string | null }> {
  const r = await q1<{ n: number; last: string | null }>(`SELECT coalesce(sum(n), 0)::int AS n, max(last) AS last FROM (
      SELECT count(*) AS n, max(sent_at) AS last FROM outreach_drafts
        WHERE NOT sent_manually AND ((sent_at > $1::timestamptz - interval '24 hours') OR status IN ('kuldes_alatt', 'ellenorizendo'))
      UNION ALL
      SELECT count(*), max(sent_at) FROM dev_outreach WHERE (sent_at > $1::timestamptz - interval '24 hours') OR status IN ('kuldes_alatt', 'ellenorizendo')) x`, [now.toISOString()]);
  return r ?? { n: 0, last: null };
}

/**
 * A szolgáltató már átvette a levelet: ha a rögzítése elakad, az nem „sikertelen küldés” (az újraküldés másodszor is kiküldené – 2026-12-28, ugyanaz, mint a send.ts-ben).
 * Egy azonnali újabb próba, utána bizonytalan („ellenőrizendő”), amit a worker az elküldött levelek között visszaellenőriz. A fejlesztő-megkeresés is ezt használja.
 */
export async function recordSent(what: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (first) {
    console.error(`${what} kiment, de a rögzítése elsőre nem sikerült:`, (first as Error).message);
    await new Promise((ok) => setTimeout(ok, 300));
    try { await fn(); } catch (e) { throw new ProviderTimeoutError(`${what} kiment, de a rögzítése nem sikerült: ${(e as Error).message}`); }
  }
}

export async function outreachSendTick(now = new Date()): Promise<'kuldve' | 'nincs' | 'limit' | 'szunet' | 'hiba'> {
  const used = await outreachUsage(now);
  const next = await q1<{ id: string }>(`SELECT id FROM outreach_drafts WHERE status = 'sorban' ORDER BY queued_at, id LIMIT 1`);
  if (!next) return 'nincs';
  if (await emailStopped()) return 'szunet';                 // 20. vészleállítás: a sor megmarad, semmi nem megy ki
  if ((used?.n ?? 0) >= dailyLimit()) return 'limit';
  if (used?.last && now.getTime() - new Date(used.last).getTime() < gapSeconds(next.id) * 1000) return 'szunet';
  const claimed = await q1<{ id: string; to_email: string | null; cc: string[]; subject: string; body: string; marker: string; version: number; approved_version: number | null; creator_id: string; game_id: string; blocked: boolean }>(
    `UPDATE outreach_drafts d SET status = 'kuldes_alatt', updated_at = now() FROM creators c
     WHERE d.id = $1 AND d.status = 'sorban' AND c.id = d.creator_id RETURNING d.id, d.to_email, d.cc, d.subject, d.body, d.marker, d.version, d.approved_version, d.creator_id, d.game_id, c.blocked`, [next.id]);
  if (!claimed) return 'nincs';
  const fail = async (msg: string, status = 'sikertelen') => { await q(`UPDATE outreach_drafts SET status = $2, last_error = $3, updated_at = now() WHERE id = $1`, [claimed.id, status, msg]); return 'hiba' as const; };
  if (claimed.blocked) return fail('Közben tiltólistára került – nem küldtük el.');
  const oo = await draftOptedOut(claimed.creator_id, claimed.to_email);
  if (oo) return fail(`Közben leiratkozott (${oo}) – nem küldtük el.`);
  if (claimed.approved_version !== claimed.version || !claimed.to_email || !isValidEmail(claimed.to_email)) return fail('A jóváhagyott verzió vagy a cím nem érvényes – nem küldtük el.');
  if (await q1(`SELECT 1 FROM undeliverable_emails WHERE email = $1 AND cleared_at IS NULL`, [normEmail(claimed.to_email)])) return fail('A cím kézbesíthetetlen (korábban visszapattant) – nem küldtük el.');
  if (hasMissing(claimed.subject) || hasMissing(claimed.body)) return fail('Hiányzó adat a szövegben – nem küldtük el.');
  const cfg = await getSendConfig();
  try {
    const r = await mailProvider().send({ providerThreadId: '', inReplyTo: { providerMessageId: '', rfc822MessageId: null }, from: normEmail(cfg.fromAddress),
      to: [claimed.to_email], cc: claimed.cc.filter((x) => normEmail(x) !== normEmail(claimed.to_email!)), bcc: [], subject: claimed.subject, body: claimed.body, marker: claimed.marker });
    await recordSent('A megkeresés', async () => {
      await q(`UPDATE outreach_drafts SET status = 'elkuldve', sent_at = $2, provider_message_id = $3, provider_thread_id = $4, last_error = NULL, updated_at = now() WHERE id = $1`,
        [claimed.id, now.toISOString(), r.providerMessageId, r.providerThreadId || null]);
    });
    await q(`INSERT INTO creator_outreach (creator_id, game_id, status, note) VALUES ($1,$2,'elküldve','e-mail')`, [claimed.creator_id, claimed.game_id])
      .catch((e) => console.error('megkeresés-napló:', (e as Error).message));   // a levél már kiment és rögzült – a napló hibája nem „sikertelen küldés”
    await audit({ userId: null, action: 'outreach_sent', entityType: 'outreach', entityId: claimed.id, details: { to: claimed.to_email, cc: claimed.cc } });
    return 'kuldve';
  } catch (e) {
    const err = e as Error;
    if (err?.name === 'ProviderTimeoutError') return fail('A szolgáltató nem válaszolt időben – visszaellenőrzés kell, nem küldjük újra automatikusan.', 'ellenorizendo');
    return fail(err.message.slice(0, 300));
  }
}

/**
 * QA 2026-12-19: a worker újraindulása (pl. élesítés) küldés közben „küldés alatt” állapotban hagyhatja a megkeresést – örökre a napi limitbe számított,
 * és nem volt visszaellenőrizhető. 15 perc után ellenőrizendő lesz, 5 perc után a worker visszaellenőrzi (újra soha nem küldi el magától).
 */
export async function recoverStuckOutreach(limit = 5): Promise<{ moved: number; reconciled: number }> {
  const moved = await q(`UPDATE outreach_drafts SET status = 'ellenorizendo', last_error = 'A küldés megszakadt (pl. újraindulás) – visszaellenőrzés kell, nem küldjük újra automatikusan.', updated_at = now()
    WHERE status = 'kuldes_alatt' AND updated_at < now() - interval '15 minutes' RETURNING id`);
  const due = await q<{ id: string }>(`SELECT id FROM outreach_drafts WHERE status = 'ellenorizendo' AND updated_at < now() - interval '5 minutes' AND updated_at > now() - interval '2 days'
    ORDER BY updated_at LIMIT $1`, [limit]);
  let reconciled = 0;
  for (const d of due) { try { await reconcileOutreach(d.id, null); reconciled++; } catch { /* a következő kör újra próbálja */ } }
  return { moved: moved.length, reconciled };
}

/** Bizonytalan küldés visszaellenőrzése az elküldött levelek között. */
export async function reconcileOutreach(id: string, userId: string | null) {
  const d = await q1<{ status: string; marker: string; to_email: string; subject: string }>(`SELECT status, marker, to_email, subject FROM outreach_drafts WHERE id = $1`, [id]);
  if (d?.status !== 'ellenorizendo') throw new ConflictError('NOT_UNCERTAIN', 'Ez a megkeresés nem ellenőrzés alatt áll.');
  const found = await mailProvider().findSentByMarker(d.marker, { to: [d.to_email], subject: d.subject });
  if (found) await q(`UPDATE outreach_drafts SET status = 'elkuldve', sent_at = coalesce(sent_at, $3::timestamptz, now()), provider_message_id = $2, provider_thread_id = coalesce(provider_thread_id, $4), last_error = NULL, updated_at = now() WHERE id = $1`, [id, found.providerMessageId, found.sentAt ?? null, found.providerThreadId ?? null]);
  else await q(`UPDATE outreach_drafts SET status = 'sikertelen', last_error = 'Visszaellenőrizve: nem ment el. Újra sorba állítható.', updated_at = now() WHERE id = $1`, [id]);
  await audit({ userId, action: 'outreach_reconciled', entityType: 'outreach', entityId: id, details: { found: !!found } });
  return { sent: !!found };
}

/** Válaszfelismerés: az elküldött megkeresés szálában (vagy a címzettől) a küldés után érkezett levél → „válaszolt”. */
export async function detectOutreachReplies(): Promise<number> {
  const r = await q<{ id: string }>(`UPDATE outreach_drafts d SET status = 'valaszolt', replied_at = x.at, reply_thread_id = x.thread_id, updated_at = now()
    FROM (SELECT DISTINCT ON (d2.id) d2.id, m.sent_at AS at, m.thread_id FROM outreach_drafts d2
          JOIN mail_messages m ON m.direction = 'in' AND m.sent_at > d2.sent_at
          JOIN mail_threads t ON t.id = m.thread_id
          WHERE d2.status = 'elkuldve' AND d2.channel = 'email' AND (t.provider_thread_id = d2.provider_thread_id OR lower(m.from_addr) = lower(d2.to_email))
            AND NOT (split_part(lower(m.from_addr), '@', 2) = ANY($1::text[]))
            -- a kézbesítési értesítés (mailer-daemon / postmaster) nem válasz – azt a detectDevOutreachEvents „visszapattant”-ként kezeli
            AND split_part(lower(m.from_addr), '@', 1) NOT IN ('mailer-daemon', 'postmaster', 'mail-daemon', 'mailerdaemon')
          ORDER BY d2.id, m.sent_at) x
    WHERE d.id = x.id RETURNING d.id`, [teamDomains()]);
  return r.length;
}

/** Emlékeztető-piszkozat egy elküldött, válasz nélküli megkereséshez (ugyanazon a csatornán; csak piszkozat). */
export async function createReminderDraft(id: string, userId: string) {
  const d = await q1<{ creator_id: string; game_id: string; goal: Goal; brand: Brand; to_email: string | null; channel: OutreachChannel; to_contact: string | null; contact_url: string | null;
    cc: string[]; subject: string; status: string; creator_name: string; game_name: string }>(`SELECT d.*, c.name AS creator_name, g.name AS game_name FROM outreach_drafts d
    JOIN creators c ON c.id = d.creator_id JOIN games g ON g.id = d.game_id WHERE d.id = $1`, [id]);
  if (!d || d.status !== 'elkuldve') throw new ConflictError('NOT_SENT', 'Emlékeztető csak elküldött, válasz nélküli megkereséshez készíthető.');
  const open = await q1(`SELECT 1 FROM outreach_drafts WHERE creator_id = $1 AND game_id = $2 AND status IN ('piszkozat', 'jovahagyva', 'sorban', 'kuldes_alatt')`, [d.creator_id, d.game_id]);
  if (open) throw new ConflictError('OPEN_EXISTS', 'Ehhez a creatorhoz és játékhoz már van nyitott megkeresés.');
  const oo = await draftOptedOut(d.creator_id, d.to_email);
  if (oo) throw new ConflictError('OPTED_OUT', `A címzett leiratkozott (${oo}) – emlékeztető nem készül.`);
  // 2026-12-20 (átnézés): a gomb is az utánkövetés szabálya szerint (Dani 2026-12-19: creatornak egy, a 12. napon) – válasz után, a max. után, vagy korábban nem
  const skip = await outreachSkipReason(d.creator_id, d.game_id, 'utankovetes');
  if (skip) throw new ConflictError('NOT_DUE', skip);
  const body = `Hi ${d.creator_name},\n\nJust a short follow-up on my previous message about ${d.game_name} – happy to send more details if it sounds interesting.\n\n${SIGNATURE[d.brand]}`;
  const subject = (/^re:/i.test(d.subject) ? d.subject : `Re: ${d.subject}`).slice(0, 140);
  const r = await q1<{ id: string }>(`INSERT INTO outreach_drafts (creator_id, game_id, goal, brand, to_email, subject, body, status, created_by, channel, to_contact, contact_url, cc, mode)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'sablon') RETURNING id`,
  [d.creator_id, d.game_id, 'utankovetes', d.brand, d.to_email, subject, body, d.channel === 'email' && !d.to_email ? 'kezi_atvetel' : 'piszkozat', userId, d.channel, d.to_contact, d.contact_url, d.cc]);
  await audit({ userId, action: 'outreach_reminder_draft', entityType: 'outreach', entityId: r!.id, details: { of: id } });
  return r!.id;
}

export async function listOutreach(f: { gameId?: string; status?: string; channel?: string } = {}): Promise<OutreachDraft[]> {
  return q<OutreachDraft>(`SELECT d.*, c.name AS creator_name, g.name AS game_name, c.blocked AS creator_blocked,
      (SELECT count(*)::int FROM outreach_drafts o WHERE o.creator_id = d.creator_id AND o.sent_at > now() - make_interval(days => ${RECENT_DAYS})) AS recent_outreach,
      (d.status = 'elkuldve' AND d.goal <> 'utankovetes' AND d.goal <> 'koszonet' AND d.sent_at < now() - make_interval(days => ${FOLLOWUP_DAYS[0]})
        AND (SELECT count(*) FROM outreach_drafts f WHERE f.creator_id = d.creator_id AND f.game_id = d.game_id AND f.goal = 'utankovetes' AND f.sent_at IS NOT NULL) < ${MAX_FOLLOWUPS}
        AND NOT EXISTS (SELECT 1 FROM outreach_drafts n WHERE n.id <> d.id AND n.creator_id = d.creator_id AND n.game_id = d.game_id AND n.created_at > d.sent_at AND n.status <> 'elvetve')) AS reminder_due
    FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id JOIN games g ON g.id = d.game_id
    WHERE d.status <> 'elvetve' AND ($1::uuid IS NULL OR d.game_id = $1) AND ($2::text IS NULL OR d.status = $2) AND ($3::text IS NULL OR d.channel = $3)
    ORDER BY CASE d.status WHEN 'ellenorizendo' THEN 0 WHEN 'sikertelen' THEN 1 WHEN 'valaszolt' THEN 2 WHEN 'piszkozat' THEN 3 WHEN 'kezi_atvetel' THEN 4 WHEN 'jovahagyva' THEN 5 WHEN 'sorban' THEN 6 ELSE 7 END,
      d.updated_at DESC LIMIT 300`, [f.gameId ?? null, f.status ?? null, f.channel ?? null]);
}

export async function outreachStats() {
  // a napi keret közös a fejlesztő-megkeresésekkel – ugyanaz a számláló, mint ami a küldésről dönt (2026-12-28: eddig csak a creator-leveleket mutatta)
  const [used, r] = await Promise.all([outreachUsage(), q1<{ queued: number }>(`SELECT count(*)::int AS queued FROM outreach_drafts WHERE status = 'sorban'`)]);
  return { sent24: used.n, queued: r?.queued ?? 0, last: used.last, limit: dailyLimit() };
}

// ---------------------------------------------------------------------------------------------
// Sablonok
export type OutreachTemplate = { id: string; name: string; goal: Goal | null; language: string; subject: string; body: string; updated_at: string; version: number };
export async function listTemplates(): Promise<OutreachTemplate[]> {
  return q<OutreachTemplate>(`SELECT id, name, goal, language, subject, body, updated_at, version FROM outreach_templates WHERE deleted_at IS NULL ORDER BY updated_at DESC`);
}
type TplIn = { id?: string; name: string; goal?: Goal | null; language?: string; subject: string; body: string };
/**
 * Sablon mentése – V1.8 19.: a sablonok verziózottak. Minden mentés új verzió (a régi szöveg megmarad és visszaállítható);
 * ha semmi nem változott, nincs új verzió.
 */
export async function saveTemplate(t: TplIn, userId: string, restoredFrom?: number): Promise<string> {
  if (!t.name.trim() || !t.body.trim()) throw new ConflictError('EMPTY', 'Adj nevet és szöveget a sablonnak.');
  const v = { name: t.name.trim().slice(0, 120), goal: t.goal ?? null, language: (t.language || 'en').slice(0, 10), subject: t.subject.slice(0, 200), body: t.body.slice(0, 5000) };
  return tx(async (c) => {
    let id: string, version: number;
    if (t.id) {
      const cur = (await c.query<{ name: string; goal: string | null; language: string; subject: string; body: string; version: number }>(
        `SELECT name, goal, language, subject, body, version FROM outreach_templates WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [t.id])).rows[0];
      if (!cur) throw new ConflictError('NOT_FOUND', 'Nincs ilyen sablon.');
      if (cur.name === v.name && cur.goal === v.goal && cur.language === v.language && cur.subject === v.subject && cur.body === v.body) return t.id;
      id = t.id; version = cur.version + 1;
      await c.query(`UPDATE outreach_templates SET name = $2, goal = $3, language = $4, subject = $5, body = $6, version = $7, updated_at = now() WHERE id = $1`,
        [id, v.name, v.goal, v.language, v.subject, v.body, version]);
    } else {
      version = 1;
      id = (await c.query<{ id: string }>(`INSERT INTO outreach_templates (name, goal, language, subject, body, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [v.name, v.goal, v.language, v.subject, v.body, userId])).rows[0].id;
    }
    await c.query(`INSERT INTO outreach_template_versions (template_id, version, name, goal, language, subject, body, saved_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, version, v.name, v.goal, v.language, v.subject, v.body, userId]);
    await audit({ userId, action: restoredFrom ? 'template_restored' : t.id ? 'template_updated' : 'template_created', entityType: 'outreach_template', entityId: id,
      details: { version, ...(restoredFrom ? { restoredFrom } : {}) } }, c);
    return id;
  });
}
export type TemplateVersion = { version: number; name: string; goal: Goal | null; language: string; subject: string; body: string; saved_at: string; saved_by_name: string | null };
export async function templateVersions(id: string): Promise<TemplateVersion[]> {
  return q<TemplateVersion>(`SELECT v.version, v.name, v.goal, v.language, v.subject, v.body, v.saved_at, u.name AS saved_by_name
    FROM outreach_template_versions v LEFT JOIN users u ON u.id = v.saved_by WHERE v.template_id = $1 ORDER BY v.version DESC LIMIT 50`, [id]);
}
/** Régi verzió visszaállítása: a régi szöveg új verzióként kerül vissza (a köztes verziók is megmaradnak). */
export async function restoreTemplateVersion(id: string, version: number, userId: string): Promise<string> {
  const old = await q1<{ name: string; goal: Goal | null; language: string; subject: string; body: string }>(
    `SELECT v.name, v.goal, v.language, v.subject, v.body FROM outreach_template_versions v JOIN outreach_templates t ON t.id = v.template_id
     WHERE v.template_id = $1 AND v.version = $2 AND t.deleted_at IS NULL`, [id, version]);
  if (!old) throw new ConflictError('NOT_FOUND', 'Nincs ilyen sablonverzió.');
  return saveTemplate({ id, ...old }, userId, version);
}
export async function deleteTemplate(id: string, userId: string) {
  await q(`UPDATE outreach_templates SET deleted_at = now() WHERE id = $1`, [id]);
  await audit({ userId, action: 'template_deleted', entityType: 'outreach_template', entityId: id });
}
