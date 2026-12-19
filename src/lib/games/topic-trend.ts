import type { StoredResult } from './review-analysis';

/**
 * Témák időbeli változása (leírás 7.1: „Különítsd el az új és visszatérő témákat”): a legutóbbi és az előző kész elemzés összevetése.
 * A témák címe futásonként más lehet, ezért az azonosítás a témakör + fajta (pl. stabilitás / hiba) játékonként. Előző elemzés nélkül nincs jelölés.
 */
export type TopicMark = { status: 'uj' | 'visszatero'; prevMentions: number | null; prevN: number | null };
export type TopicTrend = { prevAt: string; marks: Record<string, TopicMark>; gone: { label: string; category: string; kind: string; gameId: string; mentions: number; n: number }[] };
export const trendKey = (gameId: string, category: string, kind: string) => `${gameId}|${category}|${kind}`;
export function topicTrend(cur: Pick<StoredResult, 'topics'>, prev: Pick<StoredResult, 'topics'> | null, prevAt: string | null, gameIds: string[]): TopicTrend | null {
  if (!prev || !prevAt) return null;
  const before = new Map<string, { label: string; mentions: number; n: number }>();
  for (const t of prev.topics) for (const p of t.perGame) {
    if (!p.mentions) continue;
    const k = trendKey(p.gameId, t.category, t.kind), o = before.get(k);
    // ugyanabba a témakörbe több cím is eshet: összeadjuk az említéseket (a nevező a játék mintája, közös)
    before.set(k, { label: o ? `${o.label}; ${t.label}` : t.label, mentions: (o?.mentions ?? 0) + p.mentions, n: p.n });
  }
  const marks: Record<string, TopicMark> = {}, seen = new Set<string>();
  for (const t of cur.topics) for (const p of t.perGame) {
    if (!p.mentions) continue;
    const k = trendKey(p.gameId, t.category, t.kind), b = before.get(k);
    seen.add(k);
    marks[k] = b ? { status: 'visszatero', prevMentions: b.mentions, prevN: b.n } : { status: 'uj', prevMentions: null, prevN: null };
  }
  const ids = new Set(gameIds);
  const gone = [...before.entries()].filter(([k]) => !seen.has(k) && ids.has(k.split('|')[0]))
    .map(([k, b]) => { const [gameId, category, kind] = k.split('|'); return { label: b.label, category, kind, gameId, mentions: b.mentions, n: b.n }; });
  return { prevAt, marks, gone };
}
