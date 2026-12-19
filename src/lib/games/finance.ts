import { q, q1, tx } from '../db';
import { ConflictError } from '../errors';
import type { FinanceInputs } from '../finance';
import { financeDefaults } from '../projects';
import { addEvent } from './index';
import { ownLaunchCurve } from '../launch-curve';
import { gameMarketingTotal } from '../marketing-budget';

/** A kalkulátor bemenete a játék marketingnaplójából vett marketingköltéssel (a kliens / régi verzió értéke helyett – mindig a mostani napló számít). */
export async function withMarketing(gameId: string, inputs: FinanceInputs): Promise<FinanceInputs> {
  const m = await gameMarketingTotal(gameId);
  return { ...inputs, marketingHuf: m.usedHuf };
}

/** Üzleti kalkulátor a játékadatlapon: a projektekével azonos, determinisztikus számítás (az AI nem számol), verziózva. */
export async function latestGameFinance(gameId: string) {
  return q1<{ version: number; inputs: FinanceInputs; created_at: string }>(`SELECT version, inputs, created_at FROM game_finance_versions WHERE game_id = $1 ORDER BY version DESC LIMIT 1`, [gameId]);
}
export async function saveGameFinance(gameId: string, inputs: FinanceInputs, userId: string, expectedVersion: number | null): Promise<number> {
  const v = await tx(async (c) => {
    if (!(await c.query('SELECT id FROM games WHERE id = $1 FOR UPDATE', [gameId])).rowCount) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
    const cur = (await c.query<{ version: number | null }>('SELECT max(version) AS version FROM game_finance_versions WHERE game_id = $1', [gameId])).rows[0]?.version ?? null;
    if (cur !== expectedVersion) throw new ConflictError('VERSION_CONFLICT', 'Az elemzést közben más módosította. Frissítsd az oldalt.');
    const nv = (cur ?? 0) + 1;
    await c.query(`INSERT INTO game_finance_versions (game_id, version, inputs, created_by) VALUES ($1,$2,$3,$4)`, [gameId, nv, JSON.stringify(inputs), userId]);
    return nv;
  });
  await addEvent(gameId, { at: new Date(), kind: 'elemzes', text: `Üzleti kalkuláció frissítve (${v}. verzió).`, sourceType: 'kezi' });
  return v;
}
/** Piaci bizonyíték a nyilvános bolti adatból (értékelések száma) – a kockázati jelzéshez. */
export async function gameMarketEvidence(gameId: string): Promise<'nincs' | 'gyenge' | 'kozepes' | 'eros'> {
  const m = await q1<{ n: number | null }>(`SELECT max(coalesce(reviews_total, rating_count)) AS n FROM game_metrics WHERE game_id = $1`, [gameId]);
  const n = m?.n ?? 0;
  return n >= 500 ? 'eros' : n >= 50 ? 'kozepes' : n > 0 ? 'gyenge' : 'nincs';
}
export async function gameFinanceProps(gameId: string, businessModel: 'premium' | 'f2p', admin = false) {
  const [f, d, ev, curve, mk] = await Promise.all([latestGameFinance(gameId), financeDefaults(), gameMarketEvidence(gameId), admin ? ownLaunchCurve() : Promise.resolve('rejtett' as const), gameMarketingTotal(gameId)]);
  return {
    projectId: gameId, endpoint: `/api/games/${gameId}/finance`, title: 'Üzleti elemzés', inputs: f?.inputs ?? null, version: f?.version ?? null, savedAt: f?.created_at ?? null,
    defaults: d.defaults, basis: { teamMonthlyCostHuf: d.settings.teamMonthlyCostHuf, teamSize: d.settings.teamSize, hoursPerPersonMonth: d.settings.hoursPerPersonMonth },
    marketEvidence: ev, model: businessModel, curve, marketing: mk,
  };
}
export { q };
