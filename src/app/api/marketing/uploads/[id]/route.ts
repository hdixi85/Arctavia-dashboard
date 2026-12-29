import { badId, route } from '@/lib/http';
import { completeUpload } from '@/lib/video-store';

/** A böngésző jelzi, hogy a fájl feltöltése kész: a szerver ellenőrzi, és átnézésre teszi. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Hibás azonosító.' }, { status: 400 });
  return Response.json(await completeUpload(id, u));
});
