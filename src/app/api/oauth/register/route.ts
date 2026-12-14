import { q1 } from '@/lib/db';
import { mcpEnabled, registerClient } from '@/lib/mcp/oauth';
import { noStore } from '@/lib/mcp/origin';

/** Automatikus kliens-regisztráció (RFC 7591) – a Claude hívja, amikor a csatlakozót hozzáadják. Csak bekapcsolt csatlakozónál. */
export async function POST(req: Request) {
  const fail = (error: string, error_description: string, status = 400) => Response.json({ error, error_description }, { status, headers: noStore });
  if (!(await mcpEnabled())) return fail('access_denied', 'A Claude-csatlakozó nincs bekapcsolva (Arctavia Desk → Beállítások → Claude-csatlakozó).', 403);
  const recent = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mcp_clients WHERE created_at > now() - interval '1 day'`);
  if ((recent?.n ?? 0) >= 50) return fail('temporarily_unavailable', 'Túl sok regisztráció – próbáld később.', 429);
  let b: unknown = null;
  try { b = await req.json(); } catch { return fail('invalid_client_metadata', 'JSON kérés szükséges.'); }
  try {
    const c = await registerClient(b);
    return Response.json({ ...c, client_id_issued_at: Math.floor(Date.now() / 1000), token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, { status: 201, headers: noStore });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return fail(err.code === 'invalid_redirect_uri' ? 'invalid_redirect_uri' : 'invalid_client_metadata', err.message ?? 'Hibás kérés.');
  }
}
