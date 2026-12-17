import { authIngest } from '@/lib/ingest';
import { ingestMerges, MergeIngest, mergesForChat } from '@/lib/game-merge-ai';

/**
 * Duplikált játék-adatlapok (Dani 2026-12-17: „ezt nem nekem kellene megállapítani, hanem az agentnek”) – csak betöltési kulccsal.
 * GET: a nyitott összevonási javaslatok mindkét adatlap adataival. POST: {items:[{id, verdict, reason, evidence}]} –
 * „ugyanaz” (bizonyítékkal) → az app összevonja; „kulon” → külön maradnak; „bizonytalan” → az ember dönt. Levelet nem küld.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await mergesForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = MergeIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestMerges(b.data, a.keyId)) });
}
