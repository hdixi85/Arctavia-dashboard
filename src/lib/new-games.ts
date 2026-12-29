import { q, q1 } from './db';
import { scoutWhere } from './games';
import { type FeaturedVideo, storeTrailer, threadMedia, videoFromUrl, videoKey } from './featured';
import { type GameTrailer, releaseText } from './game-cards';
import type { StoreCheck } from './inbox';
import type { MetaCheck } from './market/meta-page';
import { shownScore } from './ps-subs';
import { psBriefsForGames } from './publisher-score';
import { releaseState, type ReleaseState } from './release-state';
import type { ScoutDecision } from './scout-vr';
import { studioChecksOf } from './studio-check';
import { studioLimit } from './studio-size';
import { studioView, type StudioSize } from './studio-size-util';
import type { ThreadMedia } from './thread-media';
import { withVimeo } from './vimeo';

/** Az „új talált játék” lista egy sora (Dani 2026-12-25: videó, állapot, húzás). media = null: sem videó, sem kép nincs. */
export type NewGameInfo = { media: ThreadMedia | null; noVideo: boolean; state: ReleaseState; release: string; decision: ScoutDecision | null; /** folyamatban lévő megkeresés: ilyenkor húzással nem dönthető el */ locked: boolean; /** a stúdió becsült mérete */ studio: string; /** várható Publisher Score (ez adja a sorrendet) */ score: number | null };

type Row = { id: string; name: string; store_check: StoreCheck | null; meta_check: MetaCheck | null; trailer: GameTrailer | null; trailer_links: string[] | null;
  release_watch: string | null; release_watch_ea: boolean | null; scout_decision: ScoutDecision | null; locked: boolean; studio_size: StudioSize | null };

export async function newGameInfo(ids: string[]): Promise<Map<string, NewGameInfo>> {
  if (!ids.length) return new Map();
  const rows = await q<Row>(`SELECT g.id, g.name, g.store_check, g.meta_check, g.trailer, g.release_watch, g.release_watch_ea, g.scout_decision, g.studio_size,
      (SELECT array_agg(l.url ORDER BY l.created_at) FROM game_links l WHERE l.game_id = g.id AND l.kind = 'trailer') AS trailer_links,
      EXISTS (SELECT 1 FROM dev_outreach d WHERE d.game_id = g.id AND d.status <> 'elvetve') AS locked
    FROM games g WHERE g.id = ANY($1::uuid[])`, [ids]);
  const ps = await psBriefsForGames(ids);
  const limitUsd = await studioLimit(), checks = await studioChecksOf(rows.map((r) => r.studio_size?.key));
  const media = await withVimeo(rows.map((r) => {
    const m = threadMedia(r.store_check, []);
    const all = [...m.videos, storeTrailer(r.trailer), ...(r.trailer_links ?? []).map(videoFromUrl)].filter((v): v is FeaturedVideo => !!v);
    const videos = [...new Map(all.map((v) => [videoKey(v), v] as const)).values()].slice(0, 5);
    return { name: r.name, videos, image: m.image ?? (videos[0]?.kind === 'store' ? videos[0].poster : null) ?? null, mainStore: m.main };
  }));
  return new Map(rows.map((r, i) => {
    const sqs = (r.store_check?.items ?? []).flatMap((x) => (x.sq ? [x.sq] : []));
    const v = media[i];
    return [r.id, { media: v.videos.length || v.image ? v : null, noVideo: !v.videos.length, state: releaseState(r.store_check, r.meta_check, { kind: r.release_watch, ea: r.release_watch_ea }),
      release: releaseText(sqs, r.meta_check), decision: r.scout_decision, locked: r.locked, studio: studioView(r.studio_size, limitUsd, checks.get(r.studio_size?.key ?? '') ?? null).text,
      score: ps.has(r.id) ? shownScore(ps.get(r.id)!.scoreMin, ps.get(r.id)!.scoreMax) : null }] as const;
  }));
}

/** Hány talált játék vár még a szűrőre (Projektkereső → „Még elemzés alatt”). */
export async function scoutAnalysingCount(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${scoutWhere('elemzes')}`))?.n ?? 0;
}
