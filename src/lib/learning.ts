import { q, q1 } from './db';

/**
 * Döntési előzmények – ebből „tanul” az ajánló: nem a modellt tanítjuk, hanem minden új ajánlásnál megkapja,
 * milyen játékokat néztünk meg és miket utasítottunk el (műfaj, platform, store-adatok), és ezekhez hasonlít.
 */
export type DecisionFeatures = {
  genre?: string; platforms?: string[]; businessModel?: string; steamPct?: number | null; steamReviews?: number | null; price?: string | null; released?: string | null; questRating?: number | null; gist?: string;
};

export async function recordDecision(d: { name: string; outcome: 'erdekel' | 'elutasit'; source: string; threadId?: string | null; projectId?: string | null; features?: DecisionFeatures; note?: string }) {
  const name = d.name.trim().slice(0, 120);
  if (!name) return;
  // ugyanarra a játékra ugyanaz a döntés egy napon belül csak egyszer
  const dup = await q1(`SELECT 1 FROM game_decisions WHERE lower(name) = lower($1) AND outcome = $2 AND at > now() - interval '1 day'`, [name, d.outcome]);
  if (dup) return;
  const f = d.features ?? (await featuresFor(d.projectId ?? null, d.threadId ?? null));
  await q(`INSERT INTO game_decisions (name, outcome, source, thread_id, project_id, features, note) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [name, d.outcome, d.source, d.threadId ?? null, d.projectId ?? null, JSON.stringify(f), (d.note ?? '').slice(0, 300)]).catch(() => {});
}

/** Jellemzők a projektből és a hozzá tartozó szál store-ellenőrzéséből. */
export async function featuresFor(projectId: string | null, threadId: string | null): Promise<DecisionFeatures> {
  const p = projectId ? await q1<{ genre: string; platforms: string[]; business_model: string; description: string }>(`SELECT genre, platforms, business_model, description FROM projects WHERE id = $1`, [projectId]) : null;
  const t = await q1<{ store_check: { items?: { steam?: { reviews?: { pct: number | null; total: number } | null; price?: string | null; releaseDate?: string | null; genres?: string[] } | null; quest?: { rating?: number | null } | null }[] } | null; gist: string }>(
    threadId ? `SELECT store_check, gist FROM mail_threads WHERE id = $1` : `SELECT store_check, gist FROM mail_threads WHERE project_id = $1 AND store_check IS NOT NULL ORDER BY last_message_at DESC LIMIT 1`, [threadId ?? projectId]).catch(() => null);
  const st = t?.store_check?.items?.find((i) => i.steam)?.steam ?? null;
  const qu = t?.store_check?.items?.find((i) => i.quest)?.quest ?? null;
  return {
    genre: p?.genre || st?.genres?.join(', ') || '', platforms: p?.platforms ?? [], businessModel: p?.business_model,
    steamPct: st?.reviews?.pct ?? null, steamReviews: st?.reviews?.total ?? null, price: st?.price ?? null, released: st?.releaseDate ?? null,
    questRating: qu?.rating ?? null, gist: (p?.description || t?.gist || '').slice(0, 200),
  };
}

/** A legutóbbi döntések tömör listája az AI-nak (és a felületnek). */
export async function recentDecisions(limit = 40): Promise<{ name: string; outcome: string; source: string; features: DecisionFeatures; at: string }[]> {
  // játékonként a legutolsó döntés számít (pl. előbb érdekelt, később elvetettük)
  return q(`SELECT * FROM (SELECT DISTINCT ON (lower(name)) name, outcome, source, features, at FROM game_decisions ORDER BY lower(name), at DESC) x ORDER BY at DESC LIMIT $1`, [limit]);
}

export function decisionLine(d: { name: string; outcome: string; features: DecisionFeatures }): string {
  const f = d.features ?? {};
  const bits = [f.genre, (f.platforms ?? []).join('/'), f.businessModel, f.steamPct != null ? `Steam ${f.steamPct}% / ${f.steamReviews ?? '?'} értékelés` : '', f.questRating != null ? `Quest ${f.questRating}★` : '', f.price ?? ''].filter(Boolean);
  return `- ${d.name} (${d.outcome === 'erdekel' ? 'érdekelt' : 'elutasítottuk'}${bits.length ? '; ' + bits.join('; ') : ''})`;
}
