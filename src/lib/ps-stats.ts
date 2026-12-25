import { q, q1 } from './db';
import { ConflictError } from './errors';
import { getThresholds, type Dim, type DimKey, type Facts, type Prescreen } from './publisher-score';

/**
 * Pontozási statisztika a súlyok / határok eldöntéséhez (2026-12-24: Dani új súlyai – valódi adaton kell ellenőrizni, nem feltevéssel).
 * Csak olvas, csak admin kulcsával. Név, azonosító, levélszöveg és a saját (bizalmas) mércék NINCSENEK benne – csak a részpontok 0–10-es értékei.
 */
type Row = { kind: 'level' | 'felderitett'; rubric: number; prescreen: Prescreen; stage: number | null; peerMedianReviews: number | null; subs: Record<string, number | null> };

export async function scoreStats(keyId: string) {
  const owner = await q1(`SELECT 1 FROM ingest_keys k JOIN users u ON u.id = k.created_by WHERE k.id = $1 AND u.active AND u.role = 'admin'`, [keyId]);
  if (!owner) throw new ConflictError('NOT_ADMIN', 'A pontozási statisztikát csak admin betöltési kulcsa kérheti le.');
  const raw = await q<{ thread_id: string | null; rubric_version: number; prescreen: Prescreen; dims: Partial<Record<DimKey, Dim>>; facts: Facts | null }>(
    `SELECT * FROM (
       SELECT DISTINCT ON (coalesce(s.thread_id, s.game_id)) s.thread_id, s.rubric_version, s.prescreen, s.dims, s.facts
         FROM publisher_scores s
         LEFT JOIN mail_threads t ON t.id = s.thread_id
         LEFT JOIN games g ON g.id = s.game_id
        WHERE (s.thread_id IS NOT NULL AND t.is_pitch AND t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal') OR (s.thread_id IS NULL AND g.id IS NOT NULL)
        ORDER BY coalesce(s.thread_id, s.game_id), s.created_at DESC) x ORDER BY md5(x.dims::text) LIMIT 1000`);   // sorrend: a listából ne lehessen időrendre / játékra következtetni
  const rows: Row[] = raw.map((r) => {
    const subs: Record<string, number | null> = {};
    for (const [k, d] of Object.entries(r.dims ?? {})) for (const s of d?.subs ?? []) subs[`${k}.${s.key}`] = s.rating;
    return { kind: r.thread_id ? 'level' : 'felderitett', rubric: r.rubric_version, prescreen: r.prescreen, stage: r.facts?.stage?.stage ?? null,
      peerMedianReviews: r.facts?.piac?.peerMedianReviews ?? null, subs };
  });
  const summary = (kind: Row['kind']) => {
    const list = rows.filter((r) => r.kind === kind);
    const subs: Record<string, { ismeretlen: number; nulla: number; ismert: number; atlag: number | null }> = {};
    for (const r of list) for (const [k, v] of Object.entries(r.subs)) {
      const s = (subs[k] ??= { ismeretlen: 0, nulla: 0, ismert: 0, atlag: null });
      if (v === null) { s.ismeretlen++; continue; }
      s.atlag = ((s.atlag ?? 0) * s.ismert + v) / (s.ismert + 1);
      s.ismert++;
      if (v === 0) s.nulla++;
    }
    for (const s of Object.values(subs)) if (s.atlag !== null) s.atlag = Math.round(s.atlag * 10) / 10;
    const by = (f: (r: Row) => string) => list.reduce<Record<string, number>>((a, r) => { a[f(r)] = (a[f(r)] ?? 0) + 1; return a; }, {});
    return { db: list.length, szabalyverzio: by((r) => String(r.rubric)), eloszures: by((r) => r.prescreen), subs };
  };
  return { thresholds: await getThresholds(), level: summary('level'), felderitett: summary('felderitett'), rows };
}
