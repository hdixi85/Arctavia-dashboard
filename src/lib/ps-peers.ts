import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import type { Who } from './permissions';
import type { Store } from './ps-data';

/**
 * 4. rész – 3 hasonló játék: „Nem hasonló” (migráció 110; terv: 2026-12-22). A kidobott játék ennél a levelezésnél és a hozzá kötött játéknál többé
 * nem számít; a helyére a sorban következő jelölt kerül, ha nincs, a Claude a következő futáskor másikat keres. Visszavonható.
 */

/** A kidobott játékok kulcsa („steam:123”) egy levelezéshez és / vagy a játékhoz (a levelezés játékát magától is nézi). */
export async function excludedPeers(threadId: string | null, gameId: string | null): Promise<Set<string>> {
  const rows = await q<{ k: string }>(`SELECT DISTINCT e.store || ':' || e.ext_id AS k FROM ps_peer_exclusions e
    WHERE e.thread_id = $1 OR e.game_id = $2 OR e.game_id = (SELECT t.game_id FROM mail_threads t WHERE t.id = $1)`, [threadId, gameId]);
  return new Set(rows.map((r) => r.k));
}

export type PeerExclusionIn = { threadId?: string | null; gameId?: string | null; store: Store; id: string; name: string; exclude: boolean };
/** „Nem hasonló” / „Mégis hasonló” – Admin és Csapattag. Visszaadja, melyik levelezéseket kell újraszámolni. */
export async function setPeerExclusion(x: PeerExclusionIn, u: Who & { id: string }): Promise<{ threads: string[]; gameId: string | null }> {
  if (u.role !== 'admin' && u.role !== 'csapattag') throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.');
  const t = x.threadId ? await q1<{ id: string; game_id: string | null }>(`SELECT id, game_id FROM mail_threads WHERE id = $1`, [x.threadId]) : null;
  if (x.threadId && !t) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levelezés.');
  const g = !t && x.gameId ? await q1<{ id: string }>(`SELECT id FROM games WHERE id = $1 AND merged_into IS NULL AND deleted_at IS NULL`, [x.gameId]) : null;
  if (!t && !g) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  const gameId = t ? t.game_id : g!.id, threadId = t?.id ?? null;
  if (x.exclude) {
    if (!(await excludedPeers(threadId, gameId)).has(`${x.store}:${x.id}`)) {
      await q(`INSERT INTO ps_peer_exclusions (thread_id, game_id, store, ext_id, name, created_by) VALUES ($1, $2, $3, $4, $5, $6)`, [threadId, gameId, x.store, x.id, x.name.slice(0, 120), u.id]);
    }
  } else {
    await q(`DELETE FROM ps_peer_exclusions WHERE (thread_id = $1 OR game_id = $2) AND store = $3 AND ext_id = $4`, [threadId, gameId, x.store, x.id]);
  }
  await audit({ userId: u.id, action: x.exclude ? 'similar_game_excluded' : 'similar_game_restored', entityType: threadId ? 'thread' : 'game', entityId: threadId ?? gameId, details: { store: x.store, id: x.id, name: x.name.slice(0, 120) } });
  const threads = gameId ? (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE game_id = $1 AND hidden_at IS NULL`, [gameId])).map((r) => r.id) : [];
  if (threadId && !threads.includes(threadId)) threads.push(threadId);
  return { threads, gameId };
}
