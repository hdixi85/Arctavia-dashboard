import { audit } from '../audit';
import { q, q1 } from '../db';
import { budapestDay } from '../time';
import { isoSeconds, youtubeKey } from '../creators/youtube';
import { platformConfigured } from './platforms';

/**
 * Leírás 14.1 – kiment tartalmak (posztnapló): link → platform + azonosító, játékhoz kötés, mérések (1/3/7/14/30 nap).
 * Automatikus letöltés csak hivatalos API-val: most a YouTube (videos.list statistics, API-kulccsal; forrás: developers.google.com/youtube/v3).
 * TikTok / Instagram / Facebook / X / Discord: a hozzáférés beállításáig kézi számbevitel. Reddit: új API-hozzáférést 2026-10-31 óta nem ad → kézi / export.
 * Nem elérhető szám = null (nem nulla); a számokat soha nem találjuk ki.
 */
import { MILESTONES, METRICS, PLATFORM_AUTO, type Metric, type Platform, type PostRow, type Snapshot, ContentError, parsePostUrl } from './shared';
export * from './shared';


export async function addPost(input: { url: string; gameId?: string | null; publishedAt?: string | null; title?: string | null }, userId: string | null, source: 'kezi' | 'youtube_csatorna' = 'kezi') {
  const p = parsePostUrl(input.url);
  if ('error' in p) throw new ContentError(p.error);
  const dup = await q1<{ id: string }>(`SELECT id FROM content_posts WHERE deleted_at IS NULL AND (url = $1 OR (platform = $2 AND external_id = $3))`, [p.url, p.platform, p.externalId]);
  if (dup) throw new ContentError('Ez a tartalom már szerepel a listában.');
  if (input.gameId && !(await q1(`SELECT 1 FROM games WHERE id = $1 AND deleted_at IS NULL`, [input.gameId]))) throw new ContentError('Nincs ilyen játék.');
  const pub = input.publishedAt ? new Date(input.publishedAt) : null;
  if (pub && (Number.isNaN(pub.getTime()) || pub.getTime() > Date.now() + 86_400_000)) throw new ContentError('A megjelenés dátuma érvénytelen (jövőbeli nem lehet).');
  const r = (await q1<{ id: string }>(
    `INSERT INTO content_posts (platform, url, external_id, game_id, title, published_at, published_source, source, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [p.platform, p.url, p.externalId, input.gameId ?? null, input.title?.trim().slice(0, 300) || null, pub, pub ? 'kezi' : null, source, userId]))!;
  await audit({ userId, action: 'content_post_added', entityType: 'content_post', entityId: r.id, details: { platform: p.platform, source } });
  return { id: r.id, platform: p.platform, externalId: p.externalId };
}

export async function updatePost(id: string, patch: { gameId?: string | null; title?: string | null; publishedAt?: string | null }, userId: string) {
  const cur = await q1<{ id: string; published_source: string | null }>(`SELECT id, published_source FROM content_posts WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!cur) throw new ContentError('Nincs ilyen tartalom.');
  if (patch.gameId !== undefined) {
    if (patch.gameId && !(await q1(`SELECT 1 FROM games WHERE id = $1 AND deleted_at IS NULL`, [patch.gameId]))) throw new ContentError('Nincs ilyen játék.');
    await q(`UPDATE content_posts SET game_id = $2 WHERE id = $1`, [id, patch.gameId]);
  }
  if (patch.title !== undefined) await q(`UPDATE content_posts SET title = $2 WHERE id = $1`, [id, patch.title?.trim().slice(0, 300) || null]);
  if (patch.publishedAt !== undefined) {
    if (cur.published_source && cur.published_source.endsWith('_api')) throw new ContentError('A megjelenés idejét a platform adja – nem írható át kézzel.');
    const pub = patch.publishedAt ? new Date(patch.publishedAt) : null;
    if (pub && (Number.isNaN(pub.getTime()) || pub.getTime() > Date.now() + 86_400_000)) throw new ContentError('A megjelenés dátuma érvénytelen.');
    await q(`UPDATE content_posts SET published_at = $2, published_source = $3 WHERE id = $1`, [id, pub, pub ? 'kezi' : null]);
  }
  await audit({ userId, action: 'content_post_updated', entityType: 'content_post', entityId: id, details: { fields: Object.keys(patch) } });
}

export async function deletePost(id: string, userId: string) {
  const r = await q(`UPDATE content_posts SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [id]);
  if (!r.length) throw new ContentError('Nincs ilyen tartalom.');
  await audit({ userId, action: 'content_post_deleted', entityType: 'content_post', entityId: id });
}

export type MetricInput = Partial<Record<Metric, number | null>>;
/** Kézi mérés: legalább egy szám kell; negatív nem lehet; az üres mező null marad. */
export async function addManualMetrics(postId: string, m: MetricInput, userId: string, measuredAt?: string | null, note?: string | null) {
  const post = await q1<{ id: string; published_at: Date | null }>(`SELECT id, published_at FROM content_posts WHERE id = $1 AND deleted_at IS NULL`, [postId]);
  if (!post) throw new ContentError('Nincs ilyen tartalom.');
  const vals = METRICS.map((k) => m[k] ?? null);
  if (vals.every((v) => v === null)) throw new ContentError('Legalább egy számot adj meg.');
  if (vals.some((v) => v !== null && (!Number.isInteger(v) || v < 0))) throw new ContentError('Csak nemnegatív egész szám adható meg.');
  const at = measuredAt ? new Date(measuredAt) : new Date();
  if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 3_600_000) throw new ContentError('A mérés ideje érvénytelen (jövőbeli nem lehet).');
  if (post.published_at && at < post.published_at) throw new ContentError('A mérés ideje nem lehet a megjelenés előtt.');
  await q(`INSERT INTO content_metrics (post_id, measured_at, measured_on, views, likes, comments, shares, saves, reach, source, entered_by, note) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'kezi', $10, $11)`,
    [postId, at, budapestDay(at), ...vals, userId, note?.trim().slice(0, 300) || null]);
  await audit({ userId, action: 'content_metrics_entered', entityType: 'content_post', entityId: postId });
}

// ---------------------------------------------------------------------------------------------
// YouTube: napi letöltés (videos.list statistics, 50 azonosító / hívás, 1 kvótaegység)
// ---------------------------------------------------------------------------------------------
type Fetcher = (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;
let ytFetch: Fetcher | null = null;
export function setContentYoutubeFetchForTests(f: Fetcher | null) { ytFetch = f; }
const ytConfigured = () => !!(ytFetch || youtubeKey());
const YT = 'https://www.googleapis.com/youtube/v3';
async function ytGet(path: string): Promise<Record<string, unknown>> {
  const key = youtubeKey();
  const url = `${YT}${path}&key=${encodeURIComponent(key || 'TEST')}`;
  let r: { status: number; json: () => Promise<unknown> };
  try { r = ytFetch ? await ytFetch(url) : await fetch(url, { signal: AbortSignal.timeout(20_000) }); }
  catch { throw new ContentError('A YouTube nem érhető el (hálózati hiba).'); }
  if (r.status === 403) throw new ContentError('A YouTube elutasította a kérést (HTTP 403) – kulcs vagy napi keret.');
  if (r.status !== 200) throw new ContentError(`A YouTube hibát adott (HTTP ${r.status}).`);
  return ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown>;
}
const num = (x: unknown): number | null => (typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Kell-e ma YouTube-letöltés (naponta egyszer, Budapest szerint; kulcs nélkül soha). */
export async function youtubeStatsDue(now = new Date()): Promise<boolean> {
  if (!ytConfigured()) return false;
  const r = await q1(`SELECT 1 FROM content_posts p WHERE p.deleted_at IS NULL AND p.platform = 'youtube' AND p.external_id IS NOT NULL
      AND (p.published_at IS NULL OR p.published_at > $1::timestamptz - interval '400 days')
      AND NOT EXISTS (SELECT 1 FROM content_metrics m WHERE m.post_id = p.id AND m.source = 'youtube_api' AND m.measured_on = $2)
      AND (p.last_fetch_at IS NULL OR p.last_fetch_at < $1::timestamptz - interval '6 hours') LIMIT 1`, [now.toISOString(), budapestDay(now)]);
  return !!r;
}

export async function syncYoutubeStats(opts: { now?: Date; maxCalls?: number } = {}) {
  const now = opts.now ?? new Date();
  const day = budapestDay(now);
  const posts = await q<{ id: string; external_id: string; published_source: string | null }>(
    `SELECT p.id, p.external_id, p.published_source FROM content_posts p WHERE p.deleted_at IS NULL AND p.platform = 'youtube' AND p.external_id IS NOT NULL
      AND (p.published_at IS NULL OR p.published_at > $1::timestamptz - interval '400 days')
      AND NOT EXISTS (SELECT 1 FROM content_metrics m WHERE m.post_id = p.id AND m.source = 'youtube_api' AND m.measured_on = $2)
      AND (p.last_fetch_at IS NULL OR p.last_fetch_at < $1::timestamptz - interval '6 hours')
      ORDER BY p.created_at LIMIT $3`, [now.toISOString(), day, (opts.maxCalls ?? 20) * 50]);
  let calls = 0, measured = 0, missing = 0;
  try {
    for (let i = 0; i < posts.length; i += 50) {
      const batch = posts.slice(i, i + 50);
      const res = await ytGet(`/videos?part=snippet,statistics,contentDetails,liveStreamingDetails&id=${batch.map((p) => p.external_id).join(',')}`); calls++;
      const items = (Array.isArray(res.items) ? res.items : []) as { id: string; snippet?: { title?: string; publishedAt?: string }; statistics?: Record<string, unknown>; contentDetails?: { duration?: string }; liveStreamingDetails?: object }[];
      for (const p of batch) {
        const it = items.find((x) => x.id === p.external_id);
        if (!it) {
          missing++;
          await q(`UPDATE content_posts SET last_fetch_at = $2, last_fetch_error = 'A YouTube nem adta vissza a videót (privát, törölt vagy hibás link?).' WHERE id = $1`, [p.id, now]);
          continue;
        }
        const s = it.statistics ?? {};
        const fmt = it.liveStreamingDetails ? 'live' : it.contentDetails?.duration ? (isoSeconds(it.contentDetails.duration) <= 180 ? 'short' : 'long') : null;
        await q(`UPDATE content_posts SET title = coalesce(title, $2), format = coalesce($3, format), last_fetch_at = $4, last_fetch_error = NULL,
            published_at = CASE WHEN $5::timestamptz IS NOT NULL THEN $5::timestamptz ELSE published_at END,
            published_source = CASE WHEN $5::timestamptz IS NOT NULL THEN 'youtube_api' ELSE published_source END WHERE id = $1`,
          [p.id, it.snippet?.title?.slice(0, 300) ?? null, fmt, now, it.snippet?.publishedAt ?? null]);
        // like/komment rejthető → null (nem 0); megosztás a Data API-ban nincs → null
        await q(`INSERT INTO content_metrics (post_id, measured_at, measured_on, views, likes, comments, source) VALUES ($1, $2, $3, $4, $5, $6, 'youtube_api')
            ON CONFLICT (post_id, measured_on, source) WHERE source <> 'kezi' DO UPDATE SET measured_at = EXCLUDED.measured_at, views = EXCLUDED.views, likes = EXCLUDED.likes, comments = EXCLUDED.comments`,
          [p.id, now, day, num(s.viewCount), num(s.likeCount), num(s.commentCount)]);
        measured++;
      }
    }
    return { ok: true, calls, measured, missing };
  } catch (e) {
    const msg = e instanceof ContentError ? e.message : 'Váratlan hiba a YouTube-letöltésnél.';
    await q(`UPDATE content_posts SET last_fetch_at = $2, last_fetch_error = $3 WHERE id = ANY($1)`, [posts.slice(calls * 50).map((p) => p.id), now, msg]);
    return { ok: false, error: msg, calls, measured, missing };
  }
}

// ---------------------------------------------------------------------------------------------
// Saját YouTube-csatorna(k): a legutóbbi (max. 50) feltöltés automatikusan a listába kerül (játék nélkül – azt ember választja)
// ---------------------------------------------------------------------------------------------
export async function getYoutubeChannels(): Promise<string[]> {
  const r = await q1<{ value: { channels?: string[] } }>(`SELECT value FROM app_settings WHERE key = 'content.youtube'`);
  return r?.value?.channels ?? [];
}
export async function setYoutubeChannels(list: string[], userId: string) {
  const clean = [...new Set(list.map((s) => s.trim()).filter(Boolean))].slice(0, 10);
  for (const c of clean) if (!/^@[\w.-]{2,60}$/.test(c) && !/^UC[\w-]{20,}$/.test(c)) throw new ContentError(`Érvénytelen csatorna: ${c} (formátum: @nev vagy UC… azonosító).`);
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('content.youtube', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ channels: clean })]);
  await audit({ userId, action: 'content_youtube_channels', entityType: 'settings', entityId: 'content.youtube', details: { n: clean.length } });
  return clean;
}
/** Naponta egyszer: a csatornák új feltöltései a posztnaplóba. */
export async function discoverYoutubeUploads(): Promise<{ added: number; error?: string }> {
  const chans = await getYoutubeChannels();
  if (!chans.length || !ytConfigured()) return { added: 0 };
  let added = 0;
  try {
    for (const c of chans) {
      const ch = await ytGet(`/channels?part=contentDetails&${c.startsWith('@') ? `forHandle=${encodeURIComponent(c)}` : `id=${c}`}`);
      const uploads = ((ch.items as { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] | undefined)?.[0]?.contentDetails?.relatedPlaylists?.uploads) ?? null;
      if (!uploads) continue;
      const pl = await ytGet(`/playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(uploads)}`);
      for (const it of (pl.items as { contentDetails?: { videoId?: string } }[] | undefined) ?? []) {
        const vid = it.contentDetails?.videoId;
        if (!vid || !/^[\w-]{11}$/.test(vid)) continue;
        // ami már szerepel – vagy amit valaki törölt a listából –, azt nem hozzuk (vissza)
        if (await q1(`SELECT 1 FROM content_posts WHERE platform = 'youtube' AND external_id = $1`, [vid])) continue;
        await addPost({ url: `https://www.youtube.com/watch?v=${vid}` }, null, 'youtube_csatorna');
        added++;
      }
    }
    await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('content.youtube_discover', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify({ at: new Date().toISOString(), added })]);
    return { added };
  } catch (e) {
    const error = e instanceof ContentError ? e.message : 'Váratlan hiba a csatorna lekérésénél.';
    await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('content.youtube_discover', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify({ at: new Date().toISOString(), added, error })]);
    return { added, error };
  }
}
export async function discoverDue(now = new Date()): Promise<boolean> {
  if (!ytConfigured() || !(await getYoutubeChannels()).length) return false;
  const r = await q1<{ value: { at?: string; error?: string } }>(`SELECT value FROM app_settings WHERE key = 'content.youtube_discover'`);
  return !r?.value?.at || now.getTime() - new Date(r.value.at).getTime() > (r.value.error ? 3 : 20) * 3600_000;
}

// ---------------------------------------------------------------------------------------------
// Nézet: posztok a legutóbbi méréssel és a mérföldkövekkel (1/3/7/14/30 nap)
// ---------------------------------------------------------------------------------------------
/** Mérföldkő: az első mérés a megjelenés + N nap után, legfeljebb N/2 + 1 nap késéssel (különben nincs adat – nem becsülünk). */
export function milestoneOf(published: Date | null, snaps: Snapshot[], day: number): Snapshot | null {
  if (!published) return null;
  const from = published.getTime() + day * 86_400_000;
  const to = from + (day / 2 + 1) * 86_400_000;
  return snaps.find((s) => { const t = new Date(s.measured_at).getTime(); return t >= from && t <= to; }) ?? null;
}

export const LIST_LIMIT = 300;
export async function listPosts(f: { gameId?: string | null; platform?: string | null; limit?: number } = {}): Promise<PostRow[]> {
  const posts = await q<Omit<PostRow, 'latest' | 'milestones'>>(
    `SELECT p.id, p.platform, p.url, p.external_id, p.game_id, g.name AS game_name, p.title, p.format, p.published_at, p.published_source, p.source, p.created_at, p.last_fetch_at, p.last_fetch_error
       FROM content_posts p LEFT JOIN games g ON g.id = p.game_id
      WHERE p.deleted_at IS NULL AND ($1::uuid IS NULL OR p.game_id = $1) AND ($2::text IS NULL OR p.platform = $2)
      ORDER BY p.published_at DESC NULLS FIRST, p.created_at DESC LIMIT $3`, [f.gameId ?? null, f.platform ?? null, f.limit ?? LIST_LIMIT]);
  if (!posts.length) return [];
  const snaps = await q<Snapshot & { post_id: string }>(
    `SELECT post_id, measured_at, views, likes, comments, shares, saves, reach, source FROM content_metrics WHERE post_id = ANY($1) ORDER BY measured_at`, [posts.map((p) => p.id)]);
  return posts.map((p) => {
    const s = snaps.filter((x) => x.post_id === p.id);
    const pub = p.published_at ? new Date(p.published_at) : null;
    return { ...p, latest: s.at(-1) ?? null, milestones: MILESTONES.map((d) => ({ day: d, snap: milestoneOf(pub, s, d) })) };
  });
}

export async function contentStatus() {
  const [channels, disc] = await Promise.all([
    getYoutubeChannels(),
    q1<{ value: { at?: string; added?: number; error?: string } }>(`SELECT value FROM app_settings WHERE key = 'content.youtube_discover'`),
  ]);
  const pc = platformConfigured();
  return { youtubeKey: ytConfigured(), channels, lastDiscover: disc?.value ?? null, auto: PLATFORM_AUTO,
    configured: { youtube: ytConfigured(), tiktok: false, instagram: pc.instagram, facebook: pc.facebook, reddit: false, x: pc.x, discord: pc.discord, egyeb: false } as Record<Platform, boolean> };
}
