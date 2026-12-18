import { z } from 'zod';
import { okResult } from '@/lib/outreach-requests';
import { badId, body, route, UUID } from '@/lib/http';

/**
 * „OK – felvesz és megkeres” (Dani 2026-12-18): a creator felkerül a Creator-listára, és a megkereső levelet a Claude írja meg.
 * Semmi nem megy ki: a levél piszkozatként a Megkeresésekbe kerül, és csak az „Elküldöm” gombbal megy ki.
 */
const B = z.object({ gameId: z.string().regex(UUID), goal: z.enum(['bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett']), brand: z.enum(['arctavia', 'xreal']) });
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Válassz játékot, célt és márkát.' }, { status: 400 });
  return Response.json({ ok: true, ...(await okResult(id, b.data, u.id)) });
});
