/**
 * A Ma oldal második csemposora (Dani 2026-12-18): az utolsó 7 nap új talált játékai, új talált creatorai és a kiment saját tartalmak.
 * A csempe száma és a mögötte lévő lista ugyanabból a lekérdezésből jön (WEEK_SQL), így mindig egyezik.
 * Csak olvas: levelet, feladatot, megkeresést nem hoz létre.
 */
import { q, q1 } from './db';
import { SCOUT_BASE_SQL } from './games';
import { SCOUT_BIG_SQL, SCOUT_PASSED_AT_SQL, SCOUT_PASSED_SQL } from './scout-filter';
import { WEEK_KINDS, type WeekKind } from './kpi-info';
import { CHANNEL_LABEL, type Channel } from './influencers/util';
import { PLATFORM_LABEL, type Platform } from './content/shared';
import type { KpiRow } from './overview';

export const WEEK_SQL: Record<WeekKind, string> = {
  // Dani 2026-12-25 („csak olyan játék érkezzen be, aki átmegy a szűrőn”): átment az első szűrésen, és az utolsó 7 napban ment át először;
  // a felderítés (bolti) és a projektkereső találata – VR-játék (SCOUT_BASE_SQL), nincs levelezés, nem „Nem érdekel”; a kézi / CSV nem „talált”
  ujjatek: `SELECT 'jatek' AS type, g.id::text AS id, '/jatekok/' || g.id AS href, g.name AS title,
      concat_ws(' · ', nullif(array_to_string(g.platforms, ', '), ''), nullif(g.developer, ''),
        CASE WHEN EXISTS (SELECT 1 FROM project_leads pl WHERE pl.game_id = g.id) THEN 'projektkereső' ELSE 'bolti felderítés' END) AS sub,
      ${SCOUT_PASSED_AT_SQL} AS at, false AS unread, (g.scout_decision IS NOT NULL) AS decided,
      (SELECT ARRAY[sr.score_min + sr.score_max, sr.score_min] FROM publisher_scores sr WHERE sr.game_id = g.id AND sr.thread_id IS NULL ORDER BY sr.created_at DESC LIMIT 1) AS rank
    FROM games g
    WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin = 'scout' AND ${SCOUT_PASSED_AT_SQL} > now() - interval '7 days' AND ${SCOUT_PASSED_SQL} AND NOT ${SCOUT_BIG_SQL}
      AND g.scout_decision IS DISTINCT FROM 'nem_erdekel' AND ${SCOUT_BASE_SQL}`,
  // először megtalált creator (known = false), csatornánként egyszer; a CSV-import és a próbaadat nem „talált”
  ujcreator: `SELECT x.* FROM (SELECT DISTINCT ON (r.channel, r.norm_key) 'creator' AS type, r.id::text AS id, '/kreatorok/kereses/' || r.search_id AS href,
      r.name AS title, r.channel AS sub, r.created_at AS at, false AS unread, r.followers
    FROM influencer_results r JOIN influencer_searches s ON s.id = r.search_id
    WHERE NOT r.known AND NOT s.demo AND s.kind <> 'import' AND r.created_at > now() - interval '7 days'
    ORDER BY r.channel, r.norm_key, r.created_at) x`,
  // a posztnapló saját posztjai, megjelenés az utolsó 7 napban (jövőbeli időpont nem számít)
  tartalom: `SELECT 'tartalom' AS type, c.id::text AS id, CASE WHEN c.game_id IS NOT NULL THEN '/tartalmak?game=' || c.game_id ELSE '/tartalmak' END AS href,
      coalesce(nullif(c.title, ''), c.url) AS title, c.platform AS sub, c.published_at AS at, false AS unread, g.name AS game
    FROM content_posts c LEFT JOIN games g ON g.id = c.game_id
    WHERE c.deleted_at IS NULL AND c.published_at > now() - interval '7 days' AND c.published_at <= now()`,
};

export type WeekCounts = Record<WeekKind, number>;

export async function weekCounts(): Promise<WeekCounts> {
  const r = await q1<WeekCounts>(`SELECT ${WEEK_KINDS.map((k) => `(SELECT count(*) FROM (${WEEK_SQL[k]}) w)::int AS ${k}`).join(', ')}`);
  return { ujjatek: r?.ujjatek ?? 0, ujcreator: r?.ujcreator ?? 0, tartalom: r?.tartalom ?? 0 };
}

const fmtInt = (n: number) => new Intl.NumberFormat('hu-HU').format(n);

/** A csempe mögötti lista: legfrissebb elöl; a talált játékoknál a legígéretesebb (Dani 2026-12-29; ugyanaz a pont, mint a Keresőben), a már eldöntött a végén. */
export async function weekList(kind: WeekKind): Promise<KpiRow[]> {
  const rows = await q<KpiRow & { followers?: string | number | null; game?: string | null; decided?: boolean; rank?: unknown }>(`SELECT * FROM (${WEEK_SQL[kind]}) w ORDER BY ${kind === 'ujjatek' ? 'w.decided, w.rank DESC NULLS LAST, ' : ''}w.at DESC NULLS LAST LIMIT 500`);
  return rows.map(({ followers, game, decided: _d, rank: _r, ...r }) => {
    if (kind === 'ujcreator') {
      const f = followers == null ? null : Number(followers);
      return { ...r, sub: `${CHANNEL_LABEL[r.sub as Channel] ?? r.sub}${f != null && Number.isFinite(f) ? ` · ${fmtInt(f)} követő` : ''}` };
    }
    if (kind === 'tartalom') return { ...r, sub: `${PLATFORM_LABEL[r.sub as Platform] ?? r.sub} · ${game ?? 'nincs játékhoz kötve'}` };
    return r;
  });
}
