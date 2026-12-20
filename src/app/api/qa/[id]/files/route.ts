import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { addImage, addLink, listFiles, removeFile } from '@/lib/qa-files';

type Ctx = { params: Promise<{ id: string }> };
/** Csatolmányok listája (a feladat tesztelője, ill. Admin / Csapattag). */
export const GET = route<Ctx>(async (_req, u, { params }) => {
  const { id } = await params;
  const files = badId(id) ? null : await listFiles(id, u);
  if (!files) return Response.json({ error: 'Nincs ilyen feladat.' }, { status: 404 });
  return Response.json({ files });
});

// a base64 kb. 4/3-szoros: 2 MB kép ≈ 2,8 millió karakter
const B = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('kep'), name: z.string().max(200), data: z.string().max(2_900_000), note: z.string().max(300).optional() }),
  z.object({ kind: z.enum(['video', 'hibajegy']), url: z.string().max(500), note: z.string().max(300).optional() }),
]);
/** Új csatolmány – csak a kijelölt tesztelő, nyitott feladatnál. */
export const POST = route<Ctx>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hibás kérés (a kép legfeljebb 2 MB lehet).' }, { status: 400 });
  const r = b.data.kind === 'kep' ? await addImage(id, u, { name: b.data.name, base64: b.data.data, note: b.data.note })
    : await addLink(id, u, { kind: b.data.kind, url: b.data.url, note: b.data.note });
  return Response.json({ ok: true, ...r });
});

/** Törlés (csak az appból) – a kijelölt tesztelő, nyitott feladatnál. */
export const DELETE = route<Ctx>(async (req, u, { params }) => {
  const { id } = await params;
  const fileId = new URL(req.url).searchParams.get('file') ?? '';
  if (badId(id) || badId(fileId)) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  await removeFile(id, fileId, u);
  return Response.json({ ok: true });
});
