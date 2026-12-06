import { z } from 'zod';
import { audit } from '@/lib/audit';
import { resumeAi, setMonthlyBudget } from '@/lib/ai/budget';
import { body, route } from '@/lib/http';

const B = z.object({ budget: z.number().min(1).max(5000).optional(), resume: z.literal(true).optional() });
/** AI-költségkeret és vészfék (csak admin). */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.budget) await setMonthlyBudget(b.data.budget);
  if (b.data.resume) await resumeAi();
  await audit({ userId: u.id, action: 'settings_changed', entityType: 'settings', details: { aiBudget: b.data.budget, resume: b.data.resume } });
  return Response.json({ ok: true });
}, { admin: true });
