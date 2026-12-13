import { z } from 'zod';
import { decideLinkReview } from '@/lib/project-links';
import { badId, body, route } from '@/lib/http';

// „Lehet, hogy rossz projekt” – döntés: Marad / Leválasztom (ingyenes levelezőcím miatti téves kapcsolás javítása).
const Input = z.object({ outcome: z.enum(['marad', 'levalaszt']) });

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const a = Input.safeParse(await body(req));
  if (!a.success) return Response.json({ error: 'Érvénytelen művelet.' }, { status: 400 });
  await decideLinkReview(id, a.data.outcome, u.id);
  return Response.json({ ok: true });
});
