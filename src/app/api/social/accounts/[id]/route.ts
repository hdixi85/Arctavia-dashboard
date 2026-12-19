import { z } from 'zod';
import { AccountInput, setAiAllowed, updateAccount } from '@/lib/social';
import { badId, body, route } from '@/lib/http';

/** Social fiók módosítása / AI-feldolgozás engedélyezése (indoklással) – csak admin (a lib ellenőrzi). */
const B = z.discriminatedUnion('action', [
  AccountInput.extend({ action: z.literal('update'), active: z.boolean() }),
  z.object({ action: z.literal('ai'), allowed: z.boolean(), note: z.string().max(500).default('') }),
]);
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  if (b.data.action === 'ai') await setAiAllowed(id, b.data.allowed, b.data.note, u);
  else await updateAccount(id, b.data, u);
  return Response.json({ ok: true });
});
