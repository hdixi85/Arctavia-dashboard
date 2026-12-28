import { q, q1 } from './db';
import type { Decision, GateStatus, PublisherScore } from './publisher-score';

/**
 * „Következő lépés” a levélből jött játéknál (Dani 2026-12-27: „ha van valami teendő és több lépés, akkor megfelelően végigvezet-e a rendszer”):
 * teszt kiosztása → teszt átnézése → döntés → Asztal. Csak eligazít: nem dönt, levelet nem küld, a tesztkapu és az admin-jog a régi helyén marad.
 */
export type NextStep = {
  key: 'valasz' | 'nincs_jatek' | 'kiosztas' | 'fut' | 'atnezes' | 'ujrateszt' | 'kritikus' | 'dontes' | 'asztal' | 'asztalon' | 'szunet' | 'kesz';
  /** a négy szakaszból melyiknél tart: 1 teszt, 2 átnézés, 3 döntés, 4 Asztal */
  at: 1 | 2 | 3 | 4;
  text: string; button?: string; href?: string;
};

type A = { id: string; status: string; tester_id: string; tester_name: string; due: string; critical: boolean; /** javítást kértünk, és azóta nem jött levél a fejlesztőtől */ waiting_fix?: boolean };
export function pickStep(i: {
  gate: GateStatus; prescreen: PublisherScore['prescreen']; decision: Decision | null; gameId: string | null; assignments: A[]; suggested: boolean;
  project: { id: string; kind: string } | null; hasDraft: boolean; admin: boolean; /** balra húzva: az elutasítás már folyamatban / kész */ rejected?: boolean;
}): NextStep {
  const link = i.project && `/${i.project.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${i.project.id}`;
  if (i.rejected) return { key: 'kesz', at: 4, text: 'Ezt a játékot elutasítottad – itt nincs több teendő.' };
  if (i.decision === 'nem_kell') return { key: 'kesz', at: 4, text: '„Nem kell” döntés született – itt nincs több teendő.' };
  if (i.decision === 'kell') {
    if (link) return { key: 'asztalon', at: 4, text: i.project!.kind === 'asztalon' ? 'Megvan a „Kell”, a játék az Asztalon van.' : 'Megvan a „Kell”, a játék futó projekt.', button: 'Projekt megnyitása', href: link };
    return { key: 'asztal', at: 4, text: 'Megvan a „Kell”. Vedd fel a játékot az Asztalra, hogy projektként vigyük tovább. Levél ettől nem megy ki.', ...(i.admin ? { button: 'Asztalra' } : {}) };
  }
  if (i.gate === 'PAUSED') return { key: 'szunet', at: 1, text: 'A játék fel van függesztve, ezért most nincs következő lépés.', button: 'Játék megnyitása', href: `/jatekok/${i.gameId}` };
  const by = (...s: string[]) => i.assignments.find((a) => s.includes(a.status));
  const sub = by('submitted'), run = by('assigned', 'in_progress');
  if (sub) return { key: 'atnezes', at: 2, text: `${sub.tester_name} beküldte a tesztet – nézd át.`, button: 'Teszt átnézése', href: `/teszteles/${sub.id}` };
  if (i.gate !== 'QA') return { key: 'dontes', at: 3, text: i.admin ? (i.decision === 'tovabbi_adat' ? 'További adatot kértél. Ha megjött, dönts újra.' : 'A teszt megvan – most te döntesz.') : 'A teszt megvan – a döntés az adminé.', ...(i.admin ? { button: 'A döntéshez' } : {}) };
  if (run) return { key: 'fut', at: 1, text: `A teszt ${run.tester_name} kezében van, határidő: ${run.due}. Most nincs vele teendőd.`, button: 'Teszt megnyitása', href: `/teszteles/${run.id}` };
  const re = by('retest_required');
  if (re?.waiting_fix) return { key: 'ujrateszt', at: 1, text: 'Javított buildet kértünk a fejlesztőtől. Ha megjön, oszd ki az újratesztet.', button: 'Teszt megnyitása', href: `/teszteles/${re.id}` };
  if (re) return { key: 'ujrateszt', at: 1, text: 'Újra kell tesztelni – oszd ki az új tesztet.', button: 'Újrateszt kiosztása', href: `/teszteles?game=${i.gameId}&retest=${re.id}&tester=${re.tester_id}` };
  const crit = i.assignments.find((a) => a.status === 'reviewed' && a.critical);
  if (crit) return { key: 'kritikus', at: 1, text: 'A teszt kritikus hibát talált, ezért „Kell” most nem adható.', button: 'Teszt megnyitása', href: `/teszteles/${crit.id}` };
  if (i.prescreen === 'nem_ment_at') return { key: 'valasz', at: 1, text: 'Nem érte el a küszöböt, ezért tesztet nem kell kiosztanod.', ...(i.hasDraft ? { button: 'A válaszlevélhez', href: '#valasz' } : {}) };
  if (!i.gameId) return { key: 'nincs_jatek', at: 1, text: 'A levelezés még nincs játék-adatlaphoz kötve, ezért teszt sem osztható ki hozzá.' };
  if (i.suggested) return { key: 'kiosztas', at: 1, text: 'Megjött a kipróbálható build – oszd ki tesztelésre.', button: 'Teszt kiosztása', href: '/teszteles#javasolt' };
  return { key: 'kiosztas', at: 1, text: i.prescreen === 'adat_kell' ? 'A pontozáshoz még adat kell a fejlesztőtől. Ha már van kipróbálható build, a tesztet most is kioszthatod.' : 'Az első szűrésen átment – ha van kipróbálható build, oszd ki tesztelésre.',
    button: 'Teszt kiosztása', href: `/teszteles?game=${i.gameId}` };
}

export async function nextStepFor(threadId: string, s: PublisherScore, gate: GateStatus, decision: Decision | null, admin: boolean): Promise<NextStep> {
  const t = await q1<{ game_id: string | null; project: { id: string; kind: string } | null; has_draft: boolean; rejected: boolean }>(
    `SELECT t.game_id, (SELECT jsonb_build_object('id', p.id, 'kind', p.kind) FROM projects p WHERE p.id = t.project_id AND p.deleted_at IS NULL) AS project,
        EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv') AS has_draft,
        EXISTS (SELECT 1 FROM lead_choices l WHERE l.thread_id = t.id AND l.choice = 'elutasit' AND l.status NOT IN ('visszavonva', 'sikertelen')) AS rejected FROM mail_threads t WHERE t.id = $1`, [threadId]);
  const [assignments, sugg] = t?.game_id ? await Promise.all([
    q<A>(`SELECT a.id, a.status, a.tester_id, u.name AS tester_name, a.due_on AS due, coalesce(r.critical, false) AS critical,
        EXISTS (SELECT 1 FROM qa_decisions qd WHERE qd.assignment_id = a.id AND qd.choice = 'javitas' AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = qd.thread_id AND m.direction = 'in' AND m.sent_at > qd.created_at)) AS waiting_fix
        FROM qa_assignments a JOIN users u ON u.id = a.tester_id LEFT JOIN qa_reports r ON r.assignment_id = a.id WHERE a.game_id = $1 AND a.status <> 'cancelled' ORDER BY a.created_at DESC`, [t.game_id]),
    q1(`SELECT 1 FROM qa_suggestions WHERE game_id = $1 AND status = 'nyitott'`, [t.game_id]),
  ]) : [[], null];
  return pickStep({ gate, prescreen: s.prescreen, decision, gameId: t?.game_id ?? null, assignments, suggested: !!sugg, project: t?.project ?? null, hasDraft: !!t?.has_draft, rejected: !!t?.rejected, admin });
}
