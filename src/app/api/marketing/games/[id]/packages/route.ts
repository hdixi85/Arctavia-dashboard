import { z } from 'zod';
import { requestPackage, weekOf } from '@/lib/marketing-plan';
import { badId, body, route } from '@/lib/http';

const In = z.object({ week: z.enum(['this', 'next']), note: z.string().trim().max(1000).default('') });
/** Heti csomag kérése a Claude-tól (erre vagy a jövő hétre). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = In.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  return Response.json({ ok: true, id: await requestPackage(id, weekOf(new Date(), b.data.week === 'next' ? 1 : 0), b.data.note, u) });
});
