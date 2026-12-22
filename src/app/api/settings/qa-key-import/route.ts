import { z } from 'zod';
import { body, route } from '@/lib/http';
import { keyImportSettings, setKeyImport } from '@/lib/qa-key-import';

/** A levélben kapott tesztkulcs automatikus átvétele a kulcstárba (migráció 109) – csak admin állítja. */
export const GET = route(async () => Response.json(await keyImportSettings()), { admin: true });
const B = z.object({ enabled: z.boolean() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  return Response.json({ ok: true, ...(await setKeyImport(b.data.enabled, u)) });
}, { admin: true });
