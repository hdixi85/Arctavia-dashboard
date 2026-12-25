import { q } from './db';
import { type FeaturedGame, type FeaturedVideo, storeTrailer, threadMedia, videoFromUrl, videoKey } from './featured';
import type { GameTrailer } from './game-cards';
import type { StoreCheck } from './inbox';
import { withVimeo } from './vimeo';

/** A levélkártya kis videója (Ma oldal és a „válaszra vár” / „döntésre vár” lista). */
export type ThreadMedia = Pick<FeaturedGame, 'name' | 'image' | 'videos' | 'mainStore'>;

/** Játékról szóló levelezések (van játék-adatlapja vagy pitch) – ahol ezeknél nincs videó, a kártya kiírja (Dani 2026-12-22). */
export async function gameThreads(threadIds: string[]): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  return new Set((await q<{ id: string }>(`SELECT t.id FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id AND g.deleted_at IS NULL
    WHERE t.id = ANY($1::uuid[]) AND (g.id IS NOT NULL OR t.is_pitch)`, [threadIds])).map((r) => r.id));
}

type Row = { id: string; name: string; store_check: StoreCheck | null; links: { label: string; url: string }[] | null; g_store: StoreCheck | null; header_image: string | null;
  trailer: GameTrailer | null; trailer_links: string[] | null };

/**
 * A levél oldalára, ha a levelezésnek nincs játék-adatlapja (Dani 2026-12-25: stúdió-megkeresés több játékkal): a levélben lévő videók és bolti trailerek.
 * Itt nem baj, ha nem egyetlen játékról szól – a videó abból a levélből való, amelyet épp olvasol. null = nincs videó.
 */
export async function mediaInLetter(threadId: string): Promise<ThreadMedia | null> {
  const r = (await q<{ subject: string; store_check: StoreCheck | null; links: { label: string; url: string }[] | null }>(`SELECT subject, store_check, links FROM mail_threads WHERE id = $1 AND NOT internal`, [threadId]))[0];
  if (!r) return null;
  const m = threadMedia(r.store_check, r.links);
  return m.videos.length ? (await withVimeo([{ name: r.subject, videos: m.videos, image: m.image, mainStore: m.main }]))[0] : null;
}

/**
 * A levelezés játékának videói (Dani 2026-12-22: „a válaszra várnál is kellene egy kis videó a projektről”) – ugyanaz a forrás és sorrend, mint a Játékok kártyáin:
 * a levélhez talált bolti trailer, a levélben linkelt YouTube / Vimeo, végül a játék-adatlap trailere. Csak ahol VAN videó, és csak játékról szóló levelezésnél
 * (egy creator vagy szolgáltató levelében lévő videó nem a projekté).
 */
export async function mediaForThreads(threadIds: string[]): Promise<Map<string, ThreadMedia>> {
  if (!threadIds.length) return new Map();
  const rows = await q<Row>(`SELECT t.id, coalesce(g.name, nullif(t.topic, ''), t.subject) AS name, t.store_check, t.links, g.store_check AS g_store, g.trailer,
       (SELECT e.data->'images'->>'header' FROM game_evaluations e WHERE e.thread_id = t.id) AS header_image,
       (SELECT array_agg(l.url ORDER BY l.created_at) FROM game_links l WHERE l.game_id = g.id AND l.kind = 'trailer') AS trailer_links
     FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id AND g.deleted_at IS NULL
    WHERE t.id = ANY($1::uuid[]) AND (g.id IS NOT NULL OR t.is_pitch)`, [threadIds]);
  const out = new Map<string, ThreadMedia>();
  for (const r of rows) {
    const media = [threadMedia(r.store_check, r.links), ...(r.g_store ? [threadMedia(r.g_store, [])] : [])];
    const own = storeTrailer(r.trailer);
    const linked = (r.trailer_links ?? []).map(videoFromUrl);
    const all = [...media.flatMap((m) => m.videos), own, ...linked].filter((v): v is FeaturedVideo => !!v);
    const videos = [...new Map(all.map((v) => [videoKey(v), v] as const)).values()].slice(0, 5);
    if (!videos.length) continue;
    out.set(r.id, { name: r.name, videos, image: media.find((m) => m.image)?.image ?? r.header_image ?? null, mainStore: media.find((m) => m.main)?.main ?? null });
  }
  const ids = [...out.keys()], full = await withVimeo([...out.values()]);
  return new Map(ids.map((id, i) => [id, full[i]] as const));
}
