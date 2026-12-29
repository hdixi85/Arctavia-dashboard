import { z } from 'zod';
import { chatRunText, maybeStartChatRun } from '@/lib/chat-run';
import { badId, body, route } from '@/lib/http';
import { chooseLead, undoLead } from '@/lib/lead-choice';

const B = z.object({ choice: z.enum(['tovabb', 'elutasit']).nullable(), desk: z.boolean().optional() });
/** Kiemelt lehetőség húzása (Dani 2026-12-25): jobbra = érdekel, a Játékok közé kerül (desk: true – az Asztalra is, a „Kell” utáni gombról), balra = elutasító levél 10 perc visszavonható várakozással; null = visszavonás. Csak admin. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (!b.data.choice) { await undoLead(id, u); return Response.json({ ok: true }); }
  const s = await chooseLead(id, b.data.choice, u, { desk: b.data.desk });
  // a hiányzó levelet a Claude rögtön írja (10 percenként legfeljebb egy indítás), különben a következő ütemezett futás
  const run = s.status === 'level_keszul' ? await maybeStartChatRun(u.id).catch(() => null) : null;
  return Response.json({ ok: true, text: s.text, run: run ? chatRunText(run) : null });
}, { admin: true });
