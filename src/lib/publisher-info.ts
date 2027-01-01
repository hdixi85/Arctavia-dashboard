import { budapestDay } from './time';
import { q, q1 } from './db';
import { companiesOf } from './games/release-watch';
import type { StoreCheck } from './inbox';
import type { MetaCheck } from './market/meta-page';
import { metaIdFromUrl } from './market/sources';
import { LEAD_LABEL, leadsForGames } from './project-leads';
import { foundAtText, pubTarget, publisherView, ratingsOf, releasesOf, type Companies, type GameInfo, type PubProfile } from './publisher-info-util';
import { studioChecksOf } from './studio-check';
import { lookupStudio, pubLimits } from './studio-size';
import { studioKey, type StudioSize } from './studio-size-util';
import { FOUND_SQL } from './games';

/**
 * Kiadói profil a játékokhoz (Dani 2027-01-01). A worker cégenként 30 naponta egyszer néz utána (vrdb.app + a Steam nyilvános kiadó-keresője);
 * a megjelenítés soha nem hív külső oldalt. Csak tájékoztat: pont, döntés, levél nem függ tőle.
 */
type Row = { publisher: string; developer: string; store_check: StoreCheck | null; proven: boolean };
const PROVEN = `coalesce(g.scout_profile->'publisherCheck'->>'kind' = 'sajat' AND jsonb_typeof(g.scout_profile->'publisherCheck'->'evidence') = 'object', false)`;
const companies = (g: Row): Companies => {
  const c = companiesOf(g);
  return { ...c, provenSelf: g.proven, emptyField: !c.publishers.length && (g.store_check?.items ?? []).some((i) => !!i.steam?.publishers && !!i.steam.developers?.length) };
};

export async function gameInfo(ids: string[], opts: { /** becslés, cégadat, forrás csak levél-joggal */ full: boolean }): Promise<Map<string, GameInfo>> {
  const out = new Map<string, GameInfo>();
  if (!ids.length) return out;
  const [rows, limits, leads] = await Promise.all([
    q<Row & { id: string; origin: string; found: boolean; meta_check: MetaCheck | null; watch: boolean; quest_on: string | null; quest_url: string | null; quest_rating: string | null; quest_count: number | null; quest_id: string | null; kinds: string[] | null; sq: boolean }>(
      `SELECT g.id, g.publisher, g.developer, g.store_check, g.origin, ${FOUND_SQL} AS found, g.meta_check, g.release_watch IS NOT NULL AS watch, ${PROVEN} AS proven,
        n.meta_id AS quest_id, n.release_on::text AS quest_on, n.vrdb_url AS quest_url, n.rating AS quest_rating, n.rating_count AS quest_count,
        (SELECT array_agg(DISTINCT l.kind) FROM game_links l WHERE l.game_id = g.id) AS kinds, EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = g.id AND l.url ILIKE '%sidequestvr.com/app/%') AS sq
       FROM games g LEFT JOIN LATERAL (SELECT * FROM quest_new_releases n0 WHERE n0.game_id = g.id ORDER BY n0.rating_count DESC LIMIT 1) n ON true WHERE g.id = ANY($1)`, [ids]),
    pubLimits(), leadsForGames(ids)]);
  const targets = new Map(rows.map((r) => { const c = companies(r); return [r.id, { c, key: studioKey(pubTarget(c).name) }] as const; }));
  const keys = [...new Set([...targets.values()].map((t) => t.key).filter(Boolean))];
  const [profiles, checks] = await Promise.all([
    keys.length ? q<{ key: string; size: PubProfile | null }>(`SELECT key, size FROM publisher_profiles WHERE key = ANY($1)`, [keys]) : [], studioChecksOf(keys)]);
  const by = new Map(profiles.map((p) => [p.key, p.size])), today = budapestDay(new Date());
  for (const r of rows) {
    const t = targets.get(r.id)!, v = publisherView(t.c, by.get(t.key) ?? null, limits, checks.get(t.key) ?? null), items = r.store_check?.items ?? [];
    out.set(r.id, {
      publisher: opts.full ? v : { ...v, lines: v.lines.filter((l) => !/eladása|bevétele/.test(l)), company: [] },
      releases: releasesOf(r.store_check, r.meta_check, r.quest_on ? { releaseOn: r.quest_on, url: r.quest_url! } : null, today),
      foundAt: foundAtText({ found: r.found, origin: r.origin, sidequest: r.sq || items.some((i) => !!i.sq), vrdb: !!r.quest_id, steam: r.watch, leads: [...new Set((leads.get(r.id) ?? []).map((l) => LEAD_LABEL[l.source]))],
        links: [(r.kinds?.includes('steam') || items.some((i) => !!i.steam)) && 'Steam', (r.kinds?.includes('quest') || items.some((i) => !!i.quest)) && 'Meta Quest bolt'].filter((x): x is string => !!x) }),
      ratings: ratingsOf(r.store_check, r.quest_id ? { rating: r.quest_rating === null ? null : Number(r.quest_rating), count: r.quest_count ?? 0 } : null),
    });
  }
  return out;
}

const DUE_GAMES = `g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars' AND g.scout_decision IS DISTINCT FROM 'nem_erdekel'`;
/** Worker: körönként legfeljebb `limit` cég; elöl az „Érdekel” és a levélben jött játékoké, utána a magasabb pontúak. */
export async function checkPublisherProfiles(limit = 1): Promise<{ checked: number; reused: number; failed: number; blocked: boolean }> {
  const out = { checked: 0, reused: 0, failed: 0, blocked: false };
  const fresh = await q<Row & { id: string }>(`SELECT g.id, g.publisher, g.developer, g.store_check, ${PROVEN} AS proven FROM games g
    WHERE ${DUE_GAMES} AND (g.publisher_target_at IS NULL OR g.publisher_target_at < now() - interval '1 day') ORDER BY g.publisher_target_at NULLS FIRST LIMIT 100`);
  if (fresh.length) await q(`UPDATE games g SET publisher_target = x.name, publisher_target_at = now() FROM unnest($1::uuid[], $2::text[]) AS x(id, name) WHERE g.id = x.id`,
    [fresh.map((g) => g.id), fresh.map((g) => pubTarget(companies(g)).name.slice(0, 200))]);
  const due = await q<{ name: string; links: string[] | null }>(`SELECT x.name, (SELECT array_agg(l.url) FROM game_links l WHERE l.game_id = ANY(x.ids) AND l.kind = 'quest') AS links FROM (
      SELECT g.publisher_target AS name, array_agg(g.id) AS ids, bool_or(coalesce(g.scout_decision = 'erdekel', false) OR g.origin = 'pitch') AS hot,
        max((SELECT s.score_min + s.score_max FROM publisher_scores s WHERE s.game_id = g.id AND s.thread_id IS NULL ORDER BY s.created_at DESC LIMIT 1)) AS score
      FROM games g WHERE ${DUE_GAMES} AND coalesce(g.publisher_target, '') <> '' GROUP BY 1) x ORDER BY x.hot DESC, x.score DESC NULLS LAST, x.name`);
  const known = new Set((await q<{ key: string }>(`SELECT key FROM publisher_profiles WHERE checked_at > now() - CASE WHEN size IS NULL THEN interval '1 day' ELSE interval '30 days' END`)).map((r) => r.key));
  for (const d of due) {
    if (out.checked + out.failed >= limit) break;
    const key = studioKey(d.name);
    if (!key || known.has(key)) continue;
    known.add(key);
    const save = (size: PubProfile | null) => q(`INSERT INTO publisher_profiles (key, name, size) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, size = coalesce(EXCLUDED.size, publisher_profiles.size), checked_at = now()`, [key, d.name, size ? JSON.stringify(size) : null]);
    // ugyanennek a cégnek a stúdióméretét 30 napon belül már megnéztük, és minden játékát láttuk → nincs új lekérés
    const same = await q1<{ s: StudioSize }>(`SELECT studio_size AS s FROM games WHERE studio_size->>'key' = $1 AND (studio_size->>'at')::timestamptz > now() - interval '30 days' AND studio_size->>'more' = 'false' AND jsonb_array_length(studio_size->'games') > 0 LIMIT 1`, [key]);
    if (same) { await save(same.s); out.reused++; continue; }
    const r = await lookupStudio(d.name, (d.links ?? []).map((u) => metaIdFromUrl(u)).find(Boolean) ?? null, 'publisher');
    if (r.blocked) { out.blocked = true; break; }
    await save(r.size);
    if (r.size) out.checked++; else out.failed++;
  }
  return out;
}
