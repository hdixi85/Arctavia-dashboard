import { z } from 'zod';
import { body, route } from '@/lib/http';
import { recentTurns, voiceStatus, voiceTurn, VoiceError } from '@/lib/voice/agent';
import { memories, waitingSends } from '@/lib/voice/actions';

/**
 * Hangasszisztens (1. lépés, csak olvas): GET = állapot + a saját legutóbbi beszélgetés; POST {text, conversationId?, newConversation?} = egy kérdés → kimondható válasz.
 * Csak Admin és Csapattag (apiArea: levelek). A hibát is kimondható mondatként adja (a telefon felolvassa).
 */
export const GET = route(async (_req, u) => {
  if (u.role !== 'admin' && u.role !== 'csapattag') return Response.json({ error: 'A hangasszisztenst csak Admin és Csapattag használhatja.' }, { status: 403 });
  const s = await voiceStatus();
  return Response.json({ on: s.on, ...(await recentTurns(u.id)), waiting: u.role === 'admin' ? await waitingSends(u.id) : [], memories: await memories(u.id) });
});
const B = z.object({ text: z.string().min(1).max(2000), conversationId: z.string().uuid().nullish(), newConversation: z.boolean().optional() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Nem hallottam kérdést.' }, { status: 400 });
  try {
    return Response.json(await voiceTurn(u, b.data.text, { conversationId: b.data.conversationId, newConversation: b.data.newConversation }));
  } catch (e) {
    if (e instanceof VoiceError) return Response.json({ error: e.message, code: e.code }, { status: e.code === 'ROLE' ? 403 : e.code === 'BAD_INPUT' ? 400 : 409 });
    throw e;
  }
});
