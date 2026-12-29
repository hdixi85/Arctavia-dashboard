import { route } from '@/lib/http';
import { importLinks, MAX_LINK_BYTES } from '@/lib/video-results';

/** A Steam UTM-riport / a Meta Short Links táblázat feltöltése (nyers fájl a törzsben). BIZALMAS, csak admin. */
export const POST = route(async (req, u) => {
  const source = new URL(req.url).searchParams.get('source');
  if (source !== 'steam' && source !== 'meta') return Response.json({ error: 'Melyik fájl ez: Steam vagy Meta?' }, { status: 400 });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_LINK_BYTES) return Response.json({ error: 'Túl nagy fájl.' }, { status: 413 });
  return Response.json(await importLinks(source, Buffer.from(await req.arrayBuffer()), u));
}, { admin: true });
