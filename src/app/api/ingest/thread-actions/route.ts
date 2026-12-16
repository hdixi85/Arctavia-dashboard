import { authIngest } from '@/lib/ingest';
import { chatThreadActions, ThreadActionsIn } from '@/lib/chat-thread-actions';
import { ConflictError } from '@/lib/errors';

/** Dani chatben adott utasítására: „Nem igényel választ” / spamként elrejtés. Ütemezett futásban soha. Levelet nem küld. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = ThreadActionsIn.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try {
    return Response.json({ ok: true, ...(await chatThreadActions(b.data, a.keyId)) });
  } catch (e) {
    if (e instanceof ConflictError) return Response.json({ error: e.message }, { status: 403 });
    throw e;
  }
}
