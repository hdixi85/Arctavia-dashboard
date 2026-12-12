import { ReviewIngest, ingestReview } from '@/lib/chat-review';
import { authIngest } from '@/lib/ingest';

/** A chat (Claude) ellenőrzései: „Eddig” összefoglalók + negatív jelzések átnézése (ellenőrzéssel; levelet nem küld). Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = ReviewIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try { return Response.json({ ok: true, ...(await ingestReview(b.data, a.keyId)) }); }
  catch (e) { console.error(e); return Response.json({ error: 'Váratlan hiba a betöltésnél.' }, { status: 500 }); }
}
