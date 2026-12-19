import { authIngest } from '@/lib/ingest';
import { historyForChat } from '@/lib/history-learning';

/**
 * Tanulás a régi levelezésből (Dani 2026-12-14, 46A (2)) – CSAK OLVASÁS, betöltési kulccsal.
 * GET ?before=<időpont>&limit=<1–30>: korábbi levelezések a mi válaszainkkal (sentBy: app / kivulrol / auto; aiDraft, ha ember átírta).
 * Nincs POST: szabály csak Dani kifejezett utasítására, a /api/ingest/autonomy chatAnswers mezőjével lesz.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const u = new URL(req.url);
  const limit = Number(u.searchParams.get('limit') ?? '') || undefined;
  return Response.json(await historyForChat({ before: u.searchParams.get('before'), limit }));
}
