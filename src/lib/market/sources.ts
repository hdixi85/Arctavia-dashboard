/**
 * Közvetlen adatlekérés a piacelemzéshez – a számokat NEM az AI adja, hanem ezek a források:
 *  - Steam store-API (appdetails, storesearch) és értékelés-API (IUserReviewsService/GetAppReviews, minden nyelv, minden vásárlástípus) – megbízhatóság: magas
 *  - SteamCharts (havi átlagos és csúcs játékosszám, csak Steamen játszók) – magas, de csak PC/Steam
 *  - vrdb.app (a Meta Quest store másolata: csillag, értékelésszám, megjelenés) – közepes, másodlagos forrás
 *    Engedély: a vrdb.app szóban engedélyezte az oldalai olvasását (Dani, 2026-12-29). A robots.txt-ben tiltott részeit (/api/ stb.) nem kérjük le.
 * Ha valamit nem sikerül egyértelműen azonosítani vagy kiolvasni: null, és a felület „Adat hiányzik”-ot mutat.
 */

import { steamEarlyAccess } from '../release-watch-util';
import { parseVrdbStudio, studioKey, type StudioGame } from '../studio-size-util';

type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
export function setMarketFetchForTests(f: Fetch | null) { fetchImpl = f; }
let gapMs = 400;
export function setMarketGapForTests(ms: number) { gapMs = ms; }

const UA = 'ArctaviaDesk/1.0 (belso piacelemzo)';
let last = 0;
async function get(url: string, accept = 'application/json', minGap = 0): Promise<{ ok: boolean; status: number; text: string }> {
  const wait = last + (gapMs ? Math.max(gapMs, minGap) : 0) - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15_000);
  try {
    const r = await (fetchImpl ?? fetch)(url, { headers: { 'user-agent': UA, accept }, signal: ac.signal });
    return { ok: r.ok, status: r.status, text: await r.text() };
  } catch {
    return { ok: false, status: 0, text: '' };
  } finally { clearTimeout(t); }
}
export async function getJson<T>(url: string): Promise<T | null> {
  const r = await get(url);
  if (!r.ok) return null;
  try { return JSON.parse(r.text) as T; } catch { return null; }
}
/** Mint a getJson, de a HTTP-állapotot is visszaadja (elutasításnál – 401 / 403 / 429 – a hívó leállhat). status 0 = hálózati hiba. */
export async function getJsonStatus<T>(url: string): Promise<{ status: number; json: T | null }> {
  const r = await get(url);
  if (!r.ok) return { status: r.status, json: null };
  try { return { status: r.status, json: JSON.parse(r.text) as T }; } catch { return { status: r.status, json: null }; }
}

/** Az EKB napi referencia-árfolyamai (1 EUR = ?), kulcs nélküli hivatalos forrás. null = most nem elérhető. */
export async function ecbRates(): Promise<{ rates: Record<string, number>; date: string | null } | null> {
  const r = await get('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', 'application/xml');
  if (!r.ok) return null;
  const rates: Record<string, number> = { EUR: 1 };
  for (const m of r.text.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) if (Number(m[2]) > 0) rates[m[1]] = Number(m[2]);
  return rates.USD ? { rates, date: /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(r.text)?.[1] ?? null } : null;
}

/** Címek összevetéséhez: kisbetű, védjegyjelek és írásjelek nélkül. */
export function normTitle(s: string): string {
  return s.replace(/[™®©]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}
/**
 * Ugyanaz a játék-e: pontos egyezés normalizálva, vagy csak kiadás-jelölésben térnek el (pl. „Game” ↔ „Game: Definitive Edition”).
 * Szándékosan szigorú: a „Superhot” ↔ „Superhot VR” vagy „Game” ↔ „Game 2” NEM egyezik – rossz szám rosszabb, mint a hiányzó.
 */
const EDITION = /^(the )?(definitive|deluxe|complete|goty|game of the year|ultimate|gold|standard|enhanced|special|anniversary|director s cut|remastered)( edition)?$/;
export function sameTitle(a: string, b: string): boolean {
  const x = normTitle(a), y = normTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return l.startsWith(s + ' ') && EDITION.test(l.slice(s.length + 1));
}
export function slugify(s: string): string { return normTitle(s).replace(/ /g, '-'); }

export function steamAppIdFromUrl(u: string | null | undefined): number | null {
  const m = /^https?:\/\/store\.steampowered\.com\/app\/(\d+)/i.exec(u ?? '');
  return m ? Number(m[1]) : null;
}
export function metaIdFromUrl(u: string | null | undefined): string | null {
  const m = /^https?:\/\/(?:www\.)?(?:meta\.com|oculus\.com)\/(?:[a-z-]+\/)*experiences\/(?:[a-z0-9-]+\/)?(\d{6,})/i.exec(u ?? '');
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------------------------
// Steam
// ---------------------------------------------------------------------------------------------
export type SteamData = {
  appId: number; name: string; url: string; fetchedAt: string;
  price: string | null; free: boolean; releaseDate: string | null; comingSoon: boolean; genres: string[]; vr: boolean;
  /** a Steam „VR Only” kategóriája (csak VR-ban játszható); a „VR Supported” játék lapos képernyőn is megy */
  vrOnly?: boolean;
  headerImage?: string | null; screenshot?: string | null; shortDescription?: string | null; developers?: string[];
  /** a bolti oldal kiadó mezője (2026-12-20: kiadó-ellenőrzés) */
  publishers?: string[];
  /** Steam „Early Access” jelölés (a műfajok között, azonosító 70) */
  earlyAccess?: boolean;
  reviews: { total: number; positive: number; negative: number; pct: number | null; desc: string | null; scope: string } | null;
  /** Lista- és aktuális ár külön (a bolt pénznemében, cc=us → USD). Ingyenes vagy ismeretlen ár: null. */
  priceDetail?: { currency: string; list: number; final: number; discountPct: number } | null;
  /** Pontos megjelenési nap (ÉÉÉÉ-HH-NN), ha a bolt napra pontosan megadja és már megjelent; különben null. */
  releaseOn?: string | null;
  /** az első bolti trailer (a Steam CDN-jéről; csak https) – a Ma oldal kiemelt kártyáján hang nélkül indul.
   *  A Steam 2025 óta HLS / DASH formában adja (ellenőrizve 2026-12-16: appdetails → movies[].hls_h264); a régi mp4 / webm csak tartalék. */
  trailer?: { hls: string | null; mp4: string | null; webm: string | null; poster: string | null } | null;
};

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** A Steam megjelenési dátuma („May 21, 2019” vagy „21 May, 2019”) → ÉÉÉÉ-HH-NN. Negyedév, „Coming soon” stb. → null (nem találgatunk napot). */
export function parseSteamDate(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  let m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})$/.exec(t);
  let mon: number | undefined, day: number, year: number;
  if (m) { mon = MONTHS[m[1].toLowerCase()]; day = Number(m[2]); year = Number(m[3]); }
  else {
    m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]*\.?,? (\d{4})$/.exec(t);
    if (!m) return null;
    mon = MONTHS[m[2].toLowerCase()]; day = Number(m[1]); year = Number(m[3]);
  }
  if (!mon) return null;
  const d = new Date(Date.UTC(year, mon - 1, day));
  if (d.getUTCMonth() !== mon - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

type AppDetails = Record<string, { success: boolean; data?: {
  name: string; is_free?: boolean; price_overview?: { final_formatted?: string; initial_formatted?: string; discount_percent?: number; currency?: string; initial?: number; final?: number };
  release_date?: { date?: string; coming_soon?: boolean }; genres?: { id?: string | number; description: string }[]; categories?: { description: string }[];
  header_image?: string; screenshots?: { path_full?: string; path_thumbnail?: string }[]; short_description?: string; developers?: string[]; publishers?: string[];
  movies?: SteamMovie[];
} }>;
type SteamMovie = { thumbnail?: string; hls_h264?: string; mp4?: Record<string, string>; webm?: Record<string, string>; highlight?: boolean };

export async function steamFindAppId(title: string): Promise<number | null> {
  const j = await getJson<{ items?: { id: number; name: string; type?: string }[] }>(
    `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=us&l=en`);
  const hit = (j?.items ?? []).find((i) => normTitle(i.name) === normTitle(title));
  return hit ? hit.id : null;
}

/** Steam-találatok cím alapján (a bolt nyilvános keresője) – választáshoz, nem automatikus egyezéshez. */
export async function steamSearch(term: string, limit = 6): Promise<{ appId: number; name: string; url: string }[]> {
  const j = await getJson<{ items?: { id: number; name: string; type?: string }[] }>(
    `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&cc=us&l=en`);
  return (j?.items ?? []).filter((i) => Number.isInteger(i.id) && i.name).slice(0, limit)
    .map((i) => ({ appId: i.id, name: i.name.slice(0, 120), url: `https://store.steampowered.com/app/${i.id}/` }));
}

/**
 * Steam értékelés-API. A régi `store.steampowered.com/appreviews/<appid>` címet a Steam kivezette (302 a főoldalra, üres törzs) – az utódja az
 * IUserReviewsService/GetAppReviews (partner.steamgames.com/doc/webapi/IUserReviewsService), kulcs nélkül, `input_json` paraméterrel.
 * Ismeretlen azonosítónál a válasz üres (nincs query_summary) → null; 0 értékelésnél total_reviews = 0. Összesítés csak az első oldalon és minden értékelésnél jön.
 */
const REVIEW_FILTER = { all: 0, recent: 1 } as const, REVIEW_TYPE = { all: 0, positive: 1, negative: 2 } as const;
type AppReviews = {
  cursor?: string; query_summary?: { total_reviews?: number; total_positive?: number; total_negative?: number; review_score_desc?: string };
  reviews?: { recommendationid?: string; language?: string; review?: string; timestamp_created?: number; voted_up?: boolean; votes_up?: number; received_for_free?: boolean;
    written_during_early_access?: boolean; author?: { playtime_at_review?: number } }[];
};
export function steamReviewsUrl(appId: number, o: { filter?: keyof typeof REVIEW_FILTER; reviewType?: keyof typeof REVIEW_TYPE; num?: number; cursor?: string } = {}): string {
  const input = { appid: appId, languages: ['all'], purchase_type: 1, filter: REVIEW_FILTER[o.filter ?? 'all'], review_type: REVIEW_TYPE[o.reviewType ?? 'all'],
    num_per_page: Math.min(100, Math.max(1, o.num ?? 1)), ...(o.cursor ? { cursor: o.cursor } : {}) };
  return `https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
}
async function appReviews(url: string): Promise<AppReviews | null> {
  const r = (await getJson<{ response?: AppReviews }>(url))?.response;
  return r && (r.query_summary || r.reviews) ? r : null;
}

export type SteamReview = { id: string; lang: string; votedUp: boolean; createdAt: string; playtimeMin: number | null; free: boolean | null; earlyAccess: boolean | null; votesUp: number | null; text: string };
/**
 * Szöveges értékelések a Steam nyilvános értékelés-API-jából (egy oldal, legfeljebb 100).
 * A szerző azonosítóját (steamid) szándékosan NEM adjuk vissza – nem tároljuk az azonosítható játékosadatot.
 */
export async function steamReviewPage(appId: number, o: { filter: 'recent' | 'all'; reviewType: 'all' | 'positive' | 'negative'; num: number }): Promise<SteamReview[] | null> {
  const r = await appReviews(steamReviewsUrl(appId, { filter: o.filter, reviewType: o.reviewType, num: o.num, cursor: '*' }));
  if (!r) return null;
  return (r.reviews ?? []).filter((x) => x.recommendationid && typeof x.review === 'string' && x.review.trim() && typeof x.timestamp_created === 'number')
    .map((x) => ({
      id: String(x.recommendationid), lang: (x.language ?? '').slice(0, 30), votedUp: !!x.voted_up, createdAt: new Date(x.timestamp_created! * 1000).toISOString(),
      playtimeMin: typeof x.author?.playtime_at_review === 'number' ? x.author.playtime_at_review : null, free: typeof x.received_for_free === 'boolean' ? x.received_for_free : null,
      earlyAccess: typeof x.written_during_early_access === 'boolean' ? x.written_during_early_access : null, votesUp: typeof x.votes_up === 'number' ? x.votes_up : null,
      text: x.review!.trim().slice(0, 2000),
    }));
}

/**
 * A Steam értékelés-listájának egy oldala (legújabb elöl, `filter=recent`, lapozás cursorral) – csak a létrehozás ideje és az ítélet,
 * szöveg és szerző nélkül. A megjelenés utáni visszaszámoláshoz (saját játékok). null = a Steam nem válaszolt / hibás válasz.
 */
export async function steamReviewTimesPage(appId: number, cursor: string): Promise<{ items: { createdSec: number; up: boolean }[]; cursor: string | null; total: number | null } | null> {
  const r = await appReviews(steamReviewsUrl(appId, { filter: 'recent', num: 100, cursor }));
  if (!r) return null;
  return {
    items: (r.reviews ?? []).filter((x) => typeof x.timestamp_created === 'number').map((x) => ({ createdSec: x.timestamp_created!, up: !!x.voted_up })),
    cursor: typeof r.cursor === 'string' && r.cursor ? r.cursor : null,
    total: typeof r.query_summary?.total_reviews === 'number' ? r.query_summary.total_reviews : null,
  };
}

/** Csak a Steam saját CDN-jéről (steamstatic.com), https-ről, a kisebb (480p) változat – mobilon a nagy felbontás felesleges adatforgalom. */
export function steamTrailer(movies: SteamMovie[] | undefined): NonNullable<SteamData['trailer']> | null {
  const ok = (u: string | undefined) => (u && /^https:\/\/[a-z0-9.-]+\.steamstatic\.com\//i.test(u) ? u : null);
  const list = [...(movies ?? [])].sort((a, b) => Number(!!b.highlight) - Number(!!a.highlight));   // a bolt kiemelt trailere elöl
  for (const m of list) {
    const hls = ok(m.hls_h264), mp4 = ok(m.mp4?.['480'] ?? m.mp4?.max), webm = ok(m.webm?.['480'] ?? m.webm?.max);
    if (hls || mp4 || webm) return { hls, mp4, webm, poster: ok(m.thumbnail) };
  }
  return null;
}

/** Csak a trailer lekérése (a régebben mentett bolti adatokhoz, amelyekben még nem volt trailer-mező). null = a Steam nem válaszolt. */
export async function steamTrailerFor(appId: number): Promise<{ trailer: NonNullable<SteamData['trailer']> | null } | null> {
  const d = await getJson<AppDetails>(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=movies`);
  const e = d?.[String(appId)];
  if (!e) return null;
  return { trailer: e.success ? steamTrailer(e.data?.movies) : null };
}

/** Csak a megjelenési nap (könnyű lekérés: appdetails filters=release_date) – a kiadó-ellenőrzéshez. null = nem sikerült; status: elutasításnál a hívó leállhat. */
export async function steamReleaseOn(appId: number): Promise<{ status: number; releaseOn: string | null; comingSoon: boolean } | null> {
  const r = await getJsonStatus<Record<string, { success?: boolean; data?: { release_date?: { date?: string; coming_soon?: boolean } } }>>(
    `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=en&filters=release_date`);
  const e = r.json?.[String(appId)];
  if (!e?.success || !e.data) return r.status === 401 || r.status === 403 || r.status === 429 ? { status: r.status, releaseOn: null, comingSoon: false } : null;
  const cs = !!e.data.release_date?.coming_soon;
  return { status: r.status, releaseOn: cs ? null : parseSteamDate(e.data.release_date?.date), comingSoon: cs };
}

export async function steamData(appId: number, expectTitle: string | null): Promise<{ data: SteamData | null; note?: string }> {
  const d = await getJson<AppDetails>(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=en`);
  const e = d?.[String(appId)];
  if (!e?.success || !e.data) return { data: null, note: 'A Steam nem adott adatot ehhez az azonosítóhoz.' };
  if (expectTitle !== null && !sameTitle(e.data.name, expectTitle)) return { data: null, note: `A Steam-oldal címe („${e.data.name}”) nem egyezik, ezért kihagytam.` };
  const p = e.data.price_overview;
  const price = e.data.is_free ? 'Ingyenes' : p?.final_formatted ? (p.discount_percent ? `${p.final_formatted} (akcióban, alapár ${p.initial_formatted ?? '?'})` : p.final_formatted) : null;
  const qs = (await appReviews(steamReviewsUrl(appId)))?.query_summary;
  const total = qs?.total_reviews ?? null;
  return {
    data: {
      appId, name: e.data.name, url: `https://store.steampowered.com/app/${appId}/`, fetchedAt: new Date().toISOString(),
      price, free: !!e.data.is_free, releaseDate: e.data.release_date?.date || null, comingSoon: !!e.data.release_date?.coming_soon,
      genres: (e.data.genres ?? []).map((g) => g.description).slice(0, 6),
      vr: (e.data.categories ?? []).some((c) => /\bVR\b/i.test(c.description)),
      vrOnly: (e.data.categories ?? []).some((c) => /^VR Only$/i.test((c.description ?? '').trim())),
      // képek a Steam saját CDN-jéről (a bolt adja vissza); csak https
      headerImage: /^https:\/\//.test(e.data.header_image ?? '') ? e.data.header_image! : null,
      // a kisebb (600×338) változat – mobilon a teljes 1920×1080-as kép felesleges adatforgalom
      screenshot: [e.data.screenshots?.[0]?.path_thumbnail, e.data.screenshots?.[0]?.path_full].find((x) => /^https:\/\//.test(x ?? '')) ?? null,
      shortDescription: (e.data.short_description ?? '').replace(/<[^>]+>/g, '').slice(0, 400) || null,
      developers: (e.data.developers ?? []).slice(0, 3),
      publishers: (e.data.publishers ?? []).map((x) => String(x).trim()).filter(Boolean).slice(0, 3),
      earlyAccess: steamEarlyAccess(e.data.genres),
      trailer: steamTrailer(e.data.movies),
      priceDetail: !e.data.is_free && p && typeof p.initial === 'number' && typeof p.final === 'number' && p.currency
        ? { currency: p.currency, list: p.initial / 100, final: p.final / 100, discountPct: p.discount_percent ?? 0 } : null,
      releaseOn: e.data.release_date?.coming_soon ? null : parseSteamDate(e.data.release_date?.date),
      reviews: total === null ? null : {
        total, positive: qs?.total_positive ?? 0, negative: qs?.total_negative ?? Math.max(0, total - (qs?.total_positive ?? 0)), pct: total > 0 ? Math.round(((qs?.total_positive ?? 0) / total) * 1000) / 10 : null,
        desc: qs?.review_score_desc ?? null, scope: 'összes nyelv, összes vásárlástípus (Steam értékelés-API)',
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// SteamCharts – HTML-táblázat (a <tr> soroknak lehet class-a, ezért <tr[^>]*>)
// ---------------------------------------------------------------------------------------------
export type ChartsData = { url: string; fetchedAt: string; last30: { avg: number | null; peak: number | null } | null; allTimePeak: { players: number; month: string } | null };

const cellText = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const num = (s: string | undefined) => { if (!s) return null; const v = Number(s.replace(/[,\s]/g, '')); return Number.isFinite(v) && /\d/.test(s) ? v : null; };

export function parseSteamCharts(html: string): Omit<ChartsData, 'url' | 'fetchedAt'> {
  const rows: string[][] = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => cellText(c[1]));
    if (cells.length >= 3) rows.push(cells);
  }
  let last30: ChartsData['last30'] = null;
  let best: ChartsData['allTimePeak'] = null;
  for (const c of rows) {
    const label = c[0];
    const avg = num(c[1]);
    const peak = num(c[c.length - 1]);
    if (/last 30 days/i.test(label)) { last30 = { avg, peak }; continue; }
    if (!/^[A-Z][a-z]+ \d{4}$/.test(label)) continue;               // csak naptári hónap sorok
    if (peak !== null && (!best || peak > best.players)) best = { players: peak, month: label };
  }
  return { last30, allTimePeak: best };
}

export async function steamCharts(appId: number): Promise<ChartsData | null> {
  const url = `https://steamcharts.com/app/${appId}`;
  const r = await get(url, 'text/html');
  if (!r.ok) return null;
  const p = parseSteamCharts(r.text);
  if (!p.last30 && !p.allTimePeak) return null;
  return { url, fetchedAt: new Date().toISOString(), ...p };
}

// ---------------------------------------------------------------------------------------------
// Meta Quest – vrdb.app (másodlagos forrás). A vrdb játékoldal azonosítója a Meta store-azonosító.
// ---------------------------------------------------------------------------------------------
export type QuestData = {
  metaId: string; vrdbUrl: string; metaUrl: string; fetchedAt: string; image?: string | null;
  rating: number | null; ratingCount: number | null; releaseDate: string | null; price: string | null;
  /** a Quest-oldal első trailere a vrdb.app tárhelyéről (MP4; a Meta store trailerének másolata) – a Ma oldal kiemelt kártyáján hang nélkül indul */
  trailer?: { mp4: string; poster: string | null } | null;
  /** a bolti leírás eleje (a vrdb.app listájából felvett és a kézzel, Meta-linkkel felvett játéknál) */
  description?: string | null;
};

/** A vrdb.app játékoldal első videója (<video poster><source src=…mp4>) – csak https, csak a vrdb saját tárhelyéről. */
export function vrdbTrailer(html: string): { mp4: string; poster: string | null } | null {
  const v = /<video\b([^>]*)>([\s\S]*?)<\/video>/i.exec(html);
  if (!v) return null;
  const src = /<source[^>]+src="(https:\/\/[a-z0-9.-]*vrdb\.app\/videos\/[A-Za-z0-9-]+\.mp4)"/i.exec(v[2])?.[1];
  if (!src) return null;
  const poster = /poster="(https:\/\/[a-z0-9.-]*vrdb\.app\/[^"]+)"/i.exec(v[1])?.[1] ?? null;
  return { mp4: src, poster };
}

export function findVrdbGame(html: string, title: string, metaId: string | null): { path: string; id: string } | null {
  const want = slugify(title);
  for (const m of html.matchAll(/href="(?:https:\/\/vrdb\.app)?(\/game\/([a-z0-9-]+)\/(\d{6,}))"/gi)) {
    if (metaId ? m[3] === metaId : m[2].toLowerCase() === want) return { path: m[1], id: m[3] };
  }
  return null;
}

export function parseVrdbGame(html: string): Pick<QuestData, 'rating' | 'ratingCount' | 'releaseDate' | 'price' | 'image' | 'trailer'> {
  const text = cellText(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' '));
  const rating = /\b([1-5](?:\.\d)?)\s*★/.exec(text);
  const counts = [...text.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s+ratings\b/gi)].map((m) => Number(m[1].replace(/,/g, '')));
  const rel = /Release Date\s*:?\s*([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(text);
  return {
    rating: rating ? Number(rating[1]) : null,
    ratingCount: counts.length ? Math.max(...counts) : null,
    releaseDate: rel ? rel[1] : null,
    price: null,     // a vrdb oldalán több ár szerepel (akció, legalacsonyabb ár) – nem olvassuk ki találgatva
    image: (/<meta[^>]+property="og:image"[^>]+content="(https:\/\/[^"]+)"/i.exec(html) ?? /<meta[^>]+content="(https:\/\/[^"]+)"[^>]+property="og:image"/i.exec(html))?.[1] ?? null,
    trailer: vrdbTrailer(html),
  };
}

/** Csak a Quest-trailer (a régebben mentett adatokhoz). null = a vrdb.app nem válaszolt. */
export async function questTrailerFor(vrdbUrl: string): Promise<{ trailer: { mp4: string; poster: string | null } | null } | null> {
  if (!/^https:\/\/vrdb\.app\/game\/[a-z0-9-]+\/\d{6,}$/i.test(vrdbUrl)) return { trailer: null };
  const p = await get(vrdbUrl, 'text/html');
  return p.ok ? { trailer: vrdbTrailer(p.text) } : null;
}

/** A vrdb játékoldala a Meta-azonosítóból (a vrdb a név helyén bármit elfogad, és a helyes oldalra irányít) – a játék nevét nem kell tudni. null = nincs meg / nem az. */
async function vrdbById(metaId: string, minGap = 0): Promise<{ path: string; text: string } | null> {
  if (!/^\d{6,20}$/.test(metaId)) return null;
  const p = await get(`https://vrdb.app/game/x/${metaId}`, 'text/html', minGap);
  if (!p.ok) return null;
  const path = new RegExp(`https://vrdb\\.app(/game/[a-z0-9-]+/${metaId})"`, 'i').exec(p.text)?.[1];
  return path ? { path, text: p.text } : null;
}

/**
 * Egy stúdió Meta Quest-játékai a vrdb.app stúdióoldaláról. Előbb a játék azonosítója szerint (ha annak a kiadója maga a stúdió), különben a stúdiókeresőből – csak pontosan egyező névvel.
 * page = null és status 200: nincs ilyen stúdió; más status: a forrás nem válaszolt.
 */
export async function vrdbStudioPage(name: string, metaId: string | null): Promise<{ status: number; page: { url: string; title: string; games: StudioGame[] } | null }> {
  const key = studioKey(name);
  if (!key) return { status: 200, page: null };
  const find = (html: string) => [...html.matchAll(/href="(?:https:\/\/vrdb\.app)?(\/publisher\/([a-z0-9-]+)\/\d+)"/gi)].find((m) => studioKey(m[2]) === key)?.[1] ?? null;
  const g = metaId ? await vrdbById(metaId) : null;
  let path = g ? find(g.text) : null;
  if (!path) {
    const s = await get(`https://vrdb.app/studios?q=${encodeURIComponent(name)}`, 'text/html');
    if (!s.ok) return { status: s.status, page: null };
    path = find(s.text);
  }
  if (!path) return { status: 200, page: null };
  const url = `https://vrdb.app${path}`, p = await get(url, 'text/html');
  if (!p.ok) return { status: p.status, page: null };
  const d = parseVrdbStudio(p.text);
  return { status: 200, page: studioKey(d.title) === key ? { url, ...d } : null };
}

/** store: a játékoldal neve, készítője, műfaja, leírása – csak ha a linkben lévő azonosító szerint találtuk meg az oldalt. */
export async function questData(title: string, metaId: string | null): Promise<{ data: QuestData | null; note?: string; store?: QuestStorePage | null }> {
  // Dani 2026-12-25 (Minta Stúdió): ha a linkben ott az azonosító, az a mérvadó – a levél témája sokszor nem a játék neve, és a névkeresés ilyenkor nem találta meg
  const direct = metaId ? await vrdbById(metaId) : null;
  if (direct && metaId) {
    const v = parseVrdbGame(direct.text);
    // értékelés nélküli (friss) játéknál is kell a kép és a trailer; az azonosító egyezik, ezért ez biztosan a linkelt játék
    const store = parseVrdbStore(direct.text, metaId);
    if (v.rating !== null || v.ratingCount !== null || v.trailer || v.image || store)
      return { store, data: { metaId, vrdbUrl: `https://vrdb.app${direct.path}`, metaUrl: `https://www.meta.com/experiences/${metaId}/`, fetchedAt: new Date().toISOString(), ...v } };
  }
  if (!title.trim()) return { data: null, note: 'A vrdb.app most nem adott adatot erről a játékról.' };
  const s = await get(`https://vrdb.app/search?q=${encodeURIComponent(title)}`, 'text/html');
  if (!s.ok) return { data: null, note: 'A vrdb.app nem volt elérhető.' };
  const g = findVrdbGame(s.text, title, metaId);
  if (!g) return { data: null, note: 'Nem találtam egyértelműen a Quest-oldalát.' };
  const vrdbUrl = `https://vrdb.app${g.path}`;
  const p = await get(vrdbUrl, 'text/html');
  if (!p.ok) return { data: null, note: 'A vrdb.app játékoldala nem volt elérhető.' };
  const v = parseVrdbGame(p.text);
  if (v.rating === null && v.ratingCount === null) return { data: null, note: 'A vrdb.app oldalán nem találtam értékelési adatot.' };
  return { data: { metaId: g.id, vrdbUrl, metaUrl: `https://www.meta.com/experiences/${g.id}/`, fetchedAt: new Date().toISOString(), ...v } };
}

export type QuestStorePage = { url: string; name: string; description: string | null; genres: string[]; releaseText: string | null; comingSoon: boolean; developer: string; publisher: string; trailer: { mp4: string; poster: string | null } | null };
/** Egy Quest-játék bolti szövege (leírás, műfaj, készítő) a vrdb.app oldaláról, amely a Meta-oldal másolata – a saját, csak Questen megjelent játékaink marketingjéhez. */
export function parseVrdbStore(html: string, metaId: string): QuestStorePage | null {
  let ld: { name?: string; genre?: string[]; author?: { name?: string }; publisher?: { name?: string } } | null = null;
  for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const d = JSON.parse(m[1]); if ([d['@type']].flat().includes('VideoGame')) ld = d; } catch { /* hibás blokk */ }
  }
  if (!ld?.name) return null;
  const raw = /internet_connection:"(?:[^"\\]|\\.)*",description:("(?:[^"\\]|\\.)*")/.exec(html)?.[1];
  let description: string | null = null;
  if (raw) { try { description = (JSON.parse(raw) as string).replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/[#*_`>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000) || null; } catch { description = null; } }
  const text = cellText(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' '));
  const comingSoon = /Release Date\s*:?\s*Coming Soon/i.test(text);
  return { url: `https://www.meta.com/experiences/${metaId}/`, name: ld.name, description, genres: Array.isArray(ld.genre) ? ld.genre.filter((x) => typeof x === 'string') : [], releaseText: comingSoon ? 'Coming Soon' : parseVrdbGame(html).releaseDate, comingSoon,
    developer: ld.author?.name ?? '', publisher: ld.publisher?.name ?? '', trailer: vrdbTrailer(html) };
}
export async function questStorePage(metaId: string, minGap = 0): Promise<QuestStorePage | null> {
  const p = await vrdbById(metaId, minGap);
  return p ? parseVrdbStore(p.text, metaId) : null;
}

/** Az „új megjelenések” lista egy játéka (a vrdb.app New Releases oldala; legújabb elöl, oldalanként 50). */
export type QuestNewItem = { metaId: string; name: string; developer: string; publisher: string; genres: string[]; releaseOn: string; rating: number | null; ratingCount: number;
  trailer: string | null; image: string | null; category: string; vrdbUrl: string };
export const VRDB_NEW_GAP = 3000;

/** A lista az oldalba ágyazott adatblokkban van (JavaScript-objektum idézőjel nélküli kulcsokkal). null = nincs ilyen blokk, vagy más alakú lett az oldal. */
export function parseVrdbNew(html: string): QuestNewItem[] | null {
  const at = html.indexOf('appListWire:{');
  if (at < 0) return null;
  const from = at + 'appListWire:'.length;
  let depth = 0, inStr = false, end = -1;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; }
    else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { end = i; break; }
  }
  if (end < 0) return null;
  // csak a szövegeken kívül: kulcs → "kulcs", .5 → 0.5, void 0 → null
  const json = html.slice(from, end + 1).replace(/"(?:[^"\\]|\\.)*"|([{,])([A-Za-z_$][\w$]*):|([:,[]-?)\.(\d)|void 0/g,
    (m, a?: string, k?: string, n?: string, d?: string) => (k ? `${a}"${k}":` : n ? `${n}0.${d}` : m === 'void 0' ? 'null' : m));
  let list: unknown;
  try { list = (JSON.parse(json) as { a?: unknown }).a; } catch { return null; }
  if (!Array.isArray(list)) return null;
  const str = (x: unknown) => (typeof x === 'string' ? x.trim() : ''), num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const cdn = (x: unknown, path: string) => (new RegExp(`^https://[a-z0-9.-]*vrdb\\.app/${path}/[\\w.-]+$`, 'i').test(str(x)) ? str(x) : null);
  return (list as Record<string, unknown>[]).flatMap((x) => {
    const metaId = str(x?.i), name = str(x?.n).slice(0, 200), rd = num(x?.rd);
    if (!/^\d{6,20}$/.test(metaId) || !name || rd === null || Math.abs(rd) > 4e12) return [];
    const rt = Array.isArray(x.rt) ? x.rt : [], count = num(rt[1]) ?? 0;
    return [{ metaId, name, developer: str(x.d).slice(0, 200), publisher: str(x.pu).slice(0, 200), genres: (Array.isArray(x.g) ? x.g : []).map(str).filter(Boolean).slice(0, 10),
      releaseOn: new Date(rd).toISOString().slice(0, 10), rating: count > 0 ? num(rt[0]) : null, ratingCount: count, trailer: cdn(x.tr, 'videos'), image: cdn(x.ih, 'images'),
      category: str(x.c), vrdbUrl: `https://vrdb.app/game/${slugify(name) || 'x'}/${metaId}` }];
  });
}
export async function vrdbNewPage(page: number): Promise<{ ok: true; items: QuestNewItem[] } | { ok: false; status: number }> {
  const r = await get(`https://vrdb.app/new-releases${page > 1 ? `?page=${page}` : ''}`, 'text/html', VRDB_NEW_GAP);
  if (!r.ok) return { ok: false, status: r.status };
  const items = parseVrdbNew(r.text);
  return items ? { ok: true, items } : { ok: false, status: 200 };
}

export type SteamAnnouncement = { gid: string; title: string; url: string; publishedAt: string };
/**
 * Hivatalos Steam-bejelentések (a fejlesztő „Community Announcements” csatornája) – nyilvános Steam Web API, kulcs nélkül.
 * Ez lehet frissítés, akció vagy egyéb hír is; független oldalak híreit kihagyjuk. Hiba: null.
 */
export async function steamAnnouncements(appId: number, count = 10): Promise<SteamAnnouncement[] | null> {
  const r = await getJson<{ appnews?: { newsitems?: { gid?: string; title?: string; url?: string; date?: number; feedname?: string; feed_type?: number }[] } }>(
    `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=${Math.min(20, Math.max(1, count))}&maxlength=1&format=json`);
  if (!r?.appnews) return null;
  return (r.appnews.newsitems ?? [])
    .filter((n) => n.feedname === 'steam_community_announcements' && n.gid && n.title && typeof n.date === 'number' && /^https:\/\//.test(n.url ?? ''))
    .map((n) => ({ gid: String(n.gid), title: n.title!.slice(0, 200), url: n.url!, publishedAt: new Date(n.date! * 1000).toISOString() }));
}
