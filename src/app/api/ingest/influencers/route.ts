import { authIngest, InfIngest, influencersForChat, ingestInfluencers } from '@/lib/ingest';

export const maxDuration = 120;
/** A chatre váró creator-keresések + a szabályok és a betöltési formátum (az esti ütemezett futásnak). Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await influencersForChat());
}

/** A chatben gyűjtött, forrással ellenőrzött creator-lista betöltése (csomag; opcionálisan egy rögzített kérés teljesítése). Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = InfIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try { return Response.json({ ok: true, ...(await ingestInfluencers(b.data, a.keyId)) }); }
  catch (e) { const m = (e as Error).message; console.error(e); return Response.json({ error: (e as Error).name === 'ConflictError' ? m : 'Váratlan hiba a betöltésnél.' }, { status: 400 }); }
}
