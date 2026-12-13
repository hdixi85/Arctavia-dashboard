import { z } from 'zod';
import { authIngest } from '@/lib/ingest';
import { decideGameReview, gameReviewsForChat } from '@/lib/project-links';
import { ConflictError } from '@/lib/errors';

/**
 * Rossz játék-hozzárendelés (a téves projektkapcsolás következménye) – a chat (Claude) dönt Dani kérésére (2026-12-13).
 * Csak betöltési kulccsal, indokkal; levelet nem küld. „rossz”: a szál adatai lekerülnek a rossz adatlapról, a szál újra játékot keres.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json({ items: await gameReviewsForChat() });
}

const Body = z.object({ decisions: z.array(z.object({ threadId: z.string().uuid(), gameId: z.string().uuid(), outcome: z.enum(['jo', 'rossz']), reason: z.string().trim().min(3).max(300) })).min(1).max(100) });

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  const results: { threadId: string; ok: boolean; removed?: unknown; error?: string }[] = [];
  for (const d of b.data.decisions) {
    try { results.push({ threadId: d.threadId, ok: true, removed: await decideGameReview(d.threadId, d.gameId, d.outcome, d.reason, { keyId: a.keyId }) }); }
    catch (e) { results.push({ threadId: d.threadId, ok: false, error: e instanceof ConflictError ? e.message : 'Váratlan hiba.' }); if (!(e instanceof ConflictError)) console.error(e); }
  }
  return Response.json({ ok: true, results });
}
