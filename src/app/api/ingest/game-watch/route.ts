import { ingestWatch, watchForChat, WatchIngest } from '@/lib/game-watch';
import { authIngest } from '@/lib/ingest';

export const maxDuration = 120;
/** Játékfigyelő – csak betöltési kulccsal (külső AI mód). GET: az esedékes saját játékok; POST: a webes említések (az idézetet az app az oldalon ellenőrzi). Semmire nem válaszol. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await watchForChat());
}
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = WatchIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestWatch(b.data, a.keyId)) });
}
