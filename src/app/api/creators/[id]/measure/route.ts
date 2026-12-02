import { q } from '@/lib/db';
import { measureYoutube } from '@/lib/creators';
import { youtubeKey } from '@/lib/creators/youtube';
import { badId, route } from '@/lib/http';

/** YouTube-csatornák újramérése most. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen creator.' }, { status: 404 });
  if (!youtubeKey()) return Response.json({ error: 'A méréshez YOUTUBE_API_KEY kell; addig a nézettség kézzel / CSV-ből vihető fel.' }, { status: 400 });
  const chs = await q<{ id: string }>(`SELECT id FROM creator_channels WHERE creator_id = $1 AND platform = 'youtube' AND external_id IS NOT NULL`, [id]);
  try { for (const c of chs) await measureYoutube(c.id); } catch (e) { return Response.json({ error: (e as Error).message.slice(0, 200) }, { status: 502 }); }
  return Response.json({ ok: true, channels: chs.length });
});
