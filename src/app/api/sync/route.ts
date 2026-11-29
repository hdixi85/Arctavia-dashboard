import { audit } from '@/lib/audit';
import { syncInbox } from '@/lib/inbox';
import { route } from '@/lib/http';
export const POST = route(async (_req, u) => {
  const r = await syncInbox();
  await audit({ userId: u.id, action: 'sync_manual', entityType: 'mailbox', details: r });
  return Response.json(r);
});
