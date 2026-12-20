import { authIngest } from '@/lib/ingest';
import { DevOutreachIngest, devOutreachForChat, ingestDevOutreach } from '@/lib/dev-outreach';

export const maxDuration = 120;
/** Az admin által kért fejlesztő-megkeresések, amelyeket a Claude ír meg – szabályokkal. Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await devOutreachForChat());
}

/** A Claude által írt első levél: az app ellenőrzi (szöveg, szám, cím forrással), és piszkozatként menti – semmi nem megy ki. Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = DevOutreachIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestDevOutreach(b.data.items, a.keyId)) });
}
