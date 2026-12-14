import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { listGrants, mcpEnabled, revokeGrant, setMcpEnabled } from '@/lib/mcp/oauth';

/** Claude-csatlakozó: állapot + hozzáférések (GET), be/ki (PUT), hozzáférés visszavonása (DELETE ?id=) – csak admin. */
export const GET = route(async (_req, u) => Response.json({ on: await mcpEnabled(), grants: await listGrants(u) }), { admin: true });
const B = z.object({ on: z.boolean() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen érték.' }, { status: 400 });
  await setMcpEnabled(b.data.on, u.id);
  return Response.json({ ok: true });
}, { admin: true });
export const DELETE = route(async (req, u) => {
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (badId(id)) return Response.json({ error: 'Érvénytelen azonosító.' }, { status: 400 });
  await revokeGrant(id, u);
  return Response.json({ ok: true });
}, { admin: true });
