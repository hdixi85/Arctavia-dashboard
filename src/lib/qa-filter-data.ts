import { q } from './db';
import { psBriefsForGames } from './publisher-score';
import { shownScore } from './ps-subs';
import { gamePlatforms, platLabel, type GameTags } from './qa-filter';

/** Játékonként a platform és a kijelzett Publisher Score. A Steam VR-jelölés csak a játék SAJÁT bolti oldaláról (egyező azonosító) – a levélben említett másik játéké nem. */
export async function gameTags(gameIds: string[]): Promise<Map<string, GameTags>> {
  if (!gameIds.length) return new Map();
  const [rows, briefs] = await Promise.all([
    q<{ id: string; platforms: string[]; platform_group: string; quest: boolean; steam: { vr?: boolean; vrOnly?: boolean } | null }>(`SELECT g.id, g.platforms, g.platform_group,
        EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = g.id AND l.kind = 'quest') AS quest, s.steam
      FROM games g LEFT JOIN LATERAL (
        SELECT it->'steam' AS steam
          FROM (SELECT g.store_check AS sc UNION ALL SELECT mt.store_check FROM mail_threads mt WHERE mt.game_id = g.id AND mt.hidden_at IS NULL) src,
            jsonb_array_elements(CASE WHEN jsonb_typeof(src.sc->'items') = 'array' THEN src.sc->'items' ELSE '[]'::jsonb END) it
         WHERE jsonb_typeof(it->'steam'->'vr') = 'boolean' AND EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = g.id AND l.kind = 'steam' AND l.external_id = it->'steam'->>'appId')
         ORDER BY it->'steam'->>'fetchedAt' DESC NULLS LAST LIMIT 1) s ON true
     WHERE g.id = ANY($1::uuid[])`, [gameIds]),
    psBriefsForGames(gameIds),
  ]);
  return new Map(rows.map((r) => {
    const g = { platforms: r.platforms ?? [], group: r.platform_group, quest: r.quest, steam: r.steam ? { vr: !!r.steam.vr, vrOnly: !!r.steam.vrOnly } : null };
    const plats = gamePlatforms(g), b = briefs.get(r.id);
    return [r.id, { plats, platLabel: platLabel(plats, g), ps: b ? shownScore(b.scoreMin, b.scoreMax) : null }] as const;
  }));
}
export const NO_TAGS: GameTags = { plats: ['egyeb'], platLabel: 'Platform nem ismert', ps: null };
