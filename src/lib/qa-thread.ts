/**
 * A tesztelő Slack-válaszai → értékelés-piszkozat (V1.8 8.1/4, Dani 2026-12-22).
 *  - Csak a KIJELÖLT tesztelő üzeneteiből; más véleménye „kiegészítő” marad.
 *  - A sorszámozott válaszokat az app maga olvassa ki (qa-thread-parse.ts), azonnal; mindig a jelenlegi (szerkesztett, nem törölt) szövegből.
 *  - A szabadon írt szövegből a Claude gyűjt ki mezőket, de csak szó szerinti idézettel (az app ellenőrzi; pontnál a számnak benne kell lennie az idézetben).
 *  - Ez csak PISZKOZAT: végleges értékelés kizárólag a tesztelő beküldésével lesz (app vagy Slack-űrlap), a „ténylegesen játszottam” megerősítéssel.
 */
import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { maskKeys } from './keys';
import { DIMENSIONS, isPoint, qaScore, type DimKey } from './qa-dims';
import { isDim, isScored, isText, labelOf, parseDay, parseMinutes, parseNote, plain, QUESTIONS, TEXT_KEYS, type ThreadKey, type ThreadValue } from './qa-thread-parse';
import { budapestDay } from './time';

export type ThreadField = { value: ThreadValue; quote: string; at: string; by: 'app' | 'claude' };
export type ThreadFields = Partial<Record<ThreadKey, ThreadField>>;
type Note = { id: string; text: string; created_at: string; edited_at: string | null };
type Stored = Partial<Record<ThreadKey, { value: ThreadValue; quote: string; noteId: string }>>;
const KEYS = QUESTIONS.map((x) => x.key);
const atOf = (n: Note) => new Date(n.edited_at ?? n.created_at).toISOString();
const norm = (s: string) => plain(s).toLowerCase().replace(/\s+/g, ' ').trim();
/** Az üzenetek állapota: új, szerkesztett vagy törölt üzenetnél megváltozik. */
const noteKey = (ns: Note[]) => ns.map((n) => `${n.id}:${atOf(n)}`).join(',');

const testerNotes = (assignmentId: string) => q<Note>(
  `SELECT id, text, created_at, edited_at FROM qa_thread_notes WHERE assignment_id = $1 AND is_tester AND deleted_at IS NULL ORDER BY ts::numeric, created_at`, [assignmentId]);
const quoteIn = (quote: string, text: string) => { const n = norm(quote), t = norm(text); return n.length > 0 && t.includes(n) && (n.length >= 8 || n === t); };

export type ThreadState = { fields: ThreadFields; missing: ThreadKey[]; dims: number; score: number | null; complete: boolean; hasNotes: boolean; rest: boolean; noteKey: string; notes: Note[]; extractKey: string | null };

export async function threadState(assignmentId: string): Promise<ThreadState> {
  const a = await q1<{ platform: string; build: string; has_story: boolean }>(`SELECT platform, build, has_story FROM qa_assignments WHERE id = $1`, [assignmentId]);
  const notes = await testerNotes(assignmentId);
  const fields: ThreadFields = {};
  let rest = false;
  for (const n of notes) {
    const p = parseNote(n.text, budapestDay(new Date(n.created_at)));
    if (p.rest) rest = true;
    for (const [k, v] of Object.entries(p.answers) as [ThreadKey, { value: ThreadValue; quote: string }][]) {
      const prev = fields[k];
      // szövegnél a későbbi kiegészítés hozzáadódik (ne vesszen el semmi); pontnál, adatnál az utolsó válasz számít
      fields[k] = isText(k) && prev ? { value: `${prev.value}\n${v.value}`.slice(0, 4000), quote: v.quote, at: atOf(n), by: 'app' } : { ...v, at: atOf(n), by: 'app' };
    }
  }
  const ex = await q1<{ fields: Stored; note_key: string }>(`SELECT fields, note_key FROM qa_thread_extracts WHERE assignment_id = $1`, [assignmentId]);
  for (const [k, v] of Object.entries(ex?.fields ?? {}) as [ThreadKey, NonNullable<Stored[ThreadKey]>][]) {
    const n = notes.find((x) => x.id === v.noteId);
    if (fields[k] || !n || !quoteIn(v.quote, n.text)) continue;     // a sorszámozott válasz erősebb; törölt / átírt üzenetből nem marad adat
    fields[k] = { value: v.value, quote: v.quote, at: atOf(n), by: 'claude' };
  }
  if (!a?.has_story) delete fields.s_story;      // erre nem kérdeztünk
  const missing = KEYS.filter((k) => !fields[k] && (isDim(k) || (k === 's_story' && !!a?.has_story) || k === 'overall' || k === 'playtimeMin' || (k === 'device' && !a?.platform) || (k === 'build' && !a?.build)));
  if (fields.critical?.value === true && !fields.bugs) missing.push('bugs');
  const dims = DIMENSIONS.filter((d) => fields[d.key]).length;
  const score = dims === DIMENSIONS.length ? qaScore(Object.fromEntries(DIMENSIONS.map((d) => [d.key, Number(fields[d.key]!.value)])) as Record<DimKey, number>) : null;
  return { fields, missing, dims, score, complete: notes.length > 0 && missing.length === 0, hasNotes: notes.length > 0, rest, noteKey: noteKey(notes), notes, extractKey: ex?.note_key ?? null };
}

/** Az űrlap kiinduló adatai: mentett piszkozat + Slack-válaszok; mezőnként a frissebb számít. A „ténylegesen játszottam” jelölés soha nem jön át. */
export async function mergedDraft(assignmentId: string): Promise<{ data: Record<string, unknown>; fromThread: Partial<Record<ThreadKey, string>>; state: ThreadState; saved: boolean; at: Record<string, string> }> {
  const d = await q1<{ data: Record<string, unknown>; updated_at: string }>(`SELECT data, updated_at FROM qa_report_drafts WHERE assignment_id = $1`, [assignmentId]);
  const state = await threadState(assignmentId);
  const data: Record<string, unknown> = { ...(d?.data ?? {}) };
  delete data.confirmed;
  // mezőnkénti mentési idő (automatikus mentés); ahol nincs, ott az egész piszkozaté
  const fieldAt = (data._at ?? {}) as Record<string, string>;
  delete data._at;
  const at: Record<string, string> = {};
  if (d) for (const k of [...Object.keys(data), ...Object.keys(fieldAt)]) at[k] = new Date(fieldAt[k] ?? d.updated_at).toISOString();
  const fromThread: Partial<Record<ThreadKey, string>> = {};
  for (const [k, v] of Object.entries(state.fields) as [ThreadKey, ThreadField][]) {
    const has = (data[k] !== undefined && data[k] !== null && data[k] !== '') || !!fieldAt[k];   // a kézzel kiürített mező is döntés
    if (has && at[k] && new Date(at[k]) >= new Date(v.at)) continue;
    data[k] = v.value; fromThread[k] = v.quote; at[k] = new Date(v.at).toISOString();
  }
  return { data, fromThread, state, saved: !!d, at };
}

// ---------------------------------------------------------------------------------------------
// Szabad szöveg: a Claude gyűjti ki (külső AI mód), az app ellenőrzi
// ---------------------------------------------------------------------------------------------
export const QA_THREAD_MAX = 5;
/** Nyitott feladatok, ahol van kérdéshez nem köthető tesztelői szöveg, hiányzik még mező, és ezeket az üzeneteket a Claude még nem látta. */
async function extractDue() {
  const rows = await q<{ id: string; game: string }>(`SELECT a.id, g.name AS game FROM qa_assignments a JOIN games g ON g.id = a.game_id
    WHERE a.status IN ('assigned', 'in_progress') AND EXISTS (SELECT 1 FROM qa_thread_notes n WHERE n.assignment_id = a.id AND n.is_tester AND n.deleted_at IS NULL)
    ORDER BY a.due_on LIMIT 100`);
  const out: { id: string; game: string; state: ThreadState }[] = [];
  for (const r of rows) { const state = await threadState(r.id); if (state.rest && state.missing.length + TEXT_KEYS.filter((k) => !state.fields[k]).length > 0 && state.extractKey !== state.noteKey) out.push({ ...r, state }); }
  return out;
}
export async function qaThreadsOpen(): Promise<number> { return (await extractDue()).length; }
export async function qaThreadsPending(limit = QA_THREAD_MAX) {
  const due = await extractDue();
  return {
    items: due.slice(0, limit).map((d) => ({ assignmentId: d.id, game: d.game, noteKey: d.state.noteKey,
      notes: d.state.notes.map((n) => ({ noteId: n.id, sentAt: n.created_at, text: maskKeys(plain(n.text)) })),
      alreadyFilled: Object.keys(d.state.fields), wanted: KEYS.filter((k) => !d.state.fields[k] && (k !== 's_story' || d.state.missing.includes(k))).map((k) => ({ field: k, label: labelOf(k) })) })),
    remaining: due.length,
  };
}

export const QaThreadIngest = z.object({
  items: z.array(z.object({
    assignmentId: z.string().uuid(), noteKey: z.string().min(1).max(20000),
    fields: z.array(z.object({ field: z.enum(KEYS as [ThreadKey, ...ThreadKey[]]), value: z.union([z.number(), z.string().max(4000), z.boolean()]).optional(),
      quote: z.string().min(1).max(4000), noteId: z.string().uuid() })).max(QUESTIONS.length),
  })).min(1).max(QA_THREAD_MAX),
});

/** Az idézetből igazolható érték, vagy null. Szöveges mezőnél maga az idézet az érték (a Claude nem fogalmazza át). */
export function verifiedValue(k: ThreadKey, value: ThreadValue | undefined, quote: string, day: string): ThreadValue | null {
  const qt = plain(quote).trim();
  if (isText(k)) return qt;
  if (isScored(k)) {
    if (!isPoint(value)) return null;
    // egyetlen, önálló szám legyen az idézetben (a „/10” nem számít) – ha több is van, nem egyértelmű, melyik a pont
    const nums = qt.replace(/\/\s*10(?!\d)/g, '').match(/\d+(?:[.,]\d+)?/g) ?? [];
    return nums.length === 1 && nums[0] === String(value) ? value : null;
  }
  if (k === 'playtimeMin') {
    for (const m of qt.matchAll(/\d{1,4}(?:[.,]\d{1,2})?\s*(?:óra|órát|h|perc|percet|p)(?!\p{L})(?:\s*(?:és\s*)?\d{1,2}\s*(?:perc|percet|p)(?!\p{L}))?/giu)) if (parseMinutes(m[0]) === value) return value as number;
    return null;
  }
  if (k === 'device' || k === 'build') return typeof value === 'string' && value.trim().length > 0 && value.length <= 120 && norm(qt).includes(norm(value)) ? value.trim() : null;
  if (k === 'testedOn') {
    const w = qt.toLowerCase();
    const cands = [...(/(?<!\p{L})ma(?!\p{L})/u.test(w) ? ['ma'] : []), ...(/(?<!\p{L})tegnap(?!\p{L})/u.test(w) ? ['tegnap'] : []), ...(w.match(/(?:\d{4}\s*[.\-/]\s*)?\d{1,2}\s*[.\-/]\s*\d{1,2}(?!\d)/g) ?? [])];
    return cands.some((c) => parseDay(c, day) === value) ? value as string : null;
  }
  return value === true ? true : null;      // kritikus: csak jelezni lehet, „nincs kritikus hiba” kijelentést a Claude nem tesz
}

export async function ingestQaThreads(input: z.infer<typeof QaThreadIngest>, keyId: string) {
  const results: { assignmentId: string; ok: boolean; reason?: string; accepted?: ThreadKey[]; dropped?: ThreadKey[] }[] = [];
  for (const it of input.items) {
    const a = await q1<{ status: string }>(`SELECT status FROM qa_assignments WHERE id = $1`, [it.assignmentId]);
    if (!a || !['assigned', 'in_progress'].includes(a.status)) { results.push({ assignmentId: it.assignmentId, ok: false, reason: 'Nincs ilyen nyitott feladat.' }); continue; }
    const st = await threadState(it.assignmentId);
    if (st.noteKey !== it.noteKey) { results.push({ assignmentId: it.assignmentId, ok: false, reason: 'Közben új vagy módosult üzenet jött – kérd le újra.' }); continue; }
    // a korábban kigyűjtött, még érvényes mezők megmaradnak (a Claude csak a hiányzókat kapja meg)
    const prev = (await q1<{ fields: Stored }>(`SELECT fields FROM qa_thread_extracts WHERE assignment_id = $1`, [it.assignmentId]))?.fields ?? {};
    const fields: Stored = Object.fromEntries(Object.entries(prev).filter(([k]) => st.fields[k as ThreadKey]?.by === 'claude')) as Stored;
    const fresh: ThreadKey[] = [];
    const dropped: ThreadKey[] = [];
    for (const f of it.fields) {
      const n = st.notes.find((x) => x.id === f.noteId);
      const v = n && quoteIn(f.quote, n.text) ? verifiedValue(f.field, f.value, f.quote, budapestDay(new Date(n.created_at))) : null;
      if (v === null || fields[f.field] || (st.fields[f.field] && st.fields[f.field]!.by === 'app')) { dropped.push(f.field); continue; }
      fields[f.field] = { value: v, quote: plain(f.quote).trim(), noteId: f.noteId };
      fresh.push(f.field);
    }
    await q(`INSERT INTO qa_thread_extracts (assignment_id, fields, note_key) VALUES ($1, $2, $3)
      ON CONFLICT (assignment_id) DO UPDATE SET fields = EXCLUDED.fields, note_key = EXCLUDED.note_key, updated_at = now()`, [it.assignmentId, JSON.stringify(fields), it.noteKey]);
    if (fresh.length) await announceThread(it.assignmentId);
    results.push({ assignmentId: it.assignmentId, ok: true, accepted: fresh, dropped });
  }
  await audit({ action: 'ingest_qa_threads', entityType: 'ingest_key', entityId: keyId, details: { ok: results.filter((r) => r.ok).length, skipped: results.filter((r) => !r.ok).length } });
  return { results };
}

// ---------------------------------------------------------------------------------------------
// Visszajelzés a threadbe + értesítés a tesztelőnek
// ---------------------------------------------------------------------------------------------
/** Új / módosult válasz után: a threadbe mit rögzítettünk és mi hiányzik (állapotonként egyszer); ha minden megvan, app-értesítés az ellenőrzéshez. */
export async function announceThread(assignmentId: string): Promise<void> {
  const { enqueueThread } = await import('./slack/outbox');
  const { notifyUsers } = await import('./qa');
  const a = await q1<{ tester_id: string; status: string; game: string }>(`SELECT a.tester_id, a.status, g.name AS game FROM qa_assignments a JOIN games g ON g.id = a.game_id WHERE a.id = $1`, [assignmentId]);
  if (!a || !['assigned', 'in_progress'].includes(a.status)) return;
  const st = await threadState(assignmentId);
  if (!st.hasNotes) return;
  // ha már van sorban álló visszajelzés, az küldéskor úgyis a friss állapotot írja (nem válaszolunk minden sorra külön)
  const waiting = await q1(`SELECT 1 FROM slack_outbox WHERE assignment_id = $1 AND kind = 'qa_note_ack' AND status = 'pending'`, [assignmentId]);
  const key = `${st.missing.join('+') || 'kesz'}:${DIMENSIONS.map((d) => st.fields[d.key]?.value ?? '-').join('')}`;
  if (!waiting) await enqueueThread('qa_note_ack', assignmentId, `qa_note_ack:${assignmentId}:${key}`);
  if (st.complete) {
    const url = `/teszteles/${assignmentId}`;
    const title = 'Ellenőrizd és küldd be az értékelésed';
    const told = await q1(`SELECT 1 FROM notifications WHERE user_id = $1 AND url = $2 AND title = $3`, [a.tester_id, url, title]);
    if (!told) await notifyUsers([a.tester_id], title, `${a.game} – a Slackben írt válaszaidat beírtuk az űrlapba.`, url);
  }
}
