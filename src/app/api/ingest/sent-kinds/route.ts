import { authIngest } from '@/lib/ingest';
import { ingestSentKinds, SENT_KIND_RULES, SentKindIngest, sentToClassify } from '@/lib/sent-kinds';

/**
 * Kimenő leveleink besorolása (Dani 2026-12-20) – csak betöltési kulccsal (külső AI mód). GET: a besorolásra váró levelek + szabályok.
 * POST: {items:[{providerMessageId, kind, quote}]} – az app az idézetet ellenőrzi. Levelet nem küld.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json({ items: await sentToClassify(30), rules: SENT_KIND_RULES, submit: '/api/ingest/sent-kinds' });
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = SentKindIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestSentKinds(b.data, a.keyId));
}
