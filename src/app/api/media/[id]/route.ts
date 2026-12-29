import { badId, route } from '@/lib/http';
import { fileUrl } from '@/lib/video-store';

/** Feltöltött videó lejátszása / letöltése: egy órás, aláírt címre irányít. Admin / Csapattag. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Hibás azonosító.' }, { status: 400 });
  return new Response(null, { status: 302, headers: { location: await fileUrl(id, new URL(req.url).searchParams.get('letoltes') === '1'), 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' } });
});
