import { GameIntelIn, gameIntelForChat, ingestGameIntel } from '@/lib/game-intel';
import { authIngest } from '@/lib/ingest';

/** „Amit eddig megtudtunk” (Dani 2026-12-29): levelek + képek kiolvasása, a játék előélete, tanács az Asztalhoz – csak betöltési kulccsal; az app ellenőriz. Levelet nem küld. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await gameIntelForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = GameIntelIn.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestGameIntel(b.data, a.keyId));
}
