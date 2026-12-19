import { z } from 'zod';
import { computeFinance } from '@/lib/finance';
import { financeDefaults, saveFinance } from '@/lib/projects';
import { FinanceInputSchema } from '@/lib/schemas';
import { q1 } from '@/lib/db';
import { badId, body, route } from '@/lib/http';
import { canSendMail } from '@/lib/permissions';

const B = z.object({ inputs: FinanceInputSchema, expectedVersion: z.number().int().nullable(), dryRun: z.boolean().optional() });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  // Dani 2026-12-19 (A): üzleti kalkulációt csak Admin és Csapattag ment (a Publisher Score-t is befolyásolja)
  if (!canSendMail(u)) return Response.json({ error: 'Ehhez nincs jogosultságod.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet: ' + (b.error?.issues.map((i) => i.path.join('.')).join(', ') ?? '') }, { status: 400 });
  const p = await q1<{ market_evidence: 'nincs' | 'gyenge' | 'kozepes' | 'eros' }>('SELECT market_evidence FROM projects WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!p) return Response.json({ error: 'Nincs ilyen projekt.' }, { status: 404 });
  const { defaults } = await financeDefaults();
  // projektnek nincs marketingnaplója (az játékonként van) – a kliens által küldött marketingösszeg nem számít
  const inputs = { ...b.data.inputs, marketingHuf: null, marketingRecoupable: false };
  const result = computeFinance(inputs, defaults, p.market_evidence);   // előnézet: mentés nélkül is újraszámol
  if (b.data.dryRun) return Response.json({ result });
  if (result.errors.length) return Response.json({ error: result.errors.join(' '), result }, { status: 400 });
  const version = await saveFinance(id, inputs, u.id, b.data.expectedVersion);
  return Response.json({ version, result });
});
