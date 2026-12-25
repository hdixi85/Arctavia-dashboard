import { z } from 'zod';
import { addAsset, AssetInput, updateAsset } from '@/lib/marketing-plan';
import { badId, body, route } from '@/lib/http';

type P = { params: Promise<{ id: string }> };
const Patch = z.object({ id: z.string().uuid(), rightsOk: z.boolean().optional(), archive: z.literal(true).optional() });
/** Anyag (videó / kép linkje) felvétele. A fájlt az app nem tárolja. */
export const POST = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = AssetInput.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Adj meg nevet és érvényes https-linket.' }, { status: 400 });
  return Response.json({ ok: true, id: await addAsset(id, b.data, u) });
});
/** Felhasználási jog jóváhagyása / visszavonása, anyag levétele a listáról. */
export const PUT = route<P>(async (req, u, { params }) => {
  const { id } = await params;
  const b = Patch.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  await updateAsset(id, b.data.id, { rightsOk: b.data.rightsOk, archive: b.data.archive }, u);
  return Response.json({ ok: true });
});
