import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ball = z.enum(['nalunk', 'naluk', 'kulso']);
const shortText = z.string().max(300);

export const ProjectInputSchema = z.object({
  name: z.string().min(1).max(200), partner: shortText, phase: shortText, priority: z.enum(['surgos', 'fontos', 'alacsony']),
  internal_owner: shortText, external_decider: shortText, ball, next_step: z.string().max(1000), next_step_owner: shortText,
  next_step_due: date.nullable(), description: z.string().max(5000), genre: shortText, platforms: z.array(z.string().max(40)).max(10),
  business_model: z.enum(['premium', 'f2p']), arctavia_role: shortText, strategic_fit: z.number().int().min(1).max(5).nullable(),
  deal_probability: z.number().int().min(0).max(100).nullable(), market_evidence: z.enum(['nincs', 'gyenge', 'kozepes', 'eros']),
  keywords: z.array(z.string().max(60)).max(20), partner_domains: z.array(z.string().max(100)).max(10),
}).partial();

const n = z.number().finite().nullable().optional();
const scen = z.object({ units: n, avgPrice: n, mau: n, payerPct: n, spendPerPayerMonthly: n });
export const FinanceInputSchema = z.object({
  model: z.enum(['premium', 'f2p']), currency: z.string().regex(/^[A-Za-z]{3}$/), fxRateToHuf: n, fxDate: date.nullable().optional(),
  scenarios: z.object({ pesszimista: scen, alap: scen, optimista: scen }),
  vatPct: n, platformFeePct: n, refundPct: n, otherDeductionPct: n,
  dealStructure: z.enum(['fix_plus_pct', 'min_guarantee_recoup', 'funded_recoup']), advanceHuf: n.optional(), recoupSharePct: n.optional(), guaranteedFeeHuf: n, commissionPct: n, revenueBaseUncertain: z.boolean().optional(),
  plannedHours: n, hourlyCostHuf: n, externalCostHuf: n, reserveHuf: n, targetMarginPct: n, companyMinFeeHuf: n,
  marketingHuf: n.optional(), marketingRecoupable: z.boolean().optional(),   // a marketingHuf-ot a szerver a naplóból írja felül
});

export const DecisionSchema = z.object({ title: z.string().min(1).max(300), side: ball, decider: shortText, owner: shortText, due: date.nullable() });
export const TodoSchema = z.object({ projectId: z.string().uuid().nullable(), title: z.string().min(1).max(300), owner: shortText.default(''), dueAt: z.string().nullable() });
export const ReminderSchema = z.object({
  targetType: z.enum(['project', 'todo']), targetId: z.string().uuid(), title: shortText, nextAt: z.string().min(10),
  recurrence: z.enum(['egyszeri', 'naponta', 'munkanaponta', 'hetente', 'havonta']),
});
