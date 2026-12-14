import { exchangeToken, OAuthError } from '@/lib/mcp/oauth';
import { noStore } from '@/lib/mcp/origin';

/** Token végpont (OAuth 2.1): kód → hozzáférési + frissítő kulcs, illetve frissítés. Nyilvános kliens, PKCE. */
export async function POST(req: Request) {
  const ct = req.headers.get('content-type') ?? '';
  let f: Record<string, string> = {};
  try {
    if (ct.includes('application/x-www-form-urlencoded')) f = Object.fromEntries(new URLSearchParams(await req.text()));
    else if (ct.includes('application/json')) { const j = await req.json(); f = Object.fromEntries(Object.entries(j ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>; }
    else return Response.json({ error: 'invalid_request', error_description: 'Űrlap-kódolt kérés szükséges.' }, { status: 400, headers: noStore });
  } catch { return Response.json({ error: 'invalid_request', error_description: 'Olvashatatlan kérés.' }, { status: 400, headers: noStore }); }
  try {
    return Response.json(await exchangeToken(f), { headers: noStore });
  } catch (e) {
    if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers: noStore });
    console.error('[oauth] token', e instanceof Error ? e.message : e);
    return Response.json({ error: 'server_error' }, { status: 500, headers: noStore });
  }
}
