import { scoutQuestAll } from '@/lib/games/scout';
import { route } from '@/lib/http';

/** Új vizsgált Quest-játékok: a bekapcsolt források átnézése most (különben a worker naponta egyszer) – Meta Quest / SideQuest, utána Steam. */
export const POST = route(async (_req, u) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Csak Admin vagy Csapattag indíthatja.' }, { status: 403 });
  try {
    const r = await scoutQuestAll();
    return Response.json({ ok: true, sidequest: r.sidequest.note, steam: r.steam?.note ?? 'A Steam-forrás ki van kapcsolva.', added: r.sidequest.added, blocked: r.sidequest.blocked });
  } catch (e) { return Response.json({ error: 'A felderítés most nem sikerült: ' + (e as Error).message.slice(0, 160) }, { status: 502 }); }
});
