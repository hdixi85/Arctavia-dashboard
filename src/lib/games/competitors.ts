import { audit } from '../audit';
import { q, q1 } from '../db';
import { questData, steamData, steamSearch } from '../market/sources';
import { addEvent, createGame, recordMetrics } from './index';
import { addGameByLink, storeSteamFacts } from './scout';
import { deltaOver, isStale, percentileOf, positivePct, releaseAge, stats, windowPct, type Stats } from './competitor-util';
import { alertsAfterRefresh, alertsFor, storeAnnouncements, type AlertRow } from './competitor-alerts';
import { classifyLink, normName } from './util';

/**
 * Versenytársak (leírás 7.1): játékonként kézzel jóváhagyott lista. Az app hasonló játékot NEM vesz fel magától.
 * A versenytárs saját adatlapot kap (origin = 'versenytars'), így a nyilvános bolti adat egyszer gyűlik, akárhány
 * saját játékhoz tartozik. Csak olvasunk: a Steam nyilvános bolt- és értékelés-API-ja, Meta Questnél a vrdb.app
 * (másodlagos forrás). Senkivel nem lépünk kapcsolatba, semmit nem posztolunk.
 */

export const MAX_COMPETITORS = 15;

export type StoreSnap = {
  day: string; fetchedAt: string | null; stale: boolean; error: string | null; sourceUrl: string | null; filter: string | null;
  total: number | null; positive: number | null; negative: number | null; pct: number | null;
  rating: number | null; ratingCount: number | null;
  delta7: { delta: number; from: string; to: string } | null; delta30: { delta: number; from: string; to: string } | null;
  /** időablakos pozitív % (csak Steam, a pillanatképek pozitív/negatív különbségéből) */
  recent30: { pct: number; n: number; from: string; to: string } | null; recent90: { pct: number; n: number; from: string; to: string } | null;
  price: { currency: string; list: number | null; final: number | null; discountPct: number | null } | null;
  series: { day: string; total: number | null; pct: number | null }[];
  releaseAge: { offset: number; day: string | null; total: number | null; pct: number | null }[];
};
export type CompetitorCard = {
  id: string; name: string; developer: string; position: number; note: string; status: 'aktiv' | 'archivalt'; own: boolean;
  steamUrl: string | null; questUrl: string | null; price: string | null; release: string | null;
  steam: StoreSnap | null; quest: StoreSnap | null;
  releaseOn: string | null;
  announcements: { title: string; url: string; publishedAt: string }[];
};
export type CompetitorView = {
  own: CompetitorCard; active: CompetitorCard[]; archived: CompetitorCard[];
  bench: { steamReviews: Stats; steamPct: Stats; questRating: Stats; questCount: Stats; ownSteamPercentile: number | null };
  lastRefresh: string | null;
  alerts: AlertRow[];
};

type MetricRow = { game_id: string; store: 'steam' | 'quest'; day: string; reviews_total: number | null; positive: number | null; negative: number | null; positive_pct: string | null;
  rating: string | null; rating_count: number | null; filter: string | null; source_url: string | null; fetched_at: Date | null;
  list_price: string | null; final_price: string | null; discount_pct: number | null; currency: string | null };

async function cards(ids: string[], meta: Map<string, { position: number; note: string; status: 'aktiv' | 'archivalt' }>, ownId: string): Promise<CompetitorCard[]> {
  if (!ids.length) return [];
  const [games, links, metrics, checks, facts, anns] = await Promise.all([
    q<{ id: string; name: string; developer: string; release_on: string | null }>(`SELECT id, name, developer, release_on FROM games WHERE id = ANY($1)`, [ids]),
    q<{ game_id: string; kind: string; url: string }>(`SELECT game_id, kind, url FROM game_links WHERE game_id = ANY($1) AND kind IN ('steam','quest') ORDER BY created_at`, [ids]),
    q<MetricRow>(`SELECT game_id, store, day::text, reviews_total, positive, negative, positive_pct, rating, rating_count, filter, source_url, fetched_at,
         list_price, final_price, discount_pct, currency
       FROM game_metrics WHERE game_id = ANY($1) AND day >= current_date - 800 ORDER BY day`, [ids]),
    q<{ game_id: string; store: string; last_try_at: Date; last_ok_at: Date | null; last_error: string | null }>(`SELECT * FROM game_store_checks WHERE game_id = ANY($1)`, [ids]),
    q<{ game_id: string; field: string; value: string }>(`SELECT DISTINCT ON (game_id, field) game_id, field, value FROM game_facts
       WHERE game_id = ANY($1) AND field IN ('ar','megjelenes') AND superseded_at IS NULL AND source_type = 'store' ORDER BY game_id, field, source_at DESC NULLS LAST`, [ids]),
    q<{ game_id: string; title: string; url: string; published_at: Date }>(`SELECT game_id, title, url, published_at FROM (SELECT *, row_number() OVER (PARTITION BY game_id ORDER BY published_at DESC) AS rn
       FROM game_announcements WHERE game_id = ANY($1)) x WHERE rn <= 3 ORDER BY published_at DESC`, [ids]),
  ]);
  const relOf = (id: string) => games.find((x) => x.id === id)?.release_on ?? null;
  const snap = (id: string, store: 'steam' | 'quest'): StoreSnap | null => {
    const rows = metrics.filter((m) => m.game_id === id && m.store === store);
    const ck = checks.find((c) => c.game_id === id && c.store === store) ?? null;
    if (!rows.length) return ck?.last_error ? { day: '', fetchedAt: null, stale: true, error: ck.last_error, sourceUrl: null, filter: null, total: null, positive: null, negative: null,
      pct: null, rating: null, ratingCount: null, delta7: null, delta30: null, recent30: null, recent90: null, price: null, series: [], releaseAge: [] } : null;
    const m = rows[rows.length - 1];
    const series = rows.map((r) => ({ day: r.day, total: store === 'steam' ? r.reviews_total : r.rating_count }));
    const pct = m.positive !== null && m.negative !== null ? positivePct(m.positive, m.negative) : m.positive_pct === null ? null : Number(m.positive_pct);
    return {
      day: m.day, fetchedAt: m.fetched_at ? new Date(m.fetched_at).toISOString() : null, sourceUrl: m.source_url, filter: m.filter,
      stale: isStale(ck ?? { last_ok_at: m.fetched_at ?? `${m.day}T12:00:00Z`, last_error: null }), error: ck?.last_error ?? null,
      total: m.reviews_total, positive: m.positive, negative: m.negative, pct,
      rating: m.rating === null ? null : Number(m.rating), ratingCount: m.rating_count,
      delta7: deltaOver(series, 7), delta30: deltaOver(series, 30),
      recent30: store === 'steam' ? windowPct(rows.map((r) => ({ day: r.day, total: r.reviews_total, positive: r.positive, negative: r.negative })), 30) : null,
      recent90: store === 'steam' ? windowPct(rows.map((r) => ({ day: r.day, total: r.reviews_total, positive: r.positive, negative: r.negative })), 90) : null,
      price: m.currency ? { currency: m.currency, list: m.list_price === null ? null : Number(m.list_price), final: m.final_price === null ? null : Number(m.final_price), discountPct: m.discount_pct } : null,
      series: rows.map((r) => ({ day: r.day, total: store === 'steam' ? r.reviews_total : r.rating_count,
        pct: store === 'steam' ? (r.positive !== null && r.negative !== null ? positivePct(r.positive, r.negative) : null) : r.rating === null ? null : Number(r.rating) })),
      releaseAge: releaseAge(rows.map((r) => ({ day: r.day, total: store === 'steam' ? r.reviews_total : r.rating_count, positive: store === 'steam' ? r.positive : null, negative: store === 'steam' ? r.negative : null })), relOf(id)),
    };
  };
  return ids.map((id) => {
    const g = games.find((x) => x.id === id)!;
    const mm = meta.get(id) ?? { position: 0, note: '', status: 'aktiv' as const };
    return {
      id, name: g?.name ?? '—', developer: g?.developer ?? '', own: id === ownId, ...mm,
      steamUrl: links.find((l) => l.game_id === id && l.kind === 'steam')?.url ?? null, questUrl: links.find((l) => l.game_id === id && l.kind === 'quest')?.url ?? null,
      price: facts.find((f) => f.game_id === id && f.field === 'ar')?.value ?? null, release: facts.find((f) => f.game_id === id && f.field === 'megjelenes')?.value ?? null,
      steam: snap(id, 'steam'), quest: snap(id, 'quest'), releaseOn: relOf(id),
      announcements: anns.filter((a) => a.game_id === id).map((a) => ({ title: a.title, url: a.url, publishedAt: new Date(a.published_at).toISOString() })),
    };
  }).filter((c) => c.name !== '—');
}

export async function competitorView(gameId: string): Promise<CompetitorView | null> {
  const rel = await q<{ competitor_id: string; position: number; note: string; status: 'aktiv' | 'archivalt' }>(
    `SELECT gc.competitor_id, gc.position, gc.note, gc.status FROM game_competitors gc JOIN games c ON c.id = gc.competitor_id
      WHERE gc.game_id = $1 AND c.merged_into IS NULL AND c.deleted_at IS NULL ORDER BY gc.position, gc.added_at`, [gameId]);
  const meta = new Map(rel.map((r) => [r.competitor_id, { position: r.position, note: r.note, status: r.status }]));
  const all = await cards([gameId, ...rel.map((r) => r.competitor_id)], meta, gameId);
  const own = all.find((c) => c.own);
  if (!own) return null;
  const active = all.filter((c) => !c.own && c.status === 'aktiv'), archived = all.filter((c) => !c.own && c.status === 'archivalt');
  const last = await q1<{ at: Date | null }>(`SELECT max(last_ok_at) AS at FROM game_store_checks WHERE game_id = ANY($1)`, [[gameId, ...active.map((c) => c.id)]]);
  const steamTotals = active.map((c) => c.steam?.total ?? null);
  return {
    own, active, archived, lastRefresh: last?.at ? new Date(last.at).toISOString() : null, alerts: await alertsFor(gameId),
    bench: {
      steamReviews: stats(steamTotals), steamPct: stats(active.map((c) => c.steam?.pct ?? null)),
      questRating: stats(active.map((c) => c.quest?.rating ?? null)), questCount: stats(active.map((c) => c.quest?.ratingCount ?? null)),
      ownSteamPercentile: percentileOf(own.steam?.total ?? null, steamTotals),
    },
  };
}

/** Cím alapján: Steam-találatok választásra (nem veszünk fel automatikusan). */
export async function searchCandidates(term: string) {
  return steamSearch(term.trim().slice(0, 100));
}

/**
 * Versenytárs felvétele store-linkkel (Steam / Meta) vagy – ha nincs bolti oldala – csak névvel.
 * Ha a játék már szerepel az adatbázisban (pl. pitchből), azt az adatlapot kapcsoljuk; nem duplikálunk.
 */
export async function addCompetitor(gameId: string, input: { url?: string; name?: string }, userId: string): Promise<{ competitorId: string; existed: boolean; note?: string }> {
  const own = await q1<{ id: string; merged_into: string | null }>(`SELECT id, merged_into FROM games WHERE id = $1 AND deleted_at IS NULL`, [gameId]);
  if (!own || own.merged_into) throw new Error('A játék nem található.');
  const n = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_competitors WHERE game_id = $1 AND status = 'aktiv'`, [gameId]);
  if ((n?.n ?? 0) >= MAX_COMPETITORS) throw new Error(`Legfeljebb ${MAX_COMPETITORS} aktív versenytárs lehet; archiválj egyet.`);
  const url = (input.url ?? '').trim(), name = (input.name ?? '').trim();
  let r: { id: string; existed: boolean; note?: string };
  if (url) {
    if (!/^https?:\/\//i.test(url)) throw new Error('A link http(s)://-sel kezdődjön.');
    r = await addGameByLink(url, name, userId, 'versenytars');
  } else if (name) {
    const same = await q1<{ id: string }>(`SELECT id FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL LIMIT 1`, [normName(name)]);
    if (same) r = { id: same.id, existed: true };
    else {
      r = { id: await createGame({ name, origin: 'versenytars' }), existed: false, note: 'Bolti link nélkül nincs nyilvános mutató; később hozzáadhatod a linket.' };
    }
  } else throw new Error('Add meg a játék címét vagy a store-linkjét.');
  if (r.id === gameId) throw new Error('A játék nem lehet a saját versenytársa.');
  await q(`INSERT INTO game_competitors (game_id, competitor_id, position, added_by)
     VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM game_competitors WHERE game_id = $1), $3)
     ON CONFLICT (game_id, competitor_id) DO UPDATE SET status = 'aktiv', archived_at = NULL`, [gameId, r.id, userId]);
  const cn = await q1<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [r.id]);
  await addEvent(gameId, { at: new Date(), kind: 'versenytars', text: `Versenytárs felvéve: ${cn?.name ?? ''}`, sourceType: 'kezi' });
  await audit({ userId, action: 'competitor_added', entityType: 'game', entityId: gameId, details: { competitorId: r.id } });
  return { competitorId: r.id, existed: r.existed, note: r.note };
}

/** Archiválás / újraaktiválás / sorrend / megjegyzés. */
export async function updateCompetitor(gameId: string, competitorId: string, a: { action: 'archival' | 'aktival' | 'fel' | 'le' | 'megjegyzes'; note?: string }, userId: string) {
  const cur = await q1<{ status: string; position: number }>(`SELECT status, position FROM game_competitors WHERE game_id = $1 AND competitor_id = $2`, [gameId, competitorId]);
  if (!cur) throw new Error('Nincs ilyen versenytárs ennél a játéknál.');
  if (a.action === 'archival') await q(`UPDATE game_competitors SET status = 'archivalt', archived_at = now() WHERE game_id = $1 AND competitor_id = $2`, [gameId, competitorId]);
  else if (a.action === 'aktival') {
    const n = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_competitors WHERE game_id = $1 AND status = 'aktiv'`, [gameId]);
    if (cur.status !== 'aktiv' && (n?.n ?? 0) >= MAX_COMPETITORS) throw new Error(`Legfeljebb ${MAX_COMPETITORS} aktív versenytárs lehet.`);
    await q(`UPDATE game_competitors SET status = 'aktiv', archived_at = NULL WHERE game_id = $1 AND competitor_id = $2`, [gameId, competitorId]);
  } else if (a.action === 'megjegyzes') await q(`UPDATE game_competitors SET note = $3 WHERE game_id = $1 AND competitor_id = $2`, [gameId, competitorId, (a.note ?? '').slice(0, 300)]);
  else {
    // a szomszéddal cserél helyet (az aktív listán belül)
    const list = await q<{ competitor_id: string; position: number }>(`SELECT competitor_id, position FROM game_competitors WHERE game_id = $1 AND status = 'aktiv' ORDER BY position, added_at`, [gameId]);
    const i = list.findIndex((x) => x.competitor_id === competitorId), j = a.action === 'fel' ? i - 1 : i + 1;
    if (i >= 0 && j >= 0 && j < list.length) {
      const order = list.map((x) => x.competitor_id);
      [order[i], order[j]] = [order[j], order[i]];
      for (let k = 0; k < order.length; k++) await q(`UPDATE game_competitors SET position = $3 WHERE game_id = $1 AND competitor_id = $2`, [gameId, order[k], k + 1]);
    }
  }
  await audit({ userId, action: 'competitor_' + a.action, entityType: 'game', entityId: gameId, details: { competitorId } });
}

async function check(gameId: string, store: 'steam' | 'quest', ok: boolean, error: string | null) {
  await q(`INSERT INTO game_store_checks (game_id, store, last_try_at, last_ok_at, last_error) VALUES ($1, $2, now(), CASE WHEN $3 THEN now() END, $4)
    ON CONFLICT (game_id, store) DO UPDATE SET last_try_at = now(), last_ok_at = CASE WHEN $3 THEN now() ELSE game_store_checks.last_ok_at END, last_error = $4`,
  [gameId, store, ok, ok ? null : error]);
}

/** Egy játék nyilvános bolti mutatóinak lekérése (Steam értékelés-API, Meta: vrdb.app). Hiba esetén az előző pillanatkép marad. */
export async function refreshStoreData(gameId: string): Promise<{ steam: boolean | null; quest: boolean | null }> {
  const g = await q1<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [gameId]);
  if (!g) return { steam: null, quest: null };
  const links = await q<{ kind: string; url: string; external_id: string | null }>(`SELECT kind, url, external_id FROM game_links WHERE game_id = $1 AND kind IN ('steam','quest')`, [gameId]);
  const out: { steam: boolean | null; quest: boolean | null } = { steam: null, quest: null };
  const st = links.find((l) => l.kind === 'steam');
  const appId = Number(st?.external_id ?? classifyLink(st?.url ?? '').externalId);
  if (st && Number.isInteger(appId) && appId > 0) {
    const sd = await steamData(appId, null);
    if (sd.data?.reviews) {
      await storeSteamFacts(gameId, sd.data); await check(gameId, 'steam', true, null); out.steam = true;
      // hivatalos bejelentések + jelzések: hiba esetén a bolti frissítés attól még sikeres
      try {
        const an = await storeAnnouncements(gameId, appId);
        await alertsAfterRefresh(gameId, an?.fresh ?? [], an?.first ?? true);
      } catch (e) { console.error('versenytárs-jelzés hiba:', (e as Error).message); }
    }
    else { await check(gameId, 'steam', false, sd.note ?? 'A Steam most nem adott értékelési adatot.'); out.steam = false; }
  }
  const qu = links.find((l) => l.kind === 'quest');
  if (qu) {
    const qd = await questData(g.name, qu.external_id ?? classifyLink(qu.url).externalId);
    if (qd.data && (qd.data.rating !== null || qd.data.ratingCount !== null)) {
      await recordMetrics(gameId, 'quest', { rating: qd.data.rating, rating_count: qd.data.ratingCount }, qd.data.fetchedAt, { filter: 'vrdb.app (a Meta Quest store másolata)', sourceUrl: qd.data.vrdbUrl });
      await check(gameId, 'quest', true, null); out.quest = true;
    } else { await check(gameId, 'quest', false, qd.note ?? 'Nem sikerült a Quest-adat.'); out.quest = false; }
  }
  return out;
}

/** „Elemzés frissítése”: a saját játék és az aktív versenytársak bolti adatai (egymás után, a forrásokat kímélve). */
export async function refreshCompetitors(gameId: string, userId: string | null) {
  const ids = [gameId, ...(await q<{ competitor_id: string }>(`SELECT competitor_id FROM game_competitors WHERE game_id = $1 AND status = 'aktiv' ORDER BY position`, [gameId])).map((r) => r.competitor_id)];
  let refreshed = 0, failed = 0, noStore = 0;
  for (const id of ids) {
    const r = await refreshStoreData(id);
    if (r.steam === null && r.quest === null) noStore++;
    else if (r.steam === false || r.quest === false) failed++;
    else refreshed++;
  }
  if (userId) await audit({ userId, action: 'competitors_refreshed', entityType: 'game', entityId: gameId, details: { refreshed, failed, noStore } });
  return { refreshed, failed, noStore };
}

/** Napi pillanatkép (worker): azok a játékok, amelyek aktív versenytárs-kapcsolatban vannak és 20 óránál régebben próbáltuk. */
export async function refreshDueCompetitors(limit = 8): Promise<number> {
  const due = await q<{ id: string }>(`SELECT DISTINCT x.id FROM (SELECT game_id AS id FROM game_competitors WHERE status = 'aktiv' UNION SELECT competitor_id FROM game_competitors WHERE status = 'aktiv') x
      JOIN games g ON g.id = x.id AND g.merged_into IS NULL AND g.deleted_at IS NULL
     WHERE EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = x.id AND l.kind IN ('steam','quest'))
       AND NOT EXISTS (SELECT 1 FROM game_store_checks c WHERE c.game_id = x.id AND c.last_try_at > now() - interval '20 hours')
     LIMIT $1`, [limit]);
  for (const d of due) await refreshStoreData(d.id);
  return due.length;
}
