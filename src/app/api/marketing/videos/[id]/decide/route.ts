import { badId, body, route } from '@/lib/http';
import { baseUrl } from '@/lib/mail/gmail-oauth';
import { DecideInput, decideVideo } from '@/lib/marketing-video';

/** Döntés a videóról: jóváhagyás vagy elutasítás. Admin vagy a játék felelős marketingese (a lib ellenőrzi). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = DecideInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  return Response.json(await decideVideo(id, b.data, u, baseUrl(req)));
});
