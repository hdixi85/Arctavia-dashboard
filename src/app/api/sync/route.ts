import { audit } from '@/lib/audit';
import { syncInbox } from '@/lib/inbox';
import { route } from '@/lib/http';
export const POST = route(async (_req, u) => {
  let r;
  try { r = await syncInbox(); }
  catch (e) { return Response.json({ error: 'A levelek lekérése nem sikerült: ' + (e as Error).message.slice(0, 200) }, { status: 502 }); }
  await audit({ userId: u.id, action: 'sync_manual', entityType: 'mailbox', details: r });
  return Response.json(r);
});
