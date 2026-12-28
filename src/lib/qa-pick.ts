import { q } from './db';

/**
 * A kiosztó űrlap játékválasztója (Dani 2026-12-27). Sorrend: amihez most van kulcs / build és nincs nyitott tesztje → a legutóbb levelezettek → a többi.
 * first = keresés nélkül is látszik (legfeljebb 6).
 */
export async function pickGames(): Promise<{ id: string; name: string; hint: string; first: boolean; url: string }[]> {
  const rows = await q<{ id: string; name: string; has_key: boolean; access: string | null; url: string | null; open_for: string | null; tested: boolean; mailed: boolean }>(
    `SELECT g.id, g.name, k.game_id IS NOT NULL AS has_key, s.access, s.build_url AS url, a.name AS open_for, r.game_id IS NOT NULL AS tested, m.at IS NOT NULL AS mailed
       FROM games g
       LEFT JOIN (SELECT DISTINCT game_id FROM game_keys WHERE status = 'szabad' AND (expires_on IS NULL OR expires_on >= (now() AT TIME ZONE 'Europe/Budapest')::date)) k ON k.game_id = g.id
       LEFT JOIN (SELECT DISTINCT ON (game_id) game_id, access, build_url FROM qa_suggestions WHERE status = 'nyitott' ORDER BY game_id, created_at DESC) s ON s.game_id = g.id
       LEFT JOIN (SELECT DISTINCT ON (x.game_id) x.game_id, u.name FROM qa_assignments x JOIN users u ON u.id = x.tester_id WHERE x.status IN ('assigned', 'in_progress') ORDER BY x.game_id, x.created_at DESC) a ON a.game_id = g.id
       LEFT JOIN (SELECT DISTINCT game_id FROM qa_reports) r ON r.game_id = g.id
       LEFT JOIN (SELECT game_id, max(last_message_at) AS at FROM mail_threads WHERE hidden_at IS NULL AND NOT internal AND category = 'normal' AND game_id IS NOT NULL GROUP BY game_id) m ON m.game_id = g.id
      WHERE g.merged_into IS NULL AND g.deleted_at IS NULL
      ORDER BY (a.game_id IS NULL AND (k.game_id IS NOT NULL OR s.game_id IS NOT NULL)) DESC, a.game_id IS NULL DESC, m.at DESC NULLS LAST, lower(g.name) LIMIT 3000`);
  let n = 0;
  return rows.map((r) => {
    const ready = r.has_key || !!r.access;
    const hint = r.open_for ? `már teszteli: ${r.open_for}` : [r.has_key ? 'van szabad kulcs' : r.access === 'link' ? 'build-link jött' : r.access ? 'kulcs / build jött levélben' : '', r.tested ? 'már volt teszt' : ''].filter(Boolean).join(', ');
    return { id: r.id, name: r.name, hint, url: r.url ?? '', first: !r.open_for && (ready || r.mailed) && n++ < 6 };
  });
}
