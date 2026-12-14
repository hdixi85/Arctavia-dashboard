import { protectedResourceMetadata, publicOrigin } from '@/lib/mcp/origin';

export const dynamic = 'force-dynamic';
/** OAuth védett erőforrás leírója (RFC 9728) – a Claude ebből tudja, hol kell belépni. */
export async function GET(req: Request) { return Response.json(protectedResourceMetadata(publicOrigin(req))); }
