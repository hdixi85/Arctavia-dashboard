import { z } from 'zod';
import { isValidEmail, parseAddrList } from '@/lib/email';
import { updateDraft } from '@/lib/inbox';
import { badId, body, route } from '@/lib/http';

const Patch = z.object({ version: z.number().int().positive(), body: z.string().max(20000), to: z.string().max(2000), cc: z.string().max(2000), replyAll: z.boolean(), bccOn: z.boolean().optional() });

export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen tervezet.' }, { status: 404 });
  const p = Patch.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  const to = parseAddrList(p.data.to), cc = parseAddrList(p.data.cc);
  const bad = [...to, ...cc].filter((x) => !isValidEmail(x));
  if (bad.length) return Response.json({ error: 'Érvénytelen cím: ' + bad.join(', ') }, { status: 400 });
  if (!to.length) return Response.json({ error: 'Legalább egy címzett kell.' }, { status: 400 });
  const r = await updateDraft(id, p.data.version, { body: p.data.body, to, cc, replyAll: p.data.replyAll, bccOn: p.data.bccOn }, u.id);
  return Response.json({ ok: true, version: r.version });
});
