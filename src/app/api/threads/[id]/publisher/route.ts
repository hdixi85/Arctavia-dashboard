import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { decide, DIMS, overrideDim, setBusinessNa, setProfile, setRights } from '@/lib/publisher-score';

const DIM_KEYS = DIMS.map((d) => d.key) as [(typeof DIMS)[number]['key'], ...(typeof DIMS)[number]['key'][]];
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('decide'), decision: z.enum(['kell', 'nem_kell', 'tovabbi_adat']), reason: z.string().max(1000).default('') }),
  z.object({ action: z.literal('profile'), profile: z.enum(['premium', 'automatizalt']) }),
  z.object({ action: z.literal('rights'), ok: z.boolean() }),
  z.object({ action: z.literal('business_na'), text: z.string().max(500) }),
  z.object({ action: z.literal('override'), key: z.enum(DIM_KEYS), rating: z.number().int().min(0).max(10).nullable(), reason: z.string().max(300).default('') }),
]);

/** V1.8 9. döntési kártya – csak admin. Levelet nem küld; minden művelet naplózott, a korábbi értékelés megmarad. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const a = b.data;
  if (a.action === 'decide') return Response.json({ ok: true, ...(await decide(id, a.decision, a.reason, u.id)) });
  if (a.action === 'profile') return Response.json({ ok: true, ...(await setProfile(id, a.profile, u.id)) });
  if (a.action === 'rights') { await setRights(id, a.ok, u.id); return Response.json({ ok: true }); }
  if (a.action === 'business_na') { await setBusinessNa(id, a.text, u.id); return Response.json({ ok: true }); }
  return Response.json({ ok: true, ...(await overrideDim(id, a.key, a.rating, a.reason, u.id)) });
}, { admin: true });
