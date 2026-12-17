import { authIngest } from '@/lib/ingest';
import { ingestProjectLeads, LeadIngest, leadsForChat } from '@/lib/project-leads';

/**
 * Projektkereső – csak betöltési kulccsal (külső AI mód). GET: el nem döntött YouTube-videók + a Reddit / TikTok webkeresés beállítása.
 * POST: a videókból / keresési találatokból azonosított játékok (minden állítás szó szerinti idézettel – az app ellenőrzi). Levelet, levéltervet,
 * feladatot NEM hoz létre, és az Érdekel / Nem érdekel döntést nem állítja. Az app a Reddit- és TikTok-oldalakat nem kéri le.
 */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await leadsForChat());
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = LeadIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestProjectLeads(b.data, a.keyId)) });
}
