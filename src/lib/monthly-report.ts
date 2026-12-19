import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { pushToUsers } from './push';
import { budapestDay } from './time';
import { addDays, steamCoverageDay } from './steam-financial';

/**
 * Havi elemzés (leírás 15. + 14.1): az app kiszámolja a tényeket a saját adatokból (Steam-eladás, kívánságlista, kiment tartalmak),
 * a chat (Claude) megírja a szöveget, az app ellenőrzi, hogy minden szám a tényekből jön. BIZALMAS – csak admin.
 * Ok-okozatot nem állítunk: a tartalom és az eladás együttmozgása nem bizonyítja, hogy a tartalom okozta.
 * Havi futás: minden hónap 2-án (ha hétvége: az utána következő hétfőn), Budapest szerint 6 óra után, az előző hónapra; addig „próba-elemzés” (demo) bármikor kérhető.
 */
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (cur: number | null, prev: number | null) => (cur === null || prev === null || prev === 0 ? null : r1(((cur - prev) / Math.abs(prev)) * 100));
const n = (x: unknown) => (x === null || x === undefined ? null : Number(x));
export const monthStart = (s: string) => { const m = /^(\d{4})-(\d{2})/.exec(s); if (!m) throw new Error('Érvénytelen hónap.'); return `${m[1]}-${m[2]}-01`; };
export const addMonths = (s: string, k: number) => { const d = new Date(`${monthStart(s)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + k); return d.toISOString().slice(0, 10); };
const daysIn = (s: string) => Math.round((new Date(`${addMonths(s, 1)}T00:00:00Z`).getTime() - new Date(`${monthStart(s)}T00:00:00Z`).getTime()) / 86_400_000);

type Sales = { units: number | null; returned: number | null; netUnits: number | null; grossUsd: number | null; returnsUsd: number | null; taxUsd: number | null; netUsd: number | null; days: number };
async function salesBy(from: string, to: string) {
  return q<{ appid: string; units: number | null; returned: number | null; net_units: number | null; gross: string | null; returns: string | null; tax: string | null; net: string | null; days: number }>(
    `SELECT primary_appid::text AS appid, sum(gross_units_sold)::int AS units, sum(gross_units_returned)::int AS returned, sum(net_units_sold)::int AS net_units,
        sum(gross_sales_usd)::text AS gross, sum(gross_returns_usd)::text AS returns, sum(net_tax_usd)::text AS tax, sum(net_sales_usd)::text AS net, count(DISTINCT date)::int AS days
       FROM steam_fin_rows WHERE date >= $1 AND date < $2 AND primary_appid > 0 GROUP BY 1`, [from, to]);
}
const toSales = (r: Awaited<ReturnType<typeof salesBy>>[number] | undefined): Sales | null => r ? {
  units: n(r.units), returned: n(r.returned), netUnits: n(r.net_units), grossUsd: r.gross === null ? null : r2(Number(r.gross)), returnsUsd: r.returns === null ? null : r2(Number(r.returns)),
  taxUsd: r.tax === null ? null : r2(Number(r.tax)), netUsd: r.net === null ? null : r2(Number(r.net)), days: r.days } : null;
async function wlBy(from: string, to: string) {
  return q<{ appid: string; adds: number | null; deletes: number | null; purchases: number | null; gifts: number | null; days: number }>(
    `SELECT appid::text, sum(adds)::int AS adds, sum(deletes)::int AS deletes, sum(purchases)::int AS purchases, sum(gifts)::int AS gifts, count(*)::int AS days
       FROM steam_wl_days WHERE date >= $1 AND date < $2 GROUP BY 1`, [from, to]);
}

/** A hónap tényei – minden szám az adatbázisból, kerekítve; hiányzó adat null. */
export async function buildFacts(monthIn: string, now = new Date()) {
  const month = monthStart(monthIn);
  const next = addMonths(month, 1), prev = addMonths(month, -1), yearAgo = addMonths(month, -12);
  const today = budapestDay(now);
  // QA 2026-12-19: a hónap csak akkor „lezárt”, ha a Steam-adat is megérkezett a hónap utolsó napjáig (csendes-óceáni idő); ha a Steamtől nincs adat, a naptár dönt
  const steamUntil = await steamCoverageDay();
  const lastDay = addDays(next, -1);
  const complete = next <= today && (steamUntil === null || steamUntil >= lastDay);
  const [cur, prv, ya, wlCur, wlPrv, names, links, coverage, wlCoverage] = await Promise.all([
    salesBy(month, next), salesBy(prev, month), salesBy(yearAgo, addMonths(yearAgo, 1)), wlBy(month, next), wlBy(prev, month),
    q<{ ref: string; name: string }>(`SELECT ref, name FROM steam_fin_names WHERE kind = 'app'`),
    q<{ appid: string; game_id: string; game: string }>(`SELECT l.external_id AS appid, g.id AS game_id, g.name AS game FROM game_links l JOIN games g ON g.id = l.game_id
        WHERE l.kind = 'steam' AND l.external_id ~ '^[0-9]+$' AND g.deleted_at IS NULL AND g.merged_into IS NULL AND g.origin <> 'versenytars'`),
    q1<{ done: number; first: string | null; last: string | null }>(`SELECT count(*)::int AS done, min(date)::text AS first, max(date)::text AS last FROM steam_fin_dates WHERE status = 'done' AND date >= $1 AND date < $2`, [month, next]),
    q1<{ days: number }>(`SELECT count(DISTINCT date)::int AS days FROM steam_wl_days WHERE date >= $1 AND date < $2`, [month, next]),
  ]);
  const nameOf = (a: string) => links.find((l) => l.appid === a)?.game ?? names.find((x) => x.ref === a)?.name ?? null;
  const apps = [...new Set([...cur, ...prv].map((r) => r.appid).concat(wlCur.map((w) => w.appid)))];
  const countries = await q<{ appid: string; country: string; net: string }>(
    `SELECT primary_appid::text AS appid, coalesce(country_code, '?') AS country, sum(net_sales_usd)::text AS net FROM steam_fin_rows WHERE date >= $1 AND date < $2 AND primary_appid > 0 GROUP BY 1, 2`, [month, next]);
  const perApp = apps.map((a) => {
    const s = toSales(cur.find((r) => r.appid === a)), p = toSales(prv.find((r) => r.appid === a)), y = toSales(ya.find((r) => r.appid === a));
    const w = wlCur.find((r) => r.appid === a) ?? null, wp = wlPrv.find((r) => r.appid === a) ?? null;
    const cs = countries.filter((c) => c.appid === a).map((c) => ({ country: c.country, netUsd: r2(Number(c.net)) })).sort((x, z) => z.netUsd - x.netUsd);
    const total = cs.reduce((t, c) => t + c.netUsd, 0);
    return {
      appid: a, name: nameOf(a), gameId: links.find((l) => l.appid === a)?.game_id ?? null,
      sales: s, previousMonth: p, sameMonthLastYear: y,
      change: { netUsdPct: pct(s?.netUsd ?? null, p?.netUsd ?? null), unitsPct: pct(s?.units ?? null, p?.units ?? null), netUsdVsLastYearPct: pct(s?.netUsd ?? null, y?.netUsd ?? null) },
      refundRatePct: s?.units && s.returned !== null ? r1((Math.abs(s.returned) / s.units) * 100) : null,
      topCountries: total > 0 ? cs.slice(0, 5).map((c) => ({ ...c, sharePct: r1((c.netUsd / total) * 100) })) : [],
      wishlist: w ? { adds: n(w.adds), deletes: n(w.deletes), purchases: n(w.purchases), gifts: n(w.gifts), days: w.days } : null,
      wishlistPrevious: wp ? { adds: n(wp.adds), deletes: n(wp.deletes), purchases: n(wp.purchases), gifts: n(wp.gifts), days: wp.days } : null,
      wishlistAddsChangePct: pct(n(w?.adds), n(wp?.adds)),
    };
  }).sort((x, y) => (y.sales?.netUsd ?? 0) - (x.sales?.netUsd ?? 0));

  // kiment tartalmak: a hónapban megjelentek + a régebbiek havi növekedése (csak ahol van mérés a hónap elején és végén)
  // a hónap határai Budapest szerint (téli/nyári időszámítás az adatbázisból)
  const b = (await q1<{ s: string; e: string }>(`SELECT to_char(($1::date::timestamp AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS s,
      to_char(($2::date::timestamp AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS e`, [month, next]))!;
  const startTs = b.s, endTs = b.e;
  const ISO = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
  const posts = await q<{ id: string; platform: string; url: string; title: string | null; game: string | null; game_id: string | null; published_at: string | null }>(
    `SELECT p.id, p.platform, p.url, p.title, g.name AS game, p.game_id, ${ISO('p.published_at')} AS published_at FROM content_posts p LEFT JOIN games g ON g.id = p.game_id
      WHERE p.deleted_at IS NULL AND (p.published_at IS NULL OR p.published_at < $1::timestamptz)`, [endTs]);
  const snaps = posts.length ? await q<{ post_id: string; measured_at: string; views: string | null; likes: string | null; comments: string | null; shares: string | null; saves: string | null }>(
    `SELECT post_id, ${ISO('measured_at')} AS measured_at, views, likes, comments, shares, saves FROM content_metrics WHERE post_id = ANY($1) AND measured_at < $2::timestamptz ORDER BY measured_at`, [posts.map((p) => p.id), endTs]) : [];
  // mérések posztonként, időrendben (a lekérdezés már rendez) – így nem kell minden posztnál az összes mérést végignézni
  const byPost = new Map<string, typeof snaps>();
  for (const s of snaps) { const l = byPost.get(s.post_id); if (l) l.push(s); else byPost.set(s.post_id, [s]); }
  const lastBefore = (id: string, ts: string) => { const l = byPost.get(id) ?? []; for (let i = l.length - 1; i >= 0; i--) if (l[i].measured_at < ts) return l[i]; return null; };
  const metricsOf = (s: (typeof snaps)[number] | null) => s ? { views: n(s.views), likes: n(s.likes), comments: n(s.comments), shares: n(s.shares), saves: n(s.saves), measuredAt: s.measured_at.slice(0, 10) } : null;
  const wlDaily = await q<{ appid: string; date: string; adds: number | null }>(`SELECT appid::text, date::text, adds FROM steam_wl_days WHERE date >= $1::date - 8 AND date < $2::date + 4`, [month, next]);
  const around = (gameId: string | null, published: string | null) => {
    const app = links.find((l) => l.game_id === gameId)?.appid;
    if (!app || !published) return null;
    const d0 = published.slice(0, 10);
    const val = (off: number) => { const d = new Date(`${d0}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + off); const k = d.toISOString().slice(0, 10); return wlDaily.find((w) => w.appid === app && w.date === k)?.adds ?? null; };
    const before = [-7, -6, -5, -4, -3, -2, -1].map(val), after = [0, 1, 2].map(val);
    if (before.some((x) => x === null) || after.some((x) => x === null)) return null;   // hiányos idősor: nem számolunk
    const sum = (xs: (number | null)[]) => xs.reduce<number>((t, x) => t + (x ?? 0), 0);
    return { appid: app, wishlistAddsPerDayBefore7: r1(sum(before) / 7), wishlistAddsPerDayAfter3: r1(sum(after) / 3) };
  };
  const inMonth = posts.filter((p) => p.published_at && p.published_at >= startTs).map((p) => ({
    platform: p.platform, title: p.title, game: p.game, url: p.url, publishedAt: p.published_at!.slice(0, 10), monthEnd: metricsOf(lastBefore(p.id, endTs)), wishlistAround: around(p.game_id, p.published_at),
  }));
  const older = posts.filter((p) => !p.published_at || p.published_at < startTs).map((p) => {
    const a = metricsOf(lastBefore(p.id, startTs)), z = metricsOf(lastBefore(p.id, endTs));
    return { platform: p.platform, title: p.title, game: p.game, url: p.url, publishedAt: p.published_at?.slice(0, 10) ?? null, viewsGainedInMonth: a?.views !== null && a?.views !== undefined && z?.views !== null && z?.views !== undefined && z.measuredAt > a.measuredAt ? z.views - a.views : null };
  }).filter((p) => p.viewsGainedInMonth !== null).sort((x, y) => (y.viewsGainedInMonth ?? 0) - (x.viewsGainedInMonth ?? 0));
  // platformonkénti összesítő – az app adja össze, mert a chat számot nem adhat össze (MONTHLY_RULES);
  // csak a mért értékek számítanak, a hiányzó mérés nem 0; platformok között nem összegzünk (a „nézés” nem azonos fogalom)
  const platforms = [...new Set([...inMonth.map((p) => p.platform), ...older.map((p) => p.platform)])].sort();
  const byPlatform = platforms.map((pl) => {
    const nw = inMonth.filter((p) => p.platform === pl), ol = older.filter((p) => p.platform === pl);
    const withViews = nw.filter((p) => p.monthEnd?.views !== null && p.monthEnd?.views !== undefined);
    return {
      platform: pl, publishedInMonth: nw.length,
      newPostsWithViews: withViews.length, newPostsViewsAtMonthEnd: withViews.length ? withViews.reduce((t, p) => t + p.monthEnd!.views!, 0) : null,
      olderPostsWithGain: ol.length, olderPostsViewsGained: ol.length ? ol.reduce((t, p) => t + p.viewsGainedInMonth!, 0) : null,
    };
  });
  const csv = await q<{ game: string | null; platform: string; units: number | null; net: string | null; currency: string | null }>(
    `SELECT g.name AS game, s.platform, s.units, s.net::text AS net, s.currency FROM sales_monthly s LEFT JOIN games g ON g.id = s.game_id WHERE s.month = $1 AND s.superseded_at IS NULL`, [month]);

  return {
    month: month.slice(0, 7), generatedAt: now.toISOString(), monthComplete: complete, daysInMonth: daysIn(month),
    coverage: { salesDaysLoaded: coverage?.done ?? 0, salesFirst: coverage?.first ?? null, salesLast: coverage?.last ?? null, wishlistDaysLoaded: wlCoverage?.days ?? 0,
      // a Steam csak a változott napokat adja – az eladás nélküli nap nem „hiányzik”; ez a nap a teljes adat vége (csendes-óceáni idő)
      steamCompleteUntil: steamUntil },
    notes: [
      'Az eladási napok a Steam szerint csendes-óceáni idő, a kívánságlista GMT szerinti nap.',
      'Összegek USD-ben, ahogy a Steam adja; a visszaküldés negatív szám.',
      complete ? 'A hónap lezárult.' : 'A hónap még nem zárult le: részleges adat.',
    ],
    apps: perApp,
    content: { publishedInMonth: inMonth, olderTopByViewsGained: older.slice(0, 10), byPlatform, postsTracked: posts.length },
    csvImports: csv.map((c) => ({ game: c.game, platform: c.platform, units: n(c.units), net: c.net === null ? null : r2(Number(c.net)), currency: c.currency })),
  };
}
export type Facts = Awaited<ReturnType<typeof buildFacts>>;

// ---------------------------------------------------------------------------------------------
// Kérés, havi ütemezés, chat-betöltés
// ---------------------------------------------------------------------------------------------
export async function requestReport(monthIn: string, kind: 'demo' | 'havi', userId: string | null, now = new Date()) {
  const month = monthStart(monthIn);
  if (month > budapestDay(now)) throw new Error('Jövőbeli hónapra nem kérhető elemzés.');
  const facts = await buildFacts(month, now);
  if (kind === 'havi') {
    const ex = await q1<{ id: string }>(`SELECT id FROM monthly_reports WHERE kind = 'havi' AND month = $1`, [month]);
    if (ex) return { id: ex.id, created: false };
  } else {
    // ugyanarra a hónapra már váró próba: a tényeket frissítjük, nem kérünk újat
    const ex = await q1<{ id: string }>(`UPDATE monthly_reports SET facts = $2, requested_at = now(), requested_by = $3 WHERE kind = 'demo' AND month = $1 AND status = 'chatre_var' RETURNING id`, [month, JSON.stringify(facts), userId]);
    if (ex) return { id: ex.id, created: false };
  }
  const r = (await q1<{ id: string }>(`INSERT INTO monthly_reports (month, kind, facts, requested_by) VALUES ($1, $2, $3, $4) RETURNING id`, [month, kind, JSON.stringify(facts), userId]))!;
  await audit({ userId, action: 'monthly_report_requested', entityType: 'monthly_report', entityId: r.id, details: { month: month.slice(0, 7), kind } });
  return { id: r.id, created: true };
}

/** A havi elemzés napja egy hónapban: 2-a; ha az hétvége, az utána következő hétfő (Dani döntése, 2026-12-11). */
export function monthlyRunDay(monthIn: string): string {
  const d2 = new Date(`${monthStart(monthIn).slice(0, 8)}02T00:00:00Z`);
  const dow = d2.getUTCDay();   // 0 = vasárnap, 6 = szombat
  d2.setUTCDate(d2.getUTCDate() + (dow === 6 ? 2 : dow === 0 ? 1 : 0));
  return d2.toISOString().slice(0, 10);
}
/** Az előző hónap havi elemzése a futás napján (Budapest, 6 óra után) vagy utána – egyszer. */
export async function monthlyDue(now = new Date()): Promise<string | null> {
  const day = budapestDay(now);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', hour: '2-digit', hour12: false }).format(now));
  const run = monthlyRunDay(day);
  if (day < run || (day === run && hour < 6)) return null;
  const prev = addMonths(day, -1);
  const ex = await q1(`SELECT 1 FROM monthly_reports WHERE kind = 'havi' AND month = $1`, [prev]);
  if (ex) return null;
  // QA 2026-12-19: ha a Steam-adat még nem ért el a hónap végéig, legfeljebb 3 napot várunk rá (utána részleges jelöléssel készül)
  const cov = await steamCoverageDay();
  if (cov !== null && cov < addDays(day.slice(0, 8) + '01', -1) && day <= addDays(run, 3)) return null;
  return prev;
}

export const MONTHLY_RULES = [
  'Magyarul írj, röviden, vezetői nyelven. A tények (facts) bizalmas saját adatok: máshova nem kerülhetnek.',
  'Számot CSAK a facts-ból írhatsz, változatlanul (kerekítés, átváltás, összeadás nélkül) – az app ellenőrzi, és amelyik szám nincs a tényekben, azt a szöveget elutasítja.',
  'Ok-okozatot ne állíts: a tartalom és az eladás/kívánságlista együttmozgása nem bizonyítja, hogy a tartalom okozta. Írd így: „együtt mozgott”, „utána nőtt”, „nem látszik összefüggés”.',
  'A számokat szóközös ezres tagolás nélkül írd, pontosan úgy, ahogy a facts-ban vannak, mert az ellenőrzés a számjegyeket veti össze.',
  'Ha a hónap nem zárult le, vagy kevés a nap / a mérés, mondd ki, hogy részleges vagy kicsi a minta. Hiányzó adatot ne pótolj és ne becsülj.',
  'A „wishlistAround” a megjelenés előtti 7 nap és utáni 3 nap napi átlagos új kívánságlistás száma – csak együttmozgás.',
  'A „content.byPlatform” platformonként összesít (az app számolta): a hónapban megjelent posztok száma, ezek nézése a hónap végén, és a régebbi posztok havi nézésnövekedése – csak a mért posztokból. A platformok nézésszámát ne hasonlítsd egymáshoz egy az egyben (az X-nél a „nézés” megjelenítés), és ne add össze őket.',
  'Ne ígérj és ne javasolj árazást, kedvezményt vagy publikálást automatikusan; a javaslatok belső javaslatok, ember dönt.',
];
export async function pendingMonthly() {
  return q<{ id: string; month: string; kind: string; requested_at: string }>(`SELECT id, to_char(month, 'YYYY-MM') AS month, kind, requested_at FROM monthly_reports WHERE status = 'chatre_var' ORDER BY requested_at LIMIT 5`);
}
export async function monthlyPayload(id: string) {
  const r = await q1<{ id: string; status: string; kind: string; month: string }>(`SELECT id, status, kind, month::text FROM monthly_reports WHERE id = $1`, [id]);
  if (!r || r.status !== 'chatre_var') return null;
  // a lekéréskor újraszámoljuk: így a kérés óta betöltött napok is benne vannak; az ellenőrzés ugyanezekhez a tényekhez mér
  const facts = await buildFacts(r.month);
  await q(`UPDATE monthly_reports SET facts = $2 WHERE id = $1 AND status = 'chatre_var'`, [r.id, JSON.stringify(facts)]);
  return { requestId: r.id, kind: r.kind, rules: MONTHLY_RULES, facts,
    output: 'POST /api/ingest/monthly – { requestId, summary, perApp[{appid, text}], content[], risks[], nextSteps[] }' };
}

export const MonthlyResult = z.object({
  requestId: z.string().uuid(),
  summary: z.string().min(20).max(2500),
  perApp: z.array(z.object({ appid: z.string().regex(/^\d+$/), text: z.string().min(1).max(1500) })).max(30).default([]),
  content: z.array(z.string().min(1).max(600)).max(8).default([]),
  risks: z.array(z.string().min(1).max(400)).max(6).default([]),
  nextSteps: z.array(z.string().min(1).max(400)).max(6).default([]),
});
export type MonthlyInput = z.infer<typeof MonthlyResult>;

/** A számellenőrzés forrása: a tények értékei – az azonosítók (játék-UUID), linkek és az időbélyeg számjegyei NEM számítanak ismert számnak. */
const NOT_A_SOURCE = new Set(['gameId', 'url', 'generatedAt']);
export function factValues(facts: unknown): string {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (v === null || v === undefined) return;
    if (typeof v === 'number' || typeof v === 'string') { out.push(String(v)); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!NOT_A_SOURCE.has(k)) walk(x);
  };
  walk(facts);
  return out.join(' ');
}

/**
 * Szám-ellenőrzés ÉRTÉK szerint: a szöveg minden száma (tizedesvesszővel vagy -ponttal) egyezzen egy ténybeli értékkel.
 * A „12,5” = 12.5; a „125” ettől különbözik (a számjegysor-összevetés ezt nem vette volna észre). Előjel nem számít.
 * Több elválasztós alak (pl. 2026.11.14) részenként, egész számként vetődik össze.
 */
const TOKEN = /\d+(?:[.,]\d+)*/g;
function valuesOf(text: string): number[][] {
  return [...text.matchAll(TOKEN)].map((m) => {
    const parts = m[0].split(/[.,]/);
    return parts.length === 2 ? [Number(`${parts[0]}.${parts[1]}`)] : parts.map(Number);
  });
}
export function unknownValues(texts: string[], sources: string[]): string[] {
  const known = new Set<number>();
  for (const s of sources) for (const vs of valuesOf(s)) for (const v of vs) known.add(v);
  const bad: string[] = [];
  for (const t of texts) for (const m of t.matchAll(TOKEN)) {
    const vs = valuesOf(m[0])[0];
    if (vs.some((v) => !known.has(v))) bad.push(m[0]);
  }
  return [...new Set(bad)];
}

export async function ingestMonthly(input: MonthlyInput, keyId: string): Promise<{ ok: boolean; reason?: string }> {
  const r = await q1<{ id: string; status: string; kind: string; month: string; facts: Facts }>(`SELECT id, status, kind, to_char(month, 'YYYY-MM') AS month, facts FROM monthly_reports WHERE id = $1`, [input.requestId]);
  if (!r) return { ok: false, reason: 'Nincs ilyen elemzéskérés.' };
  if (r.status !== 'chatre_var') return { ok: false, reason: 'Ez az elemzés már nem vár a chatre.' };
  const apps = new Set(r.facts.apps.map((a) => a.appid));
  const badApp = input.perApp.find((p) => !apps.has(p.appid));
  if (badApp) return { ok: false, reason: `Olyan appid-ről írtál, ami nincs a tényekben (${badApp.appid}).` };
  const texts = [input.summary, ...input.perApp.map((p) => p.text), ...input.content, ...input.risks, ...input.nextSteps];
  const bad = unknownValues(texts, [factValues(r.facts), MONTHLY_RULES.join(' ')]);
  if (bad.length) {
    await q(`UPDATE monthly_reports SET last_error = $2 WHERE id = $1`, [r.id, `Ismeretlen szám a szövegben: ${bad.slice(0, 5).join(', ')}`]);
    return { ok: false, reason: `A szövegben olyan szám szerepel, ami nincs a tényekben (${bad.slice(0, 5).join(', ')}). Csak a facts számait használd, változatlanul.` };
  }
  const done = await q(`UPDATE monthly_reports SET status = 'kesz', finished_at = now(), last_error = NULL, result = $2 WHERE id = $1 AND status = 'chatre_var' RETURNING id`,
    [r.id, JSON.stringify({ summary: input.summary, perApp: input.perApp, content: input.content, risks: input.risks, nextSteps: input.nextSteps })]);
  if (!done.length) return { ok: false, reason: 'Ez az elemzés már nem vár a chatre.' };
  await audit({ userId: null, action: 'monthly_report_ingested', entityType: 'monthly_report', entityId: r.id, details: { keyId, kind: r.kind } });
  // értesítés csak az adminoknak (bizalmas)
  const title = r.kind === 'havi' ? `Elkészült a havi elemzés (${r.month})` : `Elkészült a próba-elemzés (${r.month})`;
  const url = `/beallitasok/sajat-adatok/havi-elemzes?id=${r.id}`;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, $3 FROM users WHERE active AND role = 'admin'`, [title, 'Saját eladás, kívánságlista és kiment tartalmak.', url]).catch(() => {});
  const admins = await q<{ id: string }>(`SELECT id FROM users WHERE active AND role = 'admin'`);
  await pushToUsers(admins.map((a) => a.id), { title, body: 'Saját eladás, kívánságlista és kiment tartalmak.', url }).catch(() => {});
  return { ok: true };
}

export async function discardReport(id: string, userId: string) {
  const r = await q(`UPDATE monthly_reports SET status = 'elvetve', finished_at = now() WHERE id = $1 AND status = 'chatre_var' RETURNING id`, [id]);
  if (!r.length) throw new Error('Csak váró elemzés vethető el.');
  await audit({ userId, action: 'monthly_report_discarded', entityType: 'monthly_report', entityId: id });
}

export type ReportRow = { id: string; month: string; kind: 'demo' | 'havi'; status: string; facts: Facts; result: Omit<MonthlyInput, 'requestId'> | null; requested_at: string; finished_at: string | null; last_error: string | null };
export async function listReports(limit = 12): Promise<ReportRow[]> {
  return q<ReportRow>(`SELECT id, to_char(month, 'YYYY-MM') AS month, kind, status, facts, result, requested_at, finished_at, last_error FROM monthly_reports ORDER BY requested_at DESC LIMIT $1`, [limit]);
}
