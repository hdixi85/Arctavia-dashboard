import { verifyAccess } from '@/lib/mcp/oauth';
import { publicOrigin, resourceMetadataUrl } from '@/lib/mcp/origin';
import { handleRpc } from '@/lib/mcp/server';

export const dynamic = 'force-dynamic';
const ALLOWED_ORIGINS = ['https://claude.ai', 'https://claude.com'];

/** A Claude-csatlakozó (MCP, Streamable HTTP, csak JSON-válasz). Belépés: Bearer kulcs az OAuth-ból; kikapcsolt csatlakozónál 401. */
export async function POST(req: Request) {
  const origin = publicOrigin(req);
  const o = req.headers.get('origin');
  if (o && o !== origin && !ALLOWED_ORIGINS.includes(o)) return Response.json({ error: 'Tiltott origin.' }, { status: 403 });
  const u = await verifyAccess(req.headers.get('authorization'));
  if (!u) return Response.json({ error: 'invalid_token', error_description: 'Belépés szükséges.' }, { status: 401,
    headers: { 'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl(origin)}"` } });
  let msg: unknown;
  try { msg = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 }); }
  const out = await handleRpc(msg, u);
  if (out === null) return new Response(null, { status: 202 });
  return Response.json(out, { headers: { 'Cache-Control': 'no-store' } });
}
const notAllowed = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });
export const GET = notAllowed;
export const DELETE = notAllowed;
