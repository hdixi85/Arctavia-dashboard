import QRCode from 'qrcode';
import { z } from 'zod';
import { body, route } from '@/lib/http';
import { confirmEnroll, disableMfa, mfaStatus, regenerateRecovery, startEnroll } from '@/lib/mfa';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('confirm'), code: z.string().min(6).max(10) }),
  z.object({ action: z.literal('disable'), password: z.string().min(1).max(200), code: z.string().min(6).max(20) }),
  z.object({ action: z.literal('recovery'), code: z.string().min(6).max(20) }),
]);

/** Saját kétlépcsős belépés: állapot, bekapcsolás (kulcs + megerősítés), kikapcsolás, új tartalékkódok. Bármely bejelentkezett felhasználó. */
export const GET = route(async (_req, u) => Response.json(await mfaStatus(u.id)));
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const d = b.data;
  if (d.action === 'start') {
    const e = await startEnroll(u.id);
    // QR-kép (PNG data URL) a számítógépes beállításhoz; telefonon az otpauth-link nyitja meg a hitelesítő appot
    return Response.json({ ok: true, ...e, qr: await QRCode.toDataURL(e.uri, { margin: 1, width: 220 }) });
  }
  if (d.action === 'confirm') return Response.json({ ok: true, recoveryCodes: await confirmEnroll(u.id, d.code) });
  if (d.action === 'disable') { await disableMfa(u.id, d.password, d.code); return Response.json({ ok: true }); }
  return Response.json({ ok: true, recoveryCodes: await regenerateRecovery(u.id, d.code) });
});
