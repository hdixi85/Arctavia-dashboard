import { authIngest } from '@/lib/ingest';
import { ingestScores, ScoreIngest, scoresForChat } from '@/lib/publisher-score';

/**
 * V1.8 9. Publisher Score – a chat (Claude) pontozza a játékbeküldéseket (külső AI mód), csak betöltési kulccsal.
 * GET: pontozandó szálak (levelek, deck, store-adat) + szempontok, súlyok, küszöbök. POST: szempontonkénti pont idézettel – az app ellenőriz és számol. Levelet NEM küld.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await scoresForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = ScoreIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestScores(b.data, a.keyId)) });
}
