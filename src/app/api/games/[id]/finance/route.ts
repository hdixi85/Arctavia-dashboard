import { z } from 'zod';
import { computeFinance } from '@/lib/finance';
import { gameMarketEvidence, saveGameFinance, withMarketing } from '@/lib/games/finance';
import { financeDefaults } from '@/lib/projects';
import { FinanceInputSchema } from '@/lib/schemas';
import { badId, body, route } from '@/lib/http';
import { canSendMail } from '@/lib/permissions';

/** Játék üzleti kalkulációja: mentés új verzióként (a szerver is újraszámol). */
const B = z.object({ inputs: FinanceInputSchema, expectedVersion: z.number().int().nullable(), dryRun: z.boolean().optional() });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  // Dani 2026-12-19 (A): üzleti kalkulációt csak Admin és Csapattag ment (a Publisher Score-t is befolyásolja)
  if (!canSendMail(u)) return Response.json({ error: 'Ehhez nincs jogosultságod.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  // a marketingköltés mindig a játék marketingnaplójából jön (a kliens értéke nem számít); a mentett verzió ezt az értéket rögzíti
  const inputs = await withMarketing(id, b.data.inputs);
  const result = computeFinance(inputs, (await financeDefaults()).defaults, await gameMarketEvidence(id));
  if (b.data.dryRun) return Response.json({ result });
  if (result.errors.length) return Response.json({ error: result.errors.join(' '), result }, { status: 400 });
  return Response.json({ version: await saveGameFinance(id, inputs, u.id, b.data.expectedVersion), result });
});
