import { runCampaignContent } from './ai/index';
import { guardInventedFigures } from './ai/guard';
import type { CampaignContentAI } from './ai/types';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { FIELD_LABEL } from './games/util';

/**
 * Marketing Studio (kampánybrief, pilotnaptár, csatornatartalom). A creator-megkeresések az ./outreach modulban vannak
 * (innen továbbexportálva). Publikálás automatikusan nincs: minden tartalom tervezet, amíg jóvá nem hagyod.
 */
export * from './outreach';
import { BRAND_LABEL, gameContext, listOutreach, type Brand } from './outreach';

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
