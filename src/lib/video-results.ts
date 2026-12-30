import { audit } from './audit';
import { listPosts, type PostRow } from './content';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { CHANNEL_LABEL, type Channel, unsourced } from './marketing-plan-shared';
import { videoLearnings } from './marketing-video-data';
import { avgShot, HOOK_TYPES, type Measures, type ReviewResult } from './marketing-video-shared';
import { normHead } from './own-data/parse';
import { budapestDay } from './time';
import type { PubRow } from './video-publish';

/**
 * Mit hozott egy kitett videó (Dani 2026-12-29: „hany nezes like es whislist/vasarlas jott ra es ha egy sikeres volt elemezni hogy miert”).
 *  - Nézés, kedvelés, komment: a Tartalmak mérései. A saját középértékhez (7. nap) mérve, legalább 5 videó után.
 *  - Bolti látogatás, kívánságlista, vásárlás: a Steam UTM-riportjából és a Meta Short Links táblázatából, a poszt egyedi jele szerint. BIZALMAS: csak admin.
 *  - Ahol nincs kattintható link (TikTok, Instagram): csak annyit mutatunk, változott-e a napi kívánságlista / eladás a kitétel után – ez együttjárás, nem bizonyíték.
 */
type Who = { id: string; role: string };
const DAY = 86_400_000;
const dayPlus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------
// A Steam / Meta táblázat beolvasása
// ---------------------------------------------------------------------------------------------
export class LinkFileError extends Error { constructor(m: string) { super(m); this.name = 'LinkFileError'; } }
export const MAX_LINK_BYTES = 3_000_000;
type Field = 'visits' | 'wishlists' | 'purchases' | 'activations';
/** A hivatalos leírások az adatok nevét adják meg, a letöltött fájl oszlopneveit nem – ezért többféle írásmódot ismer; amit nem ismer, azt kiírja. */
const HEADS: Record<Field, string[]> = {
  visits: ['total visits', 'visits', 'total clicks', 'clicks', 'link clicks'], wishlists: ['wishlists', 'wishlist', 'wishlist additions', 'wishlist adds'],
  purchases: ['purchases', 'purchase', 'app purchases', 'conversions'], activations: ['activations', 'activation', 'app installs', 'installs'],
};
export type LinkRow = { code: string } & Record<Field, number | null>;
function cells(line: string, sep: string): string[] {
  const out: string[] = []; let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) { const c = line[i];
    if (inQ) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c; }
    else if (c === '"' && !cur) inQ = true; else if (c === sep) { out.push(cur.trim()); cur = ''; } else cur += c; }
  out.push(cur.trim()); return out;
}
const count = (s: string | undefined) => { const t = (s ?? '').replace(/[\s,.\u00a0\u202f]/g, ''); return /^\d+$/.test(t) ? Number(t) : null; };
export function decodeTable(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  return buf.toString('utf8').replace(/^\ufeff/, '');
}
/** `match`: a sor bármelyik mezőjében melyik poszt jele vagy Meta-linkje szerepel. Ugyanannak a posztnak a sorai összeadódnak. */
export function parseLinkTable(text: string, match: (cell: string) => string | null): { rows: LinkRow[]; headers: string[]; other: number } {
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim());
  // a táblázat előtt lehet címsor: az első olyan sor a fejléc, amelyben ismert oszlopnév van
  let at = -1, sep = ',', heads: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 20) && at < 0; i++) for (const s of ['\t', ',', ';']) { const h = cells(lines[i], s); if (h.length > 1 && h.some((x) => Object.values(HEADS).some((l) => l.includes(normHead(x))))) { at = i; sep = s; heads = h; break; } }
  if (at < 0) throw new LinkFileError(`Nem találok benne látogatás-, kívánságlista- vagy vásárlás-oszlopot. Az első sora: ${(lines[0] ?? 'üres fájl').slice(0, 200)}`);
  const norm = heads.map(normHead), col = (f: Field) => { for (const h of HEADS[f]) { const i = norm.indexOf(h); if (i >= 0) return i; } return -1; };
  const idx = { visits: col('visits'), wishlists: col('wishlists'), purchases: col('purchases'), activations: col('activations') };
  const by = new Map<string, LinkRow>(); let other = 0;
  for (const l of lines.slice(at + 1)) {
    const c = cells(l, sep), code = c.map(match).find((x) => x) ?? null;
    if (!code) { other++; continue; }
    const row = by.get(code) ?? { code, visits: null, wishlists: null, purchases: null, activations: null };
    for (const f of Object.keys(idx) as Field[]) { const n = idx[f] < 0 ? null : count(c[idx[f]]); if (n !== null) row[f] = (row[f] ?? 0) + n; }
    by.set(code, row);
  }
  return { rows: [...by.values()], headers: heads, other };
}
export async function importLinks(source: 'steam' | 'meta', buf: Buffer, user: Who): Promise<{ matched: number; other: number; lower: number }> {
  if (user.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Bizalmas eladási adatot csak admin tölthet fel.');
  if (!buf.length || buf.length > MAX_LINK_BYTES) throw new ConflictError('INVALID', 'Üres vagy túl nagy fájl.');
  const pubs = await q<{ code: string; meta_link: string }>(`SELECT code, meta_link FROM video_publications WHERE status <> 'visszavonva'`);
  const codes = new Map(pubs.map((p) => [p.code, p.code])), links = pubs.filter((p) => p.meta_link).map((p) => [p.meta_link.replace(/^https:\/\//, '').replace(/\/$/, '').toLowerCase(), p.code] as const);
  const byLink = new Map(links);
  const match = (cell: string) => { const s = cell.trim(); const m = /\bv[0-9a-f]{10}\b/.exec(s); return (m && codes.get(m[0])) || byLink.get(s.replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase()) || null; };
  let t: ReturnType<typeof parseLinkTable>;
  try { t = parseLinkTable(decodeTable(buf), match); } catch (e) { if (e instanceof LinkFileError) throw new ConflictError('INVALID', e.message); throw e; }
  let lower = 0;
  for (const r of t.rows) {
    const old = await q1<{ visits: string | null }>(`SELECT visits FROM link_results WHERE source = $1 AND code = $2`, [source, r.code]);
    if (old?.visits != null && r.visits !== null && r.visits < Number(old.visits)) lower++;     // valószínűleg rövidebb időszak exportja: a régi, teljesebb szám marad
    else await q(`INSERT INTO link_results (source, code, visits, wishlists, purchases, activations, imported_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (source, code) DO UPDATE SET visits = EXCLUDED.visits, wishlists = EXCLUDED.wishlists, purchases = EXCLUDED.purchases, activations = EXCLUDED.activations, imported_at = now(), imported_by = EXCLUDED.imported_by`,
      [source, r.code, r.visits, source === 'meta' ? null : r.wishlists, r.purchases, r.activations, user.id]);
  }
  await audit({ userId: user.id, action: 'video_links_imported', entityType: 'settings', entityId: 'link_results', details: { source, matched: t.rows.length, other: t.other, lower } });
  return { matched: t.rows.length, other: t.other, lower };
}

// ---------------------------------------------------------------------------------------------
// Együttjárás: a napi kívánságlista / eladás a kitétel előtti 7 naphoz képest
// ---------------------------------------------------------------------------------------------
export type Shift = { what: 'kivansaglista' | 'eladas'; pct: number; from: string; to: string };
const MIN_BASE = 14;   // a megelőző 7 napban legalább ennyi, különben a % félrevezető
async function shiftsOf(gameId: string, publishedAt: string): Promise<Shift[]> {
  const day = budapestDay(new Date(publishedAt)), pre = dayPlus(day, -7), to = dayPlus(day, 3);
  const app = `(SELECT external_id FROM game_links WHERE game_id = $1 AND kind = 'steam' AND external_id ~ '^[0-9]+$' ORDER BY created_at LIMIT 1)::bigint`;
  const [wl, sales] = await Promise.all([
    q1<{ last: string | null; pre: string | null; post: string | null }>(`SELECT (SELECT max(date) FROM steam_wl_days)::text AS last, sum(adds) FILTER (WHERE date < $3::date) AS pre, sum(adds) FILTER (WHERE date >= $3::date) AS post FROM steam_wl_days WHERE appid = ${app} AND date >= $2::date AND date < $4::date`, [gameId, pre, day, to]),
    q1<{ last: string | null; pre: string | null; post: string | null }>(`SELECT (SELECT max(date) FROM steam_fin_rows)::text AS last, sum(net_units_sold) FILTER (WHERE date < $3::date) AS pre, sum(net_units_sold) FILTER (WHERE date >= $3::date) AS post FROM steam_fin_rows WHERE primary_appid = ${app} AND coalesce(line_item_type, '') !~* 'micro' AND date >= $2::date AND date < $4::date`, [gameId, pre, day, to]),
  ]);
  const out: Shift[] = [];
  for (const [what, r] of [['kivansaglista', wl], ['eladas', sales]] as const) {
    if (!r?.last || r.last < dayPlus(day, 2) || r.pre === null || Number(r.pre) < MIN_BASE) continue;    // csak ha mind a 3 nap megvan
    out.push({ what, pct: Math.round(((Number(r.post ?? 0) / 3) / (Number(r.pre) / 7) - 1) * 100), from: day, to: dayPlus(day, 2) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Nézet
// ---------------------------------------------------------------------------------------------
export type LinkNumbers = { source: 'steam' | 'meta'; visits: number | null; wishlists: number | null; purchases: number | null; activations: number | null; importedAt: string };
export type PubView = Pick<PubRow, 'id' | 'video_id' | 'channel' | 'source' | 'code' | 'title' | 'body' | 'link' | 'meta_link' | 'privacy' | 'scheduled_at' | 'status' | 'error' | 'url' | 'note' | 'finished_at' | 'why_status' | 'why'> & {
  progress: number | null; copy: string; numbers: { views: number | null; likes: number | null; comments: number | null; day: number } | null; ratio: number | null; links: LinkNumbers[]; shifts: Shift[] };
const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const daysSince = (d: string | null, now: Date) => (d ? Math.floor((now.getTime() - new Date(d).getTime()) / DAY) : 0);
/** Egy játék kitett és kitételre váró videói. A bolti és eladási adat csak adminnak. */
export async function gamePublications(gameId: string, admin: boolean, now = new Date()): Promise<PubView[]> {
  const { fullText } = await import('./video-publish');
  const [rows, posts, learn] = await Promise.all([
    q<PubRow & { size: string | null }>(`SELECT p.*, f.size FROM video_publications p JOIN marketing_videos v ON v.id = p.video_id LEFT JOIN media_files f ON f.id = v.file_id WHERE p.game_id = $1 AND p.status <> 'visszavonva' ORDER BY p.created_at DESC LIMIT 100`, [gameId]),
    listPosts({ gameId }), videoLearnings(gameId)]);
  const links = admin && rows.length ? await q<{ source: 'steam' | 'meta'; code: string; visits: string | null; wishlists: string | null; purchases: string | null; activations: string | null; imported_at: string }>(`SELECT * FROM link_results WHERE code = ANY($1)`, [rows.map((r) => r.code)]) : [];
  return Promise.all(rows.map(async (p) => {
    const post: PostRow | undefined = posts.find((x) => x.id === p.post_id), l = learn.find((x) => x.channel === p.channel);
    return { id: p.id, video_id: p.video_id, channel: p.channel, source: p.source, code: p.code, title: p.title, body: p.body, link: p.link, meta_link: p.meta_link, privacy: p.privacy, scheduled_at: p.scheduled_at, status: p.status, error: p.error, url: p.url, note: p.note, finished_at: p.finished_at,
      why_status: p.why_status, why: p.why, progress: p.status === 'feltoltes' && p.size ? Math.floor((Number(p.sent_bytes) / Number(p.size)) * 100) : null, copy: fullText(p),
      numbers: post?.latest ? { views: num(post.latest.views), likes: num(post.latest.likes), comments: num(post.latest.comments), day: daysSince(post.published_at, now) } : null,
      ratio: l?.videos.find((v) => v.id === p.video_id)?.ratio ?? null,
      links: links.filter((x) => x.code === p.code).map((x) => ({ source: x.source, visits: num(x.visits), wishlists: num(x.wishlists), purchases: num(x.purchases), activations: num(x.activations), importedAt: x.imported_at })),
      shifts: admin && p.status === 'kesz' && p.finished_at ? await shiftsOf(gameId, p.finished_at) : [] };
  }));
}

// ---------------------------------------------------------------------------------------------
// „Miért ment ennyire?”
// ---------------------------------------------------------------------------------------------
/** Naponta: a legalább 7 napos videónál egyszer kérünk magyarázatot – de csak ha már van mihez mérni (legalább 5 mért saját videó ezen a helyen). */
export async function whyTick(now = new Date()): Promise<number> {
  const due = await q<{ id: string; game_id: string; video_id: string; channel: Channel }>(`SELECT id, game_id, video_id, channel FROM video_publications WHERE status = 'kesz' AND why_status = 'nincs' AND post_id IS NOT NULL AND finished_at BETWEEN $1::timestamptz - interval '45 days' AND $1::timestamptz - interval '7 days' ORDER BY finished_at LIMIT 20`, [now]);
  let n = 0;
  for (const p of due) {
    const l = (await videoLearnings(p.game_id)).find((x) => x.channel === p.channel);
    if (l?.median == null || !l.videos.some((v) => v.id === p.video_id && v.ratio !== null)) continue;
    n += (await q(`UPDATE video_publications SET why_status = 'claude_irja' WHERE id = $1 AND why_status = 'nincs' RETURNING id`, [p.id])).length;
  }
  return n;
}
type Facts = { result: Record<string, unknown>; ours: Record<string, unknown>[]; competitors: Record<string, unknown>[]; comparisons: unknown };
async function factsFor(p: { id: string; game_id: string; video_id: string; channel: Channel; finished_at: string }): Promise<Facts> {
  const { rivalReviews } = await import('./marketing-video');
  const [learn, vids, rivals, shifts] = await Promise.all([videoLearnings(p.game_id), q<{ id: string; title: string; measures: Measures | null; result: ReviewResult | null }>(`SELECT id, title, measures, result FROM marketing_videos WHERE game_id = $1 AND status = 'kesz' AND kind <> 'versenytars'`, [p.game_id]), rivalReviews(p.game_id), shiftsOf(p.game_id, p.finished_at)]);
  const l = learn.find((x) => x.channel === p.channel);
  const of = (id: string) => { const v = vids.find((x) => x.id === id), y = l?.videos.find((x) => x.id === id); return v ? { title: v.title, views: y?.views ?? null, timesOurMedian: y?.ratio ?? null, durationS: v.measures?.durationS ?? null, avgShotS: v.measures ? avgShot(v.measures) : null, firstActionS: v.measures?.firstActionS ?? null, subtitles: v.measures?.hasSubtitles ?? null, opening: v.result ? HOOK_TYPES[v.result.hookType] : null, topics: v.result?.tags ?? [] } : null; };
  // a bolti hatás a Claude-nak csak arányként megy át, összeg és darabszám nélkül
  const link = await q1<{ visits: string | null; wishlists: string | null; purchases: string | null }>(`SELECT sum(visits) AS visits, sum(wishlists) AS wishlists, sum(purchases) AS purchases FROM link_results WHERE code = (SELECT code FROM video_publications WHERE id = $1)`, [p.id]);
  const rate = (a: string | null | undefined) => (link?.visits && Number(link.visits) >= 50 && a != null ? Math.round((Number(a) / Number(link.visits)) * 1000) / 10 : null);
  return { result: { ...of(p.video_id), ourMedian: l?.median ?? null, measuredVideos: l?.n ?? 0, storeVisitToWishlistPct: rate(link?.wishlists), storeVisitToPurchasePct: rate(link?.purchases), salesChange: shifts.map((s) => ({ what: s.what, pct: s.pct, days: 'a kitétel napja és a következő 2 nap az előző 7 naphoz képest' })) },
    ours: (l?.videos ?? []).filter((v) => v.id !== p.video_id).slice(0, 10).map((v) => of(v.id)).filter((x): x is NonNullable<typeof x> => !!x), competitors: rivals, comparisons: l?.comparisons ?? [] };
}
type WhyRow = { id: string; game_id: string; video_id: string; channel: Channel; finished_at: string; why_error: string; why_attempts: number; game: string };
const openWhys = (limit: number) => q<WhyRow>(`SELECT p.id, p.game_id, p.video_id, p.channel, p.finished_at, p.why_error, p.why_attempts, g.name AS game FROM video_publications p JOIN games g ON g.id = p.game_id AND g.deleted_at IS NULL WHERE p.why_status = 'claude_irja' ORDER BY p.finished_at LIMIT ${limit}`);
export async function whysForChat() {
  return Promise.all((await openWhys(2)).map(async (p) => ({ id: p.id, game: p.game, channel: CHANNEL_LABEL[p.channel], previousAttemptRejected: p.why_error || undefined, ...(await factsFor(p)) })));
}
const CAUSAL = /(?<!\p{L})(azért (ment|lett|nézték)|ez okozta|bizonyítja|bizonyított|egyértelműen)(?!\p{L})/iu;
export async function ingestWhys(list: { id: string; why: string; lesson: string; sure: 'eros' | 'gyenge' }[]): Promise<{ saved: number; rejected: { id: string; reasons: string[] }[] }> {
  let saved = 0; const rejected: { id: string; reasons: string[] }[] = [];
  for (const x of list) {
    const p = (await q<WhyRow>(`SELECT p.*, '' AS game FROM video_publications p WHERE p.id = $1 AND p.why_status = 'claude_irja'`, [x.id]))[0];
    if (!p) { rejected.push({ id: x.id, reasons: ['ez a videó nem vár magyarázatra'] }); continue; }
    const f = await factsFor(p), why: string[] = [], un = unsourced(`${x.why}\n${x.lesson}`, [JSON.stringify(f), JSON.stringify(f).replace(/-(\d)/g, '$1'), '2 7'], []);
    if (un.length) why.push(`olyan szám van benne, ami nincs a kapott adatok között: ${un.join(', ')}`);
    if (CAUSAL.test(`${x.why}\n${x.lesson}`)) why.push('ok-okozatként írtad; írd úgy, hogy „valószínűleg” vagy „egybeesik”');
    if (why.length) {
      await q(`UPDATE video_publications SET why_attempts = why_attempts + 1, why_error = $2, why_status = CASE WHEN why_attempts + 1 >= 3 THEN 'hiba' ELSE why_status END WHERE id = $1`, [x.id, why.join('; ').slice(0, 800)]);
      rejected.push({ id: x.id, reasons: why }); continue;
    }
    saved += (await q(`UPDATE video_publications SET why_status = 'kesz', why = $2, why_error = '', why_at = now() WHERE id = $1 AND why_status = 'claude_irja' RETURNING id`, [x.id, JSON.stringify({ why: x.why, lesson: x.lesson, sure: x.sure })])).length;
  }
  return { saved, rejected };
}
/** A legutóbbi tanulságok: a következő videóötlethez és heti csomaghoz. */
export const lessonsOf = async (gameId: string) => (await q<{ title: string; channel: Channel; why: { lesson: string; sure: string } }>(`SELECT title, channel, why FROM video_publications WHERE game_id = $1 AND why_status = 'kesz' ORDER BY why_at DESC LIMIT 6`, [gameId]))
  .map((x) => ({ video: x.title, channel: CHANNEL_LABEL[x.channel], lesson: x.why.lesson, sure: x.why.sure }));
