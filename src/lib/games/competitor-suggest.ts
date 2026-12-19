import { z } from 'zod';
import { audit } from '../audit';
import { q, q1 } from '../db';
import { metaIdFromUrl, steamAppIdFromUrl } from '../market/sources';
import { addCompetitor } from './competitors';

/**
 * Hasonló versenytárs javaslata (leírás 7.1): „Az agent hasonló játékokat is javasolhat, de azok ne kerüljenek automatikusan a kézzel
 * jóváhagyott listára.” Kérésre (Versenytársak fül → gomb) a chat (Claude) javasol: bolti link (Steam / Meta Quest) + indoklás.
 * Az app ellenőriz (érvényes bolti link, nem a saját játék, nem már versenytárs, nem korábban elutasított), és csak JAVASLATKÉNT
 * menti; versenytárs csak emberi elfogadással lesz. Semmit nem küld, senkivel nem lép kapcsolatba.
 */
export const MAX_SUGGESTIONS = 8;

/** A bolti link kulcsa: steam:<appid> / quest:<metaId>; más link → null. */
export function storeKey(url: string): string | null {
  const s = steamAppIdFromUrl(url);
  if (s) return `steam:${s}`;
  const m = metaIdFromUrl(url);
  return m ? `quest:${m}` : null;
}

export async function requestSuggestions(gameId: string, userId: string | null): Promise<{ id: string; existed: boolean }> {
  const g = await q1<{ id: string }>(`SELECT id FROM games WHERE id = $1 AND merged_into IS NULL AND deleted_at IS NULL`, [gameId]);
  if (!g) throw new Error('A játék nem található.');
  const open = await q1<{ id: string }>(`SELECT id FROM competitor_suggest_requests WHERE game_id = $1 AND done_at IS NULL`, [gameId]);
  if (open) return { id: open.id, existed: true };
  const r = await q1<{ id: string }>(`INSERT INTO competitor_suggest_requests (game_id, requested_by) VALUES ($1, $2)
     ON CONFLICT (game_id) WHERE done_at IS NULL DO NOTHING RETURNING id`, [gameId, userId]);
  if (!r) return { id: (await q1<{ id: string }>(`SELECT id FROM competitor_suggest_requests WHERE game_id = $1 AND done_at IS NULL`, [gameId]))!.id, existed: true };
  await audit({ userId, action: 'competitor_suggest_requested', entityType: 'game', entityId: gameId });
  return { id: r.id, existed: false };
}

/** A már ismert bolti kulcsok egy játékhoz: a saját játék linkjei, az aktív / archivált versenytársaké, és minden korábbi javaslat. */
async function knownKeys(gameId: string): Promise<{ own: Set<string>; competitors: Set<string>; suggested: Map<string, string> }> {
  const links = await q<{ game_id: string; url: string; own: boolean }>(`SELECT l.game_id, l.url, l.game_id = $1 AS own FROM game_links l
     WHERE l.kind IN ('steam', 'quest') AND (l.game_id = $1 OR l.game_id IN (SELECT competitor_id FROM game_competitors WHERE game_id = $1))`, [gameId]);
  const own = new Set<string>(), competitors = new Set<string>();
  for (const l of links) { const k = storeKey(l.url); if (k) (l.own ? own : competitors).add(k); }
  const sug = await q<{ url_key: string; status: string }>(`SELECT url_key, status FROM competitor_suggestions WHERE game_id = $1`, [gameId]);
  return { own, competitors, suggested: new Map(sug.map((s) => [s.url_key, s.status])) };
}

/** A chatnek: a nyitott kérések a szükséges adatokkal (a saját játék, a mostani versenytársak, a korábban elutasítottak). */
export async function openSuggestRequests(limit = 5) {
  const reqs = await q<{ id: string; game_id: string; name: string; genre: string; platforms: string; requested_at: Date }>(`
    SELECT r.id, r.game_id, g.name, coalesce(g.genre, '') AS genre, coalesce(array_to_string(g.platforms, ', '), '') AS platforms, r.requested_at
      FROM competitor_suggest_requests r JOIN games g ON g.id = r.game_id
     WHERE r.done_at IS NULL AND g.merged_into IS NULL AND g.deleted_at IS NULL ORDER BY r.requested_at LIMIT $1`, [limit]);
  const out = [];
  for (const r of reqs) {
    const links = await q<{ url: string }>(`SELECT url FROM game_links WHERE game_id = $1 AND kind IN ('steam', 'quest') ORDER BY created_at`, [r.game_id]);
    const comps = await q<{ name: string; status: string; urls: string[] | null }>(`SELECT g.name, gc.status,
        (SELECT array_agg(l.url ORDER BY l.created_at) FROM game_links l WHERE l.game_id = g.id AND l.kind IN ('steam', 'quest')) AS urls
       FROM game_competitors gc JOIN games g ON g.id = gc.competitor_id WHERE gc.game_id = $1 ORDER BY gc.position`, [r.game_id]);
    const prev = await q<{ name: string; url: string; status: string }>(`SELECT name, url, status FROM competitor_suggestions WHERE game_id = $1 ORDER BY created_at`, [r.game_id]);
    out.push({
      requestId: r.id, game: { name: r.name, genre: r.genre, platforms: r.platforms, storeUrls: links.map((l) => l.url) },
      competitors: comps.map((c) => ({ name: c.name, archived: c.status === 'archivalt', storeUrls: c.urls ?? [] })),
      previousSuggestions: prev.map((p) => ({ name: p.name, url: p.url, status: p.status })),
      requestedAt: r.requested_at,
    });
  }
  return out;
}

export const SuggestIngest = z.object({
  requestId: z.string().uuid(),
  note: z.string().max(300).optional(),
  suggestions: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    url: z.string().trim().max(600),
    reason: z.string().trim().min(10).max(400),
  })).max(MAX_SUGGESTIONS),
});

/**
 * A chat javaslatainak betöltése. Csak érvényes Steam / Meta Quest bolti link; a saját játék, a mostani versenytárs, a már javasolt
 * (bármilyen állapotban, az elutasított is) kimarad, okkal. A kérés lezárul (üres listával is – „nem találtam megfelelőt”).
 */
export async function ingestSuggestions(input: z.infer<typeof SuggestIngest>, keyId: string) {
  const req = await q1<{ id: string; game_id: string; done_at: Date | null }>(`SELECT id, game_id, done_at FROM competitor_suggest_requests WHERE id = $1`, [input.requestId]);
  if (!req) return { ok: false as const, error: 'Nincs ilyen kérés.' };
  if (req.done_at) return { ok: false as const, error: 'Ez a kérés már le van zárva.' };
  const known = await knownKeys(req.game_id);
  const saved: string[] = [], skipped: { name: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const s of input.suggestions) {
    const key = storeKey(s.url);
    if (!key) { skipped.push({ name: s.name, reason: 'Nem Steam- vagy Meta Quest-bolti link (store.steampowered.com/app/… vagy meta.com/experiences/…).' }); continue; }
    if (known.own.has(key)) { skipped.push({ name: s.name, reason: 'Ez maga a játék.' }); continue; }
    if (known.competitors.has(key)) { skipped.push({ name: s.name, reason: 'Már a versenytársak között van.' }); continue; }
    if (known.suggested.has(key)) { skipped.push({ name: s.name, reason: known.suggested.get(key) === 'elutasitva' ? 'Korábban elutasították.' : 'Már javasolt.' }); continue; }
    if (seen.has(key)) { skipped.push({ name: s.name, reason: 'Kétszer szerepel a listában.' }); continue; }
    seen.add(key);
    await q(`INSERT INTO competitor_suggestions (game_id, request_id, url, url_key, name, reason) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (game_id, url_key) DO NOTHING`,
      [req.game_id, req.id, s.url, key, s.name, s.reason]);
    saved.push(s.name);
  }
  await q(`UPDATE competitor_suggest_requests SET done_at = now(), note = $2 WHERE id = $1`, [req.id, input.note ?? '']);
  await audit({ userId: null, action: 'competitor_suggestions_ingested', entityType: 'game', entityId: req.game_id, details: { keyId, saved: saved.length, skipped: skipped.length } });
  return { ok: true as const, saved: saved.length, skipped };
}

export type SuggestionRow = { id: string; name: string; url: string; reason: string; createdAt: string };
export type SuggestView = { open: SuggestionRow[]; pending: { requestedAt: string } | null; lastNote: string | null };

export async function suggestView(gameId: string): Promise<SuggestView> {
  const open = await q<SuggestionRow>(`SELECT id, name, url, reason, created_at AS "createdAt" FROM competitor_suggestions WHERE game_id = $1 AND status = 'javasolt' ORDER BY created_at, name`, [gameId]);
  const pend = await q1<{ requested_at: Date }>(`SELECT requested_at FROM competitor_suggest_requests WHERE game_id = $1 AND done_at IS NULL`, [gameId]);
  const last = await q1<{ note: string }>(`SELECT note FROM competitor_suggest_requests WHERE game_id = $1 AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT 1`, [gameId]);
  return { open, pending: pend ? { requestedAt: new Date(pend.requested_at).toISOString() } : null, lastNote: last?.note || null };
}

/** Ember dönt: elfogadva → versenytárs (a szokásos felvétellel, a bolti linkből); elutasítva → többé nem javasolja. */
export async function decideSuggestion(gameId: string, suggestionId: string, decision: 'elfogadva' | 'elutasitva', userId: string) {
  const s = await q1<{ id: string; url: string; name: string; status: string }>(`SELECT id, url, name, status FROM competitor_suggestions WHERE id = $1 AND game_id = $2`, [suggestionId, gameId]);
  if (!s) throw new Error('Nincs ilyen javaslat.');
  if (s.status !== 'javasolt') throw new Error('Erről már döntöttek.');
  let competitorId: string | null = null;
  if (decision === 'elfogadva') competitorId = (await addCompetitor(gameId, { url: s.url, name: s.name }, userId)).competitorId;
  const upd = await q(`UPDATE competitor_suggestions SET status = $2, competitor_id = $3, decided_by = $4, decided_at = now() WHERE id = $1 AND status = 'javasolt' RETURNING id`,
    [s.id, decision, competitorId, userId]);
  if (!upd.length) throw new Error('Erről már döntöttek.');
  await audit({ userId, action: 'competitor_suggestion_decided', entityType: 'game', entityId: gameId, details: { suggestionId, decision, competitorId } });
  return { decision, competitorId };
}
