import { z } from 'zod';
import { addContact, removeContact } from '@/lib/creators';
import { badId, body, route, UUID } from '@/lib/http';

const B = z.object({ kind: z.enum(['x', 'instagram', 'discord', 'tiktok', 'egyeb']), value: z.string().min(1).max(200), url: z.string().max(300).optional(), source: z.string().max(300).optional() });
/** Üzenetküldő kontakt felvétele (nyilvánosan megadott, forrással). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Add meg a csatornát és a felhasználónevet / linket.' }, { status: 400 });
  return Response.json({ ok: true, id: await addContact(id, b.data, u.id) });
});
const D = z.object({ contactId: z.string().regex(UUID) });
export const DELETE = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = D.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await removeContact(id, b.data.contactId, u.id);
  return Response.json({ ok: true });
});
