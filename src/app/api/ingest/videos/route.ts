import { authIngest } from '@/lib/ingest';
import { ingestVideos, VideoIngest, videosForChat } from '@/lib/marketing-video';

export const maxDuration = 120;
/** Videók → Claude: átnézésre váró videók és kért videóötletek. Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await videosForChat());
}
/** A Claude mérései, pontjai és ötletei – az app ellenőrzi, összeget és döntést számol; semmit nem publikál. Csak betöltési kulccsal. */
export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = VideoIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json({ ok: true, ...(await ingestVideos(b.data)) });
}
