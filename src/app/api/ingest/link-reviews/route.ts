import { z } from 'zod';
import { authIngest } from '@/lib/ingest';
import { decideLinkReview, linkReviewsForChat } from '@/lib/project-links';
import { ConflictError } from '@/lib/errors';

/**
 * „Lehet, hogy rossz projekt” – a chat (Claude) dönt Dani kérésére (2026-12-13): Leválasztom / Marad.
 * Csak betöltési kulccsal; levelet nem küld, nem töröl semmit (a leválasztás kézzel visszakapcsolható). Bizonytalan esetben a chat nem dönt.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json({ items: await linkReviewsForChat() });
}

const Body = z.object({ decisions: z.array(z.object({ threadId: z.string().uuid(), outcome: z.enum(['levalaszt', 'marad']), reason: z.string().trim().min(3).max(300) })).min(1).max(100) });

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  const results: { threadId: string; ok: boolean; error?: string }[] = [];
  for (const d of b.data.decisions) {
    try { await decideLinkReview(d.threadId, d.outcome, null, { chat: { keyId: a.keyId, reason: d.reason } }); results.push({ threadId: d.threadId, ok: true }); }
    catch (e) { results.push({ threadId: d.threadId, ok: false, error: e instanceof ConflictError ? e.message : 'Váratlan hiba.' }); if (!(e instanceof ConflictError)) console.error(e); }
  }
  return Response.json({ ok: true, results });
}
