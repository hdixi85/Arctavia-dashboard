import { authIngest } from '@/lib/ingest';
import { ConflictError } from '@/lib/errors';
import { scoreStats } from '@/lib/ps-stats';
import { ingestScores, ScoreIngest, scoresForChat } from '@/lib/publisher-score';

/**
 * V1.8 9. Publisher Score – a chat (Claude) pontozza a játékbeküldéseket (külső AI mód), csak betöltési kulccsal.
 * GET: pontozandó szálak (levelek, deck, store-adat) + szempontok, súlyok, küszöbök. POST: szempontonkénti pont idézettel – az app ellenőriz és számol. Levelet NEM küld.
 * GET ?stat=1: név nélküli részpont-statisztika a súlyok / határok ellenőrzéséhez (csak admin kulcsával, csak olvas).
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  if (new URL(req.url).searchParams.get('stat') === '1') {
    try {
      return Response.json(await scoreStats(a.keyId));
    } catch (e) {
      if (e instanceof ConflictError) return Response.json({ error: e.message }, { status: 403 });
      throw e;
    }
  }
  return Response.json(await scoresForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = ScoreIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestScores(b.data, a.keyId)) });
}
