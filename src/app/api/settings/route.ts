import { z } from 'zod';
import { audit } from '@/lib/audit';
import { isValidEmail } from '@/lib/email';
import { resetSendAsCache } from '@/lib/send';
import { setSetting } from '@/lib/settings';
import { body, route } from '@/lib/http';

const B = z.object({ fromAddress: z.string().max(200), bccAddress: z.string().max(200), copyMode: z.enum(['cc', 'bcc']).optional() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  // Érvénytelen érték is menthető (pl. ideiglenesen üres BCC) – ilyenkor a küldés blokkolva lesz, ezt a felület jelzi.
  await setSetting('mail_from_address', b.data.fromAddress.trim(), u.id);
  await setSetting('mail_bcc_address', b.data.bccAddress.trim(), u.id);
  if (b.data.copyMode) await setSetting('mail_copy_mode', b.data.copyMode, u.id);   // Márk: CC vagy BCC (egyszerre csak az egyik)
  resetSendAsCache();
  await audit({ userId: u.id, action: 'settings_changed', entityType: 'settings', details: { ...b.data, fromValid: isValidEmail(b.data.fromAddress), bccValid: isValidEmail(b.data.bccAddress) } });
  return Response.json({ ok: true });
}, { admin: true });
