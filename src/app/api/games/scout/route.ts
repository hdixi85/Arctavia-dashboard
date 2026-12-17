import { scoutSteamVr } from '@/lib/games/scout';
import { route } from '@/lib/http';

/** Steam VR-játékok átnézése most (különben a worker 3 óránként). */
export const POST = route(async () => {
  try { return Response.json({ ok: true, ...(await scoutSteamVr(30)) }); }
  catch (e) { return Response.json({ error: 'A Steam most nem érhető el: ' + (e as Error).message.slice(0, 160) }, { status: 502 }); }
});
