import { authorizationServerMetadata, publicOrigin } from '@/lib/mcp/origin';

export const dynamic = 'force-dynamic';
/** OAuth engedélyező szerver leírója (RFC 8414). */
export async function GET(req: Request) { return Response.json(authorizationServerMetadata(publicOrigin(req))); }
