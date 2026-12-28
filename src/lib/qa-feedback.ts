/**
 * 8. QA – 2. rész, utolsó darab (Dani 2026-12-20: „Kezdheted”).
 *
 *  1) A tesztek Claude-összefoglalója: a chat a beküldött értékelések szövegéből összefoglalót, megállapításokat és ellentmondásokat ír.
 *     A megállapítás csak szó szerinti idézettel marad meg (az app ellenőrzi, ugyanabban az értékelésben); az eredeti értékelés és a
 *     tesztelők pontjai NEM változnak. A kritikus hibát és az erős eltérést az app számolja (nem a Claude).
 *  2) A félúti újrapontozás már megvan: a Publisher Score a QA változásakor magától újraszámol (2. lépcső, küszöb 60 – rescoreDue).
 *  3) Visszajelzés a fejlesztőnek, ha a tesztkör lezárult: a legutóbbi (a tesztek utáni, 2. lépcsős) Publisher Score szerint
 *     „folytatjuk” (átment) vagy „most nem folytatjuk” (nem ment át). A levelet a chat írja; magától csak a „Visszajelzés a fejlesztőnek
 *     a tesztelés után” téma bekapcsolásakor mehet ki (alapból KI). Dani döntése: „Magától megy ki” – TUDATOS ELTÉRÉS a 8. / 9. fejezettől.
 *     Soha nem magától: kritikus hiba, újrateszt, erősen eltérő tesztelői vélemény, szerződés / NDA / kizárólagosság / pénz a levelezésben,
 *     „Kell” döntés (ezeknél ember dönt).
 */
import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { legalTerms, moneyOffer } from './draft-tags';
import { CLEAR_PENDING } from './inbox';
import { DIMENSIONS, STORY, type DimKey } from './qa-dims';
import { CURRENT_ROUND } from './qa-round';
import { DIVERGENCE_POINTS } from './qa';
import { isStopped } from './stops';
import { quoteFound } from './tracking';

export const QA_SUMMARY_MAX_GAMES = 5;
export type FeedbackBlock = 'kritikus' | 'elteres' | 'jogi_penz' | 'kell';
export const FEEDBACK_BLOCK_LABEL: Record<FeedbackBlock, string> = {
  kritikus: 'kritikus hibát jeleztek a tesztben',
  elteres: `a tesztelők pontja egy szempontban legalább ${DIVERGENCE_POINTS} ponttal eltér`,
  jogi_penz: 'szerződés, NDA, kizárólagosság vagy pénz szerepel a levelezésben',
  kell: '„Kell” döntés van a játékra',
};

type Report = Record<DimKey, number> & { s_story: number | null; id: string; critical: boolean; strengths: string; weaknesses: string; bugs: string; suggestions: string; overall: string;
  device: string; playtime_min: number; build: string; created_at: string };
const ROUND = CURRENT_ROUND;

/** A játék jelenlegi tesztköre: a beküldött / átnézett értékelések (az újratesztre küldött és a visszavont kimarad). */
async function roundReports(gameId: string): Promise<Report[]> {
  return q<Report>(`SELECT r.* FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id WHERE r.game_id = $1 AND ${ROUND} ORDER BY r.created_at`, [gameId]);
}
const textsOf = (r: Report) => [r.strengths, r.weaknesses, r.bugs, r.suggestions, r.overall];
export const roundKey = (ids: string[]) => [...ids].sort().join(',');

/** Van-e olyan szempont, amelyben a tesztelők pontja legalább DIVERGENCE_POINTS ponttal eltér (ugyanaz a mérce, mint a játék QA-összegzésénél). */
export function divergent(reports: Pick<Report, DimKey>[]): boolean {
  if (reports.length < 2) return false;
  return DIMENSIONS.some((d) => { const xs = reports.map((r) => r[d.key]); return Math.max(...xs) - Math.min(...xs) >= DIVERGENCE_POINTS; });
}

// ---------------------------------------------------------------------------------------------
// 1) Claude-összefoglaló
// ---------------------------------------------------------------------------------------------
/** A chatre váró összefoglalók: azok a játékok, amelyek tesztköre eltér a legutóbbi összefoglalóétól. Tesztelő neve nem megy át. */
async function summaryDue() {
  return q<{ game_id: string; name: string; ids: string[] }>(
    `SELECT r.game_id, g.name, array_agg(r.id::text ORDER BY r.id::text) AS ids
       FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id JOIN games g ON g.id = r.game_id
      WHERE ${ROUND} AND g.deleted_at IS NULL AND g.merged_into IS NULL
      GROUP BY r.game_id, g.name
     HAVING coalesce((SELECT array_to_string(s.report_ids::text[], ',') FROM qa_summaries s WHERE s.game_id = r.game_id ORDER BY s.created_at DESC LIMIT 1), '')
            <> array_to_string(array_agg(r.id::text ORDER BY r.id::text), ',')
      ORDER BY max(r.created_at) DESC`);
}
/** Hány játék tesztköre vár összefoglalóra (a pendingnek). */
export async function qaSummariesOpen(): Promise<number> { return (await summaryDue()).length; }
export async function qaSummariesPending(limit = QA_SUMMARY_MAX_GAMES) {
  const games = await summaryDue();
  const out = [];
  for (const g of games.slice(0, limit)) {
    const reps = await roundReports(g.game_id);
    out.push({
      gameId: g.game_id, game: g.name,
      // az app számolja (nem a Claude): kritikus hiba és erős eltérés
      critical: reps.filter((r) => r.critical).length, divergent: divergent(reps),
      reports: reps.map((r) => ({
        reportId: r.id, critical: r.critical, device: r.device, playtimeMin: r.playtime_min, build: r.build,
        scores: Object.fromEntries([...DIMENSIONS.map((d) => [d.label, r[d.key]]), ...(r.s_story !== null ? [[STORY.label, r.s_story]] : [])]),
        texts: { strengths: r.strengths, weaknesses: r.weaknesses, bugs: r.bugs, suggestions: r.suggestions, overall: r.overall },
      })),
    });
  }
  return { games: out, remaining: games.length };
}

const Quote = z.object({ quote: z.string().min(8).max(300), reportId: z.string().uuid() });
export const QaSummaryIngest = z.object({
  items: z.array(z.object({
    gameId: z.string().uuid(),
    reportIds: z.array(z.string().uuid()).min(1).max(30),
    summary: z.string().min(20).max(800),
    findings: z.array(z.object({ text: z.string().min(3).max(300), quote: z.string().min(8).max(300), reportId: z.string().uuid() })).max(6).default([]),
    contradictions: z.array(z.object({ text: z.string().min(3).max(300), quotes: z.array(Quote).min(2).max(4) })).max(4).default([]),
  })).min(1).max(QA_SUMMARY_MAX_GAMES),
});

/** Szám csak a tesztelők szó szerinti idézetében lehet – a Claude saját mondataiban nem (különben kitalált szám kerülhetne elénk). */
const hasDigit = (s: string) => /\d/.test(s);

export async function ingestQaSummaries(input: z.infer<typeof QaSummaryIngest>, keyId: string) {
  const results: { gameId: string; ok: boolean; reason?: string; dropped?: number }[] = [];
  for (const it of input.items) {
    const reps = await roundReports(it.gameId);
    if (!reps.length) { results.push({ gameId: it.gameId, ok: false, reason: 'Ehhez a játékhoz nincs beküldött értékelés.' }); continue; }
    if (roundKey(reps.map((r) => r.id)) !== roundKey(it.reportIds)) { results.push({ gameId: it.gameId, ok: false, reason: 'Közben változtak az értékelések – kérd le újra.' }); continue; }
    if (hasDigit(it.summary) || it.findings.some((f) => hasDigit(f.text)) || it.contradictions.some((c) => hasDigit(c.text))) {
      results.push({ gameId: it.gameId, ok: false, reason: 'Szám csak az idézetben lehet (az összefoglalóban és a megállapításokban ne legyen számjegy).' }); continue;
    }
    const byId = new Map(reps.map((r) => [r.id, r]));
    const found = (x: { quote: string; reportId: string }) => { const r = byId.get(x.reportId); return !!r && quoteFound(x.quote, textsOf(r)); };
    let dropped = 0;
    const findings = it.findings.filter((f) => found(f) || (dropped++, false));
    const contradictions = it.contradictions.filter((c) => (c.quotes.every(found) && new Set(c.quotes.map((x) => x.reportId)).size >= 2) || (dropped++, false));
    await q(`INSERT INTO qa_summaries (game_id, report_ids, summary, findings, contradictions, dropped) VALUES ($1, $2::uuid[], $3, $4, $5, $6)`,
      [it.gameId, [...it.reportIds].sort(), it.summary.trim(), JSON.stringify(findings), JSON.stringify(contradictions), dropped]);
    results.push({ gameId: it.gameId, ok: true, dropped });
  }
  await audit({ action: 'ingest_qa_summaries', entityType: 'ingest_key', entityId: keyId, details: { ok: results.filter((r) => r.ok).length, skipped: results.filter((r) => !r.ok).length } });
  return { results };
}

export type QaSummaryView = { summary: string; findings: { text: string; quote: string; reportId: string }[]; contradictions: { text: string; quotes: { quote: string; reportId: string }[] }[];
  dropped: number; createdAt: string; current: boolean; critical: number; divergent: boolean };
/** A legutóbbi összefoglaló (Admin / Csapattag látja). current = a jelenlegi tesztkörről szól-e. */
export async function latestQaSummary(gameId: string): Promise<QaSummaryView | null> {
  const s = await q1<{ summary: string; findings: QaSummaryView['findings']; contradictions: QaSummaryView['contradictions']; dropped: number; created_at: string; report_ids: string[] }>(
    `SELECT summary, findings, contradictions, dropped, created_at, report_ids::text[] AS report_ids FROM qa_summaries WHERE game_id = $1 ORDER BY created_at DESC LIMIT 1`, [gameId]);
  if (!s) return null;
  const reps = await roundReports(gameId);
  return { summary: s.summary, findings: s.findings ?? [], contradictions: s.contradictions ?? [], dropped: s.dropped, createdAt: s.created_at,
    current: roundKey(reps.map((r) => r.id)) === roundKey(s.report_ids), critical: reps.filter((r) => r.critical).length, divergent: divergent(reps) };
}

// ---------------------------------------------------------------------------------------------
// 3) Visszajelzés a fejlesztőnek
// ---------------------------------------------------------------------------------------------
/**
 * Worker: lezárult tesztkörök → visszajelzés előkészítése. Lezárult: van beküldött / átnézett értékelés, nincs nyitott feladat,
 * a legutóbbi feladat nem „újrateszt kell”, és kritikus hibás értékelés nem vár átnézésre. Kell hozzá a tesztek UTÁNI Publisher Score
 * (2. lépcső); „adat kell” előszűrésnél nem készül. Ha a tesztek óta már írtunk a fejlesztőnek, nem készül újabb.
 */
export async function prepareQaFeedback(limit = 30): Promise<{ prepared: number; skipped: number }> {
  const res = { prepared: 0, skipped: 0 };
  if (await isStopped('workers')) return res;
  const rounds = await q<{ game_id: string; ids: string[]; last_at: string }>(
    `SELECT r.game_id, array_agg(r.id::text ORDER BY r.id::text) AS ids, max(greatest(r.created_at, a.updated_at)) AS last_at
       FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id JOIN games g ON g.id = r.game_id
      WHERE ${ROUND} AND g.deleted_at IS NULL AND g.merged_into IS NULL AND g.origin <> 'versenytars'
      GROUP BY r.game_id
     HAVING NOT EXISTS (SELECT 1 FROM qa_assignments x WHERE x.game_id = r.game_id AND x.status IN ('assigned', 'in_progress'))
        AND NOT EXISTS (SELECT 1 FROM qa_reports r2 JOIN qa_assignments a2 ON a2.id = r2.assignment_id WHERE r2.game_id = r.game_id AND a2.status = 'submitted' AND r2.critical)
        AND coalesce((SELECT x.status FROM qa_assignments x WHERE x.game_id = r.game_id AND x.status <> 'cancelled' ORDER BY x.created_at DESC LIMIT 1), '') <> 'retest_required'
        -- ember már döntött erről a körről (qa-decision.ts) – nem készül második visszajelzés
        AND NOT EXISTS (SELECT 1 FROM qa_decisions d JOIN qa_assignments da ON da.id = d.assignment_id WHERE da.game_id = r.game_id AND d.created_at >= max(r.created_at))
        AND NOT EXISTS (SELECT 1 FROM qa_feedback f WHERE f.game_id = r.game_id AND f.round_key = array_to_string(array_agg(r.id::text ORDER BY r.id::text), ','))
      ORDER BY max(greatest(r.created_at, a.updated_at)) DESC LIMIT $1`, [limit]);
  for (const rd of rounds) {
    const key = roundKey(rd.ids);
    const t = await q1<{ id: string; state: string; state_overridden: boolean }>(
      `SELECT t.id, t.state, t.state_overridden FROM mail_threads t WHERE t.game_id = $1 AND t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal'
          AND EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in') ORDER BY t.last_message_at DESC NULLS LAST LIMIT 1`, [rd.game_id]);
    if (!t) { res.skipped++; continue; }   // nincs levelezés a fejlesztővel (pl. felderített játék) – nincs kinek írni
    const s = await q1<{ prescreen: string; stage: number | null; at: string }>(
      `SELECT s.prescreen, (s.facts->'stage'->>'stage')::int AS stage, greatest(s.created_at, s.rescored_at) AS at FROM publisher_scores s WHERE s.thread_id = $1 ORDER BY s.created_at DESC LIMIT 1`, [t.id]);
    // a pont még nem a tesztek utáni (a worker rescoreDue-ja hamarosan újraszámolja) – később újra megnézzük
    if (!s || (s.stage ?? 1) < 2 || new Date(s.at) < new Date(rd.last_at)) { res.skipped++; continue; }
    if (s.prescreen !== 'atment' && s.prescreen !== 'nem_ment_at') { res.skipped++; continue; }
    const verdict = s.prescreen === 'atment' ? 'folytatjuk' : 'nem_folytatjuk';
    // ha a tesztek óta már írtunk a fejlesztőnek (kézzel vagy a Gmailből), nem készül újabb visszajelzés – a kört lezártnak vesszük
    const answered = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_messages WHERE thread_id = $1 AND direction = 'out' AND sent_at > $2`, [t.id, rd.last_at]);
    const reps = await roundReports(rd.game_id);
    const blocks: FeedbackBlock[] = [];
    if (reps.some((r) => r.critical)) blocks.push('kritikus');
    if (divergent(reps)) blocks.push('elteres');
    const inbound = (await q<{ body_text: string }>(`SELECT body_text FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC LIMIT 20`, [t.id])).map((m) => m.body_text ?? '');
    if (legalTerms(...inbound) || inbound.some((x) => moneyOffer(x))) blocks.push('jogi_penz');
    const kell = (await q1<{ decision: string }>(`SELECT decision FROM publisher_decisions WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.id]))?.decision === 'kell';
    if (kell) blocks.push('kell');
    const done = answered!.n > 0;
    const ins = await q<{ id: string }>(`INSERT INTO qa_feedback (game_id, thread_id, round_key, verdict, blocks, status, done_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (thread_id, round_key) DO NOTHING RETURNING id`, [rd.game_id, t.id, key, verdict, blocks, done ? 'kesz' : 'var', done ? new Date() : null]);
    if (!ins.length || done) { res.skipped++; continue; }
    // a régi (kézzel nem írt) tervezet és emlékeztető elavul – a visszajelzést a chat írja meg; ember írta / küldés alatt lévő tervezethez nem nyúl
    await q(`UPDATE drafts d SET status = 'elavult', updated_at = now() WHERE d.thread_id = $1 AND d.status = 'aktiv' AND NOT d.edited AND d.source IN ('ai', 'utankovetes', 'sablon')
        AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt'))`, [t.id]);
    // a levelezés válaszra vár (a kézzel lezárt / későbbre tett levelezést nem nyitjuk újra – ott ember dönt)
    await q(`UPDATE mail_threads SET state = 'valaszra_var', no_reply_suggested = false, ${CLEAR_PENDING}, updated_at = now()
        WHERE id = $1 AND state <> 'kesobbre' AND NOT (state_overridden AND state <> 'valaszra_var')`, [t.id]);
    await audit({ action: 'qa_feedback_prepared', entityType: 'thread', entityId: t.id, details: { gameId: rd.game_id, verdict, blocks, reports: rd.ids.length } });
    res.prepared++;
  }
  return res;
}

/** Worker: a nyitott visszajelzés kész, ha a létrejötte után kiment levél a levelezésbe (magától vagy kézzel). */
export async function closeQaFeedback(): Promise<number> {
  return (await q(`UPDATE qa_feedback f SET status = 'kesz', done_at = now() WHERE f.status = 'var'
      AND EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = f.thread_id AND m.direction = 'out' AND m.sent_at > f.created_at) RETURNING f.id`)).length;
}

/** A chatnek (pending): a nyitott visszajelzések a levelezésekhez – az ítélet, a tiltó okok és a tesztek ellenőrzött megállapításai (tesztelő neve nélkül). */
export async function qaFeedbackForThreads(threadIds: string[]): Promise<Map<string, { verdict: 'folytatjuk' | 'nem_folytatjuk'; blocks: FeedbackBlock[]; summary: string | null; findings: string[] }>> {
  const m = new Map<string, { verdict: 'folytatjuk' | 'nem_folytatjuk'; blocks: FeedbackBlock[]; summary: string | null; findings: string[] }>();
  if (!threadIds.length) return m;
  const rows = await q<{ thread_id: string; game_id: string; verdict: 'folytatjuk' | 'nem_folytatjuk'; blocks: FeedbackBlock[]; round_key: string }>(
    `SELECT DISTINCT ON (thread_id) thread_id, game_id, verdict, blocks, round_key FROM qa_feedback WHERE status = 'var' AND thread_id = ANY($1) ORDER BY thread_id, created_at DESC`, [threadIds]);
  for (const r of rows) {
    const s = await q1<{ summary: string; findings: { text: string }[]; report_ids: string[] }>(
      `SELECT summary, findings, report_ids::text[] AS report_ids FROM qa_summaries WHERE game_id = $1 ORDER BY created_at DESC LIMIT 1`, [r.game_id]);
    const cur = !!s && roundKey(s.report_ids) === r.round_key;
    m.set(r.thread_id, { verdict: r.verdict, blocks: r.blocks, summary: cur ? s!.summary : null, findings: cur ? (s!.findings ?? []).map((f) => f.text) : [] });
  }
  return m;
}

export type QaFeedbackStatus = { verdict: 'folytatjuk' | 'nem_folytatjuk'; blocks: FeedbackBlock[]; status: 'var' | 'kesz'; createdAt: string; threadId: string; providerThreadId: string;
  /** a levelezés nyitva van-e (válaszra vár) – későbbre tett / kézzel lezárt levelezésnél a visszajelzést ember intézi */
  threadOpen: boolean };
/** A játék legutóbbi tesztelés utáni visszajelzése (Admin / Csapattag látja). */
export async function latestQaFeedback(gameId: string): Promise<QaFeedbackStatus | null> {
  const r = await q1<{ verdict: QaFeedbackStatus['verdict']; blocks: FeedbackBlock[]; status: 'var' | 'kesz'; created_at: string; thread_id: string; provider_thread_id: string; state: string }>(
    `SELECT f.verdict, f.blocks, f.status, f.created_at, f.thread_id, t.provider_thread_id, t.state FROM qa_feedback f JOIN mail_threads t ON t.id = f.thread_id
      WHERE f.game_id = $1 ORDER BY f.created_at DESC LIMIT 1`, [gameId]);
  return r ? { verdict: r.verdict, blocks: r.blocks, status: r.status, createdAt: r.created_at, threadId: r.thread_id, providerThreadId: r.provider_thread_id, threadOpen: r.state === 'valaszra_var' } : null;
}
