import { scoutAll } from '@/lib/games/release-watch';
import { route } from '@/lib/http';
import { scanYoutubeProjects } from '@/lib/project-leads';

/** Projektkereső: a bekapcsolt források átnézése most (különben a worker naponta egyszer) – Meta Quest / SideQuest, utána Steam, végül a YouTube. */
export const POST = route(async (_req, u) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Csak Admin vagy Csapattag indíthatja.' }, { status: 403 });
  try {
    // kézi indításnál kisebb keret (a kérés ne fusson túl sokáig); a napi futás a teljes kerettel megy
    const r = await scoutAll({ details: 15, adds: 10, quick: true });
    // projektkereső: a YouTube-keresés is (ha be van kapcsolva; naponta egyszer – a kézi indítás sem lépi túl a napi keretet)
    const yt = await scanYoutubeProjects();
    return Response.json({ ok: true, sidequest: r.sidequest.note, steam: r.steam?.note ?? 'A Steam-forrás ki van kapcsolva.', youtube: yt.note,
      questNew: r.questNew?.note ?? '', released: r.released?.note ?? '', publishers: r.publishers.checked ? `Kiadó-ellenőrzés: ${r.publishers.checked} játék, ebből valószínűleg kiadó nélkül: ${r.publishers.likelyNone}.` : '', added: r.sidequest.added, blocked: r.sidequest.blocked });
  } catch (e) { return Response.json({ error: 'A felderítés most nem sikerült: ' + (e as Error).message.slice(0, 160) }, { status: 502 }); }
});
