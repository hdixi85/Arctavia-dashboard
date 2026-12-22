import { z } from 'zod';
import { body, route } from '@/lib/http';
import { VoiceError } from '@/lib/voice/agent';
import { listVoices, MAX_TTS_CHARS, synthesize, ttsAvailable, ttsGate, TTS_PROVIDERS, type TtsProvider } from '@/lib/voice/tts';

/**
 * Prémium felolvasó hang (Google / ElevenLabs) – Admin és Csapattag, ha a hangasszisztens be van kapcsolva.
 * GET ?provider=google|elevenlabs → a magyar hangok listája; POST {provider, voice, text, rate?} → MP3 (szó szerinti felolvasás).
 * A kulcs a szerveren marad; a költés a hangasszisztens havi keretébe számít. Hiba esetén a kliens a telefon hangjára vált.
 */
const status = (e: VoiceError) => (e.code === 'ROLE' ? 403 : e.code === 'BAD_INPUT' ? 400 : e.code === 'HTTP' ? 502 : 409);
const fail = (e: unknown) => { if (e instanceof VoiceError) return Response.json({ error: e.message, code: e.code }, { status: status(e) }); throw e; };

export const GET = route(async (req, u) => {
  const p = new URL(req.url).searchParams.get('provider') as TtsProvider | null;
  if (!p || !TTS_PROVIDERS.includes(p)) return Response.json({ available: ttsAvailable() });
  try { await ttsGate(u, p); return Response.json({ voices: await listVoices(p) }); } catch (e) { return fail(e); }
});
const B = z.object({ provider: z.enum(['google', 'elevenlabs']), voice: z.string().min(1).max(100), text: z.string().min(1).max(MAX_TTS_CHARS), rate: z.number().min(0.5).max(2).optional() });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen felolvasási kérés.' }, { status: 400 });
  try {
    await ttsGate(u, b.data.provider);
    const mp3 = await synthesize(u, b.data.provider, b.data.text, b.data.voice, b.data.rate ?? 1);
    return new Response(new Uint8Array(mp3), { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'content-length': String(mp3.length) } });
  } catch (e) { return fail(e); }
});
