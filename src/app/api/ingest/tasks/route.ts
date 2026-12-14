import { authIngest } from '@/lib/ingest';
import { ingestTaskChecks, TaskCheckIngest } from '@/lib/task-suggestions';

/** 16.1: régi levelezések teendő-átnézése (feladat-javaslatok) – csak betöltési kulccsal; feladat csak elfogadás után lesz belőle. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = TaskCheckIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  try { return Response.json({ ok: true, ...(await ingestTaskChecks(b.data, a.keyId)) }); }
  catch (e) { console.error(e); return Response.json({ error: 'Váratlan hiba a betöltésnél.' }, { status: 500 }); }
}
