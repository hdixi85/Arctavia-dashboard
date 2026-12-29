import { authIngest } from '@/lib/ingest';
import { ingestUx, uxForChat, UxSuggestionsIn } from '@/lib/ux';

/** Használhatósági elakadások a Claude-nak és a javaslatai vissza – csak betöltési kulccsal. Levelet nem küld, kódot nem módosít. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await uxForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = UxSuggestionsIn.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestUx(b.data));
}
