import { syncYoutubeComments } from '@/lib/social';
import { route } from '@/lib/http';

export const maxDuration = 60;
/** „Frissítés most”: a YouTube-kommentek letöltése azonnal (hivatalos API, kulccsal, csak olvasás). Admin és Csapattag. */
export const POST = route(async (_req, u) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'Ehhez Admin vagy Csapattag kell.' }, { status: 403 });
  return Response.json(await syncYoutubeComments({ force: true }));
});
