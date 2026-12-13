import { z } from 'zod';
import { requestCommand } from '@/lib/coach';
import { body, route, UUID } from '@/lib/http';

// 5.2 közös utasítássor (több kártyára) – a chat (Claude) dolgozza fel; nem küld semmit.
const Input = z.object({ text: z.string().max(1500), targets: z.array(z.string().regex(UUID)).max(40).default([]) });

export const POST = route(async (req, u) => {
  const p = Input.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  return Response.json({ ok: true, id: await requestCommand(p.data.text, u, p.data.targets) });
});
