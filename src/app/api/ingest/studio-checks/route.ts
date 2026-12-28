import { authIngest } from '@/lib/ingest';
import { ingestStudioChecks, StudioChecksIn, studioChecksForChat } from '@/lib/studio-check';

/** Hivatalos cégadatok a talált játékok stúdióiról (Dani 2026-12-28) – csak betöltési kulccsal; az app minden idézetet a forrásoldalon ellenőriz. Levelet nem küld. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await studioChecksForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = StudioChecksIn.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestStudioChecks(b.data, a.keyId));
}
