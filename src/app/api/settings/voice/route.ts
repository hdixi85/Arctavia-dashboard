import { z } from 'zod';
import { body, route } from '@/lib/http';
import { ELEVEN_MODELS, setVoiceSettings, voiceStatus } from '@/lib/voice/agent';

/** Hangasszisztens beállítása – csak admin: be/ki, havi keret (USD), ElevenLabs-modell. */
export const GET = route(async () => Response.json(await voiceStatus()), { admin: true });
const B = z.object({ on: z.boolean().optional(), cap: z.number().min(1).max(1000).optional(), elevenModel: z.enum(ELEVEN_MODELS).optional() });
export const PUT = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen érték (a keret 1 és 1000 USD között lehet).' }, { status: 400 });
  await setVoiceSettings(b.data, u.id);
  return Response.json({ ok: true, ...(await voiceStatus()) });
}, { admin: true });
