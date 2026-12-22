import { q1 } from './db';
import { excludedPeers } from './ps-peers';
import type { Facts } from './publisher-score';
import { similarView, type SimilarView } from './similar-view';

/** A játék adatlapjához: a játék (levelezés vagy felderítés szerinti) legutóbbi pontjából. */
export async function similarForGame(gameId: string, admin: boolean): Promise<SimilarView | null> {
  const r = await q1<{ facts: Facts | null }>(`SELECT s.facts FROM publisher_scores s LEFT JOIN mail_threads t ON t.id = s.thread_id
    WHERE (s.game_id = $1 OR t.game_id = $1) AND t.hidden_at IS NULL ORDER BY s.created_at DESC LIMIT 1`, [gameId]);
  const v = similarView(r?.facts, admin);
  if (!v) return null;
  // levelezés nélküli játéknál a „Nem hasonló” azonnal látszik (a pontot a Claude a következő futáskor számolja újra)
  const ex = await excludedPeers(null, gameId);
  const drop = v.games.filter((g) => ex.has(`${g.store}:${g.id}`));
  return drop.length ? { ...v, games: v.games.filter((g) => !drop.includes(g)), market: null, skipped: [...drop.map((g) => ({ name: g.name, why: 'nem hasonló', store: g.store, id: g.id, excluded: true })), ...v.skipped] } : v;
}
