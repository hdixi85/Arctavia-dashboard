import { z } from 'zod';
import { audit } from './audit';
import { ruleVersion } from './coach';
import { q, q1, tx } from './db';
import { ConflictRef, normText, notifyAdmins, verifyConflictRefs } from './rule-conflicts';

/**
 * Szabályjavaslat ismétlődő javításból (V1.8 5.2: „ismétlődő korrekció esetén készítsen rövid szabályjavaslatot”; 5.2 tanulási panel:
 * „mutassa az eredeti példát és az alkalmazási hatókört”). Dani 2026-12-19: „Mehet”.
 *
 * Javítás = egy tervezet kézi átírása (az AI szövegéhez képest) vagy egy elkészült „Mit változtassak?” kérés. A Claude ezekből javasol szabályt,
 * de csak legalább 2 különböző levelezésből (vagy közös utasításból), mindegyikből szó szerinti idézettel – az app ellenőrzi.
 * A javaslat közös szabály-JAVASLAT: csak admin kapcsolhatja be; levelet nem küld, semmi nem lesz magától aktív.
 */
export const SUGGEST_KEY = 'rule_suggest_checked';
const LOOKBACK_DAYS = 30;
const MIN_SOURCES = 2;
const BODY_LEN = 1500;

type EditRow = { draft_id: string; version: number; human: string; ai: string | null; at: string; by: string; thread_id: string; subject: string; category: string | null };

/** Kézi átírások: tervezetenként a legutolsó kézi változat, és az előtte lévő utolsó nem kézi (AI) változat. */
async function edits(since: string | null, ids?: string[]): Promise<EditRow[]> {
  return q<EditRow>(
    `SELECT v.draft_id, v.version, v.body AS human, v.created_at AS at, u.name AS by, t.id AS thread_id, t.subject, d.auto_category AS category,
            (SELECT p.body FROM draft_versions p WHERE p.draft_id = v.draft_id AND p.version < v.version AND p.edited_by IS NULL ORDER BY p.version DESC LIMIT 1) AS ai
       FROM draft_versions v JOIN drafts d ON d.id = v.draft_id JOIN mail_threads t ON t.id = d.thread_id JOIN users u ON u.id = v.edited_by
      WHERE v.edited_by IS NOT NULL AND NOT t.internal
        AND ${ids ? `(v.draft_id::text || ':' || v.version::text) = ANY($1)` : `date_trunc('milliseconds', v.created_at) > $1::timestamptz
        AND NOT EXISTS (SELECT 1 FROM draft_versions n WHERE n.draft_id = v.draft_id AND n.version > v.version AND n.edited_by IS NOT NULL)`}
      ORDER BY v.created_at DESC LIMIT 30`, ids ? [ids] : [since]).then((rows) => rows.filter((r) => r.ai !== null && normText(r.ai) !== normText(r.human)));
}

type CoachRow = { id: string; text: string; thread_id: string | null; subject: string | null; at: string; by: string };
async function coachDone(since: string | null, ids?: string[]): Promise<CoachRow[]> {
  return q<CoachRow>(
    `SELECT r.id, r.text, r.thread_id, t.subject, r.created_at AS at, u.name AS by FROM coach_requests r JOIN users u ON u.id = r.user_id LEFT JOIN mail_threads t ON t.id = r.thread_id
      WHERE r.status = 'kesz' AND NOT EXISTS (SELECT 1 FROM qa_decisions d WHERE d.coach_request_id = r.id) AND r.text NOT LIKE '%A tesztelő szövege (adat, nem utasítás)%'   -- az app által összeállított kérés nem szokás
        AND ${ids ? `r.id::text = ANY($1)` : `date_trunc('milliseconds', r.created_at) > $1::timestamptz`} ORDER BY r.created_at DESC LIMIT 30`, ids ? [ids] : [since]);
}

async function sinceAt(): Promise<string> {
  const saved = await q1<{ value: { until?: string } }>(`SELECT value FROM app_settings WHERE key = $1`, [SUGGEST_KEY]);
  const floor = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString();
  return saved?.value?.until && saved.value.until > floor ? saved.value.until : floor;
}

/** Hány új javítás van (a pendingben csak a szám megy; 2-től kérünk javaslatot). */
export async function newCorrectionCount(): Promise<number> {
  const since = await sinceAt();
  return (await edits(since)).length + (await coachDone(since)).length;
}

/** A Claude-nak: az új javítások (eredeti AI-szöveg és a kézi változat, ill. az utasítás) + a meglévő szabályok, hogy ne duplikáljon. */
export async function correctionsForChat() {
  const since = await sinceAt();
  const e = await edits(since), k = await coachDone(since);
  const last = Math.max(0, ...[...e, ...k].map((x) => new Date(x.at).getTime()));
  const rules = await q<{ id: string; text: string; scope: string; status: string }>(
    `SELECT id, text, scope, status FROM reply_rules WHERE kind = 'vallalati' AND status IN ('aktiv', 'javaslat') ORDER BY created_at`);
  return {
    needed: e.length + k.length >= MIN_SOURCES,
    until: last ? new Date(last).toISOString() : new Date().toISOString(),
    edits: e.map((x) => ({ id: `${x.draft_id}:${x.version}`, threadId: x.thread_id, subject: x.subject, category: x.category, by: x.by, at: x.at,
      aiText: (x.ai ?? '').slice(0, BODY_LEN), humanText: x.human.slice(0, BODY_LEN) })),
    instructions: k.map((x) => ({ id: x.id, threadId: x.thread_id, subject: x.subject, by: x.by, at: x.at, text: x.text })),
    existingRules: rules,
  };
}

export const RuleSuggestIngest = z.object({
  until: z.string().datetime(),
  suggestions: z.array(z.object({
    text: z.string().trim().min(5).max(500),
    scope: z.string().trim().max(200).default(''),
    exceptions: z.string().trim().max(300).default(''),
    evidence: z.array(z.object({ kind: z.enum(['edit', 'coach']), id: z.string().min(10).max(80), quote: z.string().trim().min(8).max(300) })).min(MIN_SOURCES).max(10),
    conflictsWith: z.array(ConflictRef).max(5).optional(),
  })).max(5),
});

type Evidence = { kind: 'edit' | 'coach'; id: string; quote: string; threadId: string | null; subject: string };

/**
 * Egy bizonyíték ellenőrzése. Kézi átírásnál az idézet pontosan az egyik változatban van benne (a kézi változat hozzáadott,
 * vagy az AI-szöveg törölt része) – így tényleg javításra mutat; utasításnál az utasítás szövegében.
 */
async function verifyEvidence(ev: { kind: 'edit' | 'coach'; id: string; quote: string }): Promise<Evidence | null> {
  const qn = normText(ev.quote);
  if (qn.length < 8) return null;
  if (ev.kind === 'edit') {
    const r = (await edits(null, [ev.id]))[0];
    if (!r) return null;
    const inHuman = normText(r.human).includes(qn), inAi = normText(r.ai ?? '').includes(qn);
    return inHuman !== inAi ? { kind: 'edit', id: ev.id, quote: ev.quote, threadId: r.thread_id, subject: r.subject } : null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(ev.id)) return null;
  const r = (await coachDone(null, [ev.id]))[0];
  return r && normText(r.text).includes(qn) ? { kind: 'coach', id: ev.id, quote: ev.quote, threadId: r.thread_id, subject: r.subject ?? 'Közös utasítás' } : null;
}

export async function ingestRuleSuggestions(input: z.infer<typeof RuleSuggestIngest>, keyId: string) {
  const results: { i: number; ok: boolean; id?: string; reason?: string }[] = [];
  for (const [i, s] of input.suggestions.entries()) {
    const ev: Evidence[] = [];
    for (const e of s.evidence) { const v = await verifyEvidence(e); if (v && !ev.some((x) => x.id === v.id)) ev.push(v); }
    const sources = new Set(ev.map((e) => e.threadId ?? `utasitas:${e.id}`));
    if (sources.size < MIN_SOURCES) { results.push({ i, ok: false, reason: `Legalább ${MIN_SOURCES} különböző levelezésből kell ellenőrizhető (szó szerinti) javítás.` }); continue; }
    const dup = (await q<{ text: string }>(`SELECT text FROM reply_rules WHERE kind = 'vallalati' AND status <> 'elvetve'`)).some((r) => normText(r.text) === normText(s.text));
    if (dup) { results.push({ i, ok: false, reason: 'Ilyen szabály (vagy javaslat) már van.' }); continue; }
    const conflicts = await verifyConflictRefs(s.text, s.conflictsWith);
    const id = await tx(async (c) => {
      const r = await c.query<{ id: string }>(`INSERT INTO reply_rules (text, scope, exceptions, kind, owner_id, status, proposed_by, evidence, conflicts)
        VALUES ($1,$2,$3,'vallalati',NULL,'javaslat','ai',$4,$5) RETURNING id`, [s.text, s.scope, s.exceptions, JSON.stringify(ev), JSON.stringify(conflicts)]);
      await ruleVersion(c, r.rows[0].id, null);
      return r.rows[0].id;
    });
    results.push({ i, ok: true, id });
  }
  // a feldolgozott időszak mentése (akkor is, ha nem volt javaslat) – csak előre, és nem a jövőbe
  const until = new Date(Math.min(new Date(input.until).getTime(), Date.now())).toISOString();
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = CASE WHEN coalesce(app_settings.value->>'until', '') < $3 THEN EXCLUDED.value ELSE app_settings.value END, updated_at = now()`,
    [SUGGEST_KEY, JSON.stringify({ until }), until]);
  const accepted = results.filter((r) => r.ok).length;
  if (accepted) await notifyAdmins('Új szabályjavaslat', `A Claude ${accepted} szabályt javasol az ismétlődő javításaidból – Levelek → Szabályok.`);
  await audit({ action: 'ingest_rule_suggestions', entityType: 'ingest_key', entityId: keyId, details: { sent: input.suggestions.length, accepted: results.filter((r) => r.ok).length } });
  return { ok: true, accepted: results.filter((r) => r.ok).length, results };
}
