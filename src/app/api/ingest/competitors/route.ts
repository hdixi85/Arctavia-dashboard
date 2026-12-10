import { authIngest } from '@/lib/ingest';
import { AnalysisResult, ingestAnalysis } from '@/lib/games/review-analysis';

export const maxDuration = 60;
/** A chat által készített versenytárs-elemzés betöltése (ellenőrzéssel: csak a mintában lévő értékelésre hivatkozhat, a számokat az app számolja). */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = AnalysisResult.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try {
    const r = await ingestAnalysis(b.data, a.keyId);
    return Response.json(r, { status: r.ok ? 200 : 422 });
  } catch (e) { console.error(e); return Response.json({ error: 'Váratlan hiba a betöltésnél.' }, { status: 500 }); }
}
