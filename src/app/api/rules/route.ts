import { z } from 'zod';
import { createRule, listRules } from '@/lib/coach';
import { body, route } from '@/lib/http';

// 5.2 válaszszabályok: közös (csak admin aktiválja) és személyes.
export const GET = route(async (_req, u) => Response.json({ rules: await listRules(u.id) }));

const Input = z.object({ text: z.string().max(500), scope: z.string().max(200).default(''), exceptions: z.string().max(300).default(''), kind: z.enum(['vallalati', 'szemelyes']) });
export const POST = route(async (req, u) => {
  const p = Input.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  return Response.json({ ok: true, id: await createRule(u, p.data) });
});
