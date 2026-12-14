import { z } from 'zod';
import { body, route } from '@/lib/http';
import { checkAuthorize, issueCode } from '@/lib/mcp/oauth';

const B = z.object({ client_id: z.string().max(100), redirect_uri: z.string().max(500), code_challenge: z.string().max(200), code_challenge_method: z.string().max(10),
  response_type: z.string().max(20), state: z.string().max(1000).optional(), allow: z.boolean() });

/** A jóváhagyó oldal gombja: engedélyezés (kód) vagy elutasítás. A válasz a Claude-ra visszairányító cím. */
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const p = b.data;
  const chk = await checkAuthorize(p);
  if (!chk.ok) return Response.json({ error: chk.error }, { status: 400 });
  const back = new URL(p.redirect_uri);
  if (p.allow) back.searchParams.set('code', await issueCode(p, u));
  else back.searchParams.set('error', 'access_denied');
  if (p.state) back.searchParams.set('state', p.state);
  return Response.json({ redirect: back.toString() });
});
