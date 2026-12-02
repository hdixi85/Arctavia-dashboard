import { audit } from '@/lib/audit';
import { q1 } from '@/lib/db';
import { processThread } from '@/lib/inbox';
import { badId, route } from '@/lib/http';

/** Kézi kérésre AI-választervezet egy régi („tiszta lap” előtti) levélre is. Nem küld semmit. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  await processThread(id, { ignoreHistory: true });
  const d = await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [id]);
  await audit({ userId: u.id, action: 'draft_requested', entityType: 'thread', entityId: id, details: { created: !!d } });
  return d ? Response.json({ ok: true }) : Response.json({ error: 'Az AI szerint erre nem kell válasz – ha mégis, a „Visszasorolás” gombbal kézi tervezetet kapsz.' }, { status: 409 });
});
