import { z } from 'zod';
import { createMeeting, meetingDefaults } from '@/lib/meetings';
import { badId, body, route } from '@/lib/http';

/** Meeting űrlap alapértékei: időpont a levelezésből (ha szó szerint szerepel), résztvevők. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  return Response.json(await meetingDefaults(id));
});

const M = z.object({
  title: z.string().max(200), date: z.string(), time: z.string(), timeZone: z.string().max(60), durationMin: z.number().int().min(10).max(240),
  attendees: z.array(z.string().max(200)).max(12), requestKey: z.string().min(8).max(80),
});
/** Létrehozás csak kifejezett jóváhagyásra (a felületen „Létrehozás és meghívó küldése”). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = M.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  return Response.json({ ok: true, meeting: await createMeeting(id, b.data, u.id) });
});
