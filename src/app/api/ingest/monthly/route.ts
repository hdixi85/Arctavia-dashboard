import { authIngest } from '@/lib/ingest';
import { ingestMonthly, MonthlyResult } from '@/lib/monthly-report';

export const maxDuration = 60;
/** A chat által írt havi elemzés betöltése – csak akkor, ha minden szám a tényekből jön. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = MonthlyResult.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try {
    const r = await ingestMonthly(b.data, a.keyId);
    return Response.json(r, { status: r.ok ? 200 : 422 });
  } catch (e) { console.error(e); return Response.json({ error: 'Váratlan hiba a betöltésnél.' }, { status: 500 }); }
}
