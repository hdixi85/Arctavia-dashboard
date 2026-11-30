import { audit } from '@/lib/audit';
import { deleteSecret } from '@/lib/secrets';
import { mailProvider } from '@/lib/mail';
import { route } from '@/lib/http';
export const POST = route(async (_req, u) => {
  await deleteSecret('gmail');
  (mailProvider() as { resetToken?: () => void }).resetToken?.();
  await audit({ userId: u.id, action: 'gmail_disconnected', entityType: 'settings' });
  return Response.json({ ok: true });
}, { admin: true });
