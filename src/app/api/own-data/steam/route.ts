import { z } from 'zod';
import { body, route } from '@/lib/http';
import { checkSteamConnection, requestSteamSync, restartSteamSync, retryFailedDates, steamView } from '@/lib/steam-financial';

const B = z.object({ action: z.enum(['ellenorzes', 'letoltes', 'ujraproba', 'ujratoltes']) });

/** Saját Steam-eladások automatikus letöltése (leírás 15.1) – BIZALMAS, csak admin. A kulcs soha nem jön vissza. */
export const GET = route(async () => Response.json(await steamView()), { admin: true });

export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if (b.data.action === 'ellenorzes') return Response.json(await checkSteamConnection(u.id));
  if (b.data.action === 'ujraproba') return Response.json({ ok: true, dates: await retryFailedDates(u.id) });
  if (b.data.action === 'ujratoltes') { await restartSteamSync(u.id); return Response.json({ ok: true, message: 'Teljes újratöltés kérve – a háttérfolyamat egy percen belül elölről kezdi a letöltést.' }); }
  await requestSteamSync(u.id);
  return Response.json({ ok: true, message: 'Kérés rögzítve – a háttérfolyamat egy percen belül elindítja a letöltést.' });
}, { admin: true });
