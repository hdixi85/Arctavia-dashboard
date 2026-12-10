import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { actionToTodo, decideAction, voiceView } from '@/lib/games/review-analysis';
import { overview } from '@/lib/overview';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 7.1: elfogadott javaslatból feladat a projektben; a Ma nézetben csak a stratégiailag fontos versenytárs-változás. */
let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

async function analysis(gameId: string) {
  const result = { summary: 'Összefoglaló szöveg.', topics: [], featureMatrix: [], better: [], worse: [], unmetNeeds: [], droppedIds: 0,
    actions: [{ title: 'Pályák bővítése', kind: 'fejlesztes', impact: 'magas', certainty: 'kozepes', urgency: 'kozepes', effort: 'nagy', reason: 'Indoklás.', reviewIds: ['r1'] }] };
  return (await q1<{ id: string }>(`INSERT INTO competitor_analyses (game_id, status, finished_at, sample, result) VALUES ($1, 'kesz', now(), '{"games":[]}', $2) RETURNING id`, [gameId, JSON.stringify(result)]))!.id;
}

describe('javaslatból feladat', () => {
  it('csak elfogadott javaslatból, csak ha van projekt; ismételt kérésre nem duplikál', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await analysis(g);
    await expect(actionToTodo(a, 0, userId)).rejects.toThrow(/elfogadott/);
    await decideAction(a, 0, 'elfogadva', userId);
    await expect(actionToTodo(a, 0, userId)).rejects.toThrow(/nincs projekt/);
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, game_id) VALUES ('Frost Arena projekt', $1) RETURNING id`, [g]))!.id;
    const t1 = await actionToTodo(a, 0, userId);
    const t2 = await actionToTodo(a, 0, userId);
    expect(t1).toEqual(t2);
    expect(t1.projectId).toBe(p);
    const todos = await q<{ title: string; project_id: string }>(`SELECT title, project_id FROM todos WHERE deleted_at IS NULL AND project_id = $1`, [p]);
    expect(todos).toHaveLength(1);
    expect(todos[0].title).toBe('Versenytárs-javaslat (fejlesztés): Pályák bővítése');
    const v = await voiceView(g);
    expect(v.project?.id).toBe(p);
    expect(v.latest!.todos[0]).toBe(t1.todoId);
    // a teendő törlése után újra felvehető
    await q(`UPDATE todos SET deleted_at = now() WHERE id = $1`, [t1.todoId]);
    expect((await voiceView(g)).latest!.todos[0]).toBeUndefined();
    expect((await actionToTodo(a, 0, userId)).todoId).not.toBe(t1.todoId);
  });
});

describe('Ma nézet', () => {
  it('csak romlás / javulás / megugrás az utolsó 7 napból; bejelentés és régi jelzés nem', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const comp = await createGame({ name: 'Rival', origin: 'versenytars' });
    await q(`INSERT INTO competitor_alerts (game_id, competitor_id, kind, dedupe, title, body, created_at) VALUES
      ($1, $2, 'ertekeles_romlas', 'a', 'Versenytárs: Rival – romló értékelések', 'b1', now()),
      ($1, $2, 'uj_bejelentes', 'b', 'Versenytárs: Rival – új hivatalos bejelentés', 'b2', now()),
      ($1, $2, 'ertekeles_ugras', 'c', 'Versenytárs: Rival – megugrott az értékelésszám', 'b3', now() - interval '8 days')`, [own, comp]);
    const o = await overview({ admin: true });
    expect(o.competitorAlerts!.map((x) => x.title)).toEqual(['Versenytárs: Rival – romló értékelések']);
    expect(o.competitorAlerts![0]).toMatchObject({ gameId: own, game: 'Frost Arena' });
  });
});
