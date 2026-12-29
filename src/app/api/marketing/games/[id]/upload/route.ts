import { badId, body, route } from '@/lib/http';
import { beginUpload, UploadInput } from '@/lib/video-store';

/** Videó feltöltésének indítása: rövid életű cím, amelyre a böngésző közvetlenül tölt fel. Admin / Csapattag. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = UploadInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  return Response.json(await beginUpload(id, b.data, u));
});
