import { z } from 'zod';
import { body, route } from '@/lib/http';
import { importLinks, MAX_LINK_BYTES } from '@/lib/video-results';

const B = z.object({ source: z.enum(['steam', 'meta']), data: z.string().min(1).max(Math.ceil(MAX_LINK_BYTES / 3) * 4 + 8) });
/** A Steam UTM-riport / a Meta Short Links táblázat feltöltése (base64). BIZALMAS, csak admin. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Üres vagy túl nagy fájl (legfeljebb 3 MB).' }, { status: 400 });
  return Response.json(await importLinks(b.data.source, Buffer.from(b.data.data, 'base64'), u));
}, { admin: true });
