import { badId, route } from '@/lib/http';
import { imageBytes } from '@/lib/qa-files';

/** A feltöltött kép (csak jogosultnak): soha nem fut le, nem tölt be semmit, nem gyorsítótárazható nyilvánosan. */
export const GET = route<{ params: Promise<{ id: string; fileId: string }> }>(async (_req, u, { params }) => {
  const { id, fileId } = await params;
  const f = badId(id) || badId(fileId) ? null : await imageBytes(id, fileId, u);
  if (!f) return Response.json({ error: 'Nincs ilyen kép.' }, { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: {
    'content-type': f.mime, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=300',
  } });
});
