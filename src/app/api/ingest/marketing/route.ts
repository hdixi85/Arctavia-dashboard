import { authIngest } from '@/lib/ingest';
import { ingestMarketing, MarketingIngest, marketingForChat } from '@/lib/marketing-plan';

export const maxDuration = 120;
/** Marketing → Claude: a váró profil-javaslatok, heti csomagok és átírások (tényekkel, szabályokkal). Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await marketingForChat());
}
/** A Claude posztjai – az app tételenként ellenőrzi; semmi nem megy ki (ember hagyja jóvá és teszi ki). Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = MarketingIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestMarketing(b.data)) });
}
