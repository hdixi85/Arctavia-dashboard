import { authIngest, BriefIngest, ingestBriefing } from '@/lib/ingest';

export const maxDuration = 120;
/** A chat által írt összefoglaló + választerv betöltése (ellenőrzéssel; levelet nem küld). Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = BriefIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try { return Response.json({ ok: true, ...(await ingestBriefing(b.data, a.keyId)) }); }
  catch (e) { console.error(e); return Response.json({ error: 'Váratlan hiba a betöltésnél.' }, { status: 500 }); }
}
