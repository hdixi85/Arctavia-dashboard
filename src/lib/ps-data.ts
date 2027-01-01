import { q, q1 } from './db';
import { quantile } from './release-util';
import { questData, steamData } from './market/sources';

/**
 * Publisher Score 2 – adatból számolt tények (V1.8 9., 7., 10.; Dani 2026-12-16).
 *  - Mérce: a saját játékaink (BIZALMAS – a számok csak adminnak látszanak) → javaslat; az admin a Beállításokban felülírhatja („a és b keveréke”).
 *  - Az értékelésszám SOHA nem eladás: darabszámot a saját, azonos boltból számolt arányunkkal becsülünk (eladott darab / értékelés),
 *    sávval (a saját játékok közti legkisebb–legnagyobb arány). Ha saját arány nincs: a beállított feltételezés (SALES_PER_REVIEW, Dani 2026-12-22) –
 *    a leírás 7. szerint adathiánynál csak széles, kiírt feltételezés lehet; ezért mindenhol „feltételezés” felirattal és sávval látszik.
 *  - F2P-nél értékelésből nem becslünk: csak a fejlesztő idézett adataiból (havi játékos, fizetők aránya, költés).
 *  - A pontozás log skálán: a mércével egyező szint = 5, kétszeres = 7,5, négyszeres = 10, fele = 2,5, negyede = 0 (induló szabály, pilot után kalibrálandó).
 */
export type Store = 'steam' | 'quest';
export const MIN_REVIEWS_FOR_RATIO = 50;    // ennél kevesebb értékelésnél az arány zajos – nem kalibrálunk belőle
export const MAX_PEER_AGE_YEARS = 6;        // ennél régebbi összehasonlító játék élettartam-adata torzít – kihagyjuk
export const MIN_PEERS = 3;
/** 5. szabályverzió (Dani 2026-12-20: „Eleg 3 hasonlo jatek”): pontosan ennyi, a leghasonlóbb játék látszik és számít. */
export const PEER_COUNT = 3;
export type Range = { min: number; max: number };
/** Eladott darab egy értékelésre – Dani 2026-12-22: „a Steam legyen 30–60” (előtte 75–100), „a metan … kb 50-75”. Az admin a Beállításokban átírhatja. */
export const SALES_PER_REVIEW: Record<Store, Range> = { steam: { min: 30, max: 60 }, quest: { min: 50, max: 75 } };
/**
 * Piac-mérce: a hasonló játékok értékelésszámának az a szintje, amely 5 pontot ér (Dani 2026-12-25: „PC-mérce 6000, VR-mérce 100”).
 * A valódi beküldött játékok hasonló játékaiból mérve; a VR-szám induló érték (kevés adat). Az admin a Beállításokban átírhatja.
 */
export const PEER_ANCHOR = { pc: 6000, vr: 100 } as const;
export const SELF_CLAIM_CAP = 7;            // a fejlesztő igazolatlan állítása legfeljebb 7 pont
export const QA_CRITICAL_CAP = 4;           // kritikus QA-hiba mellett a minőség legfeljebb 4 (induló szabály)
const STORE_TTL_DAYS = 7;

const round1 = (x: number) => Math.round(x * 10) / 10;
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Arány → 0–10 pont: 5 + 2,5 × log2(érték / mérce), egészre kerekítve. Nem pozitív érték vagy mérce → null (nem számolható). */
export function ratioRating(value: number | null, anchor: number | null): number | null {
  if (value === null || anchor === null || !Number.isFinite(value) || !Number.isFinite(anchor) || anchor <= 0) return null;
  if (value <= 0) return 0;
  return Math.round(clamp(5 + 2.5 * Math.log2(value / anchor), 0, 10));
}

/** Kvantilis: a tiszta release-util-ban (kliens- és adatbázis-független), itt továbbadva. */
export { quantile };
export const median = (xs: number[]) => quantile(xs, 0.5);

// ---------------------------------------------------------------------------------------------
// Saját kalibráció (BIZALMAS)
// ---------------------------------------------------------------------------------------------
export type OwnGame = { gameId: string; name: string; store: Store; reviews: number | null; units: number | null; netUsd: number | null; listPriceUsd: number | null;
  ratio: number | null; source: 'steam_api' | 'csv' };
export type StoreCalibration = {
  games: OwnGame[];
  ratios: number[];                 // eladott darab / értékelés (csak ≥ MIN_REVIEWS_FOR_RATIO értékelésnél)
  ratioMin: number | null; ratioMed: number | null; ratioMax: number | null;
  reviewsMedian: number | null;     // a saját játékok értékelésszámának mediánja (piac / közönség mércéje)
  netUsdMedian: number | null;      // a saját játékok eddigi nettó bevételének mediánja, USD (megtérülés mércéje)
  unitsMedian: number | null;
  realized: number | null;          // realizált átlagár ÷ listaár (akciók, visszatérítés) – a bevételbecsléshez
  /** a saját Steam-játékaink kívánságlista-állománya a megjelenés napján (mediánja) – a wishlist-mérce javaslata; csak Steam */
  wishlistMedian?: number | null;
  wishlistGames?: number;
};
export type Calibration = Record<Store, StoreCalibration>;

/** Saját játékaink boltonként: darab és nettó a Steam pénzügyi letöltésből (vagy a CSV-importból), értékelésszám a nyilvános boltból. */
export async function ownCalibration(): Promise<Calibration> {
  const rows = await q<{ game_id: string; name: string; store: Store; units: number | null; net_usd: string | null; source: 'steam_api' | 'csv'; reviews: number | null; list_usd: string | null; first_sale: string | null; release_on: string | null }>(
    `WITH own AS (
       SELECT g.id, g.name, l.external_id AS appid FROM games g LEFT JOIN game_links l ON l.game_id = g.id AND l.kind = 'steam' AND l.external_id ~ '^[0-9]+$'
        WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars'
     ), fin AS (
       SELECT o.id, sum(r.units)::int AS units, sum(r.net)::text AS net_usd, min(r.first)::text AS first_sale FROM own o
         JOIN (SELECT primary_appid::text AS appid, line_item_type, sum(net_units_sold) AS units, sum(net_sales_usd) AS net, min(date) AS first
                 FROM steam_fin_rows GROUP BY 1, 2) r ON r.appid = o.appid AND coalesce(r.line_item_type, '') !~* 'micro'
        GROUP BY o.id
     ), csv AS (
       SELECT s.game_id, s.platform, sum(s.units)::int AS units,
              CASE WHEN bool_and(upper(coalesce(s.currency, '')) = 'USD') THEN sum(s.net)::text END AS net_usd, min(s.month)::text AS first_sale
         FROM sales_monthly s WHERE s.superseded_at IS NULL GROUP BY s.game_id, s.platform
     )
     SELECT o.id AS game_id, o.name, 'steam' AS store, coalesce(f.units, c.units) AS units, coalesce(f.net_usd, c.net_usd) AS net_usd,
            CASE WHEN f.id IS NOT NULL THEN 'steam_api' ELSE 'csv' END AS source,
            (SELECT m.reviews_total FROM game_metrics m WHERE m.game_id = o.id AND m.store = 'steam' AND m.reviews_total IS NOT NULL ORDER BY m.day DESC LIMIT 1) AS reviews,
            (SELECT x.data->>'listUsd' FROM ps_store_cache x WHERE x.store = 'steam' AND x.ext_id = o.appid) AS list_usd,
            CASE WHEN f.id IS NOT NULL THEN f.first_sale ELSE c.first_sale END AS first_sale,
            (SELECT x.data->>'releaseOn' FROM ps_store_cache x WHERE x.store = 'steam' AND x.ext_id = o.appid) AS release_on
       FROM own o LEFT JOIN fin f ON f.id = o.id LEFT JOIN csv c ON c.game_id = o.id AND c.platform = 'steam'
      WHERE f.id IS NOT NULL OR c.game_id IS NOT NULL
     UNION ALL
     SELECT o.id, o.name, 'quest', c.units, c.net_usd, 'csv',
            (SELECT m.rating_count FROM game_metrics m WHERE m.game_id = o.id AND m.store = 'quest' AND m.rating_count IS NOT NULL ORDER BY m.day DESC LIMIT 1), NULL, c.first_sale, NULL
       FROM (SELECT DISTINCT id, name FROM own) o JOIN csv c ON c.game_id = o.id AND c.platform = 'meta'`);
  const out = { steam: emptyCal(), quest: emptyCal() } as Calibration;
  for (const r of rows) {
    if (out[r.store].games.some((g) => g.gameId === r.game_id)) continue;      // egy játéknak több Steam-linkje is lehet
    const units = r.units === null ? null : Number(r.units), reviews = r.reviews === null ? null : Number(r.reviews);
    // Hiányos eladási adatból (pl. csak az utolsó hónapok vannak meg) hamisan alacsony arány jönne: egy értékeléshez legalább egy vásárlás kell, és az első
    // eladási adat a megjelenés környékéről való legyen. Különben ez a játék nem kalibrál.
    const late = r.first_sale && r.release_on ? releaseMs(r.first_sale.slice(0, 10)) - releaseMs(r.release_on) > 62 * 86400_000 : false;
    const raw = units !== null && units > 0 && reviews !== null && reviews >= MIN_REVIEWS_FOR_RATIO ? units / reviews : null;
    const ratio = raw !== null && raw >= 1 && !late ? raw : null;
    out[r.store].games.push({ gameId: r.game_id, name: r.name, store: r.store, reviews, units, netUsd: r.net_usd === null ? null : Number(r.net_usd),
      listPriceUsd: r.list_usd === null ? null : Number(r.list_usd), ratio, source: r.source });
  }
  for (const s of ['steam', 'quest'] as Store[]) finishCal(out[s]);
  const wl = await ownWishlistAtRelease();
  out.steam.wishlistMedian = median(wl.map((w) => w.balance));
  out.steam.wishlistGames = wl.length;
  return out;
}

/**
 * Saját Steam-játékaink kívánságlista-állománya a megjelenéskor (BIZALMAS): a Steam napi adataiból (hozzáadás − törlés − ajándékozás) a megjelenés
 * előtti napokra összegezve. Megjelenés napja = az első nap, amikor kívánságlistáról vásárlás történt. Csak az a játék számít, amelynél a letöltés
 * hézag nélkül megvan a kívánságlista kezdetétől a megjelenésig, és minden napon ismert a hozzáadások száma (hiányzó napot nem pótolunk becsléssel).
 * A fejlesztő megjelenés előtti wishlist-számát ehhez mérjük – mivel a mérce a megjelenéskori állapot, az összevetés inkább óvatos.
 */
export async function ownWishlistAtRelease(): Promise<{ appid: string; balance: number }[]> {
  const rows = await q<{ appid: string; balance: number; days: number; span: number; known: number }>(
    `WITH rel AS (
       SELECT a.appid, a.min_date, (SELECT min(d.date) FROM steam_wl_days d WHERE d.appid = a.appid AND d.purchases > 0) AS rel
         FROM steam_wl_apps a WHERE a.min_date IS NOT NULL
     )
     SELECT r.appid::text, coalesce(sum(coalesce(d.adds, 0) - coalesce(d.deletes, 0) - coalesce(d.gifts, 0)), 0)::int AS balance,
            count(d.date)::int AS days, (r.rel - r.min_date)::int AS span, count(d.adds)::int AS known
       FROM rel r LEFT JOIN steam_wl_days d ON d.appid = r.appid AND d.date >= r.min_date AND d.date < r.rel
      WHERE r.rel IS NOT NULL AND r.rel > r.min_date
      GROUP BY r.appid, r.min_date, r.rel`);
  return rows.filter((r) => r.days === r.span && r.known === r.days && r.balance > 0).map((r) => ({ appid: r.appid, balance: r.balance }));
}
const emptyCal = (): StoreCalibration => ({ games: [], ratios: [], ratioMin: null, ratioMed: null, ratioMax: null, reviewsMedian: null, netUsdMedian: null, unitsMedian: null, realized: null });
export function finishCal(c: StoreCalibration) {
  c.ratios = c.games.map((g) => g.ratio).filter((x): x is number => x !== null);
  c.ratioMin = c.ratios.length ? Math.min(...c.ratios) : null;
  c.ratioMax = c.ratios.length ? Math.max(...c.ratios) : null;
  c.ratioMed = median(c.ratios);
  c.reviewsMedian = median(c.games.map((g) => g.reviews).filter((x): x is number => x !== null && x > 0));
  c.netUsdMedian = median(c.games.map((g) => g.netUsd).filter((x): x is number => x !== null && x > 0));
  c.unitsMedian = median(c.games.map((g) => g.units).filter((x): x is number => x !== null && x > 0));
  c.realized = median(c.games.filter((g) => g.netUsd && g.units && g.listPriceUsd).map((g) => clamp(g.netUsd! / g.units! / g.listPriceUsd!, 0.05, 1.5)));
  return c;
}

/** A saját játékok értékelésszáma és listaára friss legyen (heti egyszer), mielőtt kalibrálunk. A boltot kímélve, legfeljebb `limit` játék. */
export async function refreshOwnStoreData(limit = 5) {
  const due = await q<{ id: string; name: string; appid: string }>(
    `SELECT g.id, g.name, l.external_id AS appid FROM games g JOIN game_links l ON l.game_id = g.id AND l.kind = 'steam' AND l.external_id ~ '^[0-9]+$'
      WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars'
        AND (EXISTS (SELECT 1 FROM steam_fin_rows r WHERE r.primary_appid::text = l.external_id) OR EXISTS (SELECT 1 FROM sales_monthly s WHERE s.game_id = g.id AND s.platform = 'steam'))
        AND NOT EXISTS (SELECT 1 FROM ps_store_cache x WHERE x.store = 'steam' AND x.ext_id = l.external_id AND x.fetched_at > now() - interval '${STORE_TTL_DAYS} days')
      LIMIT $1`, [limit]);
  for (const d of due) {
    const p = await storePeer('steam', d.appid, d.name, 'force');
    if (p?.reviews !== null && p?.reviews !== undefined) {
      await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, fetched_at, filter) VALUES ($1, 'steam', current_date, $2, now(), 'összes nyelv, összes vásárlástípus (Steam értékelés-API)')
        ON CONFLICT (game_id, store, day) DO UPDATE SET reviews_total = EXCLUDED.reviews_total, fetched_at = now()`, [d.id, p.reviews]);
    }
  }
  return due.length;
}

// ---------------------------------------------------------------------------------------------
// Összehasonlító játékok (a chat javasolja, az app kérdezi le a hivatalos boltból)
// ---------------------------------------------------------------------------------------------
export type PeerData = { store: Store; id: string; name: string; reviews: number | null; positivePct: number | null; listUsd: number | null; free: boolean;
  releaseOn: string | null; fetchedAt: string; ageYears: number | null;
  /** Steam-fejlesztők (4. szabályverziótól; a régebben mentett adatban nincs) – a fejlesztő korábbi játékainak ellenőrzéséhez */
  developers?: string[];
  /** Steam VR-kategória (5. szabályverziótól; a régebben mentett adatban nincs). A Quest-játék mindig VR. */
  vr?: boolean;
  /** miért hasonló – a chat indoklása (számok nélkül) */
  why?: string };

/** Bolti adat gyorsítótárral (7 nap). Steam: értékelés-API + appdetails (cc=us → USD), Quest: vrdb.app (másodlagos forrás). */
export async function storePeer(store: Store, id: string, name: string, mode: 'normal' | 'force' | 'cache' = 'normal'): Promise<PeerData | null> {
  const c = await q1<{ data: PeerData | null; fetched_at: string }>(`SELECT data, fetched_at FROM ps_store_cache WHERE store = $1 AND ext_id = $2`, [store, id]);
  if (mode === 'cache') return c?.data ? withAge(c.data) : null;       // újraszámolásnál nem kérdezzük a boltot
  if (c && mode !== 'force' && Date.now() - new Date(c.fetched_at).getTime() < STORE_TTL_DAYS * 86400_000) return c.data ? withAge(c.data) : null;
  let data: PeerData | null = null, note = '';
  if (store === 'steam') {
    const r = await steamData(Number(id), null);
    if (r.data) {
      const pd = r.data.priceDetail;
      data = { store, id, name: r.data.name, reviews: r.data.reviews?.total ?? null, positivePct: r.data.reviews?.pct ?? null,
        listUsd: pd && pd.currency === 'USD' ? pd.list : null, free: r.data.free, releaseOn: r.data.releaseOn ?? null, fetchedAt: r.data.fetchedAt, ageYears: null,
        developers: r.data.developers ?? [], vr: r.data.vr };
    } else note = r.note ?? 'A Steam nem adott adatot.';
  } else {
    const r = await questData(name, id || null);
    if (r.data) data = { store, id: r.data.metaId ?? id, name, reviews: r.data.ratingCount, positivePct: null, listUsd: null, free: false, releaseOn: r.data.releaseDate, fetchedAt: r.data.fetchedAt, ageYears: null };
    else note = r.note ?? 'A vrdb.app nem adott adatot.';
  }
  await q(`INSERT INTO ps_store_cache (store, ext_id, data, note, fetched_at) VALUES ($1,$2,$3,$4, now())
    ON CONFLICT (store, ext_id) DO UPDATE SET data = EXCLUDED.data, note = EXCLUDED.note, fetched_at = now()`, [store, id, data ? JSON.stringify(data) : null, note]);
  return data ? withAge(data) : null;
}
/** 2026-12-20 (átnézés): a vrdb.app (Quest) „Mar 5, 2024” alakban adja a dátumot – eddig ezért a Quest-játékok kora mindig ismeretlen volt
 *  (a 6 éves szűrő és a trend nem működött Questen). Az ISO-dátumot változatlanul, a „Mon D, YYYY” alakot UTC-napként olvassuk. */
export function releaseMs(s: string | null | undefined): number {
  if (!s) return NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00Z`).getTime();
  const m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/.exec(s.trim());
  if (!m) return NaN;
  const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[1].toLowerCase());
  return mon < 0 ? NaN : Date.UTC(Number(m[3]), mon, Number(m[2]));
}
const withAge = (p: PeerData): PeerData => {
  const t = releaseMs(p.releaseOn);
  return { ...p, ageYears: Number.isFinite(t) ? round1((Date.now() - t) / (365.25 * 86400_000)) : null };
};

/** Melyik összehasonlító játék használható: van értékelésszám, nem túl régi, prémiumnál nem ingyenes. */
export function usablePeers(peers: PeerData[], model: 'premium' | 'f2p'): { used: PeerData[]; skipped: { name: string; why: string }[] } {
  const used: PeerData[] = [], skipped: { name: string; why: string }[] = [];
  for (const p of peers) {
    if (p.reviews === null) skipped.push({ name: p.name, why: 'nincs értékelésszám' });
    else if (p.ageYears !== null && p.ageYears > MAX_PEER_AGE_YEARS) skipped.push({ name: p.name, why: `${MAX_PEER_AGE_YEARS} évnél régebbi` });
    else if (model === 'premium' && p.free) skipped.push({ name: p.name, why: 'ingyenes játék (nem összehasonlítható egy fizetőssel)' });
    else used.push(p);
  }
  return { used, skipped };
}

export type SkippedPeer = { name: string; why: string; store?: Store; id?: string; /** ember jelölte: „Nem hasonló” */ excluded?: boolean };
export const peerKey = (p: { store: Store; id: string }) => `${p.store}:${p.id}`;
/**
 * A 3 hasonló játék kiválasztása (5. szabályverzió). A chat hasonlósági sorrendben ad jelölteket; az app kiszűri, ami a hivatalos bolti adat szerint
 * nem összehasonlítható, és az első 3 marad – egy boltból, mert a Steam- és a Quest-értékelésszám nem vethető össze.
 * Ne csak sikerjátékok legyenek (leírás 7.): ha mindhárom az összes jelölt mediánja fölött van, a harmadik helyére a sorban következő gyengébb kerül.
 * 3-nál kevesebb használható játéknál nem töltjük fel: kevés az adat.
 */
export function pickPeers(peers: PeerData[], model: 'premium' | 'f2p', o: { excluded?: ReadonlySet<string>; vrGame?: boolean } = {}):
  { store: Store | null; picked: PeerData[]; skipped: SkippedPeer[]; swapped: boolean } {
  const skipped: SkippedPeer[] = [];
  const skip = (p: PeerData, why: string, excluded = false) => skipped.push({ name: p.name, why, store: p.store, id: p.id, ...(excluded ? { excluded } : {}) });
  const seen = new Set<string>(), cand: PeerData[] = [];
  for (const p of peers) {
    if (seen.has(peerKey(p))) continue;
    seen.add(peerKey(p));
    if (o.excluded?.has(peerKey(p))) skip(p, 'nem hasonló (ti jelöltétek)', true);
    else if (o.vrGame && p.store === 'steam' && p.vr === false) skip(p, 'nem VR-játék');
    else {
      const u = usablePeers([p], model);
      if (u.used.length) cand.push(p); else skip(p, u.skipped[0].why);
    }
  }
  const nSteam = cand.filter((p) => p.store === 'steam').length, nQuest = cand.length - nSteam;
  const store: Store | null = !cand.length ? null : nSteam >= nQuest ? 'steam' : 'quest';
  const same = cand.filter((p) => p.store === store);
  for (const p of cand) if (p.store !== store) skip(p, 'másik bolt – az értékelésszámok nem vethetők össze');
  const picked = same.slice(0, PEER_COUNT);
  let swapped = false;
  if (same.length > PEER_COUNT) {
    const med = median(same.map((p) => p.reviews!))!;
    if (picked.every((p) => p.reviews! > med)) {
      const weaker = same.slice(PEER_COUNT).find((p) => p.reviews! <= med);
      if (weaker) { picked[PEER_COUNT - 1] = weaker; swapped = true; }
    }
  }
  for (const p of same) if (!picked.includes(p)) skip(p, swapped && p === same[PEER_COUNT - 1] ? 'helyette egy gyengébben teljesítő került be, hogy ne csak sikerjátékok legyenek' : 'tartalék (kevésbé hasonló)');
  return { store, picked, skipped, swapped };
}

export type SalesRatio = { min: number; mid: number; max: number; from: 'sajat' | 'feltetelezes' };
/** Eladott darab / értékelés: a saját játékaink aránya, ha van; különben a beállított feltételezés. */
export function salesRatio(cal: StoreCalibration | null, assumed: Range): SalesRatio {
  if (cal && cal.ratioMin !== null && cal.ratioMed !== null && cal.ratioMax !== null) return { min: cal.ratioMin, mid: cal.ratioMed, max: cal.ratioMax, from: 'sajat' };
  return { min: assumed.min, mid: (assumed.min + assumed.max) / 2, max: assumed.max, from: 'feltetelezes' };
}

/**
 * Korai megtérülés-becslés (prémium): összehasonlító játékok értékelésszáma (alsó negyed / medián / felső negyed) × eladás / értékelés arány
 * (legkisebb / közép / legnagyobb – saját, ennek hiányában a beállított feltételezés) = becsült darab; × ár × realizált hányad = becsült bevétel USD. Mérce: saját játékaink nettó mediánja.
 * Ha a realizált hányad vagy az ár nem ismert, darabszám alapján hasonlít (a saját darab-mediánhoz).
 */
export function premiumEstimate(peerReviews: number[], cal: StoreCalibration, priceUsd: number | null, anchorNetUsd: number | null, assumed: Range | null = null) {
  const p25 = quantile(peerReviews, 0.25), p50 = quantile(peerReviews, 0.5), p75 = quantile(peerReviews, 0.75);
  const r = assumed || cal.ratioMed !== null ? salesRatio(cal, assumed ?? { min: 0, max: 0 }) : null;
  if (p25 === null || p50 === null || p75 === null || !r) return null;
  const units = { pesszimista: Math.round(p25 * r.min), alap: Math.round(p50 * r.mid), optimista: Math.round(p75 * r.max) };
  const byRevenue = priceUsd !== null && priceUsd > 0 && cal.realized !== null && anchorNetUsd !== null;
  const rev = byRevenue ? { pesszimista: Math.round(units.pesszimista * priceUsd! * cal.realized!), alap: Math.round(units.alap * priceUsd! * cal.realized!), optimista: Math.round(units.optimista * priceUsd! * cal.realized!) } : null;
  const anchor = byRevenue ? anchorNetUsd : cal.unitsMedian;
  const val = (k: 'pesszimista' | 'alap' | 'optimista') => (rev ? rev[k] : units[k]);
  return { units, revenueUsd: rev, basis: byRevenue ? ('bevetel' as const) : ('darab' as const),
    rating: ratioRating(val('alap'), anchor), ratingPess: ratioRating(val('pesszimista'), anchor), ratingOpt: ratioRating(val('optimista'), anchor), anchor };
}

/** F2P 12 havi bevétel (csak a fejlesztő adataiból): havi aktív × fizetők aránya × havi költés fizetőnként × 12. */
export function f2pRevenue12(mau: number | null, payerPct: number | null, arppuMonthlyUsd: number | null): number | null {
  if (mau === null || payerPct === null || arppuMonthlyUsd === null || mau < 0 || payerPct < 0 || payerPct > 100 || arppuMonthlyUsd < 0) return null;
  return Math.round(mau * (payerPct / 100) * arppuMonthlyUsd * 12);
}

/** Automatizált profil – emberi terhelés: tervezett órák ÷ 12 (a pénzügyi számítás 12 hónapra szól) a havi kapacitáshoz mérve. */
export function loadRating(plannedHours: number | null, capacityHoursMonth: number): number | null {
  if (plannedHours === null || plannedHours < 0 || capacityHoursMonth <= 0) return null;
  const m = plannedHours / 12;
  return m <= capacityHoursMonth / 2 ? 10 : m <= capacityHoursMonth ? 8 : m <= capacityHoursMonth * 2 ? 5 : m <= capacityHoursMonth * 4 ? 2 : 0;
}
