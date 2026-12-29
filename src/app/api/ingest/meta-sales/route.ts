import { z } from 'zod';
import { authUploader, finishJob, ingestMeta, metaCodes, nextJob, noteUploader, openJob } from '@/lib/meta-sales';
import { MAX_META_BYTES, MetaFileError } from '@/lib/own-data/meta-daily';

/**
 * A böngésző-bővítmény végpontja – saját, visszavonható kulccsal (mu_…), amely CSAK erre jó: feladat kérése, Meta-jelentés feltöltése, lezárás.
 * Eladási adatot soha nem ad vissza (csak a betöltött napok számát és határait).
 */
export async function GET(req: Request) {
  const u = await authUploader(req);
  if (u instanceof Response) return u;
  const p = new URL(req.url).searchParams;
  await noteUploader(u.id, { version: p.get('v') ?? undefined, taught: p.has('t') ? p.get('t') === '1' : undefined });
  return Response.json({ job: p.has('csak') ? null : await nextJob(u) });   // csak=1: állapotjelzés, feladatot nem visz el
}

export async function POST(req: Request) {
  const u = await authUploader(req);
  if (u instanceof Response) return u;
  if (Number(req.headers.get('content-length') ?? 0) > MAX_META_BYTES) return Response.json({ error: 'Túl nagy fájl.' }, { status: 413 });
  const job = z.uuid().safeParse(new URL(req.url).searchParams.get('job'));
  try {
    const run = job.success ? await openJob(job.data) : null;
    const r = await ingestMeta(Buffer.from(await req.arrayBuffer()), { by: u.user_id, source: 'bovitmeny', ...(run ? { runId: run.id } : {}) });
    return Response.json({ ok: true, days: r.days, first: r.first, last: r.last });
  } catch (e) {
    if (e instanceof MetaFileError) return Response.json({ error: e.message, code: 'hibas_fajl' }, { status: 400 });
    console.error('meta-sales feltöltés:', (e as Error).name);
    return Response.json({ error: 'Váratlan szerverhiba.' }, { status: 500 });
  }
}

const P = z.object({ job: z.uuid(), code: z.enum(metaCodes as [string, ...string[]]).nullable() });
export async function PUT(req: Request) {
  const u = await authUploader(req);
  if (u instanceof Response) return u;
  const b = P.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ ok: await finishJob(b.data.job, b.data.code) });
}
