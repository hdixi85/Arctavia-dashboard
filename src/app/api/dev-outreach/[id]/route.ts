import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { notInterestedDev, retryDevOutreach, sendDevOutreach, stopDevAuto, unqueueDevOutreach, updateDevOutreach } from '@/lib/dev-outreach';

const Edit = z.object({ expectedVersion: z.number().int(), subject: z.string().max(140).optional(), body: z.string().max(5000).optional(), toEmail: z.string().trim().max(200).nullable().optional() });
const Act = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), version: z.number().int() }),
  z.object({ action: z.literal('nem_erdekel') }),
  z.object({ action: z.literal('unqueue') }),
  z.object({ action: z.literal('auto_stop') }),
  z.object({ action: z.literal('retry'), toEmail: z.string().trim().email().max(200) }),
]);
const adminOnly = () => Response.json({ error: 'Fejlesztő-megkeresést egyelőre csak admin kezel.' }, { status: 403 });

/** Átírás (szöveg / cím): új verzió – az „Elküldöm” mindig a látott verzióra vonatkozik. Csak admin. */
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin') return adminOnly();
  const { id } = await params;
  const b = Edit.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const { expectedVersion, ...p } = b.data;
  return Response.json({ ok: true, version: await updateDevOutreach(id, expectedVersion, { ...p, toEmail: p.toEmail === undefined ? undefined : p.toEmail || null }, u.id) });
});

/** „Elküldöm” (sorba áll, a worker küldi) · „Nem érdekel” (lekerül, nem tiltólista) · kivétel a sorból · visszapattant után új cím. Csak admin. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  if (u.role !== 'admin') return adminOnly();
  const { id } = await params;
  const b = Act.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const a = b.data;
  if (a.action === 'send') return Response.json({ ok: true, ...(await sendDevOutreach(id, a.version, u.id)) });
  if (a.action === 'nem_erdekel') { await notInterestedDev(id, u.id); return Response.json({ ok: true }); }
  if (a.action === 'auto_stop') { await stopDevAuto(id, u.id); return Response.json({ ok: true }); }
  if (a.action === 'unqueue') { await unqueueDevOutreach(id, u.id); return Response.json({ ok: true }); }
  return Response.json({ ok: true, id: await retryDevOutreach(id, a.toEmail, u.id) });
});
