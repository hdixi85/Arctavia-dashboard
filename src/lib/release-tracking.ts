import { audit } from './audit';
import { errorStats, FORECAST_OFFSETS, makeCheck, reviewEstimate, type FCheck, type FStats } from './forecast-error';
import { ownLaunchCurve } from './launch-curve';
import { q, q1 } from './db';
import { refreshStoreData } from './games/competitors';
import { steamReviewTimesPage } from './market/sources';
import { MIN_REVIEWS_FOR_RATIO, ownWishlistAtRelease } from './ps-data';
import { shownScore } from './ps-subs';
import {
  countAtOffsets, cumulativeAt, medianIf, nearestSnap, openWindows, pctOf, reached, RELEASE_OFFSETS, TOLERANCE, unitsPerReview, verdictOf,
  addDays, type CountedPoint, type Offset, type Range3, type ReviewTime, type Verdict,
} from './release-util';
import { steamCoverageDay } from './steam-financial';
import { budapestDay as bpDay } from './time';

const budapestDay = () => bpDay(new Date());

/**
 * Megjelenés utáni mérés (V1.8 7. és 15.): a saját és a tárgyalt játékok +7 / +30 / +90 / +365. napja.
 *  - Értékelésszám (nyilvános adat): elsősorban a napi bolti pillanatkép a mérési pont tűréshatárán belül; a régebben megjelent SAJÁT Steam-játékoknál,
 *    ahol nincs pillanatkép, a Steam értékelés-listájából visszaszámolva (a ma is látható értékelések létrehozási ideje szerint).
 *  - Eladás (BIZALMAS, csak admin): a Steam pénzügyi letöltésből (net darab, nettó USD), halmozva a megjelenés napjától; csak ha a letöltés
 *    a cél napját már lefedi.
 *  - Előrejelzés vs. tény (BIZALMAS, csak admin): a megjelenés ELŐTT készült utolsó Publisher Score és becslése, a tényhez mérve
 *    a +30 / +90 / +365. napon (eladás + értékelésszám; a becslés az első évre szól, a +30 / +90 a saját eladási görbével arányosítva – Dani 2026-12-20).
 * Csak olvasunk; senkivel nem lépünk kapcsolatba, levelet nem küldünk.
 */

/** Figyelt játék: nem versenytárs, van bolti linkje, és van hozzá levelezés / projekt / Publisher Score / saját eladási adat. */
const TRACKED = `g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars'
  AND EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = g.id AND l.kind IN ('steam', 'quest'))
  AND (EXISTS (SELECT 1 FROM mail_threads t WHERE t.game_id = g.id AND t.hidden_at IS NULL)
    OR EXISTS (SELECT 1 FROM projects p WHERE p.game_id = g.id)
    OR EXISTS (SELECT 1 FROM publisher_scores s WHERE s.game_id = g.id)
    OR EXISTS (SELECT 1 FROM sales_monthly m WHERE m.game_id = g.id AND m.superseded_at IS NULL)
    OR EXISTS (SELECT 1 FROM game_links l2 JOIN steam_fin_rows r ON r.primary_appid = (CASE WHEN l2.external_id ~ '^[0-9]{1,18}$' THEN l2.external_id::bigint END) WHERE l2.game_id = g.id AND l2.kind = 'steam'))`;

export const MAX_REVIEW_PAGES = 40;   // legfeljebb 4000 értékelés játékonként (a Steamet kímélve)

export type StorePoint = { total: number; pct: number | null; source: 'pillanatkep' | 'visszaszamolt'; on: string };
export type QuestPoint = { count: number | null; rating: number | null; on: string };
export type MPoint = {
  offset: Offset; day: string; reached: boolean;
  steam: StorePoint | null; quest: QuestPoint | null;
  sales?: { units: number; netUsd: number } | null; ratio?: number | null;
};
export type Prediction = {
  scoredAt: string; score: number; prescreen: string; estimate: { units: Range3; revenueUsd: Range3 | null; basis: string } | null;
  verdict: Verdict | null; verdictNote: string;
  reviewEstimate: Range3 | null; reviewStore: 'steam' | 'quest' | null;
  checks: FCheck[];
};
export type ReleaseRow = {
  id: string; name: string; releaseOn: string; releaseFrom: 'bolt' | 'elso_eladas'; own: boolean; hasSteam: boolean; hasQuest: boolean;
  points: MPoint[];
  history: { status: string; counted: number | null; summaryTotal: number | null; countedAt: string; note: string } | null;
  admin?: { wishlistAtRelease: number | null; salesNote: string | null; prediction: Prediction | null };
};

type G = { id: string; name: string; release_on: string | null; steam_appid: string | null; has_quest: boolean; own: boolean };

async function baseGames(where: string, params: unknown[]): Promise<G[]> {
  return q<G>(`SELECT g.id, g.name, g.release_on::text,
      (SELECT l.external_id FROM game_links l WHERE l.game_id = g.id AND l.kind = 'steam' AND l.external_id ~ '^[0-9]{1,18}$'
        ORDER BY EXISTS (SELECT 1 FROM steam_fin_rows r WHERE r.primary_appid = (CASE WHEN l.external_id ~ '^[0-9]{1,18}$' THEN l.external_id::bigint END)) DESC, l.created_at LIMIT 1) AS steam_appid,
      EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = g.id AND l.kind = 'quest') AS has_quest,
      (EXISTS (SELECT 1 FROM sales_monthly m WHERE m.game_id = g.id AND m.superseded_at IS NULL)
        OR EXISTS (SELECT 1 FROM game_links l2 JOIN steam_fin_rows r ON r.primary_appid = (CASE WHEN l2.external_id ~ '^[0-9]{1,18}$' THEN l2.external_id::bigint END) WHERE l2.game_id = g.id AND l2.kind = 'steam')) AS own
    FROM games g WHERE ${TRACKED} AND ${where}`, params);
}

/** A saját Steam-játék első eladási napja (ha a boltból nem ismert a megjelenés napja). */
async function firstSaleDays(appids: string[]): Promise<Map<string, string>> {
  if (!appids.length) return new Map();
  const rows = await q<{ appid: string; d: string }>(`SELECT primary_appid::text AS appid, min(date)::text AS d FROM steam_fin_rows
    WHERE primary_appid = ANY($1::bigint[]) AND coalesce(gross_units_sold, 0) > 0 GROUP BY primary_appid`, [appids]);
  return new Map(rows.map((r) => [r.appid, r.d]));
}

/** Meddig fedi le a Steam pénzügyi letöltés az adatot: az utolsó sikeres letöltés előtti nap, ha nincs függő / hibás nap előtte. */
async function rows(gs: G[], admin: boolean, today: string): Promise<ReleaseRow[]> {
  if (!gs.length) return [];
  const ids = gs.map((g) => g.id);
  const appids = gs.map((g) => g.steam_appid).filter((x): x is string => !!x);
  const [firstSale, metrics, hist] = await Promise.all([
    firstSaleDays(gs.filter((g) => g.own && g.steam_appid).map((g) => g.steam_appid!)),
    q<{ game_id: string; store: 'steam' | 'quest'; day: string; reviews_total: number | null; positive: number | null; negative: number | null; rating: string | null; rating_count: number | null }>(
      `SELECT game_id, store, day::text, reviews_total, positive, negative, rating, rating_count FROM game_metrics WHERE game_id = ANY($1) ORDER BY day`, [ids]),
    q<{ game_id: string; status: string; counted: number | null; summary_total: number | null; milestones: CountedPoint[]; note: string; counted_at: Date; release_on: string }>(
      `SELECT game_id, status, counted, summary_total, milestones, note, counted_at, release_on::text FROM release_review_history WHERE game_id = ANY($1) AND store = 'steam'`, [ids]),
  ]);
  // BIZALMAS adatok csak adminnak (le sem kérjük másnak)
  let sales = new Map<string, { day: string; units: number; netUsd: number }[]>(), coverage: string | null = null, wl: { appid: string; balance: number }[] = [];
  type PeerRow = { store?: string | null; reviews?: number | null };
  let preds: { game_id: string; created_at: Date; score_min: string; score_max: string; prescreen: string; estimate: { units?: Range3; revenueUsd?: Range3 | null; basis?: string } | null; peers: { used?: PeerRow[]; store?: string | null } | null }[] = [];
  let curve: number[] | null = null;
  if (admin) {
    const [s, c, w, p, lc] = await Promise.all([
      appids.length ? q<{ appid: string; day: string; units: number; net: string }>(`SELECT primary_appid::text AS appid, date::text AS day, coalesce(sum(net_units_sold), 0)::int AS units,
          coalesce(sum(net_sales_usd), 0)::text AS net FROM steam_fin_rows WHERE primary_appid = ANY($1::bigint[]) AND coalesce(line_item_type, '') !~* 'micro'
          GROUP BY primary_appid, date ORDER BY date`, [appids]) : Promise.resolve([]),
      steamCoverageDay(),
      ownWishlistAtRelease(),
      // a megjelenés ELŐTT készült utolsó pont (a megjelenés utáni újrapontozás már a tényt is láthatta)
      q<{ game_id: string; created_at: Date; score_min: string; score_max: string; prescreen: string; estimate: { units?: Range3; revenueUsd?: Range3 | null; basis?: string } | null; peers: { used?: PeerRow[]; store?: string | null } | null }>(
        `SELECT DISTINCT ON (x.gid) x.gid AS game_id, s.created_at, s.score_min, s.score_max, s.prescreen, s.facts->'own'->'estimate' AS estimate, s.facts->'peers' AS peers
           FROM (SELECT s.id, coalesce(s.game_id, t.game_id) AS gid FROM publisher_scores s LEFT JOIN mail_threads t ON t.id = s.thread_id) x
           JOIN publisher_scores s ON s.id = x.id JOIN games g ON g.id = x.gid
          WHERE x.gid = ANY($1) AND g.release_on IS NOT NULL AND (s.created_at AT TIME ZONE 'Europe/Budapest')::date < g.release_on
          ORDER BY x.gid, s.created_at DESC`, [ids]),
      // a saját 12 havi eladási görbe (BIZALMAS) – a +30 / +90. napi várt részhez
      ownLaunchCurve().catch(() => null),
    ]);
    curve = lc?.shares ?? null;
    for (const r of s) {
      const a = sales.get(r.appid) ?? [];
      a.push({ day: r.day, units: Number(r.units), netUsd: Number(r.net) });
      sales.set(r.appid, a);
    }
    coverage = c; wl = w; preds = p;
  }
  const out: ReleaseRow[] = [];
  for (const g of gs) {
    // Dani 2026-12-19 (B): hogy melyik játék a miénk, bizalmas – nem-adminnak nincs „saját” jelölés, és az első eladás napja sem lehet megjelenési nap
    const rel = g.release_on ?? (admin && g.own && g.steam_appid ? firstSale.get(g.steam_appid) ?? null : null);
    if (!rel) continue;
    const ms = metrics.filter((m) => m.game_id === g.id);
    // a visszaszámolt értékelésszám csak saját játéknál van – nem-adminnak ebből se derüljön ki, hogy saját (Dani 2026-12-19: B)
    const h = admin || !g.own ? hist.find((x) => x.game_id === g.id && x.release_on === rel) ?? null : null;
    const gSales = g.steam_appid ? sales.get(g.steam_appid) ?? [] : [];
    const points: MPoint[] = RELEASE_OFFSETS.map((offset) => {
      const day = addDays(rel, offset), isReached = reached(rel, offset, today);
      const st = nearestSnap(ms.filter((m) => m.store === 'steam'), day, TOLERANCE[offset], (m) => m.reviews_total !== null);
      const hp = h?.status === 'kesz' ? h.milestones.find((x) => x.offset === offset) ?? null : null;
      const steam: StorePoint | null = st ? { total: st.reviews_total!, pct: pctOf(st.positive, st.negative), source: 'pillanatkep', on: st.day }
        : hp ? { total: hp.total, pct: pctOf(hp.positive, hp.negative), source: 'visszaszamolt', on: hp.day } : null;
      const qu = nearestSnap(ms.filter((m) => m.store === 'quest'), day, TOLERANCE[offset], (m) => m.rating_count !== null || m.rating !== null);
      const quest: QuestPoint | null = qu ? { count: qu.rating_count, rating: qu.rating === null ? null : Number(qu.rating), on: qu.day } : null;
      const p: MPoint = { offset, day, reached: isReached, steam, quest };
      if (admin && g.own && g.steam_appid) {
        p.sales = isReached && coverage && day <= coverage && gSales.length ? cumulativeAt(gSales, day) : null;
        p.ratio = unitsPerReview(p.sales?.units ?? null, steam?.total ?? null, MIN_REVIEWS_FOR_RATIO);
      }
      return p;
    });
    const row: ReleaseRow = {
      id: g.id, name: g.name, releaseOn: rel, releaseFrom: g.release_on ? 'bolt' : 'elso_eladas', own: admin && g.own, hasSteam: !!g.steam_appid, hasQuest: g.has_quest, points,
      history: h ? { status: h.status, counted: h.counted, summaryTotal: h.summary_total, countedAt: new Date(h.counted_at).toISOString(), note: h.note } : null,
    };
    if (admin) {
      const pr = preds.find((x) => x.game_id === g.id) ?? null;
      let prediction: Prediction | null = null;
      if (pr) {
        const est = pr.estimate?.units ? { units: pr.estimate.units, revenueUsd: pr.estimate.revenueUsd ?? null, basis: pr.estimate.basis ?? 'darab' } : null;
        const rStore = pr.peers?.store === 'steam' || pr.peers?.store === 'quest' ? pr.peers.store : null;
        const rEst = reviewEstimate(pr.peers?.used, rStore);
        const at = (o: number) => points.find((x) => x.offset === o) ?? null;
        const checks: FCheck[] = [];
        for (const o of FORECAST_OFFSETS) {
          const pt = at(o);
          if (est && g.own) checks.push(makeCheck('eladas', o, est.units, curve, pt?.reached ? pt.sales?.units ?? null : null));
          if (rEst) checks.push(makeCheck('ertekeles', o, rEst, curve, !pt?.reached ? null : rStore === 'steam' ? pt.steam?.total ?? null : pt.quest?.count ?? null));
        }
        const sold365 = checks.find((x) => x.measure === 'eladas' && x.offset === 365) ?? null;
        prediction = {
          scoredAt: new Date(pr.created_at).toISOString(), score: shownScore(Number(pr.score_min), Number(pr.score_max)), prescreen: pr.prescreen, estimate: est,
          verdict: sold365?.verdict ?? null,
          verdictNote: !est ? 'A megjelenés előtti pontnál nem volt darabszám-becslés.'
            : !g.own ? 'Eladási adat csak a saját játékainkról van – a darabszám-becslést nem tudjuk tényhez mérni.'
            : !sold365?.verdict ? 'A darabszám-becslés az első évre szól: a +365. napi tényhez mérjük – ez még nincs meg.' : '',
          reviewEstimate: rEst, reviewStore: rEst ? rStore : null, checks,
        };
      }
      const wlr = g.steam_appid ? wl.find((w) => w.appid === g.steam_appid)?.balance ?? null : null;
      row.admin = {
        wishlistAtRelease: wlr,
        salesNote: !g.own ? null : !g.steam_appid ? 'Napi eladási adat csak Steamről van (a havi CSV-ből napra pontosan nem számolható).'
          : !gSales.length ? 'Ehhez a játékhoz nincs letöltött Steam-eladás.' : !coverage ? 'A Steam-letöltés még nem futott le sikeresen.' : null,
        prediction,
      };
    }
    out.push(row);
  }
  return out;
}

/** Egy játék megjelenés utáni mérése (az adatlapon). null, ha nem figyelt játék, vagy még nincs ismert megjelenési napja. */
export async function releaseView(gameId: string, admin: boolean): Promise<ReleaseRow | null> {
  const gs = await baseGames(`g.id = $1`, [gameId]);
  return (await rows(gs, admin, budapestDay()))[0] ?? null;
}

export type ReleaseOverview = {
  rows: ReleaseRow[]; upcoming: number;
  summary: { group: string; n: number; median90: number | null }[] | null;
  /** Előrejelzési hibamérés (BIZALMAS, csak admin): mérésenként és naponként; curve = van-e saját 12 havi görbe a +30 / +90-hez. */
  forecast: { stats: FStats[]; curve: boolean } | null;
};
/** Az összes figyelt, már megjelent játék (legújabb elöl) + adminnak az előrejelzés-összesítő. */
export async function releaseOverview(admin: boolean): Promise<ReleaseOverview> {
  const today = budapestDay();
  const gs = await baseGames(`true`, []);
  const all = await rows(gs, admin, today);
  const released = all.filter((r) => r.releaseOn <= today).sort((a, b) => b.releaseOn.localeCompare(a.releaseOn));
  let summary: ReleaseOverview['summary'] = null;
  let forecast: ReleaseOverview['forecast'] = null;
  if (admin) {
    const checks = released.flatMap((r) => r.admin?.prediction?.checks ?? []);
    forecast = { stats: errorStats(checks), curve: checks.some((c) => c.offset !== 365 && c.share !== null) || !!(await ownLaunchCurve().catch(() => null)) };
    // a megjelenés előtti előszűrés szerint: a +90. napi Steam-értékelésszám mediánja (legalább 3 játék csoportonként, különben nincs szám)
    const groups: [string, (p: Prediction) => boolean][] = [['Előszűrésen átment', (p) => p.prescreen === 'atment'], ['Nem ment át', (p) => p.prescreen === 'nem_ment_at'], ['Adat kellett még', (p) => p.prescreen === 'adat_kell']];
    summary = groups.map(([group, f]) => {
      const m = medianIf(released.filter((r) => r.admin?.prediction && f(r.admin.prediction)).map((r) => r.points.find((p) => p.offset === 90)?.steam?.total ?? null), 3);
      return { group, n: m.n, median90: m.median };
    });
  }
  return { rows: released, upcoming: all.length - released.length, summary, forecast };
}

// ---------------------------------------------------------------------------------------------
// Worker: pillanatkép a mérési pontok körül + visszaszámolás a saját Steam-játékoknál
// ---------------------------------------------------------------------------------------------

/** A mérési pontok ablakában lévő figyelt játékok bolti pillanatképe (naponta egyszer, legfeljebb `limit` játék / kör). */
export async function releaseSnapshotsDue(limit = 6, today = budapestDay()): Promise<number> {
  const gs = await q<{ id: string; release_on: string; last_try: Date | null }>(`SELECT g.id, g.release_on::text,
      (SELECT max(c.last_try_at) FROM game_store_checks c WHERE c.game_id = g.id) AS last_try
    FROM games g WHERE ${TRACKED} AND g.release_on BETWEEN $1::date - 380 AND $1::date`, [today]);
  let n = 0;
  for (const g of gs) {
    if (n >= limit) break;
    if (!openWindows(g.release_on, today).length) continue;
    if (g.last_try && Date.now() - new Date(g.last_try).getTime() < 20 * 3600_000) continue;
    await refreshStoreData(g.id);
    n++;
  }
  return n;
}

/** Visszaszámolás egy saját Steam-játéknál: a Steam értékelés-listáján végiglapozva (legújabb elöl), a létrehozás ideje szerint. */
export async function recountReviews(gameId: string, today = budapestDay()): Promise<{ status: 'kesz' | 'tul_sok' | 'hiba' | 'nem_kell'; note: string }> {
  const [g] = await baseGames(`g.id = $1`, [gameId]);
  if (!g?.own || !g.steam_appid) return { status: 'nem_kell', note: 'Csak saját Steam-játéknál számolunk vissza.' };
  const rel = g.release_on ?? (await firstSaleDays([g.steam_appid])).get(g.steam_appid) ?? null;
  if (!rel) return { status: 'nem_kell', note: 'A megjelenés napja nem ismert.' };
  const appId = Number(g.steam_appid);
  const save = async (status: 'kesz' | 'tul_sok' | 'hiba', counted: number | null, summary: number | null, milestones: CountedPoint[] | null, note: string) => {
    await q(`INSERT INTO release_review_history (game_id, store, appid, release_on, status, counted, summary_total, milestones, note, counted_at)
      VALUES ($1, 'steam', $2, $3, $4, $5, $6, coalesce($7::jsonb, '[]'), $8, now())
      ON CONFLICT (game_id, store) DO UPDATE SET appid = $2, release_on = $3, status = $4, counted = $5, summary_total = $6,
        milestones = CASE WHEN $7::jsonb IS NULL AND release_review_history.release_on = $3 THEN release_review_history.milestones ELSE coalesce($7::jsonb, '[]') END,
        note = $8, counted_at = now()`, [gameId, appId, rel, status, counted, summary, milestones ? JSON.stringify(milestones) : null, note]);
    return { status, note };
  };
  const all: ReviewTime[] = [];
  let cursor = '*', summary: number | null = null;
  for (let page = 0; page < MAX_REVIEW_PAGES; page++) {
    const r = await steamReviewTimesPage(appId, cursor);
    if (!r) return save('hiba', null, summary, null, 'A Steam nem válaszolt – a következő körben újra próbálom.');
    if (page === 0) {
      summary = r.total;
      if (summary !== null && summary > MAX_REVIEW_PAGES * 100) return save('tul_sok', null, summary, null, `Túl sok értékelés (${summary}) a visszaszámoláshoz – itt csak a napi pillanatkép számít.`);
    }
    all.push(...r.items);
    if (!r.items.length || !r.cursor || r.cursor === cursor) break;
    cursor = r.cursor;
    if (page === MAX_REVIEW_PAGES - 1) return save('tul_sok', all.length, summary, null, `Legfeljebb ${MAX_REVIEW_PAGES * 100} értékelést nézek végig – ennél több van.`);
  }
  return save('kesz', all.length, summary, countAtOffsets(all, rel, today), 'A ma is látható értékelések létrehozási ideje alapján (a törölt / elrejtett értékelés nem számít).');
}

/** Melyik saját Steam-játéknál kell (újra)számolni: még nem volt, megváltozott a megjelenés napja, azóta elért egy új mérési pontot, vagy hiba volt (20 óra után). */
export async function recountDue(limit = 1, today = budapestDay()): Promise<number> {
  const gs = await baseGames(`true`, []);
  const own = gs.filter((g) => g.own && g.steam_appid);
  if (!own.length) return 0;
  const first = await firstSaleDays(own.filter((g) => !g.release_on).map((g) => g.steam_appid!));
  const hist = await q<{ game_id: string; release_on: string; status: string; counted_at: Date }>(`SELECT game_id, release_on::text, status, counted_at FROM release_review_history WHERE game_id = ANY($1)`, [own.map((g) => g.id)]);
  let n = 0;
  for (const g of own) {
    if (n >= limit) break;
    const rel = g.release_on ?? first.get(g.steam_appid!) ?? null;
    if (!rel) continue;
    const h = hist.find((x) => x.game_id === g.id);
    const ageH = h ? (Date.now() - new Date(h.counted_at).getTime()) / 3600_000 : Infinity;
    const countedDay = h ? new Date(h.counted_at).toISOString().slice(0, 10) : '';
    const newPoint = RELEASE_OFFSETS.some((o) => reached(rel, o, today) && addDays(rel, o) >= countedDay);
    const due = !h || h.release_on !== rel || (h.status === 'hiba' && ageH > 20) || (h.status === 'kesz' && newPoint && ageH > 20) || (h.status === 'tul_sok' && ageH > 24 * 30);
    if (!due) continue;
    await recountReviews(g.id, today);
    n++;
  }
  return n;
}

/** Admin gomb: visszaszámolás most (naplózva). */
export async function recountNow(gameId: string, userId: string) {
  const r = await recountReviews(gameId);
  await audit({ userId, action: 'release_recount', entityType: 'game', entityId: gameId, details: { status: r.status } });
  return r;
}
