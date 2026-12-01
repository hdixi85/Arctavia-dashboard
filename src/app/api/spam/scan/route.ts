import { scanSpam } from '@/lib/spam';
import { route } from '@/lib/http';

/** Spam mappa átnézése most (különben a worker félóránként teszi). */
export const POST = route(async () => {
  try {
    const r = await scanSpam({ force: true });
    if (!r) return Response.json({ error: 'Ez a postafiók nem támogatja a spam-ellenőrzést.' }, { status: 400 });
    return Response.json({ ok: true, ...r });
  } catch (e) {
    return Response.json({ error: 'A spam mappa most nem érhető el: ' + (e as Error).message.slice(0, 200) }, { status: 502 });
  }
});
