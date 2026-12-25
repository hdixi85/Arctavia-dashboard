import { q } from './db';
import { type FeaturedVideo, videoFromUrl, videoKey, vimeoSrc } from './featured';

/**
 * A levélben kapott Vimeo-linkek (Dani 2026-12-25, Body Mind Games: „nem vetted ki a videót”).
 *  - A névvel megadott link (vimeo.com/user123/nev) a videó nyilvános oldalára irányít; onnan jön a számos azonosító, a cím és a borítókép.
 *  - Ha a feltöltő letiltotta a beágyazást, azt tiszteletben tartjuk: az appban borítókép + link jelenik meg.
 * Csak a vimeo.com-ot és a player.vimeo.com-ot kéri, nyíltan megnevezi magát; elutasításnál (403 / 429) legközelebb próbálja újra, megkerülés nincs.
 */
const UA = 'ArctaviaDesk/1.0 (belso piacelemzo)';
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: Fetch | null = null;
export function setVimeoFetchForTests(f: Fetch | null) { fetchImpl = f; }

const get = (url: string) => (fetchImpl ?? fetch)(url, { headers: { 'user-agent': UA, accept: 'text/html', referer: process.env.APP_URL ?? 'https://arctavia-desk.onrender.com/' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const meta = (html: string, name: string) => { const m = new RegExp(`<meta[^>]+(?:property|name)="${name}"[^>]+content="([^"]*)"`, 'i').exec(html); return m ? decode(m[1]) : null; };

type Info = { id: string | null; hash: string | null; title: string | null; poster: string | null; embeddable: boolean | null };

async function look(page: string): Promise<Info | null> {
  let r = await get(page);
  if (r.status >= 300 && r.status < 400) {
    // csak a Vimeo saját, számos videóoldalára megyünk tovább
    const to = /^(?:https:\/\/vimeo\.com)?\/(\d{6,12}(?:\/[0-9a-f]{6,16})?)(?:$|[?#])/.exec(r.headers.get('location') ?? '')?.[1];
    if (!to) return { id: null, hash: null, title: null, poster: null, embeddable: null };
    r = await get(`https://vimeo.com/${to}`);
  }
  if (r.status === 404 || r.status === 410) return { id: null, hash: null, title: null, poster: null, embeddable: null };
  if (r.status !== 200) return null;                          // elutasítás / átmeneti hiba – legközelebb újra
  const html = (await r.text()).slice(0, 3_000_000);
  const pl = /^https:\/\/player\.vimeo\.com\/video\/(\d{6,12})(?:\?h=([0-9a-f]{6,16}))?/.exec(meta(html, 'twitter:player') ?? '');
  const id = pl?.[1] ?? /^https:\/\/vimeo\.com\/(\d{6,12})/.exec(meta(html, 'og:url') ?? '')?.[1] ?? null;
  const img = meta(html, 'og:image');
  const poster = img && /^https:\/\/i\.vimeocdn\.com\/[^\s"<>]+$/.test(img) ? img : null;
  if (!id) return { id: null, hash: null, title: null, poster, embeddable: null };
  const hash = pl?.[2] ?? null;
  const p = await get(`https://player.vimeo.com/video/${id}${hash ? `?h=${hash}` : ''}`);
  return { id, hash, title: meta(html, 'og:title')?.slice(0, 200) || null, poster, embeddable: p.status === 200 ? true : p.status === 403 || p.status === 401 ? false : null };
}

/** A még nem nézett (vagy 7 napnál régebben nézett) Vimeo-linkek adatai; a worker 5 percenként hívja. Egy oldal hibája nem állítja meg a többit. */
export async function checkVimeoLinks(limit = 4): Promise<number> {
  const rows = await q<{ url: string }>(`SELECT DISTINCT url FROM (
      SELECT e->>'url' AS url FROM mail_threads t, jsonb_array_elements(CASE WHEN jsonb_typeof(t.links) = 'array' THEN t.links ELSE '[]'::jsonb END) e WHERE t.hidden_at IS NULL
      UNION ALL SELECT url FROM game_links WHERE kind = 'trailer') x WHERE url ~* '^https?://(www\\.|player\\.)?vimeo\\.com/'`);
  const pages = [...new Set(rows.flatMap((r) => { const v = videoFromUrl(r.url); return v?.kind === 'vimeo' && v.page ? [v.page] : []; }))];
  if (!pages.length) return 0;
  const seen = new Set((await q<{ url: string }>(`SELECT url FROM vimeo_videos WHERE url = ANY($1) AND checked_at > now() - CASE WHEN embeddable IS NULL THEN interval '6 hours' ELSE interval '7 days' END`, [pages])).map((r) => r.url));
  let n = 0;
  for (const page of pages.filter((p) => !seen.has(p)).slice(0, limit)) {
    const i = await look(page).catch(() => null);
    // átmeneti hibánál a korábbi adat marad, csak az időpont frissül (6 óra múlva újra, ha még semmit nem tudunk)
    await q(`INSERT INTO vimeo_videos (url, video_id, hash, title, poster, embeddable) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (url) DO UPDATE SET checked_at = now()${i ? ', video_id = EXCLUDED.video_id, hash = EXCLUDED.hash, title = EXCLUDED.title, poster = EXCLUDED.poster, embeddable = EXCLUDED.embeddable' : ''}`,
    [page, i?.id ?? null, i?.hash ?? null, i?.title ?? null, i?.poster ?? null, i?.embeddable ?? null]);
    if (i?.id) n++;
  }
  return n;
}

/** A listák Vimeo-videói a mentett adatokkal (lejátszó vagy borítókép + link), ismétlés nélkül. Egy lekérdezés az összes listához. */
export async function withVimeo<T extends { videos: FeaturedVideo[] }>(items: T[]): Promise<T[]> {
  const pages = [...new Set(items.flatMap((i) => i.videos.flatMap((v) => (v.kind === 'vimeo' && v.page ? [v.page] : []))))];
  if (!pages.length) return items;
  const by = new Map((await q<{ url: string; video_id: string | null; hash: string | null; title: string | null; poster: string | null; embeddable: boolean | null }>(
    `SELECT url, video_id, hash, title, poster, embeddable FROM vimeo_videos WHERE url = ANY($1)`, [pages])).map((r) => [r.url, r]));
  return items.map((i) => ({ ...i, videos: [...new Map(i.videos.map((v): FeaturedVideo => {
    const r = v.kind === 'vimeo' && v.page ? by.get(v.page) : undefined;
    if (!r || v.kind !== 'vimeo') return v;
    const { noEmbed, ...rest } = v;
    const id = r.video_id ?? v.id;
    // névvel megadott linknél csak igazolt engedéllyel játsszuk le; a számosnál a „nem tudjuk” a régi viselkedés (lejátszó)
    const play = r.embeddable === true || (r.embeddable === null && !noEmbed);
    return { ...rest, id, src: play && r.video_id ? vimeoSrc(id, r.hash) : v.src, title: r.title, poster: r.poster, ...(play ? {} : { noEmbed: true as const }) };
  }).map((v) => [videoKey(v), v] as const)).values()] }));
}
