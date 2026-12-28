import { watchAction, WatchAction } from '@/lib/game-watch';
import { body, route } from '@/lib/http';

/** Játékfigyelő: játék felvétele / leállítása, említés elrejtése, kézi felvétel. Csak Admin és Csapattag (a lib ellenőrzi). Semmit nem küld. */
export const POST = route(async (req, u) => {
  const b = WatchAction.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen bemenet.' }, { status: 400 });
  await watchAction(b.data, u);
  return Response.json({ ok: true });
});
