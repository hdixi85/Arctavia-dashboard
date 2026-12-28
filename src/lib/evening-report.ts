import { FLOW } from './tasks';
import { q, q1 } from './db';
import { execSummary } from './exec-summary';
import { kpis, kpiList } from './overview';
import { CAT_LABEL, type Category } from './autonomy';
import { shownScore } from './ps-subs';
import { getStops, STOP_LABEL, STOP_KEYS } from './stops';
import { pushToUsers } from './push';
import { assignees } from './tasks';
import { waitingOwners } from './waiting-owners';
import type { Viewer } from './waiting-topics';
import { HEARTBEAT_STALE_MS, heartbeatStale } from './worker-jobs';
import { budapestDay } from './time';
import { budapestParts, fromBudapest } from './tz';

/**
 * Esti napi agent-jelentés (Dani 2026-12-14: 44A „este”; 2026-12-17: „mehet” – H–P 18:30, Ma oldal + értesítés).
 * Mi történt ma, mi ment ki magától, mi vár rád, mi lesz holnap. MINDEN szám az adatbázisból jön (nincs AI, nincs becslés);
 * a „vár rád” szám ugyanaz, mint a Ma oldal „Döntésre vár” csempéje (kpis().decisions), a „Claude még ír / hamarosan kimegy” ugyanaz,
 * mint a vezetői összefoglalóban (execSummary). Levelet nem küld, semmit nem dönt el. Bizalmas adat (saját eladás) nincs benne.
 */
export type ReportLine = { href: string; title: string; note: string };
export type EveningData = {
  day: string;
  at: string;
  inbound: number; pitches: number; informational: number;
  sent: number; auto: number; manual: number;
  autoSent: ReportLine[];
  /** decisions = a „Döntésre vár” csempe; ebből levél (= a vezetői összefoglaló „N levél vár a döntésedre”) és projekt-döntés */
  decisions: number; decisionsMail: number; decisionsProject: number; topDecisions: ReportLine[];
  /** személyenként eltérő „Rád vár” (Dani 2026-12-28) – csak akkor van, ha valamelyik téma másé; a megjelenítéskor a megtekintőé kerül a fenti mezőkbe */
  byUser?: Record<string, OwnDecisions>;
  writing: number; soon: number;
  scored: { n: number; best: { threadId: string; name: string; score: number } | null };
  spam: { inbox: number; folder: number; folderLegit: number };
  problems: string[];
  tomorrow: { label: string; tasks: ReportLine[]; tasksTotal: number; reminders: ReportLine[]; remindersTotal: number; overdueTasks: number };
};
export type EveningReport = { day: string; created_at: string; headline: string; data: EveningData };

const TODAY = `date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest'`;
const NOW_END = `now() + interval '1 minute'`;
const n = (x: number, s: string) => `${x} ${s}`;

/** A következő munkanap vége (péntek → hétfő 24:00), és a felirat. */
export function tomorrowWindow(now: Date): { from: Date; to: Date; label: string } {
  const p = budapestParts(now);
  const add = p.wd === 5 ? 3 : p.wd === 6 ? 2 : 1;
  const from = fromBudapest(p.y, p.mo, p.d + 1, 0, 0);
  const to = fromBudapest(p.y, p.mo, p.d + add + 1, 0, 0);
  return { from, to, label: add === 1 ? 'Holnap' : 'Hétfőig' };
}

/** Rövid fő mondat – ez megy az értesítésbe is. */
export type OwnDecisions = Pick<EveningData, 'decisions' | 'decisionsMail' | 'decisionsProject' | 'topDecisions'>;
export function headlineOf(d: Pick<EveningData, 'inbound' | 'sent' | 'auto' | 'decisions' | 'decisionsMail' | 'decisionsProject' | 'problems'>): string {
  const parts = [`Ma ${n(d.inbound, 'levél jött')}`, `${d.sent} ment ki (${d.auto} magától)`,
    d.decisions ? `${d.decisions} döntés vár rád (${[d.decisionsMail ? `${d.decisionsMail} levél` : '', d.decisionsProject ? `${d.decisionsProject} projekt` : ''].filter(Boolean).join(', ')})` : 'semmi nem vár a döntésedre'];
  return `${parts.join(', ')}.${d.problems.length ? ` ${d.problems.length} gond – lásd a jelentést.` : ''}`;
}

export async function buildEveningReport(now = new Date()): Promise<EveningData> {
  const k = await kpis();
  const ex = await execSummary({ negatives: k.negatives });
  // magától kiment ma (a vezetői összefoglalóval azonos feltétel: éles, elküldve / ellenőrzés alatt)
  const autoRows = await q<{ thread_id: string; title: string; category: Category; to_addrs: string[] }>(`SELECT s.thread_id, coalesce(nullif(t.topic, ''), t.subject) AS title, s.category, s.to_addrs
      FROM auto_sends s JOIN mail_threads t ON t.id = s.thread_id
     WHERE NOT s.dry_run AND s.status IN ('elkuldve', 'ellenorzes_alatt') AND s.created_at >= ${TODAY} AND s.created_at < ${NOW_END} ORDER BY s.created_at DESC`);
  const autoSent = autoRows.map((r) => ({ href: `/levelek/${r.thread_id}`, title: r.title, note: `${CAT_LABEL[r.category] ?? r.category}${r.to_addrs?.[0] ? ` · ${r.to_addrs[0]}` : ''}` }));
  // kézzel kiment = ma kiment levél, amely nem önálló küldésből jött (a küldési sor Gmail-azonosítója szerint – nem kivonással becsülve)
  const manual = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
     WHERE m.direction = 'out' AND m.sent_at >= ${TODAY} AND m.sent_at < ${NOW_END} AND NOT t.internal
       AND NOT EXISTS (SELECT 1 FROM auto_sends s JOIN send_jobs j ON j.id = s.job_id WHERE NOT s.dry_run AND j.provider_message_id = m.provider_message_id)`))?.n ?? 0;

  // a 3 legfontosabb döntés: elöl a kockázatosak, aztán a legfrissebbek (ugyanaz a lista, mint a „Döntésre vár” csempe mögött)
  const ownOf = async (u?: Viewer): Promise<OwnDecisions> => {
    const list = await kpiList('dontes', u), mail = list.filter((r) => r.decision).length;
    return { decisions: list.length, decisionsMail: mail, decisionsProject: list.length - mail,
      topDecisions: [...list].sort((a, b) => Number(!!b.decision?.risky) - Number(!!a.decision?.risky)).slice(0, 3)
        .map((r) => ({ href: r.href, title: r.title, note: r.decision ? [r.decision.why, r.decision.proposal ? `${r.decision.proposal.label === 'Javaslatom' ? '' : `${r.decision.proposal.label}: `}${r.decision.proposal.why}` : ''].filter(Boolean).join(' · ') : r.sub })) };
  };
  const common = await ownOf();
  const byUser: Record<string, OwnDecisions> = {};
  if (Object.keys(await waitingOwners()).length) for (const u of await assignees()) byUser[u.id] = await ownOf(u);

  // ma először pontozott játékok (Publisher Score) és a legjobb közülük
  const sc = await q<{ thread_id: string; name: string; score_min: string; score_max: string }>(`SELECT DISTINCT ON (s.thread_id) s.thread_id, coalesce(nullif(s.game_name, ''), nullif(t.topic, ''), t.subject) AS name, s.score_min, s.score_max
      FROM publisher_scores s JOIN mail_threads t ON t.id = s.thread_id
     WHERE t.hidden_at IS NULL AND NOT EXISTS (SELECT 1 FROM publisher_scores o WHERE o.thread_id = s.thread_id AND o.created_at < ${TODAY})
       AND s.created_at >= ${TODAY}
     ORDER BY s.thread_id, s.created_at DESC`);
  const scoredList = sc.map((r) => ({ threadId: r.thread_id, name: r.name, score: shownScore(Number(r.score_min), Number(r.score_max)) })).sort((a, b) => b.score - a.score);

  const sp = (await q1<{ inbox: number; folder: number; legit: number }>(`SELECT
      (SELECT count(*) FROM mail_threads WHERE spam_suggested_at >= ${TODAY} AND spam_verdict IS NOT NULL)::int AS inbox,
      (SELECT count(*) FROM spam_candidates WHERE found_at >= ${TODAY})::int AS folder,
      (SELECT count(*) FROM spam_candidates WHERE found_at >= ${TODAY} AND legit)::int AS legit`))!;

  // gondok: csak tény (sikertelen önálló küldés, most is hibás háttérfolyamat, vészleállítás, néma háttérfolyamat)
  const problems: string[] = [];
  const failed = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM auto_sends WHERE NOT dry_run AND status = 'sikertelen' AND created_at >= ${TODAY}`))?.n ?? 0;
  if (failed) problems.push(`${n(failed, 'önálló küldés')} nem sikerült ma.`);
  const bad = await q<{ name: string }>(`SELECT name FROM worker_jobs WHERE last_error_at >= ${TODAY} AND (last_ok_at IS NULL OR last_ok_at < last_error_at) ORDER BY name`);
  if (bad.length) problems.push(`Hibás háttérfolyamat: ${bad.map((b) => b.name).join(', ')}.`);
  const stops = await getStops();
  for (const s of STOP_KEYS) if (stops[s].on) problems.push(`Vészleállítás bekapcsolva: ${STOP_LABEL[s]}.`);
  const hb = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'worker.heartbeat'`);
  const hbAt = hb?.value ? String(hb.value).replace(/^"|"$/g, '') : null;
  if (!hbAt || Number.isNaN(new Date(hbAt).getTime()) || heartbeatStale(hbAt, now)) problems.push(`A háttérfeldolgozó több mint ${HEARTBEAT_STALE_MS / 60_000} perce nem jelentkezett.`);

  const tw = tomorrowWindow(now);
  const tasks = await q<{ id: string; title: string; owner: string | null; due_at: string }>(`SELECT t.id, t.title, coalesce(u.name, nullif(t.owner, ''), CASE WHEN ${FLOW} = 'divizio' THEN 'divíziónál' ELSE 'kiosztásra vár' END) AS owner, t.due_at FROM todos t
      LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN projects p ON p.id = t.project_id
     WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL) AND t.status NOT IN ('kesz', 'elutasitott') AND t.due_at >= $1 AND t.due_at < $2
     ORDER BY t.due_at, t.created_at`, [tw.from, tw.to]);
  const overdueTasks = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM todos t LEFT JOIN projects p ON p.id = t.project_id
     WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL) AND t.status NOT IN ('kesz', 'elutasitott') AND t.due_at < now()`))?.n ?? 0;
  const rem = await q<{ title: string; target_type: string; target_id: string }>(`SELECT title, target_type, target_id FROM reminders WHERE status = 'aktiv' AND next_at >= $1 AND next_at < $2 ORDER BY next_at`, [tw.from, tw.to]);

  const day = budapestDay(now);
  return {
    day, at: now.toISOString(),
    inbound: ex.today.inbound, pitches: ex.today.pitches, informational: ex.today.informational,
    sent: ex.today.sent, auto: autoSent.length, manual,
    autoSent,
    ...common, ...(Object.keys(byUser).length ? { byUser } : {}),
    writing: ex.waiting.writing, soon: ex.waiting.soon,
    scored: { n: scoredList.length, best: scoredList[0] ?? null },
    spam: { inbox: sp.inbox, folder: sp.folder, folderLegit: sp.legit },
    problems,
    tomorrow: {
      label: tw.label,
      tasks: tasks.slice(0, 10).map((t) => ({ href: '/feladatok', title: t.title, note: t.owner ?? 'nincs felelős' })), tasksTotal: tasks.length,
      reminders: rem.slice(0, 10).map((r) => ({ href: r.target_type === 'project' ? `/projektek/${r.target_id}` : '/feladatok', title: r.title, note: 'emlékeztető' })), remindersTotal: rem.length,
      overdueTasks,
    },
  };
}

/**
 * Munkanapokon a megadott budapesti időpont után EGYSZER (a nap az elsődleges kulcs): elkészíti és elmenti a jelentést,
 * értesítést ír az Admin / Csapattag felhasználóknak, és push-t küld. Hétvégén nincs (Dani 2026-12-17).
 */
export async function eveningReportTick(now = new Date(), at = process.env.EVENING_REPORT_TIME ?? '18:30'): Promise<{ sent: boolean; headline?: string }> {
  const p = budapestParts(now);
  if (p.wd === 0 || p.wd === 6) return { sent: false };
  const [h, m] = at.split(':').map(Number);
  if (p.h * 60 + p.mi < h * 60 + m) return { sent: false };
  const day = budapestDay(now);
  if (await q1('SELECT 1 FROM evening_reports WHERE day = $1', [day])) return { sent: false };
  const data = await buildEveningReport(now);
  const headline = headlineOf(data);
  const ins = await q(`INSERT INTO evening_reports (day, headline, data) VALUES ($1, $2, $3) ON CONFLICT (day) DO NOTHING RETURNING day`, [day, headline, JSON.stringify(data)]);
  if (!ins.length) return { sent: false };      // párhuzamos futás: más már elkészítette
  for (const u of await assignees()) {
    const own = data.byUser?.[u.id] ? headlineOf({ ...data, ...data.byUser[u.id] }) : headline;
    await q(`INSERT INTO notifications (user_id, title, body, url) VALUES ($1, $2, $3, '/ma?esti=1')`, [u.id, '🌙 Esti jelentés', own]);
    await pushToUsers([u.id], { title: '🌙 Esti jelentés', body: own, url: '/ma?esti=1' });
  }
  return { sent: true, headline };
}

/** A legutóbbi jelentések (legfrissebb elöl) – a Ma oldal kártyájához. */
export async function recentEveningReports(limit = 7, userId?: string): Promise<EveningReport[]> {
  const rows = await q<EveningReport>(`SELECT day::text AS day, created_at, headline, data FROM evening_reports ORDER BY day DESC LIMIT $1`, [limit]);
  // a megtekintő a saját „Rád vár” részét látja; másét nem adjuk tovább a böngészőnek
  return rows.map((r) => { const { byUser, ...data } = r.data, own = userId ? byUser?.[userId] : undefined;
    return own ? { ...r, data: { ...data, ...own }, headline: headlineOf({ ...data, ...own }) } : { ...r, data }; });
}
