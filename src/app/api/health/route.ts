import { q1 } from '@/lib/db';
export const dynamic = 'force-dynamic';
/** Tárhely állapotfigyeléséhez: nyilvános, adatot nem ad ki. */
export async function GET() {
  try { await q1('SELECT 1'); return Response.json({ ok: true }); }
  catch { return Response.json({ ok: false }, { status: 503 }); }
}
