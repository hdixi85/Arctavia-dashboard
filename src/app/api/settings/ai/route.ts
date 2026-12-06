import { z } from 'zod';
import { audit } from '@/lib/audit';
import { resumeAi, setMonthlyBudget } from '@/lib/ai/budget';
import { body, route } from '@/lib/http';
import { setAiMode } from '@/lib/ai';
import { createIngestKey, revokeIngestKey } from '@/lib/ingest';

const B = z.object({ budget: z.number().min(1).max(5000).optional(), resume: z.literal(true).optional(), mode: z.enum(['kulso', 'api']).optional(),
  newKey: z.string().max(60).optional(), revokeKey: z.string().uuid().optional() });
/** AI-költségkeret és vészfék (csak admin). */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.budget) await setMonthlyBudget(b.data.budget);
  if (b.data.resume) await resumeAi();
  if (b.data.mode) await setAiMode(b.data.mode);
  if (b.data.revokeKey) await revokeIngestKey(b.data.revokeKey, u.id);
  if (b.data.newKey !== undefined) {
    const k = await createIngestKey(u.id, b.data.newKey || 'Chat (Claude)');
    return Response.json({ ok: true, key: k.key });     // a kulcs csak most látszik egyszer – utána csak a hash-e van meg
  }
  await audit({ userId: u.id, action: 'settings_changed', entityType: 'settings', details: { aiBudget: b.data.budget, resume: b.data.resume, mode: b.data.mode } });
  return Response.json({ ok: true });
}, { admin: true });
