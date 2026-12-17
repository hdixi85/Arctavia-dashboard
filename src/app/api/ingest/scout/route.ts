import { authIngest } from '@/lib/ingest';
import { ingestScout, scoutForChat, ScoutIngest } from '@/lib/scout-vr';

/**
 * Új vizsgált Quest VR-játékok – csak betöltési kulccsal (külső AI mód). GET: pontozandó / kutatandó játékok (levelezés nélkül).
 * POST: Publisher Score („szerzett / 60”) + a fejlesztő / stúdió profilja forrással (weboldal, korábbi VR-játékok, kiadói kapcsolat, üzleti cím –
 * az app minden idézetet ellenőriz). Levelet és levéltervet NEM ír, és az Érdekel / Nem érdekel döntést nem állítja (az a csapaté).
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
