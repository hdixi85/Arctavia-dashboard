import { authIngest } from '@/lib/ingest';
import { ingestScout, scoutForChat, ScoutIngest } from '@/lib/scout-vr';

/**
 * Új vizsgált VR-játékok – csak betöltési kulccsal (külső AI mód). GET: pontozandó / kutatandó játékok + „Érdekel” utáni levéltervek.
 * POST: Publisher Score + a fejlesztő / stúdió profilja forrással (az app minden idézetet ellenőriz), levélterv. Levelet NEM küld.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await scoutForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = ScoutIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestScout(b.data, a.keyId)) });
}
