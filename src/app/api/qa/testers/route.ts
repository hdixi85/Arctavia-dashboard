import { z } from 'zod';
import { body, route } from '@/lib/http';
import { isQaManager } from '@/lib/permissions';
import { DEVICE_LABEL, saveProfile, testerCandidates } from '@/lib/qa-auto';

/** Tesztelők profilja az automatikus kiosztáshoz – Admin / Csapattag. */
export const GET = route(async (_req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  return Response.json({ testers: await testerCandidates() });
});

const B = z.object({
  userId: z.string().uuid(),
  devices: z.array(z.string().refine((d) => d in DEVICE_LABEL)).max(10).optional(),
  vrExperience: z.enum(['kezdo', 'halado', 'profi']).optional(),
  genres: z.array(z.string().max(40)).max(12).optional(),
  available: z.boolean().optional(),
  maxOpen: z.number().int().min(1).max(10).optional(),
});
/** Profil mentése: Admin / Csapattag bárkiét; a tesztelő a sajátjánál csak azt, hogy ráér-e. */
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  const { userId, ...p } = b.data;
  await saveProfile(userId, p, u);
  return Response.json({ ok: true });
});
