import { authIngest } from '@/lib/ingest';
import { fileResponse, openMailFile } from '@/lib/mail-files';

/** Egy levélben kapott kép vagy PDF a Claude-nak (csak betöltési kulccsal; a rejtett és belső levelezésé nem). */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const m = /^([0-9a-f-]{36}):(\d{1,3})$/i.exec(new URL(req.url).searchParams.get('id') ?? '');
  return fileResponse(m ? await openMailFile(m[1], Number(m[2])).catch(() => null) : null);
}
