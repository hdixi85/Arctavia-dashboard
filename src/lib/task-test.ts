import { audit } from './audit';
import { q, tx } from './db';
import { FLOW } from './tasks';
import { statusForThreads, type ThreadStatus } from './thread-status';
import { gameThreads, mediaForThreads, type ThreadMedia } from './thread-media';

/**
 * Játékról szóló feladat a Feladatok oldalon (Dani 2026-12-28, elakadt „Próbáld ki…” feladat: „nem látok videót, és elakadt, nem tudok vele innen továbbmenni”):
 * videó, a közös összefoglaló, és a következő lépés – kiadás tesztelésre, vagy hol tart a már kiadott teszt.
 */
export type TaskTest = { id: string; tester: string; due: string; status: string };
export type TaskGame = { gameId: string | null; gameName: string; media: ThreadMedia | null; brief: ThreadStatus | null; test: TaskTest | null };

/** A feladat, amelyet egy kiadott teszt elvégez: a játék kipróbálása. Más „Teszt” típusú feladatot (pl. kulcs bekérése) nem zárunk le magától. */
export const TRY_GAME = '(próbáld|próbálj|kipróbál|teszteld|tesztelje|tesztelése|játszd|végigjátsz)';
/** Ami csak előkészíti a kipróbálást (kulcs kérése, eszköz beszerzése, időpont), azt a kiadott teszt nem végzi el. */
export const NOT_TRY = '(kérj|kérd|kérés|kérünk|bekér|beszerez|beszerz|szerezz|tesztelésre|teszteléshez|kipróbáláshoz|egyeztess)';

const THREAD = `t.source = 'level' AND t.source_ref ~ '^[0-9a-f-]{36}$'`;

/** Csak Admin / Csapattag oldalára (levélből készült adat). Kulcs: a feladat azonosítója. */
export async function taskGames(tasks: { id: string; source: string; source_ref: string | null }[]): Promise<Map<string, TaskGame>> {
  const list = tasks.filter((t) => t.source === 'level' && /^[0-9a-f-]{36}$/.test(t.source_ref ?? ''));
  const ids = [...new Set(list.map((t) => t.source_ref!))];
  const about = await gameThreads(ids);
  const use = ids.filter((x) => about.has(x));
  if (!use.length) return new Map();
  const [media, status, rows] = await Promise.all([mediaForThreads(use), statusForThreads(use),
    q<{ thread_id: string; game_id: string | null; game_name: string | null; test: TaskTest | null }>(`SELECT t.id AS thread_id, g.id AS game_id, g.name AS game_name,
        (SELECT jsonb_build_object('id', a.id, 'tester', u.name, 'due', to_char(a.due_on, 'YYYY-MM-DD'), 'status', a.status) FROM qa_assignments a JOIN users u ON u.id = a.tester_id
          WHERE a.game_id = g.id AND a.status <> 'cancelled' ORDER BY a.created_at DESC LIMIT 1) AS test
       FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id AND g.deleted_at IS NULL AND g.merged_into IS NULL WHERE t.id = ANY($1::uuid[])`, [use])]);
  const by = new Map(rows.map((r) => [r.thread_id, r]));
  return new Map(list.filter((t) => about.has(t.source_ref!)).map((t) => {
    const r = by.get(t.source_ref!);
    return [t.id, { gameId: r?.game_id ?? null, gameName: r?.game_name ?? '', media: media.get(t.source_ref!) ?? null, brief: status.get(t.source_ref!) ?? null, test: r?.test ?? null }] as const;
  }));
}

/**
 * Ha a játék tesztje már egy tesztelőnél van, a levélből lett „Próbáld ki a játékot” feladat kész: a munka a Tesztelés oldalon megy tovább, ne várjon Danira is.
 * Csak nyitott (még le nem zárult) teszt számít, vagy olyan, amelyet a feladat létrejötte után adtak ki – egy régi teszt az új build kipróbálását nem végzi el.
 */
export async function closeTriedTasks(gameId?: string): Promise<number> {
  return tx(async (c) => {
    const rows = (await c.query<{ id: string; status: string; tester: string; test_id: string }>(`SELECT t.id, t.status, u.name AS tester, a.id AS test_id
        FROM todos t JOIN mail_threads m ON m.id = CASE WHEN ${THREAD} THEN t.source_ref::uuid END
        JOIN LATERAL (SELECT x.id, x.tester_id FROM qa_assignments x WHERE x.game_id = m.game_id AND x.status <> 'cancelled'
            AND (x.status IN ('assigned', 'in_progress', 'submitted') OR x.created_at > t.created_at) ORDER BY x.created_at DESC LIMIT 1) a ON true
        JOIN users u ON u.id = a.tester_id
       WHERE t.deleted_at IS NULL AND t.kind = 'qa' AND t.title ~* $1 AND t.title !~* $3 AND ${FLOW} <> 'kesz' AND ($2::uuid IS NULL OR m.game_id = $2) FOR UPDATE OF t SKIP LOCKED`, [TRY_GAME, gameId ?? null, NOT_TRY])).rows;
    for (const r of rows) {
      await c.query(`UPDATE todos SET status = 'kesz', done_at = now(), updated_at = now() WHERE id = $1`, [r.id]);
      await c.query(`INSERT INTO todo_events (todo_id, kind, from_value, to_value, note) VALUES ($1, 'statusz', $2, 'kesz', $3)`, [r.id, r.status, `A teszt ki van adva: ${r.tester}. A Tesztelés oldalon megy tovább.`]);
      await c.query(`UPDATE reminders SET status = 'lefutott' WHERE target_type = 'todo' AND target_id = $1 AND status = 'aktiv'`, [r.id]);
      await audit({ action: 'task_closed_by_test', entityType: 'todo', entityId: r.id, details: { assignmentId: r.test_id } }, c);
    }
    return rows.length;
  });
}

/** Visszavont kiosztás: amit az zárt le, az újra teendő – különben a játék kipróbálása eltűnne. Csak ha azóta más nem nyúlt a feladathoz, és nincs másik futó teszt. */
export async function reopenTriedTasks(assignmentId: string): Promise<number> {
  return tx(async (c) => {
    const rows = (await c.query<{ id: string; prev: string }>(`SELECT t.id, e.from_value AS prev FROM todos t
        JOIN LATERAL (SELECT x.kind, x.user_id, x.from_value, x.to_value FROM todo_events x WHERE x.todo_id = t.id ORDER BY x.at DESC, x.id DESC LIMIT 1) e ON e.kind = 'statusz' AND e.user_id IS NULL AND e.to_value = 'kesz'
       WHERE t.status = 'kesz' AND t.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'task_closed_by_test' AND a.entity_id = t.id::text AND a.details->>'assignmentId' = $1)
         AND NOT EXISTS (SELECT 1 FROM qa_assignments q1 JOIN qa_assignments q2 ON q2.game_id = q1.game_id AND q2.id <> q1.id WHERE q1.id = $1::uuid AND q2.status IN ('assigned', 'in_progress', 'submitted'))
       FOR UPDATE OF t`, [assignmentId])).rows;
    for (const r of rows) {
      await c.query(`UPDATE todos SET status = $2, done_at = NULL, updated_at = now() WHERE id = $1`, [r.id, r.prev]);
      await c.query(`INSERT INTO todo_events (todo_id, kind, from_value, to_value, note) VALUES ($1, 'statusz', 'kesz', $2, 'A teszt kiosztását visszavonták – a játékot még ki kell próbálni.')`, [r.id, r.prev]);
    }
    return rows.length;
  });
}
