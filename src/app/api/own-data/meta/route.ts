import { z } from 'zod';
import { body, route } from '@/lib/http';
import { createUploaderKey, ingestMeta, metaView, nameMetaApp, revokeUploaderKey, setMetaAuto, setMetaDaily } from '@/lib/meta-sales';
import { MAX_META_BYTES, MetaFileError } from '@/lib/own-data/meta-daily';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('auto'), on: z.boolean(), note: z.string().max(500).default('') }),
  z.object({ action: z.literal('napi'), on: z.boolean() }),
  z.object({ action: z.literal('fajl'), data: z.string().max(Math.ceil(MAX_META_BYTES / 3) * 4 + 8) }),
  z.object({ action: z.literal('kulcs'), label: z.string().max(60).default('') }),
  z.object({ action: z.literal('kulcs_vissza'), id: z.uuid() }),
  z.object({ action: z.literal('nev'), appId: z.string().regex(/^\d{1,30}$/), name: z.string().trim().min(1).max(120) }),
]);

/** Meta saját eladások (napi) – BIZALMAS, csak admin. */
export const GET = route(async () => Response.json(await metaView()), { admin: true });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés (a fájl legfeljebb 10 MB).' }, { status: 400 });
  const a = b.data;
  try {
    if (a.action === 'fajl') return Response.json({ ok: true, ...(await ingestMeta(Buffer.from(a.data, 'base64'), { by: u.id, source: 'kezi' })) });
    if (a.action === 'auto') await setMetaAuto(a.on, a.note, u.id);
    if (a.action === 'napi') await setMetaDaily(a.on, u.id);
    if (a.action === 'kulcs') return Response.json({ ok: true, ...(await createUploaderKey(u.id, a.label)) });
    if (a.action === 'kulcs_vissza') await revokeUploaderKey(a.id, u.id);
    if (a.action === 'nev') await nameMetaApp(a.appId, a.name, u.id);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof MetaFileError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}, { admin: true });
