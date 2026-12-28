import { q1 } from './db';
import { steamQuestBuildThreads } from './build-detect';
import { storeTrailer, threadMedia, videoFromUrl } from './featured';
import type { GameTrailer } from './game-cards';
import type { StoreCheck } from './inbox';
import type { Proof } from './ps-subs';
import { mediaForThreads, mediaInLetter } from './thread-media';

/**
 * Van-e a játékból bármi látható vagy kipróbálható (Dani 2026-12-26: „nincs kiprobalhato build es gameplay video sem ezek nelkul hogy tud atmenni?” → „Eleg az egyik”):
 *  - videó: ugyanaz, ami a kártyán látszik (bolti trailer, a levélben linkelt YouTube / Vimeo), vagy csatolt videófájl;
 *  - build: ténylegesen megkapott Steam- / Quest-build vagy kulcs (steamQuestBuildThreads). Az ígéret és a csak Windowsos build nem elég.
 * Hogy a videó valóban játékmenetet mutat-e, azt az app nem tudja eldönteni – ezt ember nézi meg.
 */
const proofOf = (video: boolean, build: boolean): Proof => (video ? (build ? 'mindketto' : 'video') : build ? 'build' : 'nincs');

export async function threadProof(threadId: string): Promise<Proof> {
  const [media, builds, file] = await Promise.all([mediaForThreads([threadId]), steamQuestBuildThreads([threadId]),
    q1<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM mail_messages m, jsonb_array_elements(m.attachments) a
       WHERE m.thread_id = $1 AND m.direction = 'in' AND a->>'name' ~* '\\.(mp4|m4v|mov|webm|mkv|avi)$') AS ok`, [threadId])]);
  const video = !!file?.ok || (media.get(threadId)?.videos.length ?? 0) > 0 || !!(await mediaInLetter(threadId))?.videos.length;
  return proofOf(video, builds.has(threadId));
}

/** Van-e videója egy talált játéknak: a bolti adatban, a külön lekért Steam-trailerként vagy videólinkként. */
export const gameHasVideo = (g: { store_check: StoreCheck | null; trailer: GameTrailer | null; links: string[] | null }): boolean =>
  threadMedia(g.store_check, []).videos.length > 0 || !!storeTrailer(g.trailer) || (g.links ?? []).some((u) => !!videoFromUrl(u));

/** Levelezés nélküli (talált) játék: build nem jöhetett, ezért a bolti trailer vagy a videólink számít. */
export async function gameProof(gameId: string): Promise<Proof> {
  const r = await q1<{ store_check: StoreCheck | null; trailer: GameTrailer | null; links: string[] | null }>(`SELECT g.store_check, g.trailer,
      (SELECT array_agg(l.url) FROM game_links l WHERE l.game_id = g.id AND l.kind = 'trailer') AS links FROM games g WHERE g.id = $1`, [gameId]);
  return proofOf(!!r && gameHasVideo(r), false);
}
