import { maskKeys } from './keys';
import { createHash } from 'node:crypto';
import { q, q1 } from './db';
import { runOverview } from './ai/index';
import { type Card, CARD_SQL_PUBLIC, counts } from './inbox';
import { aiPendingNote } from './ai-pending';
import { type Evaluation, type Featured, featured } from './evaluation';

/**
 * Áttekintés („Ma”): a nap számai, legfeljebb 3 mondatos vezetői összefoglaló és a prioritás szerinti teendők.
 * Időablak: az utolsó 24 óra (reggel a tegnap esti levelek is benne vannak).
 */
export type Kpis = { newEmails: number; newPitches: number; projectUpdates: number; opportunities: number; negatives: number; decisions: number };
export type NegativeItem = { project_id: string; name: string; kind: string; issue: string; at: string };
export type OverviewItem = Card & { last_in_body: string | null; last_in_attachments: { name: string; size: number }[]; evaluation: Evaluation | null };
export type Overview = { kpis: Kpis; featured: Featured[]; items: OverviewItem[]; negatives: NegativeItem[]; summary: { text: string; at: string } | null; stale: boolean; digestPending?: boolean; itemsTotal?: number;
  /** V1.8: technikai ok miatt AI-feldolgozásra váró levelek (nem döntés) és a rövid magyarázat */
  aiPending?: { n: number; note: string };
  /** 7.1: stratégiailag fontos versenytárs-változás az utolsó 7 napból (értékelés-romlás/-javulás, megugrás) */
  competitorAlerts?: { gameId: string; game: string; title: string; body: string; at: string }[] };

const OPPORTUNITY = `(t.store_check->>'verdict' = 'erdemes' OR (t.is_pitch AND t.priority = 'surgos'))`;

export async function kpis(): Promise<Kpis> {
  const c = await counts();
  const r = await q1<Record<string, number>>(`SELECT
      (SELECT count(*) FROM mail_threads t WHERE t.hidden_at IS NULL AND t.is_pitch AND t.first_seen_at > now() - interval '24 hours')::int AS pitches,
      (SELECT count(*) FROM mail_threads t WHERE t.hidden_at IS NULL AND t.project_id IS NOT NULL AND EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' AND m.sent_at > now() - interval '24 hours'))::int AS updates,
      (SELECT count(*) FROM mail_threads t WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var' AND ${OPPORTUNITY})::int AS opps,
      ((SELECT count(*) FROM projects WHERE deleted_at IS NULL AND status = 'aktiv' AND deal_health = 'romlik')
        + (SELECT count(*) FROM project_events WHERE at > now() - interval '24 hours' AND (text LIKE 'AI-követés: Elvetett%' OR text LIKE 'AI-követés: Lezárt%')))::int AS neg,
      ((SELECT count(*) FROM project_decisions d JOIN projects p ON p.id = d.project_id WHERE d.status = 'nyitott' AND p.deleted_at IS NULL AND p.status = 'aktiv')
        + (SELECT count(*) FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.hidden_at IS NULL AND t.state = 'valaszra_var' AND cardinality(d.risk_flags) > 0))::int AS dec`);
  return { newEmails: c.uj ?? 0, newPitches: r?.pitches ?? 0, projectUpdates: r?.updates ?? 0, opportunities: r?.opps ?? 0, negatives: r?.neg ?? 0, decisions: r?.dec ?? 0 };
}

/** Teendők: a válaszra váró levelek, a legfrissebb elöl (a prioritás a kártyán látszik). */
export async function items(limit = 20): Promise<OverviewItem[]> {
  const rows = await q<Card>(`SELECT * FROM (${CARD_SQL_PUBLIC} WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var') x
     ORDER BY x.last_message_at DESC NULLS LAST LIMIT $1`, [limit]);   // a legfrissebb levél elöl (mint a postafiókban)
  if (!rows.length) return [];
  // a lenyitott kártyán a teljes (utolsó bejövő) levél is látszik
  const bodies = await q<{ id: string; body: string; att: { name: string; size: number }[]; ev: Evaluation | null }>(`SELECT t.id, left(m.body_text, 2500) AS body, m.attachments AS att, e.data AS ev
    FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id LEFT JOIN game_evaluations e ON e.thread_id = t.id WHERE t.id = ANY($1)`, [rows.map((r) => r.id)]);
  const byId = new Map(bodies.map((x) => [x.id, x]));
  return rows.map((r) => ({ ...r, last_in_body: byId.get(r.id)?.body ?? null, last_in_attachments: byId.get(r.id)?.att ?? [], evaluation: byId.get(r.id)?.ev ?? null }));
}

export async function negatives(): Promise<NegativeItem[]> {
  return q<NegativeItem>(`SELECT * FROM (
      SELECT p.id AS project_id, p.name, p.kind, p.deal_issue AS issue, coalesce(p.deal_flagged_at, p.updated_at) AS at FROM projects p
        WHERE p.deleted_at IS NULL AND p.status = 'aktiv' AND p.deal_health = 'romlik'
      UNION ALL
      SELECT p.id, p.name, p.kind, split_part(e.text, E'\\n', 1), e.at FROM project_events e JOIN projects p ON p.id = e.project_id
        WHERE e.at > now() - interval '24 hours' AND (e.text LIKE 'AI-követés: Elvetett%' OR e.text LIKE 'AI-követés: Lezárt%')) x
    ORDER BY at DESC LIMIT 10`);
}

/** Az összefoglaló alapja: ha ez nem változott, nem kérünk újat (költség). */
function basisOf(k: Kpis, its: (Card | OverviewItem)[], neg: NegativeItem[]): { text: string; hash: string } {
  const lines = [
    `Számok (utolsó 24 óra): ${k.newEmails} olvasatlan levél, ${k.newPitches} új játékmegkeresés, ${k.projectUpdates} projektfejlemény, ${k.opportunities} kiemelt lehetőség, ${k.negatives} negatív fejlemény, ${k.decisions} döntésre váró ügy.`,
    'Teendők (prioritás szerint):',
    ...its.slice(0, 8).map((c) => {
      const st = c.store_check?.items.find((i) => i.steam)?.steam;
      return `- ${c.topic || c.subject} (${c.priority === 'surgos' ? 'magas' : c.priority === 'fontos' ? 'közepes' : 'alacsony'} prioritás${c.is_pitch ? ', új játékmegkeresés' : ''}${c.project_name ? `, projekt: ${c.project_name}` : ''}${c.store_check ? `, javaslat: ${c.store_check.verdict}` : ''}${st?.reviews ? `, Steam ${st.reviews.pct}% / ${st.reviews.total} értékelés` : ''}${(c as OverviewItem).evaluation?.score != null ? `, üzleti pontszám ${(c as OverviewItem).evaluation!.score}/100` : ''}): ${(c.key_points?.[0] || c.gist || '').slice(0, 160)}`;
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
export async function overview(opts: { admin?: boolean } = {}): Promise<Overview> {
  const [k, its, neg, cur, feat] = await Promise.all([kpis(), items(), negatives(), q1<{ value: { hash: string; text: string; at: string } }>(`SELECT value FROM app_settings WHERE key = 'overview.summary'`), featured(3)]);
  const b = basisOf(k, its, neg);
  const stale = cur?.value?.hash !== b.hash;
  const digestPending = !!(await q1(`SELECT 1 FROM team_digests WHERE status = 'tervezet' LIMIT 1`));
  const itemsTotal = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads t WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var'`))?.n ?? its.length;
  if (!opts.admin) for (const it of its) if (it.last_in_body) it.last_in_body = maskKeys(it.last_in_body);
  const pendingN = (await counts()).ai_pending ?? 0;
  const aiPending = pendingN ? { n: pendingN, note: await aiPendingNote() } : undefined;
  const ca = await q<{ game_id: string; game: string; title: string; body: string; created_at: Date }>(`SELECT a.game_id, g.name AS game, a.title, a.body, a.created_at FROM competitor_alerts a
     JOIN games g ON g.id = a.game_id AND g.merged_into IS NULL AND g.deleted_at IS NULL
    WHERE a.kind IN ('ertekeles_romlas', 'ertekeles_javulas', 'ertekeles_ugras') AND a.created_at > now() - interval '7 days' ORDER BY a.created_at DESC LIMIT 5`);
  const competitorAlerts = ca.map((x) => ({ gameId: x.game_id, game: x.game, title: x.title, body: x.body, at: new Date(x.created_at).toISOString() }));
  return { kpis: k, featured: feat, items: its, negatives: neg, summary: cur?.value ? { text: cur.value.text, at: cur.value.at } : null, stale, digestPending, itemsTotal, aiPending, competitorAlerts };
}
