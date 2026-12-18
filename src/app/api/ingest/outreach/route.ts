import { authIngest } from '@/lib/ingest';
import { ingestOutreach, OutreachIngest, outreachForChat } from '@/lib/outreach-requests';

export const maxDuration = 120;
/** A Dani által jóváhagyott („OK”) creatorok megkeresései, amelyeket a Claude ír meg – szabályokkal. Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await outreachForChat());
}

/** A Claude által írt megkeresés: az app ellenőrzi, és piszkozatként menti (semmi nem megy ki). Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = OutreachIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestOutreach(b.data.items)) });
}
