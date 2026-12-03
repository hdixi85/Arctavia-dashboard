import { generateContents } from '@/lib/marketing';
import { badId, route } from '@/lib/http';

/** Tartalom az öt csatornára (tervezet; a jóváhagyottat nem írja felül). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  try { await generateContents(id, u.id); return Response.json({ ok: true }); }
  catch (e) { if ((e as Error).name === 'ConflictError') throw e; return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 }); }
});
