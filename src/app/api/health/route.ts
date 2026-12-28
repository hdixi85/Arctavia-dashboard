import { health } from '@/lib/health';
export const dynamic = 'force-dynamic';
/** Tárhely állapotfigyeléséhez és az élesítés ellenőrzéséhez: nyilvános; csak a futó változat rövid száma és a worker életjele van benne. */
export async function GET() {
  try { return Response.json(await health(), { headers: { 'Cache-Control': 'no-store' } }); }
  catch { return Response.json({ ok: false }, { status: 503 }); }
}
