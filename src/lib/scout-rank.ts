import { samePublisherAsDeveloper, type PubCheck } from './release-watch-util';
import type { StoreCheck } from './inbox';

/**
 * Ingyenes előszűrés (Dani 2026-12-25: „Egyelőre legyen a B”): a pontozásra váró VR-játékok SORRENDJE a már meglévő bolti adatokból – Claude-hívás és új lekérés nélkül.
 * Csak a sorrendet adja: pontot, küszöböt, ajánlást, döntést nem érint, és egyetlen játékot sem vesz ki a sorból. A belső szám sehol nem jelenik meg.
 * A HIÁNYZÓ adat 0 (se jó, se rossz); hátrasorolni csak ismert, kedvezőtlen tény tud (valódi kiadója van, rossz Steam-értékelés, a legjobb esetben sem érné el az ajánlást).
 */
export type RankGroup = 'erdekel' | 'eros' | 'kozepes' | 'gyenge';
export const RANK_ORDER: Record<RankGroup, number> = { erdekel: 0, eros: 1, kozepes: 2, gyenge: 3 };
export const STRONG_MIN = 4;
/** Ennyi nap várakozás után a hátrasorolt játék is az elsők közé kerül, hogy az új találatok mögött ne ragadjon a sor végén. */
export const RANK_WAIT_DAYS = 60;
const SOON_DAYS = 120, MIN_REVIEWS = 10;
const DAY = 86_400_000;

export type RankInput = {
  decision: string | null; createdAt: string | Date; platforms: string[]; developer: string; publisher: string;
  store: Pick<StoreCheck, 'items'> | null; metaStatus: string | null; pub: PubCheck | null; hasTrailer: boolean; leadViews: number | null;
  /** az előző pont (újrapontozásnál): elért és hiányzó pont a felderítési skálán */
  last: { shown?: number; missingShown?: number } | null; recommend: number;
};

/** Ismert jövőbeli nap N napon belül? A SideQuest év végi / év eleji dátuma gyakran helykitöltő, ezt nem vesszük figyelembe. */
function soonBy(text: string | null | undefined, now: Date): boolean {
  if (!text || /-(12-31|01-01)$/.test(text) || !/\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9} \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9},? \d{4}/.test(text)) return false;
  const t = Date.parse(text);
  return Number.isFinite(t) && t >= now.getTime() - DAY && t <= now.getTime() + SOON_DAYS * DAY;
}

export function scoutRank(g: RankInput, now = new Date()): { group: RankGroup; points: number; why: string[] } {
  let points = 0;
  const why: string[] = [];
  const add = (n: number, w: string) => { points += n; why.push(w); };
  const items = g.store?.items ?? [];
  const steam = items.flatMap((i) => (i.steam ? [i.steam] : [])), sq = items.flatMap((i) => (i.sq ? [i.sq] : [])), quest = items.flatMap((i) => (i.quest ? [i.quest] : []));

  // közeli megjelenés – ha a Meta-oldal szerint már kapható, a „hamarosan” elavult
  if (g.metaStatus !== 'megjelent' && (steam.some((x) => x.comingSoon) || sq.some((x) => x.comingSoon) || g.metaStatus === 'elorendelheto')) {
    add(2, 'hamarosan megjelenik');
    if ([...steam, ...sq].some((x) => x.comingSoon && soonBy(x.releaseDate, now))) add(1, 'közeli dátum');
  }
  // kiadó
  if (g.pub?.likelyNone || (g.publisher && g.developer && samePublisherAsDeveloper([g.publisher], [g.developer]))) add(2, 'nincs valódi kiadója');
  else if (g.pub && g.pub.status === 'ok') add(-3, 'valódi kiadója van');
  if (g.platforms.includes('Quest')) add(1, 'Quest-változat');
  if (g.hasTrailer || sq.some((x) => x.trailer) || quest.some((x) => x.trailer)) add(1, 'van trailer');
  // érdeklődés
  const rev = steam.map((x) => x.reviews).find((r) => r && r.total >= MIN_REVIEWS && r.pct !== null);
  if (rev && rev.pct! >= 80) add(2, 'jó Steam-értékelés');
  else if (rev && rev.pct! < 60) add(-3, 'rossz Steam-értékelés');
  if (Math.max(0, ...steam.map((x) => x.reviews?.total ?? 0), ...sq.map((x) => x.ratingCount ?? 0), ...quest.map((x) => x.ratingCount ?? 0)) >= 50) add(1, 'sok értékelés');
  if ((g.leadViews ?? 0) >= 10_000) add(1, 'nézett videó');
  // korábbi pont
  const shown = g.last?.shown;
  if (typeof shown === 'number') {
    if (shown >= g.recommend) add(2, 'korábban ajánlott');
    else if (typeof g.last!.missingShown === 'number' && shown + g.last!.missingShown < g.recommend) add(-3, 'a legjobb esetben sem ajánlott');
  }

  const waited = (now.getTime() - new Date(g.createdAt).getTime()) / DAY >= RANK_WAIT_DAYS;
  if (waited) why.push('régóta vár');
  const group: RankGroup = g.decision === 'erdekel' ? 'erdekel' : points >= STRONG_MIN || waited ? 'eros' : points < 0 ? 'gyenge' : 'kozepes';
  return { group, points, why };
}
