import { requestCreatorRefresh } from '@/lib/creators';
import { youtubeKey } from '@/lib/creators/youtube';
import { route } from '@/lib/http';

/** Kézi „Kreatorlista frissítése” (V1.8 11.): az összes YouTube-csatorna újramérése adagokban. Csak Admin és Csapattag (creators terület). */
export const POST = route(async (_req, u) => {
  if (!youtubeKey()) return Response.json({ error: 'A frissítéshez YOUTUBE_API_KEY kell a Renderben.' }, { status: 400 });
  await requestCreatorRefresh(u.id);
  return Response.json({ ok: true });
});
