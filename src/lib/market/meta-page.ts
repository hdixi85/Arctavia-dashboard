/**
 * A Meta Quest bolti oldal napi ellenőrzése (Dani 2026-12-17: szóbeli engedély a Metától; alapból KI, admin kapcsolja be engedély-megjegyzéssel).
 * Böngésző nélkül: a bolti oldal HTML-jében benne van a szabványos schema.org adatblokk (application/ld+json) – ebből olvassuk ki az állapotot
 * (előrendelhető / kapható / még nem kapható), az árat, az eszközöket, a kategóriát (játék vagy alkalmazás), a kiadót és a készítőt.
 * A megjelenési dátum NINCS ebben a blokkban (azt a bolt JavaScripttel tölti be) – ezért a dátum a SideQuestből jön, „SideQuest szerint” jelöléssel.
 * Kíméletes: nyíltan megnevezi magát, kérések között legalább 3 másodperc, elutasító válasznál (401 / 403 / 429) megáll – álcázás, IP-csere nincs.
 * Csak a meta.com bolti oldalát kéri, a számmal megadott azonosítóból (más címet nem nyit meg).
 */
export const META_UA = 'ArctaviaDesk/1.0 (+https://arctavia.games; game discovery for a VR publisher)';
export const metaPageUrl = (metaId: string) => `https://www.meta.com/experiences/${metaId}/`;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: Fetch | null = null;
let gapMs = 3000;
let last = 0;
export function setMetaPageFetchForTests(f: Fetch | null, gap = 0) { fetchImpl = f; gapMs = f ? gap : 3000; last = 0; }

/** megjelent = kapható (InStock); elorendelheto = PreOrder / PreSale; nem_kaphato = nincs vásárlási ajánlat (jellemzően még meg sem jelent); egyeb = más jelölés. */
export type MetaStatus = 'megjelent' | 'elorendelheto' | 'nem_kaphato' | 'egyeb';
export type MetaPage = {
  ok: true; metaId: string; url: string; name: string; status: MetaStatus; availability: string | null;
  price: number | null; currency: string | null; category: string | null; subCategories: string[]; devices: string[];
  publisher: string | null; creator: string | null; ratingCount: number | null; fetchedAt: string;
};
export type MetaPageResult = MetaPage | { ok: false; metaId: string; url: string; reason: 'nincs_oldal' | 'nincs_adat' | 'hiba' | 'letiltva'; status: number; fetchedAt: string };

const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const arr = (x: unknown): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 12) : typeof x === 'string' && x.trim() ? [x.trim()] : []);
/** „https://www.meta.com/#/schema/Organization/Flat2VR Studios” → „Flat2VR Studios” (a Meta így adja meg a szervezet nevét). */
const orgName = (x: unknown): string | null => {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const raw = str(o['@id']).split('/Organization/')[1] ?? '';
  let dec = raw;
  try { dec = decodeURIComponent(raw); } catch { /* hibás %-kódolás: a nyers név marad */ }
  const n = str(o.name) || dec.trim();
  return n ? n.slice(0, 200) : null;
};
const STATUS: Record<string, MetaStatus> = { instock: 'megjelent', onlineonly: 'megjelent', preorder: 'elorendelheto', presale: 'elorendelheto' };

/** A bolti oldal HTML-jéből a játék adatai (csak az ld+json blokkból – a látható szöveget nem értelmezzük). */
export function parseMetaPage(html: string, metaId: string, fetchedAt = new Date().toISOString()): MetaPageResult {
  const url = metaPageUrl(metaId);
  const blocks = [...html.slice(0, 3_000_000).matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  let app: Record<string, unknown> | null = null;
  for (const b of blocks) {
    let j: unknown;
    try { j = JSON.parse(b); } catch { continue; }
    const nodes = (j && typeof j === 'object' ? ((j as { '@graph'?: unknown })['@graph'] ?? [j]) : []) as unknown[];
    for (const n of Array.isArray(nodes) ? nodes : []) {
      if (!n || typeof n !== 'object') continue;
      const t = (n as { '@type'?: unknown })['@type'];
      const types = Array.isArray(t) ? t : [t];
      const sku = str((n as { sku?: unknown }).sku);
      if (types.includes('SoftwareApplication') && (!sku || sku === metaId)) { app = n as Record<string, unknown>; break; }
    }
    if (app) break;
  }
  if (!app) {
    // a Meta a nem létező / levett oldalra „Error | Meta Store” címet ad (HTTP 200-zal)
    const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '';
    return { ok: false, metaId, url, reason: /^\s*error\b/i.test(title) ? 'nincs_oldal' : 'nincs_adat', status: 200, fetchedAt };
  }
  const offer = (Array.isArray(app.offers) ? app.offers[0] : app.offers) as Record<string, unknown> | undefined;
  const availability = offer ? str(offer.availability).replace(/^https?:\/\/schema\.org\//i, '') || null : null;
  const status: MetaStatus = !offer ? 'nem_kaphato' : STATUS[(availability ?? '').toLowerCase()] ?? 'egyeb';
  const price = offer && offer.price !== undefined && offer.price !== null && Number.isFinite(Number(offer.price)) ? Number(offer.price) : null;
  const rc = Number((app.aggregateRating as { ratingCount?: unknown } | undefined)?.ratingCount);
  return {
    ok: true, metaId, url, name: str(app.name).slice(0, 200), status, availability: availability ? availability.slice(0, 40) : null,
    price, currency: offer ? str(offer.priceCurrency).slice(0, 8) || null : null,
    category: str(app.applicationCategory).slice(0, 60) || null, subCategories: arr(app.applicationSubCategory).map((s) => s.slice(0, 60)),
    devices: arr(app.availableOnDevice).map((s) => s.slice(0, 40)), publisher: orgName(app.publisher), creator: orgName(app.creator),
    ratingCount: Number.isFinite(rc) && rc >= 0 ? rc : null, fetchedAt,
  };
}

/** Egy Meta-bolti oldal lekérése és kiolvasása. Átirányítás csak a meta.com-on belül; legfeljebb 3 MB. */
export async function fetchMetaPage(metaId: string): Promise<MetaPageResult> {
  const at = new Date().toISOString();
  const url = metaPageUrl(metaId);
  if (!/^\d{6,20}$/.test(metaId)) return { ok: false, metaId, url, reason: 'hiba', status: 0, fetchedAt: at };
  const wait = last + gapMs - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 25_000);
  try {
    const r = await (fetchImpl ?? fetch)(url, { headers: { 'User-Agent': META_UA, Accept: 'text/html', 'Accept-Language': 'en-US' }, signal: ac.signal, redirect: 'follow' });
    if (r.status === 401 || r.status === 403 || r.status === 429) return { ok: false, metaId, url, reason: 'letiltva', status: r.status, fetchedAt: at };
    if (r.status === 404 || r.status === 410) return { ok: false, metaId, url, reason: 'nincs_oldal', status: r.status, fetchedAt: at };
    if (!r.ok) return { ok: false, metaId, url, reason: 'hiba', status: r.status, fetchedAt: at };
    if (r.url && !/^https:\/\/www\.meta\.com\//i.test(r.url)) return { ok: false, metaId, url, reason: 'hiba', status: r.status, fetchedAt: at };
    const html = (await r.text()).slice(0, 3_000_000);
    return parseMetaPage(html, metaId, at);
  } catch {
    return { ok: false, metaId, url, reason: 'hiba', status: 0, fetchedAt: at };
  } finally { clearTimeout(t); }
}

/** A kártya és a chat számára: egy rövid magyar sor a Meta-oldal állapotáról. */
export function metaStatusLine(m: MetaCheck | null | undefined): string {
  if (!m) return '';
  const day = m.fetchedAt.slice(0, 10);
  if (!m.ok) return m.reason === 'nincs_oldal' ? `A Meta-oldal nem érhető el (levették vagy rejtett; ellenőrizve: ${day})` : '';
  const price = m.price !== null && m.price > 0 ? ` · ${m.price.toFixed(2)} ${m.currency ?? ''}`.trimEnd() : m.price === 0 ? ' · ingyenes' : '';
  const st = m.status === 'megjelent' ? 'Megjelent – kapható a Metán' : m.status === 'elorendelheto' ? 'Előrendelhető a Metán' : m.status === 'nem_kaphato' ? 'Még nem kapható a Metán' : `Meta: ${m.availability ?? 'ismeretlen állapot'}`;
  return `${st}${m.status === 'nem_kaphato' ? '' : price} (Meta-oldal, ellenőrizve: ${day})`;
}
/** A games.meta_check mezőben tárolt alak (a sikertelen lekérésből csak a „nincs oldal” kerül ide – az átmeneti hiba nem írja felül a korábbi adatot). */
export type MetaCheck = MetaPage | { ok: false; metaId: string; url: string; reason: 'nincs_oldal'; status: number; fetchedAt: string };
