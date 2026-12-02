import { runCampaignContent, runOutreach } from './ai/index';
import { guardInventedFigures } from './ai/guard';
import type { CampaignContentAI } from './ai/types';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { FIELD_LABEL } from './games/util';

/**
 * 1d: creator-megkeresés piszkozat és Marketing Studio. Alapállapot a piszkozat; jóváhagyni csak az aktuális verziót lehet,
 * minden módosítás új jóváhagyást kér. Ebben a körben semmi nem megy ki automatikusan (küldés / publikálás a 2. körben,
 * csatornánként, támogatott integrációval) – addig kézi export. Árat / együttműködést az AI nem ígérhet.
 */
export const GOAL_LABEL = { bemutatkozas: 'Bemutatkozás', tesztkulcs: 'Tesztkulcs', preview: 'Preview', launch: 'Launch coverage', fizetett: 'Fizetett együttműködés' } as const;
export type Goal = keyof typeof GOAL_LABEL;
export const BRAND_LABEL = { arctavia: 'Arctavia', xreal: 'XREAL Games' } as const;
export type Brand = keyof typeof BRAND_LABEL;
const SIGNATURE: Record<Brand, string> = { arctavia: 'Best regards,\nThe Arctavia Team', xreal: 'Best regards,\nThe XREAL Games Team' };
const PRICE = /(\$|€|£|usd|eur|huf|ft\b|\bfee\b.*\d|\d+\s?(k|ezer)\b)/i;

export type OutreachDraft = { id: string; creator_id: string; creator_name: string; game_id: string; game_name: string; goal: Goal; brand: Brand; to_email: string | null;
  subject: string; body: string; example_url: string | null; example_title: string; key_note: string; embargo_at: string | null; version: number; status: string;
  approved_version: number | null; approved_at: string | null; recent_outreach: number };

async function gameContext(gameId: string) {
  const g = await q1<{ name: string; genre: string; platforms: string[]; developer: string; release_state: string }>(`SELECT name, genre, platforms, developer, release_state FROM games WHERE id = $1`, [gameId]);
  if (!g) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  const facts = await q<{ field: string; value: string }>(`SELECT field, value FROM game_facts WHERE game_id = $1 AND superseded_at IS NULL AND kind IN ('teny', 'allitas') AND field IN ('megjelenes', 'ar', 'fejlesztesi_allapot')`, [gameId]);
  const link = await q1<{ url: string }>(`SELECT url FROM game_links WHERE game_id = $1 AND kind IN ('steam', 'quest', 'store') ORDER BY kind LIMIT 1`, [gameId]);
  const about = [g.genre, g.platforms.join(', ') && `for ${g.platforms.join(', ')}`].filter(Boolean).join(' ');
  return { g, facts, link: link?.url ?? '', about, sources: [g.name, g.genre, g.platforms.join(' '), ...facts.map((f) => f.value)] };
}

/** Választott videó a csatornapéldához: a játék műfajához / platformjához illő, különben a legfrissebb. */
async function exampleVideo(creatorId: string, terms: string[]) {
  const vids = await q<{ title: string; url: string }>(`SELECT v.title, v.url FROM channel_videos v JOIN creator_channels ch ON ch.id = v.channel_id WHERE ch.creator_id = $1 AND v.title <> '' ORDER BY v.published_at DESC NULLS LAST LIMIT 50`, [creatorId]);
  return vids.find((v) => terms.some((t) => t.length >= 3 && v.title.toLowerCase().includes(t))) ?? vids[0] ?? null;
}

async function draftText(creatorId: string, gameId: string, goal: Goal, brand: Brand, embargo: string | null) {
  const c = await q1<{ name: string; languages: string[] }>(`SELECT name, languages FROM creators WHERE id = $1`, [creatorId]);
  const ctx = await gameContext(gameId);
  const ex = await exampleVideo(creatorId, [ctx.g.name, ...ctx.g.genre.toLowerCase().split(/[,/ ]+/), ...(ctx.g.platforms.some((p) => /vr|quest/i.test(p)) ? ['vr', 'quest'] : [])].map((x) => x.toLowerCase()));
  const data = [`Game: ${ctx.g.name}`, `About: ${ctx.about}`, ...ctx.facts.map((f) => `${FIELD_LABEL[f.field] ?? f.field}: ${f.value}`), `Store link: ${ctx.link}`,
    `Creator: ${c!.name}`, `Creator language: ${c!.languages.join(', ') || 'unknown'}`, `Example video title: ${ex?.title ?? '(none – do not reference a video)'}`,
    `Goal: ${goal} (${GOAL_LABEL[goal]})`, `Embargo: ${embargo ? new Date(embargo).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''}`, `Signature: ${SIGNATURE[brand]}`].join('\n');
  const ai = await runOutreach(`<data>\n${data}\n</data>`);
  if (!ai) throw new Error('Az AI most nem érhető el – próbáld újra.');
  // kitalált szám / ár nem maradhat benne (fizetett együttműködésnél semmilyen összeg)
  // videó nélkül nem hivatkozhat videóra (az utasítás szövege sem kerülhet bele)
  ai.body = ai.body.split('\n').filter((l) => !/\(none – do not reference/i.test(l)).join('\n');
  let body = guardInventedFigures(ai.body, [...ctx.sources, ex?.title ?? '', embargo ?? ''], 'en').body;
  if (goal === 'fizetett' && PRICE.test(body)) body = body.split('\n').filter((l) => !PRICE.test(l)).join('\n');
  // a márka aláírása mindig a helyes (az AI nem írhat más nevében)
  const sigName = SIGNATURE[brand].split('\n').pop()!;
  if (!body.includes(sigName)) body = `${body.trimEnd()}\n\n${SIGNATURE[brand]}`;
  return { subject: ai.subject.slice(0, 140), body, ex };
}

/** Egyenként látható piszkozat minden kijelölt creatornak (nincs vak tömegküldés). Tiltólistás creatornak nem készül. */
export async function createOutreachDrafts(creatorIds: string[], gameId: string, goal: Goal, brand: Brand, embargo: string | null, userId: string) {
  const created: string[] = [];
  const skipped: { creatorId: string; reason: string }[] = [];
  for (const cid of [...new Set(creatorIds)].slice(0, 20)) {
    const c = await q1<{ blocked: boolean; business_email: string | null; name: string }>(`SELECT blocked, business_email, name FROM creators WHERE id = $1 AND deleted_at IS NULL`, [cid]);
    if (!c) { skipped.push({ creatorId: cid, reason: 'Nincs ilyen creator.' }); continue; }
    if (c.blocked) { skipped.push({ creatorId: cid, reason: `${c.name}: tiltólistán – nem kereshető meg.` }); continue; }
    const open = await q1(`SELECT 1 FROM outreach_drafts WHERE creator_id = $1 AND game_id = $2 AND status IN ('piszkozat', 'jovahagyva', 'kezi_atvetel', 'kuldes_alatt')`, [cid, gameId]);
    if (open) { skipped.push({ creatorId: cid, reason: `${c.name}: ehhez a játékhoz már van nyitott megkeresés.` }); continue; }
    const t = await draftText(cid, gameId, goal, brand, embargo);
    const r = await q1<{ id: string }>(`INSERT INTO outreach_drafts (creator_id, game_id, goal, brand, to_email, subject, body, example_url, example_title, embargo_at, status, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [cid, gameId, goal, brand, c.business_email, t.subject, t.body, t.ex?.url ?? null, t.ex?.title ?? '', embargo, c.business_email ? 'piszkozat' : 'kezi_atvetel', userId]);
    await q(`INSERT INTO creator_outreach (creator_id, game_id, status, note, created_by) VALUES ($1,$2,'piszkozat',$3,$4)`, [cid, gameId, `${GOAL_LABEL[goal]} (${BRAND_LABEL[brand]})`, userId]);
    created.push(r!.id);
  }
  await audit({ userId, action: 'outreach_drafts_created', entityType: 'game', entityId: gameId, details: { created: created.length, skipped: skipped.length } });
  return { created, skipped };
}

/** Szerkesztés: új verzió, a jóváhagyás elvész. Játékcserénél a szöveg újra készül az új játékkal. */
export async function updateOutreach(id: string, expectedVersion: number, p: { subject?: string; body?: string; keyNote?: string; embargoAt?: string | null; gameId?: string }, userId: string) {
  const d = await q1<{ version: number; status: string; game_id: string; creator_id: string; goal: Goal; brand: Brand; embargo_at: string | null }>(`SELECT version, status, game_id, creator_id, goal, brand, embargo_at FROM outreach_drafts WHERE id = $1`, [id]);
  if (!d) throw new ConflictError('NOT_FOUND', 'Nincs ilyen megkeresés.');
  if (d.version !== expectedVersion) throw new ConflictError('VERSION_CONFLICT', 'Közben módosult – frissítsd az oldalt.');
  if (['kuldes_alatt', 'elkuldve'].includes(d.status)) throw new ConflictError('LOCKED', 'Elküldött megkeresés nem módosítható.');
  let subject = p.subject, body = p.body;
  let ex: { url: string; title: string } | null = null;
  const embargo = p.embargoAt === undefined ? d.embargo_at : p.embargoAt;
  if (p.gameId && p.gameId !== d.game_id) { const t = await draftText(d.creator_id, p.gameId, d.goal, d.brand, embargo); subject = t.subject; body = t.body; ex = t.ex; }
  const r = await q(`UPDATE outreach_drafts SET subject = coalesce($3, subject), body = coalesce($4, body), key_note = coalesce($5, key_note), embargo_at = $6,
      game_id = coalesce($7, game_id), example_url = CASE WHEN $8::text IS NOT NULL THEN $8 ELSE example_url END, example_title = CASE WHEN $8::text IS NOT NULL THEN $9 ELSE example_title END,
      version = version + 1, status = CASE WHEN to_email IS NULL THEN 'kezi_atvetel' ELSE 'piszkozat' END, approved_version = NULL, approved_by = NULL, approved_at = NULL, updated_at = now()
    WHERE id = $1 AND version = $2 RETURNING version`,
  [id, expectedVersion, subject?.slice(0, 140) ?? null, body?.slice(0, 5000) ?? null, p.keyNote?.slice(0, 300) ?? null, embargo, p.gameId ?? null, ex?.url ?? null, ex?.title ?? '']);
  if (!r.length) throw new ConflictError('VERSION_CONFLICT', 'Közben módosult – frissítsd az oldalt.');
  await audit({ userId, action: 'outreach_edited', entityType: 'outreach', entityId: id, details: { gameChanged: !!p.gameId && p.gameId !== d.game_id } });
  return (r[0] as { version: number }).version;
}

/** Jóváhagyás – csak a megtekintett verzióra; kétszeri kattintás nem hoz létre második jóváhagyást. Hiteles üzleti cím nélkül nem hagyható jóvá küldésre. */
export async function approveOutreach(id: string, version: number, userId: string) {
  const r = await q(`UPDATE outreach_drafts SET status = 'jovahagyva', approved_version = version, approved_by = $3, approved_at = now(), updated_at = now()
    WHERE id = $1 AND version = $2 AND status = 'piszkozat' AND to_email IS NOT NULL RETURNING id`, [id, version, userId]);
  if (!r.length) {
    const d = await q1<{ version: number; status: string; to_email: string | null }>(`SELECT version, status, to_email FROM outreach_drafts WHERE id = $1`, [id]);
    if (d?.status === 'jovahagyva' && d.version === version) return { already: true };
    if (!d?.to_email) throw new ConflictError('NO_CONTACT', 'Nincs hiteles, nyilvános üzleti cím – kézi átvétel kell.');
    throw new ConflictError('VERSION_CONFLICT', 'A szöveg közben változott – nézd át újra, és az új verziót hagyd jóvá.');
  }
  await q(`UPDATE creator_outreach SET status = 'jóváhagyva' WHERE id = (SELECT id FROM creator_outreach WHERE creator_id = (SELECT creator_id FROM outreach_drafts WHERE id = $1) ORDER BY at DESC LIMIT 1)`, [id]);
  await audit({ userId, action: 'outreach_approved', entityType: 'outreach', entityId: id, details: { version } });
  return { already: false };
}
export async function discardOutreach(id: string, userId: string) {
  await q(`UPDATE outreach_drafts SET status = 'elvetve', updated_at = now() WHERE id = $1 AND status NOT IN ('kuldes_alatt', 'elkuldve')`, [id]);
  await audit({ userId, action: 'outreach_discarded', entityType: 'outreach', entityId: id });
}
export async function listOutreach(f: { gameId?: string; status?: string } = {}): Promise<OutreachDraft[]> {
  return q<OutreachDraft>(`SELECT d.*, c.name AS creator_name, g.name AS game_name,
      (SELECT count(*)::int FROM creator_outreach o WHERE o.creator_id = d.creator_id AND o.at > now() - interval '30 days') AS recent_outreach
    FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id JOIN games g ON g.id = d.game_id
    WHERE d.status <> 'elvetve' AND ($1::uuid IS NULL OR d.game_id = $1) AND ($2::text IS NULL OR d.status = $2) ORDER BY d.updated_at DESC LIMIT 100`, [f.gameId ?? null, f.status ?? null]);
}

// ---------------------------------------------------------------------------------------------
// Marketing Studio
// ---------------------------------------------------------------------------------------------
export type Brief = { usp: string; audience: string; cta: string; timezone: string; deadline: string; embargo: string; materials: string; approver: string; kpi: string; language: string; storeLink: string };
export type CalendarItem = { day: number; channel: string; task: string; owner: string; done: boolean };
export const CHANNELS = ['discord', 'reddit', 'tiktok', 'youtube', 'instagram'] as const;
export const CHANNEL_LABEL: Record<string, string> = { discord: 'Discord', reddit: 'Reddit', tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram', email: 'E-mail (megkeresés)' };

/** Kéthetes pilot alapnaptára – szerkeszthető; felelős nélkül indul. */
export function pilotCalendar(): CalendarItem[] {
  return [
    [1, 'discord', 'Playtest-bejelentés a saját szerveren'], [2, 'reddit', 'Első subreddit-poszt (szabályok ellenőrzése után)'], [3, 'tiktok', 'Klip – A hook'],
    [4, 'email', 'Creator-megkeresések (jóváhagyott piszkozatok)'], [5, 'tiktok', 'Klip – B hook'], [6, 'youtube', 'Shorts'], [7, 'instagram', 'Reels'],
    [8, 'discord', 'Visszajelzés-összesítő, patch note'], [9, 'reddit', 'Második subreddit (eltérő, értéket adó poszt)'], [10, 'youtube', 'Hosszabb előzetes'],
    [11, 'instagram', 'Carousel a képernyőképekből'], [12, 'email', 'Creator-utánkövetés'], [14, 'egyeb', 'Pilot-értékelés: mit folytassunk, változtassunk, állítsunk le'],
  ].map(([day, channel, task]) => ({ day: day as number, channel: channel as string, task: task as string, owner: '', done: false }));
}

export async function createCampaign(gameId: string, brand: Brand, brief: Partial<Brief>, userId: string): Promise<string> {
  const g = await q1<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [gameId]);
  if (!g) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  const link = brief.storeLink || (await q1<{ url: string }>(`SELECT url FROM game_links WHERE game_id = $1 AND kind IN ('steam', 'quest', 'store') ORDER BY kind LIMIT 1`, [gameId]))?.url || '';
  const full: Brief = { usp: '', audience: '', cta: '', timezone: 'Europe/Budapest', deadline: '', embargo: '', materials: '', approver: '', kpi: '', language: 'en', ...brief, storeLink: link };
  const r = await q1<{ id: string }>(`INSERT INTO campaigns (game_id, brand, name, brief, calendar, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [gameId, brand, `${g.name} – kéthetes pilot (${BRAND_LABEL[brand]})`, JSON.stringify(full), JSON.stringify(pilotCalendar()), userId]);
  await audit({ userId, action: 'campaign_created', entityType: 'campaign', entityId: r!.id, details: { gameId, brand } });
  return r!.id;
}
export async function updateCampaign(id: string, p: { brief?: Partial<Brief>; calendar?: CalendarItem[]; status?: 'tervezet' | 'pilot' | 'lezart' }, userId: string) {
  await q(`UPDATE campaigns SET brief = CASE WHEN $2::jsonb IS NULL THEN brief ELSE brief || $2::jsonb END, calendar = coalesce($3::jsonb, calendar), status = coalesce($4, status), updated_at = now() WHERE id = $1`,
    [id, p.brief ? JSON.stringify(p.brief) : null, p.calendar ? JSON.stringify(p.calendar) : null, p.status ?? null]);
  await audit({ userId, action: 'campaign_updated', entityType: 'campaign', entityId: id, details: { status: p.status } });
}

/** Tartalom az öt csatornára a briefből és a játék ellenőrzött adataiból. A meglévő, jóváhagyott tartalmat nem írja felül. */
export async function generateContents(campaignId: string, userId: string) {
  const c = await q1<{ game_id: string; brief: Brief }>(`SELECT game_id, brief FROM campaigns WHERE id = $1`, [campaignId]);
  if (!c) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kampány.');
  const ctx = await gameContext(c.game_id);
  const b = c.brief;
  const data = [`Game: ${ctx.g.name}`, `About: ${ctx.about}`, ...ctx.facts.map((f) => `${FIELD_LABEL[f.field] ?? f.field}: ${f.value}`), `USP: ${b.usp}`, `Target audience: ${b.audience}`,
    `CTA: ${b.cta}`, `Store link: ${b.storeLink}`, `Embargo: ${b.embargo}`, `Allowed materials: ${b.materials}`, `Language: ${b.language}`].join('\n');
  const ai = await runCampaignContent(`<data>\n${data}\n</data>`);
  if (!ai) throw new Error('Az AI most nem érhető el – próbáld újra.');
  const src = [...ctx.sources, b.usp, b.audience, b.cta, b.storeLink, b.embargo];
  const clean = (s: string) => guardInventedFigures(s.replace(/@(everyone|here)\b/gi, ''), src, b.language || 'en').body;
  const out: Record<string, unknown> = {
    discord: { ...ai.discord, body: clean(ai.discord.body) },
    reddit: { posts: ai.reddit.map((p) => ({ ...p, body: clean(p.body), title: clean(p.title) })), rulesChecked: false },
    tiktok: { ...ai.tiktok, caption: clean(ai.tiktok.caption) },
    youtube: { ...ai.youtube, shortDescription: clean(ai.youtube.shortDescription), trailerDescription: clean(ai.youtube.trailerDescription) },
    instagram: { reelCaption: clean(ai.instagram.reelCaption), carousel: ai.instagram.carousel.map(clean) },
  };
  for (const ch of CHANNELS) {
    await q(`INSERT INTO campaign_contents (campaign_id, channel, content) VALUES ($1,$2,$3)
      ON CONFLICT (campaign_id, channel) DO UPDATE SET content = EXCLUDED.content, version = campaign_contents.version + 1, status = 'tervezet', approved_version = NULL, updated_at = now()
      WHERE campaign_contents.status <> 'jovahagyva'`, [campaignId, ch, JSON.stringify(out[ch])]);
  }
  await audit({ userId, action: 'campaign_contents_generated', entityType: 'campaign', entityId: campaignId });
}
export async function updateContent(id: string, expectedVersion: number, content: unknown, userId: string) {
  const r = await q(`UPDATE campaign_contents SET content = $3, version = version + 1, status = 'tervezet', approved_version = NULL, updated_at = now() WHERE id = $1 AND version = $2 RETURNING version`, [id, expectedVersion, JSON.stringify(content)]);
  if (!r.length) throw new ConflictError('VERSION_CONFLICT', 'Közben módosult – frissítsd az oldalt.');
  await audit({ userId, action: 'campaign_content_edited', entityType: 'campaign_content', entityId: id });
}
export async function approveContent(id: string, version: number, userId: string) {
  const r = await q(`UPDATE campaign_contents SET status = 'jovahagyva', approved_version = version, updated_at = now() WHERE id = $1 AND version = $2 RETURNING id`, [id, version]);
  if (!r.length) throw new ConflictError('VERSION_CONFLICT', 'A tartalom közben változott – nézd át újra.');
  await audit({ userId, action: 'campaign_content_approved', entityType: 'campaign_content', entityId: id, details: { version } });
}
export async function campaignDetail(id: string) {
  const c = await q1<{ id: string; game_id: string; game_name: string; brand: Brand; name: string; status: string; brief: Brief; calendar: CalendarItem[]; created_at: string }>(
    `SELECT c.*, g.name AS game_name FROM campaigns c JOIN games g ON g.id = c.game_id WHERE c.id = $1`, [id]);
  if (!c) return null;
  const contents = await q<{ id: string; channel: string; content: Record<string, unknown>; version: number; status: string; approved_version: number | null }>(`SELECT id, channel, content, version, status, approved_version FROM campaign_contents WHERE campaign_id = $1`, [id]);
  const accounts = await q<{ channel: string; status: string; note: string }>(`SELECT channel, status, note FROM brand_accounts WHERE brand = $1`, [c.brand]);
  const outreach = await listOutreach({ gameId: c.game_id });
  return { campaign: c, contents, accounts, outreach };
}
export async function listCampaigns() {
  return q<{ id: string; name: string; status: string; brand: Brand; game_name: string; created_at: string; contents: number; approved: number }>(`SELECT c.id, c.name, c.status, c.brand, g.name AS game_name, c.created_at,
    (SELECT count(*)::int FROM campaign_contents x WHERE x.campaign_id = c.id) AS contents, (SELECT count(*)::int FROM campaign_contents x WHERE x.campaign_id = c.id AND x.status = 'jovahagyva') AS approved
    FROM campaigns c JOIN games g ON g.id = c.game_id ORDER BY c.created_at DESC LIMIT 50`);
}
export type { CampaignContentAI };
