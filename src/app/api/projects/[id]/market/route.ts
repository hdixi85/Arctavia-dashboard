import { requestAnalysis } from '@/lib/market';
import { badId, route } from '@/lib/http';
import { audit } from '@/lib/audit';

/** Piacelemzés indítása (csak gombnyomásra) – a háttérfolyamat futtatja le, a kész eredményről értesítés megy. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen projekt.' }, { status: 400 });
  const r = await requestAnalysis(id, u.id);
  await audit({ userId: u.id, action: 'piacelemzes_inditva', entityType: 'project', entityId: id, details: { version: r.version } }).catch(() => {});
  return Response.json({ ok: true, ...r });
});
