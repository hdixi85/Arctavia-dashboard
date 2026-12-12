import { q, q1 } from '../db';
import { budapestDay } from '../time';
import { ContentError, parsePostUrl, type Metric } from './shared';
import { spendStopped } from '../stops';

/**
 * Leírás 14.1 – automatikus posztszámok a YouTube-on kívül, csak hivatalos API-val (nincs scraping).
 * A hivatalos leírások alapján (ellenőrizve 2026-12-11):
 *  - Discord: GET https://discord.com/api/v10/channels/{channel}/messages/{message}, „Authorization: Bot <token>”;
 *    reakciók: reactions[].count (szuper-reakcióval együtt); szál: thread.message_count (az első üzenet nélkül). Nézettséget nem ad.
 *  - X: GET https://api.x.com/2/tweets?ids=… (max. 100), App-only Bearer; public_metrics (impression_count, like_count, reply_count,
 *    retweet_count, quote_count, bookmark_count). Fizetős: 0,005 $ / poszt / lekérés (a 24 órás UTC-napon belül egyszer számolva).
 *  - Meta (Graph API v27.0): Facebook – /{page-id}/published_posts (permalink_url, created_time, shares, reactions.summary(total_count)),
 *    /{post-id}/comments?summary=1&filter=stream (total_count), /{post-id}/insights?metric=post_media_view,post_total_media_view_unique;
 *    Instagram – /{page-id}?fields=instagram_business_account, /{ig-user-id}/media (shortcode, timestamp, like_count, comments_count…),
 *    /{media-id}/insights?metric=views,reach,likes,comments,shares,saved („hiányzó adat: üres, nem 0”).
 * A kulcsok csak a szerver környezetében vannak; hibaüzenetbe, naplóba nem kerülhetnek.
 */
type Resp = { status: number; headers?: { get(n: string): string | null }; json: () => Promise<unknown> };
export type PlatformFetcher = (url: string, init: { headers: Record<string, string> }) => Promise<Resp>;
let fx: PlatformFetcher | null = null;
export function setPlatformFetchForTests(f: PlatformFetcher | null) { fx = f; }

const env = (k: string) => (process.env[k] ?? '').trim();
const discordToken = () => env('DISCORD_BOT_TOKEN');
const xToken = () => env('X_BEARER_TOKEN');
const metaToken = () => env('META_ACCESS_TOKEN');
const igToken = () => env('META_IG_ACCESS_TOKEN') || metaToken();
const metaPage = () => env('META_PAGE_ID');
export const GRAPH = 'https://graph.facebook.com/v27.0';

/** Melyik platform automatikus letöltése van beállítva (a kulcs értékét soha nem adjuk vissza). */
export function platformConfigured() {
  const meta = !!fx || (!!metaToken() && /^\d+$/.test(metaPage()));
  return { discord: !!fx || !!discordToken(), x: !!fx || !!xToken(), facebook: meta, instagram: meta };
}

/** Titok kitakarása minden szövegből, ami a felületre / adatbázisba kerülhet. */
function scrub(s: string): string {
  let out = s;
  for (const t of [discordToken(), xToken(), metaToken(), igToken()]) if (t && t.length > 6) out = out.split(t).join('***');
  return out.replace(/access_token=[^&\s"]+/gi, 'access_token=***').slice(0, 300);
}
async function call(url: string, headers: Record<string, string>, label: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
  let r: Resp;
  try { r = fx ? await fx(url, { headers }) : await fetch(url, { headers, signal: AbortSignal.timeout(20_000) }); }
  catch { throw new ContentError(`${label}: a szolgáltatás nem érhető el (hálózati hiba).`); }
  const body = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: r.status, body };
}
const pause = (ms: number) => (fx ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : null);

type Due = { id: string; url: string; external_id: string; api_id: string | null; published_source: string | null };
/** Ma (Budapest) még nem mért, nem túl régi posztok; hiba után 6 óra szünet. */
async function duePosts(platform: string, source: string, now: Date, maxAgeDays: number, limit: number): Promise<Due[]> {
  return q<Due>(`SELECT p.id, p.url, p.external_id, p.api_id, p.published_source FROM content_posts p
      WHERE p.deleted_at IS NULL AND p.platform = $1 AND p.external_id IS NOT NULL
        AND (p.published_at IS NULL OR p.published_at > $2::timestamptz - make_interval(days => $5::int))
        AND NOT EXISTS (SELECT 1 FROM content_metrics m WHERE m.post_id = p.id AND m.source = $3 AND m.measured_on = $4)
        AND (p.last_fetch_at IS NULL OR p.last_fetch_at < $2::timestamptz - interval '6 hours')
      ORDER BY (p.published_at IS NULL OR p.published_at > $2::timestamptz - interval '31 days') DESC, p.last_fetch_at NULLS FIRST, p.created_at LIMIT $6`, [platform, now.toISOString(), source, budapestDay(now), maxAgeDays, limit]);
}
async function save(postId: string, now: Date, source: string, m: Partial<Record<Metric, number | null>>) {
  await q(`INSERT INTO content_metrics (post_id, measured_at, measured_on, views, likes, comments, shares, saves, reach, source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (post_id, measured_on, source) WHERE source <> 'kezi' DO UPDATE SET measured_at = EXCLUDED.measured_at, views = EXCLUDED.views, likes = EXCLUDED.likes,
        comments = EXCLUDED.comments, shares = EXCLUDED.shares, saves = EXCLUDED.saves, reach = EXCLUDED.reach`,
    [postId, now, budapestDay(now), m.views ?? null, m.likes ?? null, m.comments ?? null, m.shares ?? null, m.saves ?? null, m.reach ?? null, source]);
}
/** Állapot a poszton: hiba (vagy null) + a platform szerinti megjelenés (ami a platformtól jön, az a hiteles). */
async function mark(postId: string, now: Date, error: string | null, extra: { publishedAt?: string | null; source?: string; apiId?: string | null; format?: string | null } = {}) {
  await q(`UPDATE content_posts SET last_fetch_at = $2, last_fetch_error = $3,
      published_at = CASE WHEN $4::timestamptz IS NOT NULL THEN $4::timestamptz ELSE published_at END,
      published_source = CASE WHEN $4::timestamptz IS NOT NULL THEN $5 ELSE published_source END,
      api_id = coalesce($6, api_id), format = coalesce($7, format) WHERE id = $1`,
    [postId, now, error ? scrub(error) : null, extra.publishedAt ?? null, extra.source ?? null, extra.apiId ?? null, extra.format ?? null]);
}
type RunResult = { ok: boolean; measured: number; failed: number; calls: number; error?: string };

// ---------------------------------------------------------------------------------------------
// Discord (saját bot, saját szerver)
// ---------------------------------------------------------------------------------------------
export async function syncDiscord(opts: { now?: Date; max?: number } = {}): Promise<RunResult> {
  const now = opts.now ?? new Date();
  if (!platformConfigured().discord) return { ok: true, measured: 0, failed: 0, calls: 0 };
  const posts = await duePosts('discord', 'discord_api', now, 400, opts.max ?? 100);
  let measured = 0, failed = 0, calls = 0;
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const m = /\/channels\/(\d+)\/(\d+)\/(\d+)$/.exec(new URL(p.url).pathname);
    if (!m) { await mark(p.id, now, 'A linkből nem olvasható ki a csatorna és az üzenet.'); failed++; continue; }
    let r;
    try { r = await call(`https://discord.com/api/v10/channels/${m[2]}/messages/${m[3]}`, { Authorization: `Bot ${discordToken() || 'TEST'}` }, 'Discord'); calls++; }
    catch (e) { const err = (e as Error).message; for (const x of posts.slice(i)) await mark(x.id, now, err); return { ok: false, measured, failed: failed + posts.length - i, calls, error: err }; }
    if (r.status === 401 || r.status === 429) {
      const err = r.status === 401 ? 'Discord: érvénytelen bot-kulcs (HTTP 401).' : 'Discord: túl sok kérés (HTTP 429) – később újra.';
      for (const x of posts.slice(i)) await mark(x.id, now, err);
      return { ok: false, measured, failed: failed + posts.length - i, calls, error: err };
    }
    if (r.status !== 200 || !r.body) {
      await mark(p.id, now, r.status === 404 ? 'A Discord nem találja az üzenetet (törölték, vagy a bot nem látja a csatornát).'
        : r.status === 403 ? 'A botnak nincs joga ehhez a csatornához (Csatorna megtekintése + Üzenetelőzmények olvasása kell).' : `A Discord hibát adott (HTTP ${r.status}).`);
      failed++; continue;
    }
    const reactions = Array.isArray(r.body.reactions) ? (r.body.reactions as { count?: unknown }[]) : [];
    const thread = r.body.thread as { message_count?: unknown } | undefined;
    await save(p.id, now, 'discord_api', {
      likes: reactions.reduce((t, x) => t + (num(x.count) ?? 0), 0),
      comments: thread ? num(thread.message_count) : null,   // szál nélkül a válaszok száma nem ismert → null
    });
    await mark(p.id, now, null, { publishedAt: typeof r.body.timestamp === 'string' ? r.body.timestamp : null, source: 'discord_api' });
    measured++;
    await pause(250);
  }
  return { ok: true, measured, failed, calls };
}

// ---------------------------------------------------------------------------------------------
// X (fizetős: 0,005 $ / poszt / lekérés) – költségkorlát: naponta legfeljebb X_DAILY_MAX_POSTS poszt (alap 50), csak 90 napnál fiatalabb
// ---------------------------------------------------------------------------------------------
export const xDailyMax = () => { const n = Number(env('X_DAILY_MAX_POSTS') || 50); return Number.isInteger(n) && n >= 0 && n <= 500 ? n : 50; };
export async function syncX(opts: { now?: Date } = {}): Promise<RunResult> {
  const now = opts.now ?? new Date();
  if (!platformConfigured().x) return { ok: true, measured: 0, failed: 0, calls: 0 };
  const already = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM content_metrics WHERE source = 'x_api' AND measured_on = $1`, [budapestDay(now)]))?.n ?? 0;
  const room = Math.max(0, xDailyMax() - already);
  const posts = room ? await duePosts('x', 'x_api', now, 90, room) : [];
  let measured = 0, failed = 0, calls = 0;
  for (let i = 0; i < posts.length; i += 100) {
    const batch = posts.slice(i, i + 100);
    let r;
    try { r = await call(`https://api.x.com/2/tweets?ids=${batch.map((p) => p.external_id).join(',')}&tweet.fields=public_metrics,created_at`, { Authorization: `Bearer ${xToken() || 'TEST'}` }, 'X'); calls++; }
    catch (e) { const err = (e as Error).message; for (const x of posts.slice(i)) await mark(x.id, now, err); return { ok: false, measured, failed: failed + posts.length - i, calls, error: err }; }
    if (r.status !== 200 || !r.body) {
      const err = r.status === 401 || r.status === 403 ? `X: a kulcsot elutasította (HTTP ${r.status}).` : r.status === 429 ? 'X: túl sok kérés (HTTP 429) – később újra.' : `X: hiba (HTTP ${r.status}).`;
      for (const x of posts.slice(i)) await mark(x.id, now, err);
      return { ok: false, measured, failed: failed + posts.length - i, calls, error: err };
    }
    const data = (Array.isArray(r.body.data) ? r.body.data : []) as { id: string; created_at?: string; public_metrics?: Record<string, unknown> }[];
    for (const p of batch) {
      const t = data.find((d) => d.id === p.external_id);
      if (!t) { await mark(p.id, now, 'Az X nem adta vissza a posztot (törölt vagy védett?).'); failed++; continue; }
      const pm = t.public_metrics ?? {};
      await save(p.id, now, 'x_api', { views: num(pm.impression_count), likes: num(pm.like_count), comments: num(pm.reply_count), shares: num(pm.retweet_count), saves: num(pm.bookmark_count) });
      await mark(p.id, now, null, { publishedAt: t.created_at ?? null, source: 'x_api' });
      measured++;
    }
  }
  return { ok: true, measured, failed, calls };
}

// ---------------------------------------------------------------------------------------------
// Meta: Facebook-oldal és Instagram (üzleti fiók) – Graph API v27.0
// ---------------------------------------------------------------------------------------------
type Graph = { status: number; body: Record<string, unknown> | null };
const graphErr = (g: Graph, label: string) => {
  const e = (g.body?.error ?? null) as { message?: string; code?: number } | null;
  return scrub(`${label}: ${e?.message ? `${e.message}${e.code ? ` (kód ${e.code})` : ''}` : `HTTP ${g.status}`}`);
};
async function graph(path: string, token: string, label: string): Promise<Graph> {
  return call(`${GRAPH}${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token || 'TEST')}`, {}, label);
}
const insightValues = (g: Graph): Record<string, number | null> => {
  const out: Record<string, number | null> = {};
  for (const d of (Array.isArray(g.body?.data) ? g.body!.data : []) as { name?: string; values?: { value?: unknown }[] }[]) {
    const v = d.values?.[0]?.value;
    if (!d.name) continue;
    if (v && typeof v === 'object') out[d.name] = Object.values(v as Record<string, unknown>).reduce<number>((t, x) => t + (num(x) ?? 0), 0);
    else out[d.name] = num(v);
  }
  return out;
};
const timeOf = (x: unknown): string | null => (typeof x === 'number' ? new Date(x * 1000).toISOString() : typeof x === 'string' && !Number.isNaN(new Date(x).getTime()) ? new Date(x).toISOString() : null);

export async function syncFacebook(opts: { now?: Date } = {}): Promise<RunResult> {
  const now = opts.now ?? new Date();
  if (!platformConfigured().facebook) return { ok: true, measured: 0, failed: 0, calls: 0 };
  const posts = await duePosts('facebook', 'meta_api', now, 400, 100);
  if (!posts.length) return { ok: true, measured: 0, failed: 0, calls: 0 };
  // az oldal legutóbbi (max. 300) bejegyzése; a linket a permalink_url-lel párosítjuk
  type FbPost = { id: string; permalink_url?: string; created_time?: unknown; shares?: { count?: unknown }; reactions?: { summary?: { total_count?: unknown } } };
  const feed: FbPost[] = [];
  let calls = 0, after: string | null = null;
  for (let page = 0; page < 3; page++) {
    const g = await graph(`/${metaPage()}/published_posts?fields=id,permalink_url,created_time,shares,reactions.limit(0).summary(total_count)&limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, metaToken(), 'Facebook'); calls++;
    if (g.status !== 200 || !g.body) {
      const err = graphErr(g, 'Facebook-oldal');
      for (const p of posts) await mark(p.id, now, err);
      return { ok: false, measured: 0, failed: posts.length, calls, error: err };
    }
    feed.push(...((Array.isArray(g.body.data) ? g.body.data : []) as FbPost[]));
    after = ((g.body.paging as { cursors?: { after?: string }; next?: string } | undefined)?.next ? (g.body.paging as { cursors?: { after?: string } }).cursors?.after : null) ?? null;
    if (!after || posts.every((p) => findFb(p))) break;
  }
  function findFb(p: Due): FbPost | undefined {
    return feed.find((f) => f.id === p.api_id || (f.permalink_url && (() => { const x = parsePostUrl(f.permalink_url!); return !('error' in x) && (x.url === p.url || (!!x.externalId && x.externalId === p.external_id) || f.id.endsWith(`_${p.external_id}`)); })()));
  }
  let measured = 0, failed = 0;
  for (const p of posts) {
    const f = findFb(p);
    if (!f) { await mark(p.id, now, 'Nem találom az oldal legutóbbi 300 bejegyzése között (más oldal posztja, vagy régebbi).'); failed++; continue; }
    const notes: string[] = [];
    const cm = await graph(`/${f.id}/comments?summary=1&filter=stream&limit=1`, metaToken(), 'Facebook'); calls++;
    if (cm.status !== 200) notes.push(graphErr(cm, 'Komment'));
    const ins = await graph(`/${f.id}/insights?metric=post_media_view,post_total_media_view_unique`, metaToken(), 'Facebook'); calls++;
    if (ins.status !== 200) notes.push(graphErr(ins, 'Nézés/elérés'));
    const iv = ins.status === 200 ? insightValues(ins) : {};
    await save(p.id, now, 'meta_api', {
      views: iv.post_media_view ?? null, reach: iv.post_total_media_view_unique ?? null,
      likes: num(f.reactions?.summary?.total_count), comments: cm.status === 200 ? num((cm.body?.summary as { total_count?: unknown } | undefined)?.total_count) : null,
      shares: num(f.shares?.count),   // ha a Facebook nem adja meg, null (nem 0)
    });
    await mark(p.id, now, notes.length ? notes.join(' · ') : null, { publishedAt: timeOf(f.created_time), source: 'meta_api', apiId: f.id });
    measured++;
    await pause(200);
  }
  return { ok: true, measured, failed, calls };
}

async function igUserId(): Promise<{ id: string | null; error?: string; calls: number }> {
  const c = await q1<{ value: { igUserId?: string; page?: string } }>(`SELECT value FROM app_settings WHERE key = 'content.meta'`);
  if (c?.value?.igUserId && c.value.page === metaPage()) return { id: c.value.igUserId, calls: 0 };
  const g = await graph(`/${metaPage()}?fields=instagram_business_account`, igToken(), 'Instagram');
  const id = (g.body?.instagram_business_account as { id?: string } | undefined)?.id ?? null;
  if (g.status !== 200 || !id) return { id: null, error: g.status === 200 ? 'Instagram: a Facebook-oldalhoz nincs üzleti Instagram-fiók kötve.' : graphErr(g, 'Instagram'), calls: 1 };
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('content.meta', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ igUserId: id, page: metaPage() })]);
  return { id, calls: 1 };
}

export async function syncInstagram(opts: { now?: Date } = {}): Promise<RunResult> {
  const now = opts.now ?? new Date();
  if (!platformConfigured().instagram) return { ok: true, measured: 0, failed: 0, calls: 0 };
  const posts = await duePosts('instagram', 'meta_api', now, 400, 100);
  if (!posts.length) return { ok: true, measured: 0, failed: 0, calls: 0 };
  const ig = await igUserId();
  let calls = ig.calls;
  if (!ig.id) { for (const p of posts) await mark(p.id, now, ig.error!); return { ok: false, measured: 0, failed: posts.length, calls, error: ig.error }; }
  type Media = { id: string; shortcode?: string; timestamp?: string; media_type?: string; media_product_type?: string; like_count?: unknown; comments_count?: unknown };
  const media: Media[] = [];
  let after: string | null = null;
  for (let page = 0; page < 4; page++) {
    const g = await graph(`/${ig.id}/media?fields=id,shortcode,permalink,timestamp,media_type,media_product_type,like_count,comments_count&limit=50${after ? `&after=${encodeURIComponent(after)}` : ''}`, igToken(), 'Instagram'); calls++;
    if (g.status !== 200 || !g.body) {
      const err = graphErr(g, 'Instagram');
      for (const p of posts) await mark(p.id, now, err);
      return { ok: false, measured: 0, failed: posts.length, calls, error: err };
    }
    media.push(...((Array.isArray(g.body.data) ? g.body.data : []) as Media[]));
    after = (g.body.paging as { cursors?: { after?: string }; next?: string } | undefined)?.next ? ((g.body.paging as { cursors?: { after?: string } }).cursors?.after ?? null) : null;
    if (!after || posts.every((p) => media.some((x) => x.shortcode === p.external_id))) break;
  }
  let measured = 0, failed = 0;
  for (const p of posts) {
    const md = media.find((x) => x.id === p.api_id || x.shortcode === p.external_id);
    if (!md) { await mark(p.id, now, 'Nem találom a fiók legutóbbi 200 posztja között (más fiók posztja, vagy régebbi).'); failed++; continue; }
    const ins = await graph(`/${md.id}/insights?metric=views,reach,likes,comments,shares,saved`, igToken(), 'Instagram'); calls++;
    const iv = ins.status === 200 ? insightValues(ins) : {};
    await save(p.id, now, 'meta_api', {
      views: iv.views ?? null, reach: iv.reach ?? null, shares: iv.shares ?? null, saves: iv.saved ?? null,
      // ha az insights nem elérhető (pl. album eleme), a média saját lájk/komment száma; elrejtett lájknál null
      likes: iv.likes ?? num(md.like_count), comments: iv.comments ?? num(md.comments_count),
    });
    const fmt = md.media_product_type === 'REELS' ? 'reel' : md.media_type === 'CAROUSEL_ALBUM' ? 'album' : md.media_product_type ? md.media_product_type.toLowerCase() : null;
    await mark(p.id, now, ins.status === 200 ? null : graphErr(ins, 'Nézés/elérés'), { publishedAt: timeOf(md.timestamp), source: 'meta_api', apiId: md.id, format: fmt });
    measured++;
    await pause(200);
  }
  return { ok: true, measured, failed, calls };
}

/** Admin „Kapcsolat ellenőrzése” a Meta-kulccsal: olvasó hívások, semmit nem ment (csak a talált Instagram-azonosítót). */
export async function checkMeta(): Promise<{ steps: { name: string; ok: boolean; detail: string }[] }> {
  if (!platformConfigured().facebook) return { steps: [{ name: 'Beállítás', ok: false, detail: 'Nincs META_ACCESS_TOKEN és/vagy META_PAGE_ID a szerver környezetében.' }] };
  const steps: { name: string; ok: boolean; detail: string }[] = [];
  const fb = await graph(`/${metaPage()}/published_posts?fields=id,permalink_url,created_time&limit=1`, metaToken(), 'Facebook');
  steps.push({ name: 'Facebook-oldal bejegyzései', ok: fb.status === 200, detail: fb.status === 200 ? 'olvasható' : graphErr(fb, 'Facebook') });
  const first = (fb.body?.data as { id?: string }[] | undefined)?.[0]?.id;
  if (first) {
    const ins = await graph(`/${first}/insights?metric=post_media_view`, metaToken(), 'Facebook');
    steps.push({ name: 'Facebook nézésszám (insights)', ok: ins.status === 200, detail: ins.status === 200 ? 'olvasható' : graphErr(ins, 'Facebook') });
  }
  await q(`DELETE FROM app_settings WHERE key = 'content.meta'`);   // friss Instagram-azonosító
  const ig = await igUserId();
  steps.push({ name: 'Instagram üzleti fiók', ok: !!ig.id, detail: ig.id ? 'megvan' : ig.error ?? 'nincs' });
  if (ig.id) {
    const md = await graph(`/${ig.id}/media?fields=id,shortcode&limit=1`, igToken(), 'Instagram');
    steps.push({ name: 'Instagram posztok', ok: md.status === 200, detail: md.status === 200 ? 'olvasható' : graphErr(md, 'Instagram') });
    const mid = (md.body?.data as { id?: string }[] | undefined)?.[0]?.id;
    if (mid) {
      const ins = await graph(`/${mid}/insights?metric=views,reach`, igToken(), 'Instagram');
      steps.push({ name: 'Instagram nézés/elérés (insights)', ok: ins.status === 200, detail: ins.status === 200 ? 'olvasható' : graphErr(ins, 'Instagram') });
    }
  }
  return { steps };
}

/** A worker hívja: platformonként naponta egyszer (ha be van állítva). */
export async function syncAllPlatforms(now = new Date()) {
  const out: Record<string, RunResult> = {};
  const runs: [string, () => Promise<RunResult>][] = [['discord', () => syncDiscord({ now })], ['x', () => syncX({ now })], ['facebook', () => syncFacebook({ now })], ['instagram', () => syncInstagram({ now })]];
  const noSpend = await spendStopped();                       // 20. STOP spend: az X fizetős (posztonként) – kimarad
  for (const [k, f] of runs) {
    if (k === 'x' && noSpend) continue;
    try { const r = await f(); if (r.calls || r.failed) out[k] = r; }
    catch (e) { out[k] = { ok: false, measured: 0, failed: 0, calls: 0, error: scrub((e as Error).message) }; }
  }
  return out;
}
