import { q, q1 } from './db';
import { pushToAll } from './push';
import { shownScore } from './ps-subs';
import { steamCoverageDay } from './steam-financial';
import { budapestDay } from './time';
import { budapestParts, fromBudapest } from './tz';

/**
 * Heti belső játékriport (V1.8 16. + 7.1 versenytárs-delta; Dani 2026-12-18: esti csomag 3. része – hétfő 8:30, Ma oldal + értesítés).
 * Az előző hét (hétfő 0:00 – vasárnap 24:00, Budapest) játékonként: levelek (be / ki), Publisher Score változása, döntések;
 * versenytársak: Steam-értékelésszám változása (csak azonos szűrésű pillanatképek között), árváltozás (azonos pénznemű pillanatképek között)
 * és a héten megjelent hivatalos Steam-bejelentések; a héten rögzített marketingköltés (napló, Admin / Csapattag látja);
 * saját eladás és kívánságlista (BIZALMAS, csak admin).
 * MINDEN szám az adatbázisból (nincs AI, nincs becslés). Levelet nem küld, semmit nem dönt el.
 */
export type WeeklyGame = { gameId: string; name: string; inbound: number; outbound: number; scoreBefore: number | null; scoreAfter: number | null; decisions: string[] };
export type WeeklyCompetitor = { gameId: string; name: string; fromDay: string; toDay: string; reviewsFrom: number; reviewsTo: number; delta: number; pctFrom: number | null; pctTo: number | null };
export type WeeklyPrice = { gameId: string; name: string; fromDay: string; toDay: string; currency: string; priceFrom: number; priceTo: number; discountFrom: number | null; discountTo: number | null };
export type WeeklyNews = { gameId: string; name: string; title: string; url: string; publishedAt: string };
export type WeeklyMarketing = { totalHuf: number; byStatus: Record<'tervezett' | 'lekotott' | 'elkoltott' | 'visszaterites', number>; waiting: number;
  games: { gameId: string; name: string; netHuf: number; entries: number }[] };
export type WeeklyData = {
  weekStart: string; weekEnd: string; at: string;
  mail: { inbound: number; outbound: number; auto: number; pitches: number };
  decisions: { kell: number; nemKell: number; tovabbiAdat: number; erdekel: number; nemErdekel: number };
  games: WeeklyGame[]; gamesTotal: number;
  competitors: WeeklyCompetitor[]; competitorsTotal: number;
  // 2026-12-19-től (a régebbi riportokban nincs)
  competitorPrices?: WeeklyPrice[]; competitorNews?: WeeklyNews[]; competitorNewsTotal?: number; marketing?: WeeklyMarketing;
};
export type WeeklySales = { appid: string; name: string; gameId: string | null; units: number; usd: number; prevUnits: number; prevUsd: number };
export type WeeklyWishlist = { coverage: string | null; complete: boolean; adds: number; deletes: number; purchases: number; gifts: number;
  prev: { adds: number; deletes: number; purchases: number; gifts: number } };
export type WeeklySecret = { sales: { coverage: string | null; complete: boolean; rows: WeeklySales[] }; wishlist?: WeeklyWishlist };
export type WeeklyReport = { week_start: string; created_at: string; headline: string; data: WeeklyData; secret?: WeeklySecret };

const MAX_GAMES = 15, MAX_COMPETITORS = 10, MAX_NEWS = 10;
const DECISION_LABEL: Record<string, string> = { kell: 'Döntés: Kell', nem_kell: 'Döntés: Nem kell', tovabbi_adat: 'Döntés: További adat kell', erdekel: 'Felderítés: Érdekel', nem_erdekel: 'Felderítés: Nem érdekel' };

/** A riport hete: az előző hétfő 0:00-tól ennek a hétnek a hétfő 0:00-jáig (Budapest), és mikortól készülhet (ez a hétfő, `at`). */
export function reportWeek(now: Date, at = '08:30') {
  const p = budapestParts(now);
  const back = (p.wd + 6) % 7;                          // hétfő = 0
  const [h, m] = at.split(':').map(Number);
  const thisMon = fromBudapest(p.y, p.mo, p.d - back, 0, 0);
  const prevMon = fromBudapest(p.y, p.mo, p.d - back - 7, 0, 0);
  return {
    weekStart: budapestDay(prevMon), weekEnd: budapestDay(fromBudapest(p.y, p.mo, p.d - back - 1, 12, 0)),
    from: prevMon, to: thisMon, dueAt: fromBudapest(p.y, p.mo, p.d - back, h, m),
  };
}

/** Rövid fő mondat – ez megy az értesítésbe is (bizalmas szám nincs benne). */
export function weeklyHeadline(d: Pick<WeeklyData, 'mail' | 'gamesTotal' | 'decisions' | 'competitorsTotal' | 'competitorPrices' | 'competitorNewsTotal'>): string {
  const dec = d.decisions.kell + d.decisions.nemKell + d.decisions.tovabbiAdat;
  const prices = d.competitorPrices?.length ?? 0, news = d.competitorNewsTotal ?? 0;
  return [`Múlt héten ${d.mail.inbound} levél jött, ${d.mail.outbound} ment ki (${d.mail.auto} magától)`,
    `${d.gamesTotal} játéknál történt valami`, d.mail.pitches ? `${d.mail.pitches} új játékbeküldés` : '',
    dec ? `${dec} játékdöntés` : '', d.competitorsTotal ? `${d.competitorsTotal} versenytárs értékelésszáma változott` : '',
    prices ? `${prices} versenytárs ára változott` : '', news ? `${news} versenytárs-bejelentés` : ''].filter(Boolean).join(', ') + '.';
}

export async function buildWeeklyReport(now = new Date(), at = '08:30'): Promise<{ data: WeeklyData; secret: WeeklySecret }> {
  const w = reportWeek(now, at);
  const P = [w.from, w.to];
  const mail = (await q1<WeeklyData['mail']>(`SELECT
      (SELECT count(*) FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE m.direction = 'in' AND m.sent_at >= $1 AND m.sent_at < $2 AND t.category = 'normal' AND NOT t.internal)::int AS inbound,
      (SELECT count(*) FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE m.direction = 'out' AND m.sent_at >= $1 AND m.sent_at < $2 AND NOT t.internal)::int AS outbound,
      (SELECT count(*) FROM auto_sends s WHERE NOT s.dry_run AND s.status IN ('elkuldve', 'ellenorzes_alatt') AND s.created_at >= $1 AND s.created_at < $2)::int AS auto,
      (SELECT count(*) FROM mail_threads t WHERE t.is_pitch AND t.first_seen_at >= $1 AND t.first_seen_at < $2)::int AS pitches`, P))!;

  // játékonkénti levelek (a játékhoz kötött, nem rejtett levelezésekből)
  const mailRows = await q<{ game_id: string; inbound: number; outbound: number }>(`SELECT t.game_id,
      count(*) FILTER (WHERE m.direction = 'in')::int AS inbound, count(*) FILTER (WHERE m.direction = 'out')::int AS outbound
     FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
    WHERE t.game_id IS NOT NULL AND t.hidden_at IS NULL AND NOT t.internal AND m.sent_at >= $1 AND m.sent_at < $2 GROUP BY t.game_id`, P);
  // Publisher Score: a hét eleji és a hét végi utolsó pont (ugyanúgy kerekítve, mint mindenhol: shownScore)
  const scoreRows = await q<{ gid: string; kind: 'elotte' | 'vegen'; score_min: string; score_max: string }>(`
    WITH s AS (SELECT coalesce(s.game_id, t.game_id) AS gid, s.created_at, s.score_min, s.score_max FROM publisher_scores s LEFT JOIN mail_threads t ON t.id = s.thread_id)
    SELECT DISTINCT ON (gid, w) gid, w AS kind, score_min, score_max FROM (
      SELECT gid, 'elotte' AS w, created_at, score_min, score_max FROM s WHERE gid IS NOT NULL AND created_at < $1
      UNION ALL SELECT gid, 'vegen', created_at, score_min, score_max FROM s WHERE gid IS NOT NULL AND created_at < $2) x
    WHERE gid IN (SELECT gid FROM s WHERE created_at >= $1 AND created_at < $2)
    ORDER BY gid, w, created_at DESC`, P);
  const decRows = await q<{ game_id: string; decision: string; at: Date }>(`
    SELECT t.game_id, d.decision, d.created_at AS at FROM publisher_decisions d JOIN mail_threads t ON t.id = d.thread_id WHERE t.game_id IS NOT NULL AND d.created_at >= $1 AND d.created_at < $2
    UNION ALL SELECT game_id, decision, decided_at FROM game_scout_decisions WHERE decision IS NOT NULL AND decided_at >= $1 AND decided_at < $2
    ORDER BY at`, P);

  const ids = [...new Set([...mailRows.map((r) => r.game_id), ...scoreRows.map((r) => r.gid), ...decRows.map((r) => r.game_id)])];
  const names = ids.length ? await q<{ id: string; name: string; merged_into: string | null; deleted: boolean; origin: string }>(
    `SELECT id, name, merged_into, deleted_at IS NOT NULL AS deleted, origin FROM games WHERE id = ANY($1)`, [ids]) : [];
  const games: WeeklyGame[] = names.filter((g) => !g.merged_into && !g.deleted && g.origin !== 'versenytars').map((g) => {
    const mr = mailRows.find((r) => r.game_id === g.id);
    const sb = scoreRows.find((r) => r.gid === g.id && r.kind === 'elotte'), sa = scoreRows.find((r) => r.gid === g.id && r.kind === 'vegen');
    return { gameId: g.id, name: g.name, inbound: mr?.inbound ?? 0, outbound: mr?.outbound ?? 0,
      scoreBefore: sb ? shownScore(Number(sb.score_min), Number(sb.score_max)) : null, scoreAfter: sa ? shownScore(Number(sa.score_min), Number(sa.score_max)) : null,
      decisions: decRows.filter((d) => d.game_id === g.id).map((d) => DECISION_LABEL[d.decision] ?? d.decision) };
  }).sort((a, b) => b.decisions.length - a.decisions.length || (b.inbound + b.outbound) - (a.inbound + a.outbound) || a.name.localeCompare(b.name));
  const decisions = { kell: 0, nemKell: 0, tovabbiAdat: 0, erdekel: 0, nemErdekel: 0 };
  for (const d of decRows) {
    if (d.decision === 'kell') decisions.kell++; else if (d.decision === 'nem_kell') decisions.nemKell++; else if (d.decision === 'tovabbi_adat') decisions.tovabbiAdat++;
    else if (d.decision === 'erdekel') decisions.erdekel++; else if (d.decision === 'nem_erdekel') decisions.nemErdekel++;
  }

  // versenytársak (7.1): a hét eleji (a hét kezdete előtti 3 napon belüli) és a hét végi Steam-pillanatkép, csak azonos szűréssel
  const comp = await q<WeeklyCompetitor>(`
    SELECT g.id AS "gameId", g.name, a.day::text AS "fromDay", b.day::text AS "toDay", a.reviews_total AS "reviewsFrom", b.reviews_total AS "reviewsTo",
      b.reviews_total - a.reviews_total AS delta, a.positive_pct::float AS "pctFrom", b.positive_pct::float AS "pctTo"
     FROM games g
     JOIN LATERAL (SELECT day, reviews_total, positive_pct, filter FROM game_metrics WHERE game_id = g.id AND store = 'steam' AND reviews_total IS NOT NULL
        AND day <= $1::date AND day >= $1::date - 3 ORDER BY day DESC LIMIT 1) a ON true
     JOIN LATERAL (SELECT day, reviews_total, positive_pct FROM game_metrics WHERE game_id = g.id AND store = 'steam' AND reviews_total IS NOT NULL
        AND day <= $2::date AND day > $1::date AND coalesce(filter, '') = coalesce(a.filter, '') ORDER BY day DESC LIMIT 1) b ON true
    WHERE g.origin = 'versenytars' AND g.merged_into IS NULL AND g.deleted_at IS NULL AND b.reviews_total <> a.reviews_total
    ORDER BY abs(b.reviews_total - a.reviews_total) DESC, g.name`, [w.weekStart, w.weekEnd]);

  // versenytárs-ár: ugyanaz az ablak, mint az értékeléseknél, de csak azonos pénznemű pillanatképek között (nincs átváltás)
  const prices = (await q<WeeklyPrice & { priceFrom: string; priceTo: string }>(`
    SELECT g.id AS "gameId", g.name, a.day::text AS "fromDay", b.day::text AS "toDay", a.currency, a.final_price::text AS "priceFrom", b.final_price::text AS "priceTo",
      a.discount_pct AS "discountFrom", b.discount_pct AS "discountTo"
     FROM games g
     JOIN LATERAL (SELECT day, final_price, discount_pct, currency FROM game_metrics WHERE game_id = g.id AND store = 'steam' AND final_price IS NOT NULL AND currency IS NOT NULL
        AND day <= $1::date AND day >= $1::date - 3 ORDER BY day DESC LIMIT 1) a ON true
     JOIN LATERAL (SELECT day, final_price, discount_pct FROM game_metrics WHERE game_id = g.id AND store = 'steam' AND final_price IS NOT NULL AND currency = a.currency
        AND day <= $2::date AND day > $1::date ORDER BY day DESC LIMIT 1) b ON true
    WHERE g.origin = 'versenytars' AND g.merged_into IS NULL AND g.deleted_at IS NULL
      AND (b.final_price <> a.final_price OR coalesce(b.discount_pct, 0) <> coalesce(a.discount_pct, 0))
    ORDER BY g.name`, [w.weekStart, w.weekEnd])).map((r) => ({ ...r, priceFrom: Number(r.priceFrom), priceTo: Number(r.priceTo) }));
  // a héten megjelent hivatalos Steam-bejelentések (versenytársak)
  const news = await q<WeeklyNews>(`
    SELECT g.id AS "gameId", g.name, a.title, a.url, a.published_at AS "publishedAt" FROM game_announcements a JOIN games g ON g.id = a.game_id
    WHERE g.origin = 'versenytars' AND g.merged_into IS NULL AND g.deleted_at IS NULL AND a.published_at >= $1 AND a.published_at < $2
    ORDER BY a.published_at DESC, g.name`, P);
  // marketing: a héten rögzített (nem visszavont, nem jóváhagyásra váró / elutasított) tételek; a visszatérítés levonódik
  const mk = await q<{ game_id: string; name: string; status: keyof WeeklyMarketing['byStatus']; huf: string; n: number }>(`
    SELECT e.game_id, g.name, e.status, sum(e.amount_huf)::text AS huf, count(*)::int AS n FROM marketing_entries e JOIN games g ON g.id = e.game_id
    WHERE e.cancelled_at IS NULL AND e.approval NOT IN ('var', 'elutasitva') AND e.created_at >= $1 AND e.created_at < $2
    GROUP BY e.game_id, g.name, e.status`, P);
  const mkWait = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM marketing_entries WHERE cancelled_at IS NULL AND approval = 'var' AND created_at >= $1 AND created_at < $2`, P))!.n;
  const byStatus: WeeklyMarketing['byStatus'] = { tervezett: 0, lekotott: 0, elkoltott: 0, visszaterites: 0 };
  const mkGames = new Map<string, { gameId: string; name: string; netHuf: number; entries: number }>();
  for (const r of mk) {
    const v = Number(r.huf);
    byStatus[r.status] += v;
    const gm = mkGames.get(r.game_id) ?? { gameId: r.game_id, name: r.name, netHuf: 0, entries: 0 };
    gm.netHuf += r.status === 'visszaterites' ? -v : v; gm.entries += r.n;
    mkGames.set(r.game_id, gm);
  }
  const marketing: WeeklyMarketing = { totalHuf: byStatus.tervezett + byStatus.lekotott + byStatus.elkoltott - byStatus.visszaterites, byStatus, waiting: mkWait,
    games: [...mkGames.values()].sort((a, b) => b.netHuf - a.netHuf || a.name.localeCompare(b.name)) };

  const secret: WeeklySecret = { sales: await weeklySales(w.weekStart, w.weekEnd), wishlist: await weeklyWishlist(w.weekStart, w.weekEnd) };

  return {
    data: { weekStart: w.weekStart, weekEnd: w.weekEnd, at: now.toISOString(), mail, decisions,
      games: games.slice(0, MAX_GAMES), gamesTotal: games.length, competitors: comp.slice(0, MAX_COMPETITORS), competitorsTotal: comp.length,
      competitorPrices: prices.slice(0, MAX_COMPETITORS), competitorNews: news.slice(0, MAX_NEWS), competitorNewsTotal: news.length, marketing },
    secret,
  };
}

/**
 * BIZALMAS: saját Steam-eladás a hét napjaira (a Steam napja csendes-óceáni idő) és az előző hétre.
 * Hétfő 8:30-kor (Budapest) a Steam vasárnapja még tart (LA-ban vasárnap éjjel van) – ezért a riport eladási része eleinte nem teljes,
 * és a `recentWeeklyReports` adminnak frissíti, amíg teljes nem lesz.
 */
export async function weeklySales(weekStart: string, weekEnd: string): Promise<WeeklySecret['sales']> {
  const coverage = await steamCoverageDay();
  const sales = coverage ? await q<{ appid: string; name: string | null; game_id: string | null; units: number; usd: string; prev_units: number; prev_usd: string }>(`
    SELECT r.primary_appid::text AS appid, coalesce(g.name, nm.name) AS name, g.id AS game_id,
      coalesce(sum(r.net_units_sold) FILTER (WHERE r.date >= $1::date AND coalesce(r.line_item_type, '') !~* 'micro'), 0)::int AS units,
      coalesce(sum(r.net_sales_usd) FILTER (WHERE r.date >= $1::date), 0)::text AS usd,
      coalesce(sum(r.net_units_sold) FILTER (WHERE r.date < $1::date AND coalesce(r.line_item_type, '') !~* 'micro'), 0)::int AS prev_units,
      coalesce(sum(r.net_sales_usd) FILTER (WHERE r.date < $1::date), 0)::text AS prev_usd
     FROM steam_fin_rows r
     LEFT JOIN steam_fin_names nm ON nm.kind = 'app' AND nm.ref = r.primary_appid::text
     LEFT JOIN LATERAL (SELECT gg.id, gg.name FROM game_links l JOIN games gg ON gg.id = l.game_id
        WHERE l.kind = 'steam' AND l.external_id = r.primary_appid::text AND gg.merged_into IS NULL AND gg.deleted_at IS NULL AND gg.origin <> 'versenytars' LIMIT 1) g ON true
    WHERE r.date BETWEEN $1::date - 7 AND $2::date AND r.primary_appid IS NOT NULL
    GROUP BY 1, 2, 3`, [weekStart, weekEnd]) : [];
  const round2 = (x: number) => Math.round(x * 100) / 100;
  const salesRows: WeeklySales[] = sales.map((r) => ({ appid: r.appid, name: r.name ?? `Steam ${r.appid}`, gameId: r.game_id, units: r.units, usd: round2(Number(r.usd)), prevUnits: r.prev_units, prevUsd: round2(Number(r.prev_usd)) }))
    .filter((r) => r.units || r.usd || r.prevUnits || r.prevUsd)
    .sort((a, b) => b.usd - a.usd || a.name.localeCompare(b.name));

  return { coverage, complete: !!coverage && coverage >= weekEnd, rows: salesRows };
}

/**
 * BIZALMAS: saját Steam-kívánságlista a hét napjaira (GMT nap, a Steam leírása szerint) és az előző hétre, minden saját alkalmazásra összesítve.
 * A lefedettség az alkalmazások közös utolsó napja (ahol mind megvan); amíg az nem éri el a hét végét, a rész nem teljes.
 */
export async function weeklyWishlist(weekStart: string, weekEnd: string): Promise<WeeklyWishlist | undefined> {
  const cov = await q1<{ last: string | null; apps: number }>(`SELECT min(last)::text AS last, count(*)::int AS apps FROM (SELECT appid, max(date) AS last FROM steam_wl_days GROUP BY appid) x`);
  if (!cov?.apps) return undefined;
  const r = (await q1<Record<string, number>>(`SELECT
      coalesce(sum(adds) FILTER (WHERE date >= $1::date), 0)::int AS adds, coalesce(sum(deletes) FILTER (WHERE date >= $1::date), 0)::int AS deletes,
      coalesce(sum(purchases) FILTER (WHERE date >= $1::date), 0)::int AS purchases, coalesce(sum(gifts) FILTER (WHERE date >= $1::date), 0)::int AS gifts,
      coalesce(sum(adds) FILTER (WHERE date < $1::date), 0)::int AS p_adds, coalesce(sum(deletes) FILTER (WHERE date < $1::date), 0)::int AS p_deletes,
      coalesce(sum(purchases) FILTER (WHERE date < $1::date), 0)::int AS p_purchases, coalesce(sum(gifts) FILTER (WHERE date < $1::date), 0)::int AS p_gifts
     FROM steam_wl_days WHERE date BETWEEN $1::date - 7 AND $2::date`, [weekStart, weekEnd]))!;
  return { coverage: cov.last, complete: !!cov.last && cov.last >= weekEnd, adds: r.adds, deletes: r.deletes, purchases: r.purchases, gifts: r.gifts,
    prev: { adds: r.p_adds, deletes: r.p_deletes, purchases: r.p_purchases, gifts: r.p_gifts } };
}

/**
 * Hétfőn `at` (alapból 8:30, Budapest) után EGYSZER az előző hétről (a hét első napja az elsődleges kulcs). Ha a hétfői futás kimaradt
 * (pl. a szerver nem futott), a hét későbbi napján pótolja. Értesítés Admin / Csapattagnak + push; a bizalmas rész nincs benne.
 */
export async function weeklyReportTick(now = new Date(), at = process.env.WEEKLY_REPORT_TIME ?? '08:30'): Promise<{ sent: boolean; headline?: string }> {
  const w = reportWeek(now, at);
  if (now < w.dueAt) return { sent: false };
  if (await q1('SELECT 1 FROM weekly_reports WHERE week_start = $1', [w.weekStart])) return { sent: false };
  const { data, secret } = await buildWeeklyReport(now, at);
  const headline = weeklyHeadline(data);
  const ins = await q(`INSERT INTO weekly_reports (week_start, headline, data, secret) VALUES ($1, $2, $3, $4) ON CONFLICT (week_start) DO NOTHING RETURNING week_start`,
    [w.weekStart, headline, JSON.stringify(data), JSON.stringify(secret)]);
  if (!ins.length) return { sent: false };      // párhuzamos futás: más már elkészítette
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/ma?heti=1' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['📅 Heti játékriport', headline]);
  await pushToAll({ title: '📅 Heti játékriport', body: headline, url: '/ma?heti=1' });
  return { sent: true, headline };
}

/** A legutóbbi riportok (legfrissebb elöl). A bizalmas rész csak adminnak (másnak le sem kérjük). */
export async function recentWeeklyReports(admin: boolean, limit = 4): Promise<WeeklyReport[]> {
  const rows = await q<WeeklyReport>(`SELECT week_start::text AS week_start, created_at, headline, data${admin ? ', secret' : ''} FROM weekly_reports ORDER BY week_start DESC LIMIT $1`, [limit]);
  if (!admin) return rows;
  let cov: { v: string | null } | undefined;
  // a riport készítésekor még nem teljes eladási részt frissítjük (és elmentjük), amíg a Steam-adat a hét végéig meg nem érkezik
  for (const r of rows) {
    // kívánságlista (2026-12-19-től): amíg nem teljes, frissítjük (olcsó, legfeljebb 14 nap összege)
    if (r.secret?.wishlist && !r.secret.wishlist.complete) {
      const wl = await weeklyWishlist(r.week_start, r.data.weekEnd);
      if (wl && JSON.stringify(wl) !== JSON.stringify(r.secret.wishlist)) {
        r.secret = { ...r.secret, wishlist: wl };
        await q(`UPDATE weekly_reports SET secret = $2 WHERE week_start = $1`, [r.week_start, JSON.stringify(r.secret)]);
      }
    }
    if (!r.secret?.sales || r.secret.sales.complete) continue;
    // QA 2026-12-19: csak ha a Steam-adat azóta bővült – különben (pl. tartósan hiányzó nap) ne számoljon újra minden betöltéskor
    cov ??= { v: await steamCoverageDay() };
    if (cov.v === r.secret.sales.coverage) continue;
    const sales = await weeklySales(r.week_start, r.data.weekEnd);
    if (JSON.stringify(sales) === JSON.stringify(r.secret.sales)) continue;
    r.secret = { ...r.secret, sales };
    await q(`UPDATE weekly_reports SET secret = $2 WHERE week_start = $1`, [r.week_start, JSON.stringify(r.secret)]);
  }
  return rows;
}
