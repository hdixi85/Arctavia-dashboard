import { z } from 'zod';
import { audit } from '@/lib/audit';
import { setFinanceSetting } from '@/lib/settings';
import { body, route } from '@/lib/http';
const nn = z.number().finite().min(0).nullable();
const B = z.object({
  teamMonthlyCostHuf: nn, teamSize: nn, hoursPerPersonMonth: nn, platformFeePct: z.number().min(0).max(99.99).nullable(),
  targetMarginPct: z.number().min(0).max(99.99).nullable(), companyMinFeeHuf: nn,
  weights: z.object({ fedezet: z.number().min(0).max(100), kockazat: z.number().min(0).max(100), illeszkedes: z.number().min(0).max(100), kapacitas: z.number().min(0).max(100), esely: z.number().min(0).max(100) }),
});
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen érték: ' + b.error.issues.map((i) => i.path.join('.')).join(', ') }, { status: 400 });
  for (const [k, v] of Object.entries(b.data)) await setFinanceSetting(k, v, u.id);
  await audit({ userId: u.id, action: 'finance_settings_changed', entityType: 'settings', details: b.data });
  return Response.json({ ok: true });
}, { admin: true });
