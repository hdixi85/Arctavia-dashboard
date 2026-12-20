import { q } from '@/lib/db';

/**
 * 2026-12-20: az első pitch-válasz csak a Publisher Score után megy ki magától (autonomy „pont_var”).
 * Az önálló küldés régebbi tesztjei a mintaadat játékbeküldéseit „már pontozottnak” veszik – ez egy semleges
 * („adat_kell”), egy nappal korábbi pontot ad nekik; a teszt saját pontja ennél mindig újabb.
 */
export async function scoreSeedPitches(): Promise<void> {
  await q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, created_at)
           SELECT t.id, 'teszt', '', '{}', 0, 100, 0, 'adat_kell', now() - interval '1 day' FROM mail_threads t
            WHERE t.is_pitch AND NOT EXISTS (SELECT 1 FROM publisher_scores s WHERE s.thread_id = t.id)`);
}
