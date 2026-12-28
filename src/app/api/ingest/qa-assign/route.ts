import { chatQaAssign, QaAssignIn, qaAssignOverview } from '@/lib/chat-qa-assign';
import { ConflictError } from '@/lib/errors';
import { authIngest } from '@/lib/ingest';

const conflict = (e: unknown) => {
  if (e instanceof ConflictError) return Response.json({ error: e.message }, { status: e.code === 'NOT_ADMIN' ? 403 : 409 });
  throw e;
};

/** Dani chatben adott utasítására: tesztelők + a levélből jött VR-játékok (nyers kulcs nélkül). Ütemezett futásban soha. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  try { return Response.json(await qaAssignOverview(a.keyId)); } catch (e) { return conflict(e); }
}

/** Dani chatben adott utasítására: tesztfeladatok kiosztása fontossági sorrendben. Levelet nem küld. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = QaAssignIn.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try { return Response.json({ ok: true, ...(await chatQaAssign(b.data, a.keyId)) }); } catch (e) { return conflict(e); }
}
