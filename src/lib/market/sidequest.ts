import { metaIdFromUrl, steamAppIdFromUrl } from './sources';
import { watchKindOf, type WatchKind } from '../release-watch-util';

/**
 * SideQuest adatszolgáltatás (api.sidequestvr.com/v3/apps) – Dani 2026-12-17: szóbeli engedély a SideQuesttől és a Metától; alapból KI, admin kapcsolja be.
 * A SideQuest listája a saját (sideload) játékain kívül a Meta-bolt és a Steam tételeit is tartalmazza (a bolti linkkel együtt) – így a Meta Quest
 * „Coming soon” játékait is innen kapjuk, a meta.com oldalait az app nem kéri le.
 * Kíméletes: nyíltan megnevezi magát, kérések között legalább 3 másodperc, elutasító válasznál (403 / 429) megáll – álcázás, IP-csere nincs.
 * Ellenőrizve 2026-12-17: release_status=COMING_SOON | RELEASED szűrő, sortOn=created&descending=true, limit ≤ 100, skip.
 */
export const SQ_API = 'https://api.sidequestvr.com/v3/apps';
/**
 * Tartalék (Dani 2026-12-17: „b”): a v3 nincs a SideQuest nyilvános leírásában (api.sidequestvr.com/docs), a v2 igen (GET /v2/apps, kulcs nélkül).
 * Ha a v3 eltűnik (404 / 410 / 400) vagy más alakú választ ad, a dokumentált v2-re váltunk. A v2 nem ismeri a „hamarosan megjelenő” állapotot,
 * a fejlesztőt és a megjelenési dátumot – ezért ilyenkor csak a megjelent SideQuest-saját Quest-játékok jönnek, a Meta Quest hamarosan megjelenők kimaradnak.
 * Elutasításnál (401 / 403 / 429) NEM váltunk: az a SideQuest döntése, a felderítés megáll.
 */
export const SQ_API_V2 = 'https://api.sidequestvr.com/v2/apps';
export const SQ_UA = 'ArctaviaDesk/1.0 (+https://arctavia.games; game discovery for a VR publisher)';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: Fetch | null = null;
let gapMs = 3000;
let last = 0;
let v3DownUntil = 0;   // ha a v3 eltűnt / megváltozott: 6 óráig nem próbáljuk újra, egyből a v2 megy (kevesebb kérés)
export function setSideQuestFetchForTests(f: Fetch | null, gap = 0) { fetchImpl = f; gapMs = f ? gap : 3000; last = 0; v3DownUntil = 0; }

export type SqData = {
  appsId: string; name: string; url: string; native: boolean; meta: boolean;
  metaUrl: string | null; metaId: string | null; steamUrl: string | null; steamAppId: number | null;
  releaseStatus: string; comingSoon: boolean; releaseDate: string | null; earlyAccess: boolean; preorder: boolean;
  genres: string[]; developers: string[]; publishers: string[]; website: string | null; description: string;
  rating: number | null; ratingCount: number | null; trailer: { mp4: string; poster: string | null } | null; image: string | null;
  quest: boolean; hardware: string[]; fetchedAt: string;
};

type Hit = Record<string, unknown> & { apps_id?: unknown; name?: unknown; platforms?: Record<string, Record<string, unknown>> | null };

const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const arr = (x: unknown): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean) : []);
const uniq = (xs: string[], n: number) => [...new Map(xs.map((x) => [x.toLowerCase(), x] as const)).values()].slice(0, n);
const cdn = (u: string) => (/^https:\/\/cdn\.sidequestvr\.com\/[\w./%-]+$/i.test(u) ? u : null);
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** HTML → sima szöveg (a leírás a pontozás bolti adata). */
export function plainText(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|h\d|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m))
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

/** Egy SideQuest-tétel a mi alakunkban. Csak https linkek; a videó / kép csak a SideQuest saját tárhelyéről. */
export function parseSq(h: Hit, fetchedAt = new Date().toISOString()): SqData | null {
  const appsId = str(h.apps_id);
  const name = str(h.name).slice(0, 200);
  if (!/^\d{1,12}$/.test(appsId) || !name) return null;
  const pf = (h.platforms && typeof h.platforms === 'object' ? h.platforms : {}) as Record<string, Record<string, unknown>>;
  const urls = (Array.isArray(h.urls) ? h.urls : []) as Record<string, unknown>[];
  const metaUrlRaw = str(pf['2']?.store_url) || str(urls.find((u) => str(u.provider) === 'Meta')?.link_url);
  const steamUrlRaw = str(pf['1']?.store_url) || str(urls.find((u) => str(u.provider) === 'Steam')?.link_url);
  const metaId = metaUrlRaw ? metaIdFromUrl(metaUrlRaw) : null;
  const steamAppId = steamUrlRaw ? steamAppIdFromUrl(steamUrlRaw) : null;
  const hw = ((Array.isArray(h.resolved_hardware_platforms) ? h.resolved_hardware_platforms : []) as Record<string, unknown>[]).map((x) => str(x.display_name)).filter(Boolean);
  const native = '-1' in pf;
  const meta = '2' in pf || !!metaId;
  // Quest-játék: a Meta-boltban van, vagy SideQuest-saját (sideload) Quest-támogatással. A Steamen jelölt Quest-headset PC-s (Link) játékot jelent – az nem számít.
  const quest = meta || (native && (hw.some((x) => /quest/i.test(x)) || h.legacy_supports_quest === true));
  const status = str(h.release_status).toUpperCase();
  const rd = str(h.release_date);
  const trailerUrl = cdn(str(h.trailer_video_url));
  const hero = cdn(str(h.hero_image_url));
  const rating = typeof h.rating === 'number' && Number.isFinite(h.rating) ? h.rating : null;
  const rc = Number(h.rating_count);
  const website = str(h.content_website_url);
  return {
    appsId, name, url: `https://sidequestvr.com/app/${appsId}`, native, meta,
    metaUrl: metaId ? `https://www.meta.com/experiences/${metaId}/` : null, metaId,
    steamUrl: steamAppId ? `https://store.steampowered.com/app/${steamAppId}/` : null, steamAppId,
    releaseStatus: status, comingSoon: status === 'COMING_SOON', releaseDate: /^\d{4}-\d{2}-\d{2}/.test(rd) ? rd.slice(0, 10) : null,
    earlyAccess: h.is_early_access === true, preorder: h.is_preorder === true,
    genres: uniq([...arr(h.genres), ...arr(h.tags)].map((g) => g.replace(/_/g, ' ').toLowerCase()), 10),
    developers: uniq(arr(h.developer), 4), publishers: uniq(arr(h.publisher), 4),
    website: /^https:\/\//i.test(website) ? website.slice(0, 300) : null,
    description: plainText(str(h.short_description) && str(h.short_description).length > 80 ? str(h.short_description) : str(h.description)).slice(0, 1500),
    rating, ratingCount: Number.isFinite(rc) && rc >= 0 ? rc : null,
    trailer: trailerUrl ? { mp4: trailerUrl, poster: hero } : null, image: hero,
    quest, hardware: uniq(hw, 8), fetchedAt,
  };
}

/**
 * A dokumentált v2 tétele a mi alakunkban. A v2 csak SideQuest-listázást ad (native); műfaj, fejlesztő, kiadó, dátum, „hamarosan” nincs benne –
 * ezeket üresen hagyjuk (nem találunk ki semmit; a feltöltő fiók neve nem feltétlenül a fejlesztő, ezért azt sem írjuk be).
 */
export function parseSqV2(h: Record<string, unknown>, fetchedAt = new Date().toISOString()): SqData | null {
  const appsId = String(typeof h.apps_id === 'number' || typeof h.apps_id === 'string' ? h.apps_id : '').trim();
  const name = str(h.name).slice(0, 200);
  if (!/^\d{1,12}$/.test(appsId) || !name) return null;
  if (str(h.listing_type) && str(h.listing_type) !== 'app') return null;   // pc_mod nem kell
  const metaId = str(h.oculus_url) ? metaIdFromUrl(str(h.oculus_url)) : null;
  const hw = [h.supports_quest === true && 'Quest', h.supports_link === true && 'PC VR (Link)', h.supports_pico === true && 'Pico',
    h.supports_go === true && 'Oculus Go', h.supports_magic_leap === true && 'Magic Leap', h.is_webxr === true && 'WebXR'].filter((x): x is string => !!x);
  const website = str(h.website);
  const image = cdn(str(h.image_url));
  return {
    appsId, name, url: `https://sidequestvr.com/app/${appsId}`, native: true, meta: !!metaId,
    metaUrl: metaId ? `https://www.meta.com/experiences/${metaId}/` : null, metaId, steamUrl: null, steamAppId: null,
    releaseStatus: 'RELEASED', comingSoon: false, releaseDate: null, earlyAccess: h.early_access === true, preorder: false,
    genres: [], developers: [], publishers: [],
    website: /^https:\/\//i.test(website) ? website.slice(0, 300) : null,
    description: plainText(str(h.summary)).slice(0, 1500),
    rating: null, ratingCount: null, trailer: null, image,
    quest: h.supports_quest === true || !!metaId, hardware: hw, fetchedAt,
  };
}

// ---------------------------------------------------------------------------------------------
// Szűrés (Dani 2026-12-17): csak Quest VR-játék; demó, early access, bejelentett jöhet; 2D app, eszköz, mod és csak PC-s VR nem
// ---------------------------------------------------------------------------------------------
const MOD_TAGS = new Set(['gameport', 'game port', 'mod', 'mods', 'modding', 'port', 'source port', 'emulator', 'emulation', 'emulators']);
const APP_TAGS = new Set(['app', 'apps', 'utility', 'utilities', 'tool', 'tools', 'productivity', 'video', 'video player', 'media', 'media player', 'streaming', 'browser',
  'launcher', 'wallpaper', 'desktop', 'office', 'communication', 'news', 'business', 'virtual desktop', 'remote desktop', 'file manager', 'photo', 'photos', 'movies', 'tv']);
const GAME_TAGS = /\b(game|games|action|adventure|shooter|fps|puzzle|platformer|racing|rhythm|music game|sports|strategy|rpg|role playing|horror|survival|fighting|combat|arcade|casual|party|sandbox|simulation|simulator|escape|stealth|tower defense|roguelike|roguelite|multiplayer|co op|coop|exploration|story|narrative|mystery|fantasy|sci fi|flying|climbing|fitness|boxing|golf|shooting|building|management|card|board|trivia|educational game)\b/;
const MOD_NAME = /\b(mod|port|emulator|launcher)\b/i;

export type SqVerdict = { kind: 'ok'; watch: WatchKind | null } | { kind: 'kizart'; reason: 'csak_pc' | 'nem_jatek' | 'mod' | 'nincs_quest'; detail: string } | { kind: 'kivul' };
/**
 * opts.meta: a Meta Quest hamarosan megjelenő játékait nézzük-e (sq_meta); opts.native: a SideQuest saját játékait (sq_native, mind);
 * opts.released: a Meta Quest elmúlt 90 napban megjelent és Early Access játékait (quest_released, Dani 2026-12-20) – a SideQuest-saját játékok ehhez nem tartoznak.
 * Hatókörön kívül (pl. régebben megjelent Meta- vagy Steam-játék): „kivul” – nem kerül be és nem is jelöljük kizártnak.
 */
export function classifySq(d: SqData, opts: { meta: boolean; native: boolean; released?: boolean }, today = new Date()): SqVerdict {
  const watch = opts.released && d.meta ? watchKindOf({ comingSoon: d.comingSoon, releaseOn: d.releaseDate, earlyAccess: d.earlyAccess }, today) : null;
  const inScope = (d.native && opts.native) || (d.meta && d.comingSoon && opts.meta) || (!d.native && !d.meta && d.comingSoon && opts.meta) || !!watch;
  if (!inScope) return { kind: 'kivul' };
  if (!d.quest) {
    if (d.native) return { kind: 'kizart', reason: 'nincs_quest', detail: d.hardware.length ? `Eszközök: ${d.hardware.join(', ')}` : 'Nincs Quest-támogatás jelölve.' };
    return { kind: 'kizart', reason: 'csak_pc', detail: d.steamUrl ? 'Csak a Steamen (PC VR) – nincs Meta Quest-változat.' : 'Nincs Meta Quest-változat.' };
  }
  const tags = d.genres.map((g) => g.toLowerCase());
  if (tags.some((t) => MOD_TAGS.has(t)) || MOD_NAME.test(d.name)) return { kind: 'kizart', reason: 'mod', detail: `Mod / port: ${tags.filter((t) => MOD_TAGS.has(t)).join(', ') || d.name}` };
  const appTags = tags.filter((t) => APP_TAGS.has(t));
  if (appTags.length && !tags.some((t) => GAME_TAGS.test(t))) return { kind: 'kizart', reason: 'nem_jatek', detail: `2D app / eszköz: ${appTags.join(', ')}` };
  return { kind: 'ok', watch };
}

// ---------------------------------------------------------------------------------------------
// Lekérés
// ---------------------------------------------------------------------------------------------
export type SqPage = { ok: true; total: number; items: SqData[]; raw: number; via: 'v3' | 'v2'; note?: string } | { ok: false; blocked: boolean; status: number };
export const V2_NOTE_COMING = 'A SideQuest új listája (v3) most nem elérhető; a dokumentált v2 nem ismeri a „hamarosan megjelenő” állapotot – a Meta Quest hamarosan megjelenők most kimaradnak.';
export const V2_NOTE_RELEASED = 'A megjelent SideQuest-játékok a dokumentált v2-ből jöttek (műfaj, fejlesztő, dátum nélkül).';

async function getJson(url: string): Promise<{ status: number; json: unknown; parsed: boolean } | null> {
  const wait = last + gapMs - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20_000);
  try {
    const r = await (fetchImpl ?? fetch)(url, { headers: { 'User-Agent': SQ_UA, Accept: 'application/json' }, signal: ac.signal });
    if (!r.ok) return { status: r.status, json: null, parsed: false };
    try { return { status: r.status, json: await r.json(), parsed: true }; } catch { return { status: r.status, json: null, parsed: false }; }
  } catch {
    return null;   // hálózati hiba / időtúllépés
  } finally { clearTimeout(t); }
}
const refused = (status: number) => status === 401 || status === 403 || status === 429;

export async function sqList(status: 'COMING_SOON' | 'RELEASED', skip: number, limit = 100): Promise<SqPage> {
  const lim = Math.min(100, Math.max(1, limit)), sk = Math.max(0, Math.floor(skip));
  if (Date.now() >= v3DownUntil) {
    const r = await getJson(`${SQ_API}?limit=${lim}&skip=${sk}&release_status=${status}&sortOn=created&descending=true`);
    if (!r) return { ok: false, blocked: false, status: 0 };
    if (refused(r.status)) return { ok: false, blocked: true, status: r.status };
    const j = r.json as { total?: unknown; hits?: unknown } | null;
    if (r.parsed && j && typeof j === 'object' && Array.isArray(j.hits)) {
      const at = new Date().toISOString();
      return { ok: true, via: 'v3', total: Number(j.total) || 0, raw: (j.hits as unknown[]).length, items: (j.hits as Hit[]).map((h) => parseSq(h, at)).filter((x): x is SqData => !!x) };
    }
    // átmeneti hiba (5xx): nem váltunk, legközelebb újra
    if (r.status >= 500) return { ok: false, blocked: false, status: r.status };
    // eltűnt (404 / 410 / 400) vagy más alakú a válasz → tartalék a dokumentált v2-re
    v3DownUntil = Date.now() + 6 * 3600_000;
  }
  if (status === 'COMING_SOON') return { ok: true, via: 'v2', total: 0, raw: 0, items: [], note: V2_NOTE_COMING };
  const r = await getJson(`${SQ_API_V2}?limit=${lim}&skip=${sk}&supports_quest=true&listing_type=app&sortOn=created&descending=true`);
  if (!r) return { ok: false, blocked: false, status: 0 };
  if (refused(r.status)) return { ok: false, blocked: true, status: r.status };
  if (!r.parsed || !Array.isArray(r.json)) return { ok: false, blocked: false, status: r.status === 200 ? 0 : r.status };
  const at = new Date().toISOString();
  const items = (r.json as Record<string, unknown>[]).map((h) => parseSqV2(h, at)).filter((x): x is SqData => !!x);
  return { ok: true, via: 'v2', total: sk + (r.json as unknown[]).length, raw: (r.json as unknown[]).length, items, note: V2_NOTE_RELEASED };
}
