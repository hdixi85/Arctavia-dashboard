import { z } from 'zod';
import { ConflictError } from '@/lib/errors';
import { body, route } from '@/lib/http';
import { checkR2, R2Error } from '@/lib/r2';
import { MAX_DAILY, setDailyMax } from '@/lib/video-publish';
import { disconnectYoutube } from '@/lib/youtube-account';

const Input = z.discriminatedUnion('action', [z.object({ action: z.literal('check') }), z.object({ action: z.literal('daily'), n: z.number().int().min(0).max(MAX_DAILY) }), z.object({ action: z.literal('disconnect') })]);
/** Videótár és YouTube-csatorna beállításai. Csak admin. */
export const POST = route(async (req, u) => {
  const b = Input.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hiányzó vagy hibás mező.' }, { status: 400 });
  if (b.data.action === 'daily') await setDailyMax(b.data.n, u);
  else if (b.data.action === 'disconnect') await disconnectYoutube(u.id);
  else try { await checkR2(); } catch (e) { if (e instanceof R2Error) throw new ConflictError('R2', e.message); throw e; }
  return Response.json({ ok: true });
}, { admin: true });
