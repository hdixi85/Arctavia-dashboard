import { maskKeys } from './keys';
import { shownScore } from './ps-subs';
import { createHash } from 'node:crypto';
import { q, q1 } from './db';
import { runOverview } from './ai/index';
import { execSummary, type ExecSummary } from './exec-summary';
import { featuredCount, featuredGames, type FeaturedGame } from './featured';
import { type Card, CARD_SQL_PUBLIC, counts } from './inbox';
import { KPI_KINDS, type KpiKind, negativeLabel } from './kpi-info';
import { aiPendingNote } from './ai-pending';
import { autoReadMode, type AutoReadMode } from './auto-read';
import { type Evaluation } from './evaluation';
import { autoNotes, humanDecisions, type AutoNote, type DecisionInfo } from './decisions';
import { waitingOwners } from './waiting-owners';
import { isMine, type Viewer, type WaitingTopic } from './waiting-topics';
import { DECISION_CONFLICT_SQL, REWRITE_OPEN_SQL } from './send';
import { statusForThreads, type ThreadStatus } from './thread-status';
import { gameThreads, mediaForThreads, type ThreadMedia } from './thread-media';
import { weekCounts, type WeekCounts } from './week-tiles';

/**
 * Áttekintés („Ma”): a nap számai, legfeljebb 3 mondatos vezetői összefoglaló és a prioritás szerinti teendők.
 * Időablak: az utolsó 24 óra (reggel a tegnap esti levelek is benne vannak).
 */
/** newEmails: válaszra váró levelezések száma (a mező neve a régi, a jelentése 2026-12-12 óta ez). decisions: rád vár (levél + projekt-döntés),
 *  claude: válaszra vár, de nem rád – a kettőben nincs közös levelezés (Dani 2026-12-22). */
export type Kpis = { newEmails: number; claude: number; projectDecisions: number; newPitches: number; projectUpdates: number; opportunities: number; negatives: number; decisions: number;
  /** téma szerint másnál váró döntés (Dani 2026-12-28); megtekintő nélkül 0 */ others: number };
export type NegativeItem = { project_id: string; name: string; kind: string; issue: string; at: string; quote: string; label: string; checked: boolean };
export type OverviewItem = Card & { last_in_body: string | null; last_in_attachments: { name: string; size: number }[]; evaluation: Evaluation | null;
  /** a legutóbbi Publisher Score (a régi szabályalapú pontszám helyett ez látszik) */
  ps: import('@/components/PsBadge').PsBrief | null;
  /** nem megy ki magától: miért te + a Claude javaslata (döntési kártya, Dani 2026-12-17) */
  decision?: DecisionInfo | null;
  /** magától kimegy / még a Claude dolgozik rajta – nem döntés, csak a kártya „Miért látod?” sora (Dani 2026-12-20) */
  auto?: AutoNote | null;
  /** kis videó a játékról, ha van (Dani 2026-12-22) */
  media?: ThreadMedia | null;
  /** játékról szóló levél, de nincs hozzá videó – a kártya kiírja (Dani 2026-12-22) */
  noVideo?: boolean };
export type Overview = { kpis: Kpis; /** második csemposor: utolsó 7 nap (Dani 2026-12-18) */ week?: WeekCounts; featured: FeaturedGame[]; featuredTotal: number; items: OverviewItem[]; negatives: NegativeItem[]; summary: { text: string; at: string } | null; stale: boolean; digestPending?: boolean; itemsTotal?: number;
  /** V1.8: technikai ok miatt AI-feldolgozásra váró levelek (nem döntés) és a rövid magyarázat */
  aiPending?: { n: number; note: string };
  /** 7.1: stratégiailag fontos versenytárs-változás az utolsó 7 napból (értékelés-romlás/-javulás, megugrás) */
  competitorAlerts?: { gameId: string; game: string; title: string; body: string; at: string }[];
  /** az appban látható olvasatlan levelezések bontása (a Gmail számához) és az „OK mindegyik” kész tervezetei */
  unread?: UnreadBreakdown; ready?: { ids: string[]; total: number }; notReady?: NotReady[];
  /** a feldolgozott levél automatikusan olvasott (src/lib/auto-read.ts) */
  autoRead?: AutoReadMode;
  /** vezetői összefoglaló az adatbázisból (Dani 2026-12-16) */
  exec?: ExecSummary };

// Dani 2026-12-17 (8A): ugyanaz az alap, mint a „Kiemelt lehetőségek” sávé – van Publisher Score, és az előszűrésen nem bukott el
const OPPORTUNITY = `coalesce((SELECT ps.prescreen <> 'nem_ment_at' FROM publisher_scores ps WHERE ps.thread_id = t.id ORDER BY ps.created_at DESC LIMIT 1), false)`;

/** Egy csempe mögötti lista sora (levelezés, projekt vagy döntés). */
export type KpiRow = { type: 'level' | 'projekt' | 'dontes' | 'jatek' | 'creator' | 'tartalom'; id: string; href: string; title: string; sub: string; at: string | null; unread: boolean;
  /** a levelezés nem megy ki magától: miért te + a Claude javaslata (döntési kártya) */
  decision?: DecisionInfo;
  /** csak a „Másnál vár” listában: kinél */
  owner?: string;
  /** kis videó a játékról, ha van (Dani 2026-12-22) */
  media?: ThreadMedia | null;
  noVideo?: boolean;
  /** hol tart a levelezés, egy mondatban (Dani 2026-12-22) */
  status?: ThreadStatus };

const T_ROW = `SELECT 'level' AS type, t.id::text AS id, '/levelek/' || t.id AS href, coalesce(nullif(t.topic, ''), t.subject) AS title,
    coalesce(nullif(m.from_name, ''), m.from_addr, '') || CASE WHEN coalesce(nullif(t.topic, ''), t.subject) <> t.subject THEN ' · ' || t.subject ELSE '' END AS sub,
    t.last_message_at AS at, t.unread
  FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id`;
const NEG_SQL = `
    SELECT p.id AS project_id, p.name, p.kind, p.deal_issue AS issue, p.deal_quote AS quote, p.deal_label AS label, coalesce(p.deal_flagged_at, p.updated_at) AS at, (p.deal_checked_at IS NOT NULL) AS checked
      FROM projects p WHERE p.deleted_at IS NULL AND p.status = 'aktiv' AND p.deal_health = 'romlik'
    UNION ALL
    SELECT p.id, p.name, p.kind, split_part(e.text, E'\\n', 1), split_part(e.text, E'\\n', 2), '', e.at, false FROM project_events e JOIN projects p ON p.id = e.project_id
      WHERE p.deleted_at IS NULL AND e.at > now() - interval '24 hours' AND (e.text LIKE 'AI-követés: Elvetett%' OR e.text LIKE 'AI-követés: Lezárt%')`;
const projHref = (alias: string) => `CASE WHEN ${alias}.kind = 'asztalon' THEN '/asztalon/' ELSE '/projektek/' END || ${alias}.id`;

/**
 * A csempék lekérdezései: a szám = a lista sorainak száma (ugyanaz az SQL), így a csempe és a mögötte lévő lista mindig egyezik.
 */
export const KPI_SQL: Record<KpiKind, string> = {
  valaszra: `${T_ROW} WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var'`,
  // a válaszra várók közül ami nem rád vár (a human levelezéseket a kpis() / kpiList() veszi ki)
  claude: `${T_ROW} WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var'`,
  jatek: `${T_ROW} WHERE t.hidden_at IS NULL AND t.is_pitch AND t.first_seen_at > now() - interval '24 hours'`,
  projekt: `SELECT 'level' AS type, t.id::text AS id, '/levelek/' || t.id AS href, coalesce(p.name, t.subject) AS title, t.subject AS sub, t.last_message_at AS at, t.unread
    FROM mail_threads t LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.hidden_at IS NULL AND t.project_id IS NOT NULL AND NOT (t.category = 'normal' AND t.state = 'valaszra_var') AND EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' AND m.sent_at > now() - interval '24 hours')`,
  lehetoseg: `${T_ROW} WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var' AND ${OPPORTUNITY}`,
  negativ: `SELECT 'projekt' AS type, n.project_id::text AS id, ${projHref('n2')} AS href, n.name AS title, n.issue AS sub, n.at, false AS unread, n.quote, n.label
    FROM (${NEG_SQL}) n JOIN projects n2 ON n2.id = n.project_id`,
  // a projekt-döntések, de csak ahol nálunk kell dönteni (Dani 2026-12-27) – ami a partnernél vagy másnál van, az a projekt oldalán látszik; a „nem megy ki magától” levelezéseket a kpis() / kpiList() teszi hozzá (humanDecisions – ugyanaz dönt, mint a küldésről)
  dontes: `SELECT 'dontes' AS type, d.id::text AS id, ${projHref('p')} AS href, p.name AS title, d.title AS sub, d.created_at AS at, false AS unread
      FROM project_decisions d JOIN projects p ON p.id = d.project_id WHERE d.status = 'nyitott' AND d.side NOT IN ('naluk', 'kulso') AND p.deleted_at IS NULL AND p.status = 'aktiv'`,
};

/** Ezekből kimarad, ami rád vár (humanDecisions) – így egy levelezés csak egy teendő-csempén szerepel. */
const NOT_HUMAN: KpiKind[] = ['claude', 'projekt'];

/**
 * Kinél vár (Dani 2026-12-28: „Rád vár személyre szólóan”, téma szerint). Megtekintő nélkül (háttérfolyamat, közös szám) minden közös.
 * mine: a megtekintőé; others: ami másnál vár – azt nem mutatjuk se „Rád vár”-ként, se „A Claude intézi”-ként, csak a „Másnál vár” sorban.
 */
export async function splitDecisions(u?: Viewer) {
  const human = await humanDecisions();
  const owners = u ? await waitingOwners() : {};
  const own = (t: WaitingTopic) => !u || isMine(t, u, owners);
  const mine = new Map([...human].filter(([, d]) => own(d.topic)));
  return { human, mine, others: [...human.keys()].filter((id) => !mine.has(id)), projects: own('projekt'), ownerOf: (t: WaitingTopic) => owners[t]?.name ?? 'Admin' };
}

export async function kpis(u?: Viewer): Promise<Kpis> {
  const { human, mine, others, projects } = await splitDecisions(u);
  const kinds: KpiKind[] = [...KPI_KINDS, 'valaszra'];
  const r = await q1<Record<KpiKind, number>>(`SELECT ${kinds.map((k) => `(SELECT count(*) FROM (${KPI_SQL[k]}) x${NOT_HUMAN.includes(k) ? ' WHERE x.id <> ALL($1::text[])' : ''})::int AS ${k}`).join(', ')}`, [[...human.keys()]]);
  return { newEmails: r?.valaszra ?? 0, claude: r?.claude ?? 0, newPitches: r?.jatek ?? 0, projectUpdates: r?.projekt ?? 0, opportunities: r?.lehetoseg ?? 0, negatives: r?.negativ ?? 0,
    projectDecisions: projects ? r?.dontes ?? 0 : 0, decisions: (projects ? r?.dontes ?? 0 : 0) + mine.size, others: others.length + (projects ? 0 : r?.dontes ?? 0) };
}

/** A csempe mögötti lista (legfrissebb elöl). A negatív fejleménynél a sor alcíme: „címke – leírás”. */
export async function kpiList(kind: KpiKind, u?: Viewer, opts: { /** „Rád vár” helyett ami másnál vár */ others?: boolean } = {}): Promise<KpiRow[]> {
  const { human, mine, others, projects, ownerOf } = await splitDecisions(u);
  const rows = (await q<KpiRow & { quote?: string; label?: string }>(`SELECT * FROM (${KPI_SQL[kind]}) x ORDER BY x.at DESC NULLS LAST LIMIT 500`))
    .filter((r) => !(NOT_HUMAN.includes(kind) && human.has(r.id)));
  if (kind === 'negativ') return rows.map(({ quote, label, ...r }) => ({ ...r, sub: `${negativeLabel({ label, issue: r.sub, quote: cleanQuote(quote) })} – ${r.sub.replace(/^AI-követés: /, '')}` }));
  if (kind !== 'valaszra' && kind !== 'dontes' && kind !== 'claude') return rows.map(({ quote: _q, label: _l, ...r }) => r);
  // döntési kártya (Dani 2026-12-17): a válaszra váró és a döntésre váró levelezésnél „Miért te?” + „Javaslatom” + Elküldöm / Átírom
  const out: KpiRow[] = rows.map(({ quote: _q, label: _l, ...r }) => (r.type === 'level' && human.has(r.id) ? { ...r, decision: human.get(r.id) } : r));
  if (kind === 'dontes') {
    if (projects === !!opts.others) out.length = 0;                       // a projekt-döntések egyben tartoznak valakihez
    else if (opts.others) for (const r of out) r.owner = ownerOf('projekt');
    const th = await q<KpiRow>(`${T_ROW} WHERE t.id = ANY($1)`, [opts.others ? others : [...mine.keys()]]);
    out.push(...th.map((r) => ({ ...r, decision: human.get(r.id), ...(opts.others ? { owner: ownerOf(human.get(r.id)!.topic) } : {}) })));
    out.sort((a, b) => (b.at ? new Date(b.at).getTime() : 0) - (a.at ? new Date(a.at).getTime() : 0));
  }
  const ids = out.filter((r) => r.type === 'level').map((r) => r.id);
  const [media, status, games] = await Promise.all([mediaForThreads(ids), statusForThreads(ids), gameThreads(ids)]);
  return out.map((r) => (r.type !== 'level' ? r : { ...r, ...(media.has(r.id) ? { media: media.get(r.id) } : games.has(r.id) ? { noVideo: true } : {}), status: status.get(r.id) }));
}

/** Olvasatlan levelezések az appban: mennyi van a csempén, és mi nincs rajta (hogy a Gmail számával összevethető legyen). */
export type UnreadBreakdown = { total: number; valaszra: number; tajekoztato: number; nemIgenyel: number; kesobbre: number; torolt: number; egyeb: number };
export async function unreadBreakdown(): Promise<UnreadBreakdown> {
  const r = await q1<Record<string, number>>(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE hidden_at IS NULL AND category = 'normal' AND state = 'valaszra_var')::int AS valaszra,
      count(*) FILTER (WHERE hidden_at IS NULL AND category = 'tajekoztato')::int AS tajekoztato,
      count(*) FILTER (WHERE hidden_at IS NULL AND category = 'normal' AND state = 'nem_igenyel')::int AS nem_igenyel,
      count(*) FILTER (WHERE hidden_at IS NULL AND category = 'normal' AND state = 'kesobbre')::int AS kesobbre,
      count(*) FILTER (WHERE hidden_at IS NOT NULL)::int AS torolt
    FROM mail_threads WHERE unread`);
  const x = { total: r?.total ?? 0, valaszra: r?.valaszra ?? 0, tajekoztato: r?.tajekoztato ?? 0, nemIgenyel: r?.nem_igenyel ?? 0, kesobbre: r?.kesobbre ?? 0, torolt: r?.torolt ?? 0 };
  return { ...x, egyeb: Math.max(0, x.total - x.valaszra - x.tajekoztato - x.nemIgenyel - x.kesobbre - x.torolt) };
}

/** „OK mindegyik”: minden válaszra váró levelezés kész, kockázat nélküli tervezete (nem csak a Ma oldalon látható első 20). */
export const BATCH_MAX = 50;
/** except: ami másnál vár – azt a „Minden OK” nem viheti el helyette. */
export async function readyDrafts(except: string[] = []): Promise<{ ids: string[]; total: number }> {
  const rows = await q<{ id: string }>(`SELECT d.id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
     WHERE d.status = 'aktiv' AND t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var' AND t.id <> ALL($1::uuid[])
       AND NOT coalesce(t.no_reply_suggested, false) AND cardinality(d.risk_flags) = 0 AND d.source IS DISTINCT FROM 'kezi' AND NOT ${DECISION_CONFLICT_SQL} AND NOT ${REWRITE_OPEN_SQL}
       -- spam- / kétes-gyanús levélre (a Claude jelezte) csak egyenként – „Minden OK”-val nem
       AND NOT (t.spam_verdict IS NOT NULL AND t.spam_decided IS NULL)
       -- leiratkozott címzettnek csak egyenként, megerősítéssel lehet válaszolni – kötegben nem
       AND NOT EXISTS (SELECT 1 FROM unnest(d.to_addrs || d.cc_addrs) a JOIN contact_optouts o ON o.status = 'aktiv'
                        AND (o.pattern = lower(a) OR o.pattern = '@' || split_part(lower(a), '@', 2)))
     ORDER BY t.last_message_at DESC NULLS LAST`, [except]);
  return { ids: rows.slice(0, BATCH_MAX).map((r) => r.id), total: rows.length };
}

/** „Minden OK” mellé: a válaszra váró levelezések közül ami NEM megy vele, és miért (egyenként kell megnyitni). */
export type NotReady = { reason: 'nincs_valasz' | 'kockazat' | 'kezi' | 'leiratkozott' | 'nem_kell' | 'spam_gyanu' | 'dontes' | 'atiras'; n: number };
export async function notReadyCounts(except: string[] = []): Promise<NotReady[]> {
  const r = await q<{ reason: NotReady['reason']; n: number }>(`SELECT reason, count(*)::int AS n FROM (
      SELECT CASE WHEN coalesce(t.no_reply_suggested, false) THEN 'nem_kell'
                  WHEN t.spam_verdict IS NOT NULL AND t.spam_decided IS NULL THEN 'spam_gyanu'
                  WHEN d.id IS NULL THEN 'nincs_valasz'
                  WHEN cardinality(d.risk_flags) > 0 THEN 'kockazat'
                  WHEN d.source = 'kezi' THEN 'kezi'
                  WHEN ${DECISION_CONFLICT_SQL} THEN 'dontes'
                  WHEN ${REWRITE_OPEN_SQL} THEN 'atiras'
                  WHEN EXISTS (SELECT 1 FROM unnest(d.to_addrs || d.cc_addrs) a JOIN contact_optouts o ON o.status = 'aktiv'
                        AND (o.pattern = lower(a) OR o.pattern = '@' || split_part(lower(a), '@', 2))) THEN 'leiratkozott'
                  ELSE NULL END AS reason
        FROM mail_threads t LEFT JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
       WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var' AND t.id <> ALL($1::uuid[])) x
     WHERE reason IS NOT NULL GROUP BY reason ORDER BY n DESC`, [except]);
  return r;
}

const cleanQuote = (s?: string | null) => (s ?? '').replace(/^Idézet:\s*/, '').replace(/^„|”$/g, '').trim();

/** Teendők: elöl ami rád vár (a saját emlékeztető-tervezet is), utána amit a Claude intéz; mindkettőben a legfrissebb elöl. */
export async function items(limit = 20, u?: Viewer): Promise<OverviewItem[]> {
  const { mine: human, others } = await splitDecisions(u);
  const rows = await q<Card>(`SELECT * FROM (${CARD_SQL_PUBLIC} WHERE ((t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var') OR t.id = ANY($2)) AND t.id <> ALL($3)) x
     ORDER BY (x.id = ANY($2)) DESC, (x.priority = 'surgos') DESC, x.last_message_at DESC NULLS LAST LIMIT $1`, [limit, [...human.keys()], others]);
  if (!rows.length) return [];
  // a lenyitott kártyán a teljes (utolsó bejövő) levél is látszik
  const bodies = await q<{ id: string; body: string; att: { name: string; size: number }[]; ev: Evaluation | null }>(`SELECT t.id, left(m.body_text, 2500) AS body, m.attachments AS att, e.data AS ev
    FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id LEFT JOIN game_evaluations e ON e.thread_id = t.id WHERE t.id = ANY($1)`, [rows.map((r) => r.id)]);
  const byId = new Map(bodies.map((x) => [x.id, x]));
  const [ps, auto, media, games] = await Promise.all([(await import('./publisher-score')).psBriefs(rows.map((r) => r.id)), autoNotes(), mediaForThreads(rows.map((r) => r.id)), gameThreads(rows.map((r) => r.id))]);
  return rows.map((r) => ({ ...r, last_in_body: byId.get(r.id)?.body ?? null, last_in_attachments: byId.get(r.id)?.att ?? [], evaluation: byId.get(r.id)?.ev ?? null, ps: ps.get(r.id) ?? null,
    decision: human.get(r.id) ?? null, auto: human.has(r.id) ? null : auto.get(r.id) ?? null, media: media.get(r.id) ?? null, noVideo: !media.has(r.id) && games.has(r.id) }));
}

export async function negatives(limit = 10): Promise<NegativeItem[]> {
  const rows = await q<NegativeItem & { quote: string; label: string }>(`SELECT * FROM (${NEG_SQL}) x ORDER BY at DESC LIMIT $1`, [limit]);
  return rows.map((r) => { const quote = cleanQuote(r.quote); return { ...r, issue: r.issue.replace(/^AI-követés: /, ''), quote, label: negativeLabel({ label: r.label, issue: r.issue, quote }) }; });
}

/** Az összefoglaló alapja: ha ez nem változott, nem kérünk újat (költség). */
function basisOf(k: Kpis, its: (Card | OverviewItem)[], neg: NegativeItem[]): { text: string; hash: string } {
  const lines = [
    `Számok: ${k.decisions} döntésre váró ügy, ${k.claude} további levelezés, amelyet a Claude intéz, ${k.projectUpdates} projekt-hír teendő nélkül (24 óra), ${k.newPitches} új játékmegkeresés (24 óra), ${k.opportunities} kiemelt lehetőség, ${k.negatives} negatív fejlemény.`,
    'Teendők (prioritás szerint):',
    ...its.slice(0, 8).map((c) => {
      const st = c.store_check?.items.find((i) => i.steam)?.steam;
      return `- ${c.topic || c.subject} (${c.priority === 'surgos' ? 'magas' : c.priority === 'fontos' ? 'közepes' : 'alacsony'} prioritás${c.is_pitch ? ', új játékmegkeresés' : ''}${c.project_name ? `, projekt: ${c.project_name}` : ''}${c.store_check ? `, javaslat: ${c.store_check.verdict}` : ''}${st?.reviews ? `, Steam ${st.reviews.pct}% / ${st.reviews.total} értékelés` : ''}${(c as OverviewItem).ps ? `, Publisher Score ${shownScore((c as OverviewItem).ps!.scoreMin, (c as OverviewItem).ps!.scoreMax)}/100` : ''}): ${(c.key_points?.[0] || c.gist || '').slice(0, 160)}`;
    }),
    ...(neg.length ? ['Negatív fejlemények:', ...neg.map((n) => `- ${n.name}: ${n.issue}`)] : []),
  ];
  const text = lines.join('\n');
  return { text, hash: createHash('sha1').update(text).digest('hex').slice(0, 16) };
}

let generating = false;
/** Összefoglaló újragenerálása, ha az alap változott (a worker percenként, az oldal a háttérben hívja). */
export async function refreshSummary(force = false): Promise<boolean> {
  if (generating) return false;
  generating = true;
  try {
    const [k, its, neg] = await Promise.all([kpis(), items(8), negatives()]);
    const b = basisOf(k, its, neg);
    const cur = await q1<{ value: { hash: string; text: string; at: string } }>(`SELECT value FROM app_settings WHERE key = 'overview.summary'`);
    if (!force && cur?.value?.hash === b.hash) return false;
    const text = its.length || neg.length ? await runOverview(b.text) : 'Ma nincs válaszra váró levél és nincs negatív fejlemény.';
    if (!text) return false;
    await q(`INSERT INTO app_settings (key, value) VALUES ('overview.summary', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify({ hash: b.hash, text, at: new Date().toISOString() })]);
    return true;
  } finally { generating = false; }
}

/** A „Ma” adatai. A levélszövegben lévő kulcsokat csak admin látja. */
export async function overview(opts: { admin?: boolean; user?: Viewer } = {}): Promise<Overview> {
  const { others } = await splitDecisions(opts.user);
  const [k, its, neg, cur, feat] = await Promise.all([kpis(opts.user), items(20, opts.user), negatives(), q1<{ value: { hash: string; text: string; at: string } }>(`SELECT value FROM app_settings WHERE key = 'overview.summary'`), featuredGames({ limit: 5, kiemelt: true })]);
  // az összefoglaló közös (a háttérfolyamat írja), ezért az alapja is a közös szám – különben a személyes nézet mindig elavultnak látná
  const b = others.length || k.others ? basisOf(await kpis(), await items(8), neg) : basisOf(k, its, neg);
  const stale = cur?.value?.hash !== b.hash;
  const digestPending = !!(await q1(`SELECT 1 FROM team_digests WHERE status = 'tervezet' LIMIT 1`));
  const itemsTotal = k.decisions - k.projectDecisions + k.claude;   // rád vár (levél) + a Claude intézi
  if (!opts.admin) for (const it of its) if (it.last_in_body) it.last_in_body = maskKeys(it.last_in_body);
  const pendingN = (await counts()).ai_pending ?? 0;
  const aiPending = pendingN ? { n: pendingN, note: await aiPendingNote() } : undefined;
  const ca = await q<{ game_id: string; game: string; title: string; body: string; created_at: Date }>(`SELECT a.game_id, g.name AS game, a.title, a.body, a.created_at FROM competitor_alerts a
     JOIN games g ON g.id = a.game_id AND g.merged_into IS NULL AND g.deleted_at IS NULL
    WHERE a.kind IN ('ertekeles_romlas', 'ertekeles_javulas', 'ertekeles_ugras') AND a.created_at > now() - interval '7 days' ORDER BY a.created_at DESC LIMIT 5`);
  const competitorAlerts = ca.map((x) => ({ gameId: x.game_id, game: x.game, title: x.title, body: x.body, at: new Date(x.created_at).toISOString() }));
  const [unread, ready, autoRead, notReady] = await Promise.all([unreadBreakdown(), readyDrafts(others), autoReadMode(), notReadyCounts(others)]);
  const exec = await execSummary({ negatives: k.negatives, projectDecisions: k.projectDecisions, elsewhere: others, others: k.others });
  const featuredTotal = await featuredCount({ all: true });   // az „Összes játék” oldal a régebbi játékokat is mutatja
  const week = await weekCounts();
  return { kpis: k, week, featured: feat, featuredTotal, items: its, negatives: neg, summary: cur?.value ? { text: cur.value.text, at: cur.value.at } : null, stale, digestPending, itemsTotal, aiPending, competitorAlerts, unread, ready, autoRead, notReady, exec };
}
