import { q } from './db';
import { isAdmin, isQaManager, type Who } from './permissions';
import { gateFor, latestScore, psBriefsForGames } from './publisher-score';
import { shownScore } from './ps-subs';
import { qaScore, type DimKey } from './qa-dims';
import { testerGames, type TesterGame } from './qa-game';
import { statusForThreads, type ThreadStatus } from './thread-status';

/**
 * Kész tesztek döntési kártyái a Ma oldalra (Dani 2026-12-29: „nem intuitiv hogyan haladjunk tovabb a ma-bol”): egy játék = egy kártya, rajta a videó, a pontok, a teszt eredménye
 * és a fejlesztő új levelének lényege, alatta a három gomb. A döntés maga: qa-decision.ts.
 */
export type TestDecision = { assignmentId: string; gameId: string; game: string; testers: string[]; score: number; critical: boolean; overall: string; ps: number | null; media: TesterGame | null;
  threadId: string | null; status: ThreadStatus | null; /** a fejlesztő írt utoljára, és még nem válaszoltunk */ newLetter: boolean; /** ami a „Kell” döntéshez még hiányzik (csak adminnak) */ missing: string[]; blocked: string | null };
export async function testDecisions(u: Who, limit = 3, /** csak ennek a játéknak a kártyája (a játék oldalán) */ gameId: string | null = null): Promise<{ items: TestDecision[]; total: number }> {
  if (!isQaManager(u)) return { items: [], total: 0 };
  type R = Record<DimKey, number> & { id: string; game_id: string; game: string; tester: string; critical: boolean; overall: string; thread_id: string | null; main: boolean; new_letter: boolean };
  const rows = await q<R>(`SELECT a.id, a.game_id, g.name AS game, t.name AS tester, r.critical, r.overall, r.s_gameplay, r.s_visual, r.s_technical, r.s_vr, r.s_unique, r.s_replay, r.s_commercial,
        th.id AS thread_id, coalesce(th.main, false) AS main, coalesce(th.new_letter, false) AS new_letter
      FROM qa_assignments a JOIN qa_reports r ON r.assignment_id = a.id JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id
      LEFT JOIN LATERAL (SELECT x.id, coalesce(x.game_id = a.game_id, false) AS main, (li.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mail_messages o WHERE o.thread_id = x.id AND o.direction = 'out' AND o.sent_at > li.sent_at)) AS new_letter
        FROM mail_threads x LEFT JOIN mail_messages li ON li.id = x.last_inbound_id WHERE (x.game_id = a.game_id OR x.id IN (SELECT thread_id FROM thread_games WHERE game_id = a.game_id))
          AND x.hidden_at IS NULL AND NOT x.internal AND x.category = 'normal' ORDER BY (x.game_id = a.game_id) DESC NULLS LAST, x.last_message_at DESC NULLS LAST LIMIT 1) th ON true
     WHERE a.status = 'submitted' AND g.deleted_at IS NULL AND ($1::uuid IS NULL OR g.id = $1) ORDER BY r.created_at DESC`, [gameId]);
  const byGame = new Map<string, R[]>();
  for (const r of rows) byGame.set(r.game_id, [...(byGame.get(r.game_id) ?? []), r]);
  const groups = [...byGame.values()], top = groups.slice(0, limit), ids = top.map((x) => x[0].game_id), threads = [...new Set(top.map((x) => x[0].thread_id).filter((x): x is string => !!x))];
  const [media, ps, status] = await Promise.all([testerGames(ids), psBriefsForGames(ids), statusForThreads(threads)]);
  const items: TestDecision[] = [];
  for (const g of top) {
    const f = g[0], critical = g.some((x) => x.critical), b = ps.get(f.game_id);
    const s = isAdmin(u) && f.main && f.thread_id ? await latestScore(f.thread_id) : null, gate = s ? await gateFor(f.thread_id!, s) : null;
    items.push({ assignmentId: f.id, gameId: f.game_id, game: f.game, testers: [...new Set(g.map((x) => x.tester))], score: Math.round(g.reduce((n, x) => n + qaScore(x), 0) / g.length), critical, overall: f.overall, ps: b ? shownScore(b.scoreMin, b.scoreMax) : null,
      media: media.get(f.game_id) ?? null, threadId: f.thread_id, status: f.thread_id ? status.get(f.thread_id) ?? null : null, newLetter: f.new_letter, missing: gate?.missing ?? [],
      blocked: critical ? 'Kritikus hibát talált, ezért most nem vihető tovább.' : gate?.status === 'QA' ? 'Egy korábbi teszt kritikus hibája miatt most nem vihető tovább.' : gate?.status === 'PAUSED' ? 'A játék fel van függesztve.' : null });
  }
  return { items, total: groups.length };
}
