import { scoutSteamLists } from '@/lib/games/scout';
import { route } from '@/lib/http';

/** Steam „új” / „hamarosan” listák átnézése most (különben a worker naponta egyszer). */
export const POST = route(async () => {
  try { return Response.json({ ok: true, ...(await scoutSteamLists(15)) }); }
  catch (e) { return Response.json({ error: 'A Steam most nem érhető el: ' + (e as Error).message.slice(0, 160) }, { status: 502 }); }
});
