import type { LeadState } from './lead-choice';
import { withVimeo } from './vimeo';
import { q } from './db';
import { shownScore, type StageBrief } from './ps-subs';
import { questTrailerFor, steamTrailerFor } from './market/sources';
import type { StoreCheck } from './inbox';

/**
 * Kiemelt lehetőségek a Ma oldalon (Dani 2026-12-16): a Publisher Score (nem a régi szabályos demó-értékelés, ami minden VR-játékra ~70-et adott),
 * a legjobb 5 + „Összes játék” (a leírás 4.1 szerint a Ma oldal ne listázza az összes pitch-et; a teljes lista külön oldalon),
 * és ha van videó (Steam-trailer vagy YouTube / Vimeo link a levélből), az hang nélkül magától indul.
 */
export type FeaturedVideo = { kind: 'store'; store: 'steam' | 'quest' | 'sidequest'; hls: string | null; mp4: string | null; webm: string | null; poster: string | null; page: string }
  | { kind: 'youtube' | 'vimeo'; src: string; id: string; /** YouTube lejátszási lista: az id a lista azonosítója */ list?: true;
      /** Vimeo: a videó oldala; noEmbed = az appban nem játszható (a tulajdonos letiltotta, vagy még nem tudjuk a számos azonosítót) → borítókép + link */
      page?: string; noEmbed?: true; title?: string | null; poster?: string | null };
export type FeaturedGame = {
  threadId: string; href: string; name: string; scoreMin: number; scoreMax: number; /** a kijelzett egy szám (várható pont) */ score: number; prescreen: 'atment' | 'nem_ment_at' | 'adat_kell'; trust: number;
  image: string | null; video: FeaturedVideo | null; videos: FeaturedVideo[]; genres: string[]; vr: boolean; reviews: string | null; price: string | null;
  pros: string[]; risks: string[]; links: { label: string; url: string }[]; scoredAt: string;
  /** PC / VR címke (Dani 2026-12-25); ismeretlen platformnál „Platform nem ismert”, nem PC */
  platform: { kind: 'vr' | 'pc' | 'pcvr' | 'mobil' | 'ismeretlen'; label: string };
  /** húzással hozott, élő döntés (csak az „Összes játék” listában; a kiemelt sávból kikerül) */
  choice?: LeadState | null;
  /** az aktuális lépés pontja (Dani 2026-12-17, 4A) – a küszöb ehhez mérődik */
  stage: StageBrief | null;
  /** a fő platform (a levélben előbb linkelt bolt; ha nem dönthető el: VR-játéknál a Quest) – ennek a videója indul elsőként */
  mainStore: 'steam' | 'quest' | null;
};

export const vimeoSrc = (id: string, hash: string | null) => `https://player.vimeo.com/video/${id}?${hash ? `h=${hash}&` : ''}autoplay=1&muted=1&loop=1&playsinline=1`;
/** „/user123/nev” → „user123/nev”; a Vimeo saját oldalai (csatorna, album, súgó…) nem videók. */
function vimeoNamed(path: string): string | null {
  const m = /^\/([A-Za-z0-9_-]{2,60})\/([A-Za-z0-9_-]{2,120})\/?$/.exec(path);
  if (!m || /^(channels?|groups?|ondemand|showcase|album|albums|manage|help|blog|features|solutions|categories|api|settings|user|users|event|events|watch|search|stock|upgrade|for-hire|site_map|legal|tools|create|enterprise|customers|about|join|log_in)$/i.test(m[1])) return null;
  if (/^(videos|collections|albums|following|followers|about|likes|channels|groups|appearances)$/i.test(m[2])) return null;
  return `${m[1]}/${m[2]}`;
}

/** YouTube / Vimeo azonosító egy linkből (csak ezek a hivatalos beágyazható lejátszók). */
export function videoFromUrl(url: string): FeaturedVideo | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = u.searchParams.get('v') ?? (/^\/(shorts|embed|live)\/([^/?#]+)/.exec(u.pathname)?.[2] ?? null);
  if (id && /^[A-Za-z0-9_-]{11}$/.test(id))
    return { kind: 'youtube', id, src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&loop=1&playlist=${id}&controls=1&rel=0` };
  // lejátszási lista (Dani 2026-12-22, Arcade Heroes: a fejlesztő listát küldött, és nem látszott videó)
  const list = host === 'youtube.com' || host === 'youtube-nocookie.com' ? u.searchParams.get('list') : null;
  if (list && /^\/(playlist|embed\/videoseries)\/?$/.test(u.pathname) && /^(PL|UU|OL)[A-Za-z0-9_-]{8,60}$/.test(list))
    return { kind: 'youtube', id: list, list: true, src: `https://www.youtube-nocookie.com/embed/videoseries?list=${list}&autoplay=1&mute=1&playsinline=1&loop=1&controls=1&rel=0` };
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = /\/(?:video\/)?(\d{6,12})(?:\/([0-9a-f]{6,16}))?(?:$|\/)/.exec(u.pathname);
    const hash = m?.[2] ?? (/^[0-9a-f]{6,16}$/.exec(u.searchParams.get('h') ?? '')?.[0] || null);
    if (m) return { kind: 'vimeo', id: m[1], src: vimeoSrc(m[1], hash), page: `https://vimeo.com/${m[1]}${hash ? `/${hash}` : ''}` };
    // névvel megadott videó (vimeo.com/user123/nev, Dani 2026-12-25): a számos azonosítót a worker kéri le (src/lib/vimeo.ts), addig link
    const named = host === 'vimeo.com' ? vimeoNamed(u.pathname) : null;
    if (named) return { kind: 'vimeo', id: named, src: '', page: `https://vimeo.com/${named}`, noEmbed: true };
  }
  return null;
}

type Row = { thread_id: string; name: string; score_min: string; score_max: string; prescreen: FeaturedGame['prescreen']; trust: number; pros: string[]; risks: string[];
  created_at: string; store_check: StoreCheck | null; links: { label: string; url: string }[] | null; project_id: string | null; project_kind: string | null; platform_group: string | null; platforms: string[] | null; eval_images: { header: string | null; screenshot: string | null } | null; stage?: StageBrief | null };

const LINK = (label: string) => /^(Steam|Quest store|Build|itch\.io|Videó|Deck|Google Drive|Dropbox)$/.test(label);
const LINK_NAME: Record<string, string> = { Steam: 'Steam', 'Quest store': 'Quest', Build: 'Demó', 'itch.io': 'Demó', Videó: 'Trailer', Deck: 'Pitch deck', 'Google Drive': 'Pitch deck', Dropbox: 'Pitch deck' };

/**
 * Fő platform (Dani 2026-12-16: „először a main platformjának a videója, ha meg lehet állapítani”): amelyik bolt linkje előbb szerepel a levélben;
 * ha csak az egyik van, az; ha a levélből nem dönthető el, VR-játéknál a Quest (Dani: a VR a legnagyobb prioritás), egyébként a Steam.
 */
export function mainStoreOf(links: { label: string; url: string }[], hasSteam: boolean, hasQuest: boolean, vr: boolean): 'steam' | 'quest' | null {
  if (hasSteam !== hasQuest) return hasSteam ? 'steam' : 'quest';
  if (!hasSteam) return null;
  const first = links.find((l) => l.label === 'Steam' || l.label === 'Quest store');
  if (first) return first.label === 'Steam' ? 'steam' : 'quest';
  return vr ? 'quest' : 'steam';
}

/** A játék-adatlapon mentett bolti trailer videóként (null, ha nincs lejátszható forrása). */
export const storeTrailer = (t: import('./game-cards').GameTrailer | null | undefined): FeaturedVideo | null => (t && (t.hls || t.mp4 || t.webm)
  ? { kind: 'store', store: t.store, hls: t.hls, mp4: t.mp4, webm: t.webm, poster: t.poster, page: t.page } : null);

/** Egy videó azonosítója (ismétlés kiszűréséhez). */
export const videoKey = (v: FeaturedVideo) => (v.kind === 'store' ? `${v.store}:${v.hls ?? v.mp4 ?? v.webm}` : `${v.kind}:${v.id}`);

/**
 * Egy levelezés videói és képe a bolti adatokból és a levélben linkelt videókból: a fő platform bolti trailere, a másik bolté,
 * végül a levélben linkelt YouTube / Vimeo (legfeljebb 3, ismétlés nélkül). A Ma kiemelt sávja és a Játékok fül kártyái is ezt használják.
 */
export function threadMedia(storeCheck: StoreCheck | null, threadLinks: { label: string; url: string }[] | null) {
  const items = storeCheck?.items ?? [];
  const steam = items.find((i) => i.steam)?.steam ?? null, quest = items.find((i) => i.quest)?.quest ?? null;
  const main = mainStoreOf(threadLinks ?? [], !!steam, !!quest, !!steam?.vr || !!quest);
  const st = steam?.trailer, qt = quest?.trailer;
  const steamVideo: FeaturedVideo | null = steam && st && (st.hls || st.mp4 || st.webm)
    ? { kind: 'store', store: 'steam', hls: st.hls ?? null, mp4: st.mp4, webm: st.webm, poster: st.poster, page: steam.url } : null;
  const questVideo: FeaturedVideo | null = quest && qt?.mp4
    ? { kind: 'store', store: 'quest', hls: null, mp4: qt.mp4, webm: null, poster: qt.poster, page: quest.metaUrl } : null;
  // a levélben linkelt videók (legfeljebb 3, ismétlés nélkül) – ha az egyik nem játszható (pl. a tulajdonos letiltotta a beágyazást), jön a következő
  const linkVideos = [...new Map((threadLinks ?? []).map((l) => videoFromUrl(l.url)).filter((v): v is FeaturedVideo => !!v)
    .map((v) => [videoKey(v), v] as const)).values()].slice(0, 3);
  // felderített Quest-játék: a SideQuest-adatlap trailere (a SideQuest saját tárhelyéről, MP4) – a Meta-bolti játéknál ez a Quest-oldal trailere
  // több SideQuest-tétel is lehet (Meta-bolti + SideQuest-saját): az első, amelyiknek van trailere / képe
  const sqs = items.flatMap((i) => (i.sq ? [i.sq] : []));
  const sq = sqs.find((x) => x.trailer) ?? sqs[0] ?? null;
  const sqImage = sqs.find((x) => x.image)?.image ?? null;
  const sqVideo: FeaturedVideo | null = sq?.trailer ? { kind: 'store', store: 'sidequest', hls: null, mp4: sq.trailer.mp4, webm: null, poster: sq.trailer.poster, page: sq.url } : null;
  const videos = [...(sq ? [sqVideo] : []), ...(main === 'quest' ? [questVideo, steamVideo] : [steamVideo, questVideo]), ...linkVideos].filter((v): v is FeaturedVideo => !!v);
  const steamImg = steam?.screenshot ?? steam?.headerImage ?? null, questImg = quest?.image ?? sqImage;
  return { steam, quest, main: main ?? (sq ? 'quest' as const : null), videos, image: (main === 'quest' || (!main && sq) ? questImg ?? steamImg : steamImg ?? questImg) };
}

const items = (r: Row) => r.store_check?.items ?? [];
/** Mire készül a játék: a bolti adatból (Steam VR-kategória, Quest-bolt), ha nincs, a játék-adatlapról. „VR Supported” játék lapos képernyőn is megy → PC + VR. */
export function platformOf(steam: { vr?: boolean; vrOnly?: boolean } | null, quest: boolean, group: string | null, platforms: string[] | null): FeaturedGame['platform'] {
  const has = (re: RegExp) => (platforms ?? []).some((p) => re.test(p));
  const vr = quest || !!steam?.vr || group === 'vr' || has(/quest|vr/i);
  const flat = (steam ? !steam.vrOnly && (!steam.vr || steam.vrOnly === false) : false) || has(/^(pc|steam|windows)$/i) || group === 'pc';
  if (vr && flat) return { kind: 'pcvr', label: 'PC + VR' };
  if (vr) return { kind: 'vr', label: 'VR' };
  if (flat) return { kind: 'pc', label: 'PC' };
  if (group === 'mobil' || has(/android|ios|mobil/i)) return { kind: 'mobil', label: 'Mobil' };
  return { kind: 'ismeretlen', label: 'Platform nem ismert' };
}

function toGame(r: Row): FeaturedGame {
  const { steam, quest, main, videos, image } = threadMedia(r.store_check, r.links);
  const seen = new Set<string>();
  const links = (r.links ?? []).filter((l) => LINK(l.label)).map((l) => ({ label: LINK_NAME[l.label] ?? l.label, url: l.url }))
    .filter((l) => (seen.has(l.label) ? false : (seen.add(l.label), true)));
  return {
    threadId: r.thread_id, href: r.project_id ? `/${r.project_kind === 'futo' ? 'projektek' : 'asztalon'}/${r.project_id}` : `/levelek/${r.thread_id}`,
    name: r.name, scoreMin: Math.round(Number(r.score_min)), scoreMax: Math.round(Number(r.score_max)), score: shownScore(Number(r.score_min), Number(r.score_max)), prescreen: r.prescreen, trust: r.trust,
    image: image ?? r.eval_images?.screenshot ?? r.eval_images?.header ?? null,
    platform: platformOf(steam, !!quest || !!items(r).some((i) => i.sq?.quest), r.platform_group, r.platforms),
    video: videos[0] ?? null, videos, genres: steam?.genres?.slice(0, 3) ?? [], vr: !!steam?.vr || !!quest,
    reviews: steam?.reviews ? `${steam.reviews.pct ?? '–'}% · ${steam.reviews.total} értékelés` : null, price: steam?.price ?? null,
    pros: (r.pros ?? []).slice(0, 2), risks: (r.risks ?? []).slice(0, 2), links, scoredAt: r.created_at, mainStore: main,
    stage: r.stage && typeof r.stage.stageMin === 'number' && typeof r.stage.available === 'number' ? r.stage : null,
  };
}

/** Az aktuális lehetőségek: a Ma oldal kiemelt sávja csak az utóbbi RECENT_DAYS napban mozgott levelezésekből választ. */
export const RECENT_DAYS = 45;
const recent = (all?: boolean) => (all ? '' : `AND t.last_message_at > now() - interval '${RECENT_DAYS} days'`);

/**
 * A legutóbbi pont szálanként (nem rejtett levelezés). kiemelt = az előszűrésen elbukottak nélkül, és csak ha van gameplay-videó vagy megkapott build (Dani 2026-12-26).
 * all = a régebbi játékok is (Dani 2026-12-16: „a régi játékoknál is a Publisher Score jelenjen meg”) – az „Összes játék” oldal így mutat mindent.
 */
export async function featuredGames(opts: { limit?: number; kiemelt?: boolean; all?: boolean } = {}): Promise<FeaturedGame[]> {
  const rows = await q<Row>(`SELECT * FROM (
      SELECT DISTINCT ON (s.thread_id) s.thread_id, coalesce(nullif(s.game_name, ''), nullif(t.topic, ''), t.subject) AS name, s.score_min, s.score_max, s.prescreen, s.trust,
             s.pros, s.risks, s.created_at, s.facts->'stage' AS stage, t.store_check, t.links, t.project_id, p.kind AS project_kind, g.platform_group, g.platforms,
             (SELECT e.data->'images' FROM game_evaluations e WHERE e.thread_id = t.id) AS eval_images
        FROM publisher_scores s JOIN mail_threads t ON t.id = s.thread_id LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN games g ON g.id = t.game_id AND g.deleted_at IS NULL
       WHERE t.hidden_at IS NULL ${opts.all ? '' : `AND NOT EXISTS (SELECT 1 FROM lead_choices lc WHERE lc.thread_id = t.id AND lc.status NOT IN ('visszavonva', 'sikertelen'))`} ${recent(opts.all)} AND (p.id IS NULL OR (p.deleted_at IS NULL AND p.status = 'aktiv'))
       ORDER BY s.thread_id, s.created_at DESC) x
     ${opts.kiemelt ? `WHERE x.prescreen <> 'nem_ment_at' AND NOT (coalesce(x.stage->>'stage', '1') = '1' AND coalesce(x.stage->>'proof', '') = 'nincs')` : ''}
     ORDER BY x.prescreen = 'nem_ment_at', (x.score_min + x.score_max) DESC, x.score_min DESC, x.created_at DESC
     ${opts.limit ? `LIMIT ${Math.max(1, Math.floor(opts.limit))}` : 'LIMIT 300'}`);
  const choices = opts.all ? await (await import('./lead-choice')).leadChoicesFor(rows.map((r) => r.thread_id)) : new Map<string, LeadState>();
  return (await withVimeo(rows.map(toGame))).map((g) => ({ ...g, video: g.videos[0] ?? null, choice: choices.get(g.threadId) ?? null }));
}

/** Hány pontozott játék van összesen (az „Összes játék” kártyához) – ugyanaz a szűrés, mint a featuredGames-ben (all: a régebbiek is). */
export async function featuredCount(opts: { all?: boolean } = {}): Promise<number> {
  return (await q<{ n: number }>(`SELECT count(DISTINCT s.thread_id)::int AS n FROM publisher_scores s JOIN mail_threads t ON t.id = s.thread_id LEFT JOIN projects p ON p.id = t.project_id
     WHERE t.hidden_at IS NULL ${recent(opts.all)} AND (p.id IS NULL OR (p.deleted_at IS NULL AND p.status = 'aktiv'))`))[0]?.n ?? 0;
}

/**
 * A régebben mentett bolti adatokban még nincs trailer-mező: a pontozott (kiemelhető) játékoknál pótoljuk (a worker 5 percenként, egyszerre legfeljebb `limit`,
 * a forrásokat kímélve; a régebbi játékoknál is, mert az „Összes játék” oldal azokat is mutatja) – Steam (hivatalos appdetails) és Quest (vrdb.app játékoldal).
 * A „nincs trailer” is mentődik (null). Hetente újranézzük (`trailerAt`): a fejlesztő közben feltölthet trailert vagy cserélheti – a régi videó-cím ilyenkor
 * már nem biztos, hogy él (2026-12-17: Dani – „nem mindig indul el”). Előbb a hiányzók, utána a legrégebben nézettek. Csak a trailer-mező változik.
 */
/** nincs még trailer-mező, vagy 7 napnál régebben néztük (a régi mentéseknél nincs időpont → egyszer újranézzük) */
const STALE = (store: 'steam' | 'quest') => `(NOT (i.item->'${store}' ? 'trailer')
  OR coalesce(i.item->'${store}'->>'trailerAt', '') < to_char((now() - interval '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'))`;

export async function fillMissingTrailers(limit = 4): Promise<number> {
  const rows = await q<{ id: string; idx: number; store: 'steam' | 'quest'; app_id: number | null; vrdb_url: string | null }>(`SELECT t.id, (i.ord - 1)::int AS idx,
         CASE WHEN jsonb_typeof(i.item->'steam') = 'object' THEN 'steam' ELSE 'quest' END AS store,
         CASE WHEN (i.item->'steam'->>'appId') ~ '^[0-9]+$' THEN (i.item->'steam'->>'appId')::int END AS app_id, i.item->'quest'->>'vrdbUrl' AS vrdb_url
       FROM mail_threads t CROSS JOIN LATERAL jsonb_array_elements(t.store_check->'items') WITH ORDINALITY AS i(item, ord)
      WHERE t.hidden_at IS NULL AND EXISTS (SELECT 1 FROM publisher_scores s WHERE s.thread_id = t.id)
        AND ((jsonb_typeof(i.item->'steam') = 'object' AND (i.item->'steam'->>'appId') ~ '^[0-9]+$' AND ${STALE('steam')})
          OR (jsonb_typeof(i.item->'quest') = 'object' AND i.item->'quest' ? 'vrdbUrl' AND ${STALE('quest')}))
      ORDER BY (i.item->(CASE WHEN jsonb_typeof(i.item->'steam') = 'object' THEN 'steam' ELSE 'quest' END)) ? 'trailer',
        coalesce(i.item->(CASE WHEN jsonb_typeof(i.item->'steam') = 'object' THEN 'steam' ELSE 'quest' END)->>'trailerAt', ''), t.last_message_at DESC LIMIT $1`, [Math.max(1, Math.floor(limit))]);
  let n = 0;
  for (const r of rows) {
    const got = r.store === 'steam' ? await steamTrailerFor(r.app_id!) : await questTrailerFor(r.vrdb_url ?? '');
    if (!got) continue;                                       // a forrás nem válaszolt – legközelebb újra
    await q(`UPDATE mail_threads SET store_check = jsonb_set(jsonb_set(store_check, ARRAY['items', $2::text, $3::text, 'trailer'], $4::jsonb),
                ARRAY['items', $2::text, $3::text, 'trailerAt'], to_jsonb($5::text))
              WHERE id = $1 AND jsonb_typeof(store_check->'items'->$2::int->$3::text) = 'object'`, [r.id, String(r.idx), r.store, JSON.stringify(got.trailer), new Date().toISOString()]);
    n++;
  }
  return n;
}
