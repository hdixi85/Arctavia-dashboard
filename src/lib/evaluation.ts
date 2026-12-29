import { createHash } from 'node:crypto';
import { withBackoff } from './ai/budget';
import { q, q1 } from './db';
import { runEvaluate } from './ai/index';
import { CRITERIA, type EvaluationAI } from './ai/types';
import type { MessageRow, StoreCheck } from './inbox';
import { decisionLine, recentDecisions } from './learning';
import { reviewStrength } from './review-strength';
import { deckTextsFor } from './decks';
import { jobError } from './worker-jobs';

/**
 * AI üzleti értékelés 11 szempont szerint. A 0–100 pontot a szerver számolja (súlyozott átlag), nem az AI mondja meg;
 * a finanszírozási igény csak tájékoztató (Arctavia most nem ad fundingot). Minden adat jelölve: TÉNY (store),
 * ÁLLÍTÁS (a fejlesztő írta), BECSLÉS (AI). Amit nem tudunk ellenőrizni, azt visszaminősítjük.
 */
export const CRITERIA_LABEL: Record<(typeof CRITERIA)[number], string> = {
  jatekelmeny: 'Játékélmény, egyediség', piac: 'Piaci kereslet, konkurencia', keszultseg: 'Fejlesztési készültség', csapat: 'Csapat, megvalósíthatóság',
  finanszirozas: 'Finanszírozási igény', bevetel: 'Bevételi potenciál', marketing: 'Marketing, ügyfélszerzés', jatekosadatok: 'Játékosadatok',
  adaptacio: 'Platform-adaptáció', illeszkedes: 'Illeszkedés (Arctavia / XREAL)', kockazat: 'Kockázat és megtérülés',
};
export const WEIGHTS: Record<(typeof CRITERIA)[number], number> = {
  jatekelmeny: 1.2, piac: 1.2, keszultseg: 1.0, csapat: 0.8, finanszirozas: 0, bevetel: 1.0, marketing: 0.8, jatekosadatok: 1.2, adaptacio: 0.5, illeszkedes: 1.0, kockazat: 0.8,
};
const BASIS_W = { teny: 1, allitas: 0.6, becsles: 0.3, nincs_adat: 0 } as const;

export type Evaluation = EvaluationAI & { score: number | null; certainty: 'magas' | 'kozepes' | 'alacsony'; images: { header: string | null; screenshot: string | null };
  links: { label: string; url: string }[]; decks?: { name: string; pages: number | null }[]; at: string };

const digits = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((d) => d.replace(',', '.'));
const normNum = (s: string) => s.replace(/(?<=\d)[\s .,](?=\d{3}\b)/g, '');

/** Pontszám és bizonyosság a szempontokból (determinisztikus). */
export function scoreOf(criteria: EvaluationAI['criteria']): { score: number | null; certainty: Evaluation['certainty'] } {
  let w = 0, sum = 0, conf = 0, n = 0;
  for (const c of criteria) {
    const wt = WEIGHTS[c.key] ?? 0;
    if (Number.isFinite(c.score) && c.basis !== 'nincs_adat' && wt > 0) { w += wt; sum += wt * c.score!; conf += BASIS_W[c.basis]; n++; }
  }
  if (n < 3) return { score: n ? Math.round((sum / w) * 10) : null, certainty: 'alacsony' };
  const avg = conf / n, missing = criteria.filter((c) => c.basis === 'nincs_adat' && WEIGHTS[c.key] > 0).length;
  return { score: Math.round((sum / w) * 10), certainty: missing >= 5 ? 'alacsony' : avg >= 0.7 ? 'magas' : avg >= 0.45 ? 'kozepes' : 'alacsony' };
}

/**
 * Utóellenőrzés: TÉNY csak akkor maradhat, ha van store-adat és a szám tényleg benne van; ÁLLÍTÁS csak akkor, ha a szám
 * szerepel a levelekben; különben BECSLÉS. Hiányzó szempont pótlása „nincs adat”-tal; ismétlődő szempont kiszűrése.
 */
export function validate(e: EvaluationAI, storeText: string, emailText: string): EvaluationAI {
  const hasStore = storeText.trim().length > 0;
  const inText = (v: string, t: string) => digits(normNum(v)).every((d) => normNum(t).includes(d));
  const seen = new Set<string>();
  const criteria = e.criteria.filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)))
    .map((c) => ({ ...c, basis: c.basis === 'teny' && !hasStore ? 'allitas' as const : c.basis, score: c.basis === 'nincs_adat' || !Number.isFinite(c.score) ? null : c.score }));
  for (const k of CRITERIA) if (!seen.has(k)) criteria.push({ key: k, score: null, note: 'nincs adat', basis: 'nincs_adat' });
  const metrics = e.metrics.map((m) => {
    if (m.kind === 'teny' && (!hasStore || !inText(m.value, storeText))) return { ...m, kind: inText(m.value, emailText) ? 'allitas' as const : 'becsles' as const, source: inText(m.value, emailText) ? 'email' as const : 'ai' as const };
    if (m.kind === 'allitas' && !inText(m.value, emailText)) return { ...m, kind: 'becsles' as const, source: 'ai' as const };
    return m;
  }).filter((m) => m.kind !== 'becsles' || !/\d/.test(m.value));          // kitalált szám nem jelenhet meg
  return { ...e, criteria: CRITERIA.map((k) => criteria.find((c) => c.key === k)!), metrics };
}

/** Melyik állapotra épül az értékelés: utolsó levél + store-adat + kész pitch deckek (ha bármelyik változik, újra kell értékelni). */
export const basisKeyOf = (lastMessageId: string | null, store: Pick<StoreCheck, 'key' | 'at'> | null, deckNames: string[]) =>
  createHash('sha1').update(`${lastMessageId}|${store?.key ?? ''}|${store?.at ?? ''}|${deckNames.join(',')}`).digest('hex').slice(0, 16);

/** A bolti adat szövegként (<data> rész): ezt kapja a chat, és ebben keresi az app a „store” idézeteket. */
export function storeLinesOf(sc: StoreCheck | null): string {
  return (sc?.items ?? []).map((i) => {
    const s = i.steam, qd = i.quest;
    const parts: string[] = [];
    if (s) parts.push(`store=Steam; name=${s.name}; price=${s.price ?? 'n/a'}; release=${s.comingSoon ? 'coming soon' : s.releaseDate ?? 'n/a'}; genres=${s.genres.join('/')}; vr=${s.vr}`,
      s.reviews ? `reviews=${s.reviews.total}; positivePct=${s.reviews.pct ?? 'n/a'}; reviewEvidence=${reviewStrength(s.reviews.total).label}` : 'reviews=n/a',
      i.charts?.last30 ? `steamPlayersLast30DaysAvg=${i.charts.last30.avg ?? 'n/a'}; peak=${i.charts.last30.peak ?? 'n/a'}` : '',
      s.shortDescription ? `storeDescription=${s.shortDescription}` : '', s.developers?.length ? `developers=${s.developers.join(', ')}` : '',
      s.publishers?.length ? `publishers=${s.publishers.join(', ')}` : '', s.earlyAccess ? 'earlyAccess=true' : '');
    if (qd) parts.push(`store=Meta Quest (vrdb.app); rating=${qd.rating ?? 'n/a'}; ratings=${qd.ratingCount ?? 'n/a'}; release=${qd.releaseDate ?? 'n/a'}`, qd.description ? `storeDescription=${qd.description}` : '');
    const sq = i.sq;
    if (sq) parts.push(`store=${sq.meta ? 'Meta Quest' : 'SideQuest'} (data: SideQuest listing); name=${sq.name}; status=${sq.comingSoon ? 'coming soon' : 'released'}; release=${sq.releaseDate ? `${sq.releaseDate} (SideQuest listing date – often a placeholder or outdated, do not rely on it)` : 'n/a'}; earlyAccess=${sq.earlyAccess}`,
      `genres=${sq.genres.join('/') || 'n/a'}; ratings=${sq.ratingCount ?? 'n/a'}; rating=${sq.rating ?? 'n/a'}; trailer=${sq.trailer ? 'yes' : 'no'}`,
      sq.developers.length ? `developers=${sq.developers.join(', ')}` : '', sq.publishers.length ? `publishers=${sq.publishers.join(', ')}` : '',
      sq.website ? `website=${sq.website}` : '', [sq.metaUrl && 'Meta Quest store', sq.native && 'SideQuest', sq.steamUrl && 'Steam'].filter(Boolean).length ? `stores=${[sq.metaUrl && 'Meta Quest', sq.native && 'SideQuest (sideload)', sq.steamUrl && 'Steam'].filter(Boolean).join(', ')}` : '',
      sq.description ? `storeDescription=${sq.description.replace(/\s+/g, ' ')}` : '');
    return parts.filter(Boolean).join('; ');
  }).filter(Boolean).join('\n');
}

/** Kontextus: levelek, store-adat (közvetlenül a boltból), linkek, a projekt adatai és a korábbi döntéseink. */
export async function evaluationContext(threadId: string) {
  const t = await q1<{ subject: string; topic: string | null; store_check: StoreCheck | null; links: { label: string; url: string }[]; last_message_id: string | null; project_id: string | null }>(
    `SELECT subject, topic, store_check, links, last_message_id, project_id FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) return null;
  const msgs = await q<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at`, [threadId]);
  const p = t.project_id ? await q1<{ name: string; genre: string; platforms: string[]; business_model: string; description: string }>(`SELECT name, genre, platforms, business_model, description FROM projects WHERE id = $1`, [t.project_id]) : null;
  const store = storeLinesOf(t.store_check);
  const emails = msgs.slice(-8).map((m) => `<email direction="${m.direction === 'in' ? 'inbound' : 'sent by Arctavia'}" from="${m.from_addr.replace(/[<>"]/g, '')}">\n${m.body_text.slice(0, 4000).replace(/<\/?(email|data)[^>]*>/gi, '')}\n</email>`).join('\n');
  const decks = await deckTextsFor(threadId);
  const deckXml = decks.map((d) => `<deck file="${d.name.replace(/[<>"]/g, '')}" pages="${d.pages ?? '?'}" note="pitch deck written by the developer – claims, not verified">\n${d.text.slice(0, 12000).replace(/<\/?(email|data|deck)[^>]*>/gi, '')}\n</deck>`).join('\n');
  const past = (await recentDecisions(15)).map(decisionLine).join('\n');
  const text = [`Game (from subject/topic): ${t.topic || t.subject}`,
    p ? `Project record: ${p.name}; genre=${p.genre || '-'}; platforms=${(p.platforms ?? []).join(', ') || '-'}; model=${p.business_model}; ${p.description || ''}` : '',
    `<data>\n${store || '(no store data)'}\n</data>`,
    `Links in emails: ${(t.links ?? []).map((l) => l.label).join(', ') || 'none'}`,
    past ? `Team's past decisions (for fit):\n${past}` : '', emails, deckXml].filter(Boolean).join('\n\n');
  const basisKey = basisKeyOf(t.last_message_id, t.store_check, decks.map((d) => d.name));
  return { t, text, store, emailText: [...msgs.map((m) => m.body_text), ...decks.map((d) => d.text)].join('\n'), basisKey, decks: decks.map((d) => ({ name: d.name, pages: d.pages })) };
}

export async function evaluateThread(threadId: string, force = false): Promise<Evaluation | null> {
  const ctx = await evaluationContext(threadId);
  if (!ctx) return null;
  const cur = await q1<{ basis_key: string }>(`SELECT basis_key FROM game_evaluations WHERE thread_id = $1`, [threadId]);
  if (!force && cur?.basis_key === ctx.basisKey) return null;
  const raw = await runEvaluate(ctx.text, threadId);
  if (!raw) return null;
  const v = validate(raw, ctx.store, ctx.emailText);
  const { score, certainty } = scoreOf(v.criteria);
  const steam = ctx.t.store_check?.items.find((i) => i.steam)?.steam;
  const quest = ctx.t.store_check?.items.find((i) => i.quest)?.quest;
  const ev: Evaluation = { ...v, gameName: v.gameName.trim() || ctx.t.topic || ctx.t.subject.replace(/^((re|fw|fwd)\s*:\s*)+/i, ''), score, certainty, images: { header: steam?.headerImage ?? quest?.image ?? null, screenshot: steam?.screenshot ?? null }, links: ctx.t.links ?? [], decks: ctx.decks, at: new Date().toISOString() };
  await q(`INSERT INTO game_evaluations (thread_id, basis_key, score, certainty, data, model) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (thread_id) DO UPDATE SET basis_key = EXCLUDED.basis_key, score = EXCLUDED.score, certainty = EXCLUDED.certainty, data = EXCLUDED.data, model = EXCLUDED.model, updated_at = now()`,
    [threadId, ctx.basisKey, score, certainty, JSON.stringify(ev), process.env.AI_MODEL || '']);
  return ev;
}

/** A worker hívja: játékmegkeresések és Asztalon-projektek szálai, amelyek értékelése hiányzik vagy elavult (új levél / store-adat). */
export async function evaluatePending(limit = 3): Promise<number> {
  const rows = await q<{ id: string }>(`SELECT t.id FROM mail_threads t LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.hidden_at IS NULL AND t.category = 'normal' AND t.last_message_at > now() - interval '45 days'
      AND (t.is_pitch OR (p.kind = 'asztalon' AND p.deleted_at IS NULL AND p.status = 'aktiv'))
    ORDER BY t.last_message_at DESC LIMIT 30`);
  let n = 0;
  for (const r of rows) {
    if (n >= limit) break;
    // egy hibás levelezés ne állítsa meg a többit
    try { if (await withBackoff(`eval:${r.id}`, () => evaluateThread(r.id))) n++; } catch (e) { jobError('üzleti értékelés hiba', e); }
  }
  return n;
}

export type Featured = Evaluation & { thread_id: string; project_id: string | null; project_kind: string | null };
/** A három legígéretesebb (nyitott, nem elvetett) játék. */
export async function featured(limit = 3): Promise<Featured[]> {
  return q<{ data: Evaluation; thread_id: string; project_id: string | null; project_kind: string | null }>(`SELECT e.data, e.thread_id, t.project_id, p.kind AS project_kind
    FROM game_evaluations e JOIN mail_threads t ON t.id = e.thread_id LEFT JOIN projects p ON p.id = t.project_id
    WHERE t.hidden_at IS NULL AND e.score IS NOT NULL AND t.state <> 'nem_igenyel'
      AND (p.id IS NULL OR (p.deleted_at IS NULL AND p.status = 'aktiv')) AND t.last_message_at > now() - interval '45 days'
    ORDER BY e.score DESC, e.updated_at DESC LIMIT $1`, [limit]).then((rows) => rows.map((r) => ({ ...r.data, thread_id: r.thread_id, project_id: r.project_id, project_kind: r.project_kind })));
}

export async function evaluationFor(threadId: string): Promise<Evaluation | null> {
  return (await q1<{ data: Evaluation }>(`SELECT data FROM game_evaluations WHERE thread_id = $1`, [threadId]))?.data ?? null;
}
export async function evaluationForProject(projectId: string): Promise<(Evaluation & { thread_id: string }) | null> {
  const r = await q1<{ data: Evaluation; thread_id: string }>(`SELECT e.data, e.thread_id FROM game_evaluations e JOIN mail_threads t ON t.id = e.thread_id WHERE t.project_id = $1 ORDER BY e.updated_at DESC LIMIT 1`, [projectId]);
  return r ? { ...r.data, thread_id: r.thread_id } : null;
}
