import { authIngest } from '@/lib/ingest';
import { ingestSocial, SocialIngest, socialForChat } from '@/lib/social';

export const maxDuration = 120;
/** Social Inbox → Claude: a váró kommentek / üzenetek (csak AI-engedélyezett fiókból) + szabályok. Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await socialForChat());
}
/** A Claude prioritása, összefoglalója és válaszjavaslata – az app ellenőrzi; semmi nem megy ki (kézi átadás). Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = SocialIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestSocial(b.data.items)) });
}
