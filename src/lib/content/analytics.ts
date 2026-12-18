import { q } from '../db';
import { budapestDay } from '../time';
import { fromBudapest } from '../tz';
import { milestoneOf } from './index';
import { PLATFORMS, type Platform, type Snapshot } from './shared';

/**
 * Tartalmak kimutatás (leírás 14.): platformonként, játékonként és hetente – csak a mért számokból (content_metrics), becslés nélkül.
 * A nem mért szám „nincs adat” (nem nulla). Heti növekmény: a hét végi utolsó mérés mínusz a hét eleje előtti utolsó mérés;
 * ha a poszt a héten jelent meg, a kezdőérték 0 (megjelenés előtt nem lehetett nézése); ha a hét előtt jelent meg, de előtte nem volt mérés,
 * a növekménye ismeretlen – nem számoljuk bele, csak jelezzük („részleges”).
 */
export type PlatformStat = { platform: Platform; posts: number; measured: number; views: number | null; likes: number | null; comments: number | null;
  median7: number | null; median7n: number; best: { id: string; title: string | null; url: string; views: number } | null };
export type GameStat = { gameId: string | null; game: string; posts: number; measured: number; views: number | null };
export type WeekStat = { start: string; end: string; views: number | null; byPlatform: Partial<Record<Platform, number>>; counted: number; unknown: number; published: number };
export type TopPost = { id: string; platform: Platform; title: string | null; url: string; game: string | null; publishedAt: string | null; views: number; views7: number | null };
export type ContentAnalytics = { totals: { posts: number; measured: number; views: number | null }; platforms: PlatformStat[]; games: GameStat[]; weeks: WeekStat[]; top: TopPost[] };

const DAY = 86_400_000;
const sum = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
/** Az utolsó nézésszám egy időpontig (a mérések időrendben); nincs ilyen mérés → null. */
export function viewsAt(snaps: Snapshot[], t: number): number | null {
  let v: number | null = null;
  for (const s of snaps) { if (new Date(s.measured_at).getTime() > t) break; if (s.views !== null) v = Number(s.views); }
  return v;
}
/** A megadott (Budapest szerinti) napot tartalmazó hét hétfője (ÉÉÉÉ-HH-NN). */
function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * DAY).toISOString().slice(0, 10);
}
const budapestMidnight = (day: string) => { const [y, m, d] = day.split('-').map(Number); return fromBudapest(y, m, d, 0, 0).getTime(); };
const addDays = (day: string, n: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);

type Post = { id: string; platform: Platform; url: string; title: string | null; game_id: string | null; game: string | null; published_at: string | null };

/** Heti növekmény: tisztán számolva (tesztelhető) – a hét határai Budapest szerinti éjfélek, UTC időbélyegként megadva. */
export function weekly(posts: Post[], snaps: Map<string, Snapshot[]>, weeks: { start: string; end: string; from: number; to: number }[]): WeekStat[] {
  return weeks.map((w) => {
    const byPlatform: Partial<Record<Platform, number>> = {};
    let counted = 0, unknown = 0, published = 0, total: number | null = null;
    for (const p of posts) {
      const pub = p.published_at ? new Date(p.published_at).getTime() : null;
      if (pub !== null && pub >= w.to) continue;                       // a hét után jelent meg
      if (pub !== null && pub >= w.from) published++;
      const s = snaps.get(p.id) ?? [];
      const end = viewsAt(s, w.to - 1);
      // soha nem mért poszt: az összesítőben látszik („mért / összes”), itt nem számít; mért, de a hét végéig még nem → ismeretlen
      if (end === null) { if (s.length) unknown++; continue; }
      const start = pub !== null && pub >= w.from ? 0 : viewsAt(s, w.from - 1);
      if (start === null) { unknown++; continue; }
      const inc = Math.max(0, end - start);
      counted++;
      total = (total ?? 0) + inc;
      byPlatform[p.platform] = (byPlatform[p.platform] ?? 0) + inc;
    }
    return { start: w.start, end: w.end, views: total, byPlatform, counted, unknown, published };
  });
}

export async function contentAnalytics(opts: { now?: Date; weeks?: number } = {}): Promise<ContentAnalytics> {
  const now = opts.now ?? new Date();
  const posts = await q<Post>(`SELECT p.id, p.platform, p.url, p.title, p.game_id, g.name AS game, p.published_at FROM content_posts p LEFT JOIN games g ON g.id = p.game_id
    WHERE p.deleted_at IS NULL ORDER BY p.published_at DESC NULLS LAST LIMIT 2000`);
  const rows = posts.length ? await q<Snapshot & { post_id: string }>(`SELECT post_id, measured_at, views, likes, comments, shares, saves, reach, source FROM content_metrics
    WHERE post_id = ANY($1) ORDER BY measured_at`, [posts.map((p) => p.id)]) : [];
  const snaps = new Map<string, Snapshot[]>();
  for (const r of rows) { const l = snaps.get(r.post_id) ?? []; l.push(r); snaps.set(r.post_id, l); }
  const latest = (id: string) => snaps.get(id)?.at(-1) ?? null;
  const v7 = (p: Post) => { const m = milestoneOf(p.published_at ? new Date(p.published_at) : null, snaps.get(p.id) ?? [], 7); return m?.views == null ? null : Number(m.views); };
  const num = (x: number | null | undefined) => (x === null || x === undefined ? null : Number(x));

  const platforms: PlatformStat[] = PLATFORMS.map((pl) => {
    const ps = posts.filter((p) => p.platform === pl);
    const ls = ps.map((p) => ({ p, s: latest(p.id) }));
    const withViews = ls.filter((x) => x.s?.views != null);
    const best = withViews.sort((a, b) => Number(b.s!.views) - Number(a.s!.views))[0];
    const sev = ps.map(v7).filter((x): x is number => x !== null);
    return { platform: pl, posts: ps.length, measured: ls.filter((x) => x.s).length, views: sum(ls.map((x) => num(x.s?.views))), likes: sum(ls.map((x) => num(x.s?.likes))),
      comments: sum(ls.map((x) => num(x.s?.comments))), median7: median(sev), median7n: sev.length,
      best: best ? { id: best.p.id, title: best.p.title, url: best.p.url, views: Number(best.s!.views) } : null };
  }).filter((x) => x.posts > 0);

  const gm = new Map<string, GameStat>();
  for (const p of posts) {
    const k = p.game_id ?? '';
    const g = gm.get(k) ?? { gameId: p.game_id, game: p.game ?? 'Játék nélkül', posts: 0, measured: 0, views: null };
    g.posts++;
    const s = latest(p.id);
    if (s) g.measured++;
    if (s?.views != null) g.views = (g.views ?? 0) + Number(s.views);
    gm.set(k, g);
  }
  const games = [...gm.values()].sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || b.posts - a.posts);

  const n = Math.min(26, Math.max(1, opts.weeks ?? 8));
  const thisMonday = mondayOf(budapestDay(now));
  const weeks = [];
  for (let i = n - 1; i >= 0; i--) {
    const start = addDays(thisMonday, -7 * i), end = addDays(start, 6);
    weeks.push({ start, end, from: budapestMidnight(start), to: Math.min(budapestMidnight(addDays(start, 7)), now.getTime() + 1) });
  }

  const top = posts.map((p) => ({ p, s: latest(p.id) })).filter((x) => x.s?.views != null).sort((a, b) => Number(b.s!.views) - Number(a.s!.views)).slice(0, 10)
    .map(({ p, s }) => ({ id: p.id, platform: p.platform, title: p.title, url: p.url, game: p.game, publishedAt: p.published_at, views: Number(s!.views), views7: v7(p) }));
  const all = posts.map((p) => latest(p.id));
  return { totals: { posts: posts.length, measured: all.filter(Boolean).length, views: sum(all.map((s) => num(s?.views))) }, platforms, games, weeks: weekly(posts, snaps, weeks), top };
}
