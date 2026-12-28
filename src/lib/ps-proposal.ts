import { q, q1 } from './db';
import { audit } from './audit';
import { legalOrMoneyInThreads } from './inbound-mail';
import { currentFx, hufToUsd, fmtUsd, type Fx } from './fx';
import {
  decide, gateFor, getPsSettings, latestScore, qaFor, rescore, STALE_SCORE_SQL,
  type Decision, type GateItem, type GateStatus, type Profile, type PsSettings,
} from './publisher-score';
import { notifyAdmins } from './rule-conflicts';

/**
 * V1.8 9. végső kapu – döntési javaslat + 24 óra (Dani 2026-12-21; részletek: migráció 105).
 *  - Besorolás a reális (alap) 12 havi Arctavia-profitból USD-ben: ≥ küszöb × (1 + sáv) prémium, a ±sávon belül „határon”, alatta automatizált,
 *    nem pozitív profitnál veszteséges; teljes pénzügyi számítás nélkül ismeretlen.
 *  - Az app megírja, hogyan döntene, és értesíti az adminokat. 24 óra után magától CSAK „Nem kell” / „További adat” mehet, és csak ha nincs „te döntesz” ok:
 *    „Kell” (mindig ember), prémium, határon, ismeretlen profit, szerződés / NDA / kizárólagosság / pénzügyi feltétel a levelezésben, korábbi emberi „Kell”.
 *  - A javaslat és a döntés levelet nem küld (a levelek a meglévő témák szabályai szerint mennek).
 */
export type Tier = 'premium' | 'hataron' | 'automatizalt' | 'veszteseges' | 'ismeretlen';
export const TIER_LABEL: Record<Tier, string> = {
  premium: 'Prémium', hataron: 'Határon', automatizalt: 'Automatizált', veszteseges: 'Veszteséges', ismeretlen: 'Nincs teljes pénzügyi számítás',
};
export type Hold = 'kell' | 'premium' | 'hataron' | 'ismeretlen' | 'jogi_penz' | 'kell_volt' | 'huzas';
export type ProfitUsd = { pesszimista: number | null; alap: number | null; optimista: number | null };

/** A sáv határai (pl. 30 000 ± 10% → 27 000 – 33 000, mindkét vége a sávhoz tartozik). */
export const bandOf = (s: Pick<PsSettings, 'premiumUsd' | 'bandPct'>) => ({ low: s.premiumUsd * (1 - s.bandPct / 100), high: s.premiumUsd * (1 + s.bandPct / 100) });

export function tierOf(profitUsd: number | null, s: Pick<PsSettings, 'premiumUsd' | 'bandPct'>): Tier {
  if (profitUsd === null || !Number.isFinite(profitUsd)) return 'ismeretlen';
  if (profitUsd <= 0) return 'veszteseges';
  const b = bandOf(s);
  if (profitUsd > b.high) return 'premium';
  if (profitUsd >= b.low) return 'hataron';
  return 'automatizalt';
}

export function holdLabel(h: Hold, s: Pick<PsSettings, 'premiumUsd' | 'bandPct'>): string {
  const b = bandOf(s);
  switch (h) {
    case 'kell': return '„Kell” (elvi jóváhagyás) – ezt mindig te döntöd el.';
    case 'premium': return `Prémium projekt (a reális 12 havi profit ${fmtUsd(b.high)} felett) – mindig te döntesz.`;
    case 'hataron': return `A reális 12 havi profit a ${fmtUsd(s.premiumUsd)}-s határ ±${s.bandPct}%-os sávjában (${fmtUsd(b.low)} – ${fmtUsd(b.high)}) – te döntesz.`;
    case 'ismeretlen': return 'Nincs teljes pénzügyi számítás, így nem tudni, hogy a határ alatt van-e – te döntesz.';
    case 'jogi_penz': return 'Szerződés, NDA, kizárólagosság vagy pénzügyi feltétel szerepel a levelezésben – te döntesz.';
    case 'huzas': return 'Jobbra húztad (továbbvitted) – ezt az app magától nem írja felül.';
    case 'kell_volt': return 'Korábban „Kell” döntést adtál – ezt az app magától nem írja felül.';
  }
}

/** Ezek hiánya „További adat” javaslat (a jogok bejelölése emberi lépés, a pont / Automation Score / kapacitás küszöb kérdés). */
const DATA_KEYS = ['benchmark', 'business', 'finance', 'complete', 'trust'];
const BAR_KEYS = ['score', 'automation', 'capacity'];

export type ProposalCalc = { proposal: Decision; tier: Tier; reasons: string[]; holds: Hold[]; autoAllowed: boolean; nextStep: string; key: string };

/** Tiszta függvény: a kapu, a profit és a levelezés jelzései alapján mit javasol az app. null = most nincs javaslat (nincs emberi teszt / felfüggesztve). */
export function computeProposal(i: {
  gate: GateStatus; items: GateItem[]; profitUsd: ProfitUsd | null; settings: Pick<PsSettings, 'premiumUsd' | 'bandPct'>; legalOrMoney: boolean; humanKellBefore: boolean; /** húzással továbbvitték */ swiped?: boolean;
}): ProposalCalc | null {
  if (i.gate === 'QA' || i.gate === 'PAUSED') return null;
  const tier = tierOf(i.profitUsd?.alap ?? null, i.settings);
  const failed = i.items.filter((x) => !x.ok);
  const missing = failed.filter((x) => DATA_KEYS.includes(x.key));
  const bars = failed.filter((x) => BAR_KEYS.includes(x.key));
  const profitTxt = i.profitUsd?.alap !== null && i.profitUsd?.alap !== undefined ? `A reális 12 havi Arctavia-profit ${fmtUsd(i.profitUsd.alap)}` : null;
  let proposal: Decision; const reasons: string[] = []; let nextStep: string;
  if (missing.length) {
    proposal = 'tovabbi_adat';
    for (const m of missing) reasons.push(`Hiányzik: ${m.label} (${m.detail})`);
    nextStep = `A hiányzó adat pótlása: ${missing.map((m) => m.label.toLowerCase()).join('; ')}.`;
  } else if (tier === 'veszteseges') {
    proposal = 'nem_kell';
    reasons.push(`${profitTxt} – nem pozitív, a projekt a számítás szerint nem térül meg.`);
    nextStep = 'Udvarias „most nem folytatjuk” visszajelzés a fejlesztőnek (a „Tesztelés utáni visszajelzés” téma szabályai szerint).';
  } else if (bars.length) {
    proposal = 'nem_kell';
    for (const b of bars) reasons.push(`Nem teljesül: ${b.label} (${b.detail})`);
    nextStep = 'Udvarias „most nem folytatjuk” visszajelzés a fejlesztőnek (a „Tesztelés utáni visszajelzés” téma szabályai szerint).';
  } else {
    proposal = 'kell';
    reasons.push('A végső kapu adatai és küszöbei teljesülnek.');
    if (profitTxt) reasons.push(`${profitTxt} (${TIER_LABEL[tier].toLowerCase()}).`);
    const rights = failed.find((x) => x.key === 'rights');
    nextStep = `${rights ? 'Ha a jogok és a szerződéses kockázatok rendben vannak, jelöld be őket, és ' : 'Ha egyetértesz, '}add meg a „Kell” döntést – utána a szerződéses feltételek egyeztetése (azt mindig te hagyod jóvá).`;
  }
  const holds: Hold[] = [];
  if (proposal === 'kell') holds.push('kell');
  if (tier === 'premium' || tier === 'hataron' || tier === 'ismeretlen') holds.push(tier);
  if (i.legalOrMoney) holds.push('jogi_penz');
  if (i.humanKellBefore && proposal !== 'kell') holds.push('kell_volt');
  if (i.swiped && proposal !== 'kell') holds.push('huzas');
  const key = [proposal, tier, [...holds].sort().join(','), [...missing, ...bars].map((x) => x.key).sort().join(',')].join('|');
  return { proposal, tier, reasons, holds, autoAllowed: holds.length === 0, nextStep, key };
}

export const AUTO_DELAY_HOURS = 24;

type Ctx = {
  score: NonNullable<Awaited<ReturnType<typeof latestScore>>>; gate: Awaited<ReturnType<typeof gateFor>>; fx: Fx; profitUsd: ProfitUsd | null;
  calc: ProposalCalc | null; lastDecision: { decision: Decision; created_at: string; auto: boolean } | null; settings: PsSettings;
};

/** A levelezés bejövő leveleiben szerződés / NDA / kizárólagosság vagy pénzügyi feltétel (ugyanaz a felismerés, mint az önálló küldésnél és a QA-visszajelzésnél). */
export async function legalOrMoneyIn(threadId: string): Promise<boolean> {
  // ugyanannak a játéknak a másik levelezése is számít (2026-12-28: a szerződés gyakran külön levelezésben jön)
  const ids = (await q<{ id: string }>(`SELECT o.id FROM mail_threads t JOIN mail_threads o ON o.id = t.id OR (t.game_id IS NOT NULL AND o.game_id = t.game_id AND NOT o.internal) WHERE t.id = $1`, [threadId])).map((x) => x.id);
  return legalOrMoneyInThreads(ids);
}

export async function proposalContext(threadId: string): Promise<Ctx | null> {
  const score = await latestScore(threadId);
  if (!score) return null;
  const [gate, fx, settings, legal, last, swiped] = await Promise.all([
    gateFor(threadId, score), currentFx(), getPsSettings(), legalOrMoneyIn(threadId),
    q<{ decision: Decision; created_at: string; auto: boolean }>(`SELECT decision, created_at, auto FROM publisher_decisions WHERE thread_id = $1 ORDER BY created_at DESC`, [threadId]),
    q1(`SELECT 1 FROM lead_choices WHERE thread_id = $1 AND choice = 'tovabb' AND status = 'kesz'`, [threadId]),
  ]);
  const fin = gate.fin;
  const profitUsd: ProfitUsd | null = fin ? { pesszimista: hufToUsd(fin.pesszimista, fx), alap: hufToUsd(fin.alap, fx), optimista: hufToUsd(fin.optimista, fx) } : null;
  const humanKellBefore = last.some((d) => !d.auto && d.decision === 'kell');
  const calc = computeProposal({ gate: gate.status, items: gate.items, profitUsd, settings, legalOrMoney: legal, humanKellBefore, swiped: !!swiped });
  return { score, gate, fx, profitUsd, calc, lastDecision: last[0] ?? null, settings };
}

const PROFILE_OF: Partial<Record<Tier, Profile>> = { premium: 'premium', automatizalt: 'automatizalt' };

async function titleOf(threadId: string) {
  return (await q1<{ t: string }>(`SELECT coalesce(g.name, t.subject, 'Levelezés') AS t FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id WHERE t.id = $1`, [threadId]))?.t ?? 'Levelezés';
}
export const PROPOSAL_LABEL: Record<Decision, string> = { kell: 'Kell', nem_kell: 'Nem kell', tovabbi_adat: 'További adat kell' };

/**
 * Worker: javaslatok frissítése azoknál a pontozott levelezéseknél, ahol a játéknak már van beküldött emberi tesztje (enélkül nincs végső döntés).
 * - A besorolást (Prémium / Automatizált) az app állítja be a profitból, ha nem választottak kézzel (utána újraszámol).
 * - Nincs új javaslat, ha a legutóbbi döntés frissebb az utolsó értékelésnél (nincs új adat), vagy ugyanazt mondja.
 * - Ha a javaslat lényegében nem változik (ujjlenyomat), a határidő sem; különben új javaslat, új 24 óra, új értesítés.
 */
export async function refreshProposals(limit = 30): Promise<{ created: number; updated: number; closed: number; profiled: number }> {
  const res = { created: 0, updated: 0, closed: 0, profiled: 0 };
  const rows = await q<{ id: string; manual: boolean; profile: Profile }>(
    `SELECT t.id, t.ps_profile_manual AS manual, t.ps_profile AS profile FROM mail_threads t
      WHERE t.hidden_at IS NULL AND t.game_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM publisher_scores s WHERE s.thread_id = t.id AND s.ai_input IS NOT NULL)
        AND (EXISTS (SELECT 1 FROM qa_reports r JOIN qa_assignments a ON a.id = r.assignment_id WHERE r.game_id = t.game_id AND a.status IN ('submitted', 'reviewed'))
             OR EXISTS (SELECT 1 FROM publisher_proposals p WHERE p.thread_id = t.id AND p.status = 'nyitott'))
      ORDER BY t.last_message_at DESC NULLS LAST LIMIT $1`, [limit]);
  for (const r of rows) {
    let ctx = await proposalContext(r.id);
    if (!ctx) continue;
    const want = ctx.calc ? PROFILE_OF[ctx.calc.tier] : undefined;
    if (!r.manual && want && want !== r.profile) {
      await q(`UPDATE mail_threads SET ps_profile = $2 WHERE id = $1 AND NOT ps_profile_manual`, [r.id, want]);
      await rescore(r.id, { source: 'app', reason: `Besorolás a profitból: ${want === 'premium' ? 'prémium' : 'automatizált'}.` });
      res.profiled++;
      ctx = await proposalContext(r.id);
      if (!ctx) continue;
    }
    const open = await q1<{ id: string; key: string }>(`SELECT id, key FROM publisher_proposals WHERE thread_id = $1 AND status = 'nyitott'`, [r.id]);
    const c = ctx.calc;
    const decidedSince = ctx.lastDecision && new Date(ctx.lastDecision.created_at) >= new Date(ctx.score.createdAt);
    if (!c || decidedSince || ctx.lastDecision?.decision === c.proposal) {
      if (open) { await q(`UPDATE publisher_proposals SET status = 'elavult', resolved_at = now() WHERE id = $1 AND status = 'nyitott'`, [open.id]); res.closed++; }
      continue;
    }
    const vals = [ctx.score.id, ctx.profitUsd?.alap ?? null, ctx.profitUsd?.pesszimista ?? null, JSON.stringify(ctx.fx), JSON.stringify(c.reasons), c.holds, c.nextStep];
    if (open && open.key === c.key) {
      await q(`UPDATE publisher_proposals SET score_id = $2, profit_usd = $3, downside_usd = $4, fx = $5, reasons = $6, holds = $7, next_step = $8 WHERE id = $1`, [open.id, ...vals]);
      res.updated++;
      continue;
    }
    if (open) await q(`UPDATE publisher_proposals SET status = 'elavult', resolved_at = now() WHERE id = $1 AND status = 'nyitott'`, [open.id]);
    const ins = await q<{ id: string; due_at: string | null }>(`INSERT INTO publisher_proposals (thread_id, score_id, profit_usd, downside_usd, fx, reasons, holds, next_step, proposal, tier, key, due_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $12 THEN now() + make_interval(hours => $13) END)
        ON CONFLICT (thread_id) WHERE status = 'nyitott' DO NOTHING RETURNING id, due_at`,
      [r.id, ...vals, c.proposal, c.tier, c.key, c.autoAllowed, AUTO_DELAY_HOURS]);
    if (!ins.length) continue;
    res.created++;
    await audit({ action: 'publisher_proposal', entityType: 'thread', entityId: r.id, details: { proposal: c.proposal, tier: c.tier, holds: c.holds, auto: c.autoAllowed } });
    const name = await titleOf(r.id);
    await notifyAdmins(`⚖️ Döntési javaslat: ${name}`,
      `Javaslatom: ${PROPOSAL_LABEL[c.proposal]}. ${c.autoAllowed ? `Ha ${AUTO_DELAY_HOURS} órán belül nem döntesz, így megy tovább.` : 'Ezt te döntöd el.'}`, `/levelek/${r.id}`);
  }
  return res;
}

/** Worker: a lejárt (24 órás) javaslatok végrehajtása – csak ha frissen újraszámolva is ugyanaz, és továbbra is magától mehet. Különben elavul (a következő frissítés újat ad). */
export async function executeDueProposals(limit = 10): Promise<{ done: number; dropped: number }> {
  const res = { done: 0, dropped: 0 };
  const due = await q<{ id: string; thread_id: string; proposal: Decision; key: string; hidden: boolean }>(
    `SELECT p.id, p.thread_id, p.proposal, p.key, t.hidden_at IS NOT NULL AS hidden FROM publisher_proposals p JOIN mail_threads t ON t.id = p.thread_id
      WHERE p.status = 'nyitott' AND p.due_at IS NOT NULL AND p.due_at <= now() AND NOT ${STALE_SCORE_SQL}   -- régi pontra nem dönt magától (2026-12-24)
      ORDER BY p.due_at LIMIT $1`, [limit]);
  for (const p of due) {
    const ctx = await proposalContext(p.thread_id);
    const c = ctx?.calc;
    const decidedSince = ctx?.lastDecision && new Date(ctx.lastDecision.created_at) >= new Date(ctx.score.createdAt);
    if (p.hidden || !c || !c.autoAllowed || c.key !== p.key || c.proposal !== p.proposal || p.proposal === 'kell' || decidedSince) {
      await q(`UPDATE publisher_proposals SET status = 'elavult', resolved_at = now() WHERE id = $1 AND status = 'nyitott'`, [p.id]);
      res.dropped++;
      continue;
    }
    await decide(p.thread_id, p.proposal, `Magától, ${AUTO_DELAY_HOURS} óra után – az app javaslata: ${c.reasons.join(' ')}`.slice(0, 1000), null, { auto: true, proposalId: p.id });
    res.done++;
    const name = await titleOf(p.thread_id);
    await notifyAdmins(`⚖️ Magától eldöntve: ${name}`, `${PROPOSAL_LABEL[p.proposal]} – ${AUTO_DELAY_HOURS} órán belül nem érkezett döntés, ezért az app javaslata szerint. Felülbírálhatod.`, `/levelek/${p.thread_id}`);
  }
  return res;
}

/** Nyitott javaslatok (Ma oldal / döntési kártya). */
export async function openProposals(limit = 20) {
  return q<{ id: string; thread_id: string; proposal: Decision; tier: Tier; holds: Hold[]; due_at: string | null; profit_usd: string | null; created_at: string; title: string }>(
    `SELECT p.id, p.thread_id, p.proposal, p.tier, p.holds, p.due_at, p.profit_usd, p.created_at, coalesce(g.name, t.subject, 'Levelezés') AS title
       FROM publisher_proposals p JOIN mail_threads t ON t.id = p.thread_id LEFT JOIN games g ON g.id = t.game_id
      WHERE p.status = 'nyitott' AND t.hidden_at IS NULL ORDER BY p.due_at NULLS LAST, p.created_at LIMIT $1`, [limit]);
}

/** Mérés (V1.8 9.): a javaslatok sorsa – elfogadva / felülbírálva / magától. */
export async function proposalStats() {
  return (await q1<{ elfogadva: number; felulbiralva: number; magatol: number; nyitott: number }>(
    `SELECT count(*) FILTER (WHERE status = 'elfogadva')::int AS elfogadva, count(*) FILTER (WHERE status = 'felulbiralva')::int AS felulbiralva,
            count(*) FILTER (WHERE status = 'magatol')::int AS magatol, count(*) FILTER (WHERE status = 'nyitott')::int AS nyitott FROM publisher_proposals`))!;
}

/** A döntési kártya kiegészítő adatai (V1.8 9.) – csak admin. */
export async function cardExtras(threadId: string) {
  const ctx = await proposalContext(threadId);
  if (!ctx) return null;
  const gameId = ctx.gate.gameId;
  const [open, qaSum, comps, game] = await Promise.all([
    q1<{ id: string; proposal: Decision; tier: Tier; holds: Hold[]; due_at: string | null; reasons: string[]; next_step: string; created_at: string }>(
      `SELECT id, proposal, tier, holds, due_at, reasons, next_step, created_at FROM publisher_proposals WHERE thread_id = $1 AND status = 'nyitott'`, [threadId]),
    gameId ? q1<{ summary: string; created_at: string }>(`SELECT summary, created_at FROM qa_summaries WHERE game_id = $1 ORDER BY created_at DESC LIMIT 1`, [gameId]) : null,
    gameId ? q<{ name: string }>(`SELECT g.name FROM game_competitors c JOIN games g ON g.id = c.competitor_id WHERE c.game_id = $1 AND c.status = 'aktiv' ORDER BY c.position, g.name LIMIT 5`, [gameId]) : [],
    gameId ? q1<{ name: string; trailer: { store: 'steam' | 'quest' | 'sidequest'; hls: string | null; mp4: string | null; webm: string | null; poster: string | null; page: string } | null }>(
      `SELECT g.name, g.trailer FROM games g WHERE g.id = $1`, [gameId]) : null,
  ]);
  const qa = await qaFor(gameId);
  const fin = ctx.gate.fin;
  const s = ctx.settings;
  return {
    fx: ctx.fx, profitUsd: ctx.profitUsd, tier: ctx.calc?.tier ?? tierOf(ctx.profitUsd?.alap ?? null, s), premiumUsd: s.premiumUsd, bandPct: s.bandPct,
    hours: fin?.plannedHours ?? null, sharePct: fin?.commissionPct ?? null, dealStructure: fin?.dealStructure ?? null, gameCurrency: fin?.currency ?? null,
    calc: ctx.calc, holdLabels: (open?.holds ?? ctx.calc?.holds ?? []).map((h) => holdLabel(h, s)),
    open: open ? { ...open, autoAt: open.due_at } : null,
    qaSummary: qaSum?.summary ?? null, qa,
    competitors: comps.map((c) => c.name),
    video: game?.trailer && (game.trailer.hls || game.trailer.mp4 || game.trailer.webm) ? { kind: 'store' as const, ...game.trailer } : null,
    gameName: game?.name ?? null,
  };
}
export type CardExtras = NonNullable<Awaited<ReturnType<typeof cardExtras>>>;
