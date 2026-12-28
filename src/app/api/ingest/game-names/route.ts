import { GameNamesIn, gameNamesForChat, ingestGameNames } from '@/lib/game-names';
import { authIngest } from '@/lib/ingest';

/** A levélből jött játékok valódi neve (Dani 2026-12-28) – csak betöltési kulccsal; az app ellenőrzi, hogy a név tényleg szerepel a forrásban. Levelet nem küld. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await gameNamesForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = GameNamesIn.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestGameNames(b.data, a.keyId));
}
