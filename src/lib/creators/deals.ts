import { audit } from '../audit';
import { q, tx } from '../db';
import { ConflictError } from '../errors';
import { addEntryIn, type AddResult } from '../marketing-budget';
import { budapestDay } from '../time';
import { DEAL_NEXT, type DealStatus, dealLate, isHttpUrl, utmLink } from './deals-shared';

/**
 * Fizetett creator-együttműködések naplója (V1.8 11. + 20.). Csak napló: az app nem fizet, nem köt szerződést, nem küld semmit.
 * A költség a meglévő marketingbüdzsébe kerül (játékonkénti havi keret, 80% figyelmeztetés, túllépés admin-jóváhagyással).
 * Teljesítettnek csak megjelent tartalommal és EMBER által ellenőrzött hirdetésjelöléssel jelölhető (a platformot az app nem nézi meg).
 * Hozzáférés: csak Admin és Csapattag (költség – a jogosultság-ellenőrzés a permissions.ts-ben és itt is).
 */
type Who = { id: string; role: string };
const canManage = (u: Who) => u.role === 'admin' || u.role === 'csapattag';
const forbid = (u: Who) => { if (!canManage(u)) throw new ConflictError('FORBIDDEN', 'Fizetett együttműködést csak Admin vagy Csapattag kezelhet.'); };

export type Deal = {
  id: string; creator_id: string; game_id: string; game_name: string; status: DealStatus; platform: string; deliverable: string; due_date: string | null;
  tracking_url: string | null; content_url: string | null; disclosure_checked_at: string | null; disclosure_checked_by_name: string | null; delivered_at: string | null;
  note: string; created_at: string; late: boolean;
  cost: { amount: number; currency: string; amount_huf: number; status: string; approval: string; cancelled: boolean } | null;
};

export async function dealsForCreator(creatorId: string, u: Who): Promise<Deal[]> {
  forbid(u);
  const rows = await q<Omit<Deal, 'late' | 'cost'> & { e_amount: string | null; e_currency: string | null; e_huf: string | null; e_status: string | null; e_approval: string | null; e_cancelled: boolean | null }>(
    `SELECT d.id, d.creator_id, d.game_id, g.name AS game_name, d.status, d.platform, d.deliverable, to_char(d.due_date, 'YYYY-MM-DD') AS due_date, d.tracking_url, d.content_url,
       d.disclosure_checked_at, u.name AS disclosure_checked_by_name, d.delivered_at, d.note, d.created_at,
       e.amount AS e_amount, e.currency AS e_currency, e.amount_huf AS e_huf, e.status AS e_status, e.approval AS e_approval, e.cancelled_at IS NOT NULL AS e_cancelled
     FROM creator_deals d JOIN games g ON g.id = d.game_id LEFT JOIN users u ON u.id = d.disclosure_checked_by LEFT JOIN marketing_entries e ON e.id = d.marketing_entry_id
     WHERE d.creator_id = $1 ORDER BY d.created_at DESC`, [creatorId]);
  const today = budapestDay(new Date());
  return rows.map(({ e_amount, e_currency, e_huf, e_status, e_approval, e_cancelled, ...d }) => ({
    ...d, late: dealLate(d, today),
    cost: e_amount !== null ? { amount: Number(e_amount), currency: e_currency!, amount_huf: Number(e_huf), status: e_status!, approval: e_approval!, cancelled: !!e_cancelled } : null,
  }));
}

export type CostInput = { amount: number; currency: string; fxRateToHuf?: number | null; fxDate?: string | null; approveOverBudget?: boolean; approvalReason?: string };
export type DealInput = { gameId: string; platform: string; deliverable: string; dueDate?: string | null; trackingUrl?: string | null; note?: string; cost?: CostInput | null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A költség tétele a marketingbüdzsében: tervezett, a határidő hónapjára (ha nincs, a mostanira). */
async function addCost(c: Parameters<typeof addEntryIn>[0], gameId: string, creatorName: string, platform: string, dueDate: string | null, cost: CostInput, u: Who): Promise<AddResult> {
  return addEntryIn(c, gameId, { month: (dueDate ?? budapestDay(new Date())).slice(0, 7) + '-01', status: 'tervezett', platform, campaign: `Creator: ${creatorName}`.slice(0, 120),
    partner: creatorName, amount: cost.amount, currency: cost.currency, fxRateToHuf: cost.fxRateToHuf ?? null, fxDate: cost.fxDate ?? null,
    note: 'Fizetett creator-együttműködés', approveOverBudget: cost.approveOverBudget, approvalReason: cost.approvalReason }, u);
}

/** Új fizetett együttműködés. Ha nincs megadott affiliate-link, a játék bolti linkjéből UTM-link készül. */
export async function createDeal(creatorId: string, inp: DealInput, u: Who): Promise<{ id: string; trackingUrl: string | null; warnings: string[]; costApproval: AddResult['approval'] | null }> {
  forbid(u);
  const platform = inp.platform.trim().slice(0, 60), deliverable = inp.deliverable.trim().slice(0, 500);
  if (!platform) throw new ConflictError('INVALID', 'Add meg, hol jelenik meg (pl. YouTube).');
  if (deliverable.length < 3) throw new ConflictError('INVALID', 'Írd le röviden, mit vállalt (pl. „1 hosszú videó”).');
  if (inp.dueDate && !DAY.test(inp.dueDate)) throw new ConflictError('INVALID', 'A határidő dátuma hibás.');
  if (inp.trackingUrl && !isHttpUrl(inp.trackingUrl)) throw new ConflictError('INVALID', 'Az affiliate-link legyen teljes webcím (https://…).');
  return tx(async (c) => {
    const cr = (await c.query<{ name: string }>(`SELECT name FROM creators WHERE id = $1 AND deleted_at IS NULL`, [creatorId])).rows[0];
    if (!cr) throw new ConflictError('NOT_FOUND', 'Nincs ilyen creator.');
    const g = (await c.query<{ name: string }>(`SELECT name FROM games WHERE id = $1 AND merged_into IS NULL AND deleted_at IS NULL`, [inp.gameId])).rows[0];
    if (!g) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
    let tracking = inp.trackingUrl?.trim() || null;
    if (!tracking) {
      const link = (await c.query<{ url: string }>(`SELECT url FROM game_links WHERE game_id = $1 AND kind IN ('steam', 'quest', 'store') ORDER BY kind LIMIT 1`, [inp.gameId])).rows[0];
      tracking = utmLink(link?.url, { source: platform, campaign: g.name, content: cr.name });
    }
    const due = inp.dueDate || null;
    let cost: AddResult | null = null;
    if (inp.cost) cost = await addCost(c, inp.gameId, cr.name, platform, due, inp.cost, u);
    const id = (await c.query<{ id: string }>(`INSERT INTO creator_deals (creator_id, game_id, platform, deliverable, due_date, marketing_entry_id, tracking_url, note, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [creatorId, inp.gameId, platform, deliverable, due, cost?.id ?? null, tracking, (inp.note ?? '').trim().slice(0, 1000), u.id])).rows[0].id;
    await audit({ userId: u.id, action: 'creator_deal_created', entityType: 'creator', entityId: creatorId, details: { dealId: id, gameId: inp.gameId, platform, costEntry: cost?.id ?? null } }, c);
    return { id, trackingUrl: tracking, warnings: cost?.warnings ?? [], costApproval: cost?.approval ?? null };
  });
}

export type DealAction =
  | { action: 'status'; status: 'megallapodva' | 'elmaradt' }
  | { action: 'teljesitve'; contentUrl: string; disclosureOk: boolean }
  | { action: 'koltseg'; cost: CostInput };

/** Állapotváltás / teljesítés / utólag rögzített költség. */
export async function updateDeal(creatorId: string, dealId: string, a: DealAction, u: Who): Promise<{ warnings: string[] }> {
  forbid(u);
  return tx(async (c) => {
    const d = (await c.query<{ status: DealStatus; game_id: string; platform: string; due_date: string | null; marketing_entry_id: string | null; name: string }>(
      `SELECT d.status, d.game_id, d.platform, to_char(d.due_date, 'YYYY-MM-DD') AS due_date, d.marketing_entry_id, cr.name
       FROM creator_deals d JOIN creators cr ON cr.id = d.creator_id WHERE d.id = $1 AND d.creator_id = $2 FOR UPDATE OF d`, [dealId, creatorId])).rows[0];
    if (!d) throw new ConflictError('NOT_FOUND', 'Nincs ilyen együttműködés.');
    const warnings: string[] = [];
    if (a.action === 'koltseg') {
      if (d.marketing_entry_id) throw new ConflictError('HAS_COST', 'Ehhez már van költség a marketingbüdzsében – ott módosítsd.');
      if (d.status === 'elmaradt') throw new ConflictError('CLOSED', 'Elmaradt együttműködéshez nem rögzíthető költség.');
      const r = await addCost(c, d.game_id, d.name, d.platform, d.due_date, a.cost, u);
      await c.query(`UPDATE creator_deals SET marketing_entry_id = $2, updated_at = now() WHERE id = $1`, [dealId, r.id]);
      await audit({ userId: u.id, action: 'creator_deal_cost', entityType: 'creator', entityId: creatorId, details: { dealId, entryId: r.id, approval: r.approval } }, c);
      return { warnings: r.warnings };
    }
    const to: DealStatus = a.action === 'teljesitve' ? 'teljesitve' : a.status;
    if (!DEAL_NEXT[d.status].includes(to)) throw new ConflictError('STATE', d.status === 'teljesitve' || d.status === 'elmaradt' ? 'Ez az együttműködés már lezárult.' : 'Teljesítettnek csak a megállapodás után jelölhető.');
    if (a.action === 'teljesitve') {
      if (!isHttpUrl(a.contentUrl)) throw new ConflictError('CONTENT', 'Add meg a megjelent tartalom linkjét (https://…).');
      if (!a.disclosureOk) throw new ConflictError('DISCLOSURE', 'Teljesítettnek csak akkor jelölhető, ha megnézted: a tartalomban látszik a hirdetésjelölés (pl. „Fizetett promóciót tartalmaz”, #ad).');
      await c.query(`UPDATE creator_deals SET status = 'teljesitve', content_url = $2, disclosure_checked_by = $3, disclosure_checked_at = now(), delivered_at = now(), updated_at = now() WHERE id = $1`,
        [dealId, a.contentUrl.trim().slice(0, 500), u.id]);
    } else {
      await c.query(`UPDATE creator_deals SET status = $2, updated_at = now() WHERE id = $1`, [dealId, to]);
      if (to === 'elmaradt' && d.marketing_entry_id) warnings.push('A marketingbüdzsé tétele nem változott – ha nem fizettetek, ott vond vissza.');
    }
    await audit({ userId: u.id, action: to === 'teljesitve' ? 'creator_deal_delivered' : 'creator_deal_status', entityType: 'creator', entityId: creatorId, details: { dealId, from: d.status, to } }, c);
    return { warnings };
  });
}
