import { authIngest } from '@/lib/ingest';
import { monthlyPayload } from '@/lib/monthly-report';

/** A chatnek: egy havi elemzés tényei (bizalmas saját adat), szabályai és kimeneti formája. Csak betöltési kulccsal. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: 'Érvénytelen azonosító.' }, { status: 400 });
  const p = await monthlyPayload(id);
  return p ? Response.json(p) : Response.json({ error: 'Nincs ilyen, a chatre váró elemzés.' }, { status: 404 });
}
