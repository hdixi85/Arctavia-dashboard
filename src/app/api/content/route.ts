import { z } from 'zod';
import { body, route } from '@/lib/http';
import { addManualMetrics, addPost, ContentError, contentStatus, deletePost, listPosts, PLATFORMS, setYoutubeChannels, updatePost } from '@/lib/content';
import { isAdmin } from '@/lib/permissions';
import { checkMeta } from '@/lib/content/platforms';

const id = z.string().uuid();
const count = z.number().int().min(0).max(1e12).nullable().optional();
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('hozzaad'), url: z.string().min(8).max(600), gameId: id.nullable().optional(), publishedAt: z.string().max(40).nullable().optional(), title: z.string().max(300).nullable().optional() }),
  z.object({ action: z.literal('modosit'), id, gameId: id.nullable().optional(), title: z.string().max(300).nullable().optional(), publishedAt: z.string().max(40).nullable().optional() }),
  z.object({ action: z.literal('torol'), id }),
  z.object({ action: z.literal('meres'), id, views: count, likes: count, comments: count, shares: count, saves: count, reach: count, measuredAt: z.string().max(40).nullable().optional(), note: z.string().max(300).nullable().optional() }),
  z.object({ action: z.literal('csatornak'), channels: z.array(z.string().max(80)).max(10) }),
  z.object({ action: z.literal('meta-ellenorzes') }),
]);

/** Kiment tartalmak (14.1) – a Játékok terület része: aki a Játékokat szerkesztheti, rögzíthet; az Olvasó csak néz. */
export const GET = route(async (req) => {
  const sp = new URL(req.url).searchParams;
  const g = sp.get('game'), p = sp.get('platform');
  if (g && !id.safeParse(g).success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  return Response.json({ posts: await listPosts({ gameId: g, platform: p && (PLATFORMS as readonly string[]).includes(p) ? p : null }), status: await contentStatus() });
});

export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const a = b.data;
  try {
    if (a.action === 'hozzaad') return Response.json({ ok: true, ...(await addPost(a, u.id)) });
    if (a.action === 'modosit') {
      const { action: _a, id: pid, ...patch } = a;
      await updatePost(pid, patch, u.id);
      return Response.json({ ok: true });
    }
    if (a.action === 'torol') { await deletePost(a.id, u.id); return Response.json({ ok: true }); }
    if (a.action === 'meres') { await addManualMetrics(a.id, a, u.id, a.measuredAt, a.note); return Response.json({ ok: true }); }
    if (!isAdmin(u)) return Response.json({ error: 'Ezt csak admin állíthatja.' }, { status: 403 });
    if (a.action === 'meta-ellenorzes') return Response.json({ ok: true, ...(await checkMeta()) });
    return Response.json({ ok: true, channels: await setYoutubeChannels(a.channels, u.id) });
  } catch (e) {
    if (e instanceof ContentError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
});
