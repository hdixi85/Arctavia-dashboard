/** A saját régi videók mért adatai és számai (tanuláshoz) + az anyagok legutóbbi pontszáma. Nem hívja a marketing-plan-t (az használja ezt). */
import { listPosts } from './content';
import { q } from './db';
import { learn, type LearnVideo, type Measures, type PlatformLearning, type ReviewResult, type Verdict } from './marketing-video-shared';
import type { Channel } from './marketing-plan-shared';

const DAY = 86_400_000;
export async function learnVideos(gameId: string): Promise<LearnVideo[]> {
  const rows = await q<{ id: string; title: string; channel: Channel; measures: Measures; result: ReviewResult; post_id: string | null }>(
    // a felvett régi videók + amit a videótárból tettünk ki (egy videó több helyen is lehet: ott a kitétel helye számít)
    `SELECT id, title, channel, measures, result, post_id FROM marketing_videos WHERE game_id = $1 AND kind = 'regi' AND status = 'kesz' AND archived_at IS NULL
     UNION ALL SELECT v.id, v.title, p.channel, v.measures, v.result, p.post_id FROM video_publications p JOIN marketing_videos v ON v.id = p.video_id WHERE p.game_id = $1 AND p.status = 'kesz' AND p.post_id IS NOT NULL AND v.status = 'kesz'`, [gameId]);
  if (!rows.length) return [];
  const posts = await listPosts({ gameId });
  return rows.map((r) => {
    const p = posts.find((x) => x.id === r.post_id), seven = p?.milestones.find((m) => m.day === 7)?.snap?.views ?? null;
    const old = p?.published_at && p.latest && new Date(p.latest.measured_at).getTime() - new Date(p.published_at).getTime() >= 28 * DAY ? p.latest.views : null;
    return { id: r.id, title: r.title, channel: r.channel, measures: r.measures, hookType: r.result.hookType, tags: r.result.tags, views7: seven === null ? null : Number(seven), viewsLate: old === null ? null : Number(old) };
  });
}
export const videoLearnings = async (gameId: string): Promise<PlatformLearning[]> => learn(await learnVideos(gameId));

export type RepeatTheme = { label: string; sentiment: string; count: number; quote: string };
/** Visszatérő jelzések a kommentekből: videónként legalább 3 külön hozzászólás. */
export async function commentThemes(gameId: string): Promise<RepeatTheme[]> {
  const rows = await q<{ result: ReviewResult }>(`SELECT result FROM marketing_videos WHERE game_id = $1 AND kind = 'regi' AND status = 'kesz' AND archived_at IS NULL`, [gameId]);
  return rows.flatMap((r) => r.result.themes).filter((t) => t.count >= 3).sort((a, b) => b.count - a.count).slice(0, 10).map((t) => ({ label: t.label, sentiment: t.sentiment, count: t.count, quote: t.quotes[0] ?? '' }));
}
export type AssetReview = { asset_id: string; status: string; score: number | null; verdict: Verdict | null };
/** Anyagonként a legutóbbi pontozás (a poszt mellett jelezzük; nem tilt – ember dönt). */
export const assetReviews = (gameId: string) => q<AssetReview>(`SELECT DISTINCT ON (asset_id) asset_id, status, score, verdict FROM marketing_videos
    WHERE game_id = $1 AND asset_id IS NOT NULL AND archived_at IS NULL ORDER BY asset_id, created_at DESC`, [gameId]);
