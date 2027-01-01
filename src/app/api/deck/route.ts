import { z } from 'zod';
import { maybeStartChatRun } from '@/lib/chat-run';
import { chooseCreator, undoCreator } from '@/lib/creator-deck';
import { chooseGame, undoGame } from '@/lib/deck';
import { body, route } from '@/lib/http';
import { canSendMail } from '@/lib/permissions';

const B = z.union([z.object({ run: z.literal(true) }),
  z.object({ kind: z.enum(['scout', 'lead', 'creator']), id: z.string().uuid(), choice: z.enum(['erdekel', 'nem_erdekel']).nullable(), gameId: z.string().uuid().nullish(), again: z.boolean().optional() })]);
/** Húzogatós válogatás (Dani 2026-12-31): egy döntés vagy a visszavonása (choice: null). run: a válogatás végén egyszer indítja a Claude-ot (ne húzásonként). */
export const POST = route(async (req, u) => {
  if (!canSendMail(u)) return Response.json({ error: 'Csak Admin vagy Csapattag dönthet.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if ('run' in b.data) { await maybeStartChatRun(u.id).catch(() => null); return Response.json({ ok: true }); }
  const { kind, id, choice, gameId, again } = b.data;
  if (!choice) { if (kind === 'creator') await undoCreator(id, u.id); else await undoGame(kind, id, u); return Response.json({ ok: true, text: 'Visszavonva.' }); }
  if (kind === 'creator') { const r = await chooseCreator(id, choice === 'erdekel' ? 'erdekel' : 'nem', gameId ?? null, u.id); return Response.json({ ok: true, ...r, needsRun: false }); }
  return Response.json({ ok: true, ...(await chooseGame(kind, id, choice, u, again)) });
});
