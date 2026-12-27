import { authIngest } from '@/lib/ingest';
import { autoShare } from '@/lib/auto-share';

/** Mennyire automatikus a levelezés – CSAK OLVASÁS, betöltési kulccsal; csak darabszámok, levélszöveg, tárgy és név nélkül. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await autoShare());
}
