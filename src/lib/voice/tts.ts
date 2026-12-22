import { createSign } from 'node:crypto';
import { q } from '../db';
import { spendStopped } from '../stops';
import { ELEVEN_MODELS, elevenModel, ttsAvailable, TTS_USD_PER_MCHAR, VoiceError, voiceAccess, voiceCap, voiceSpent, type ElevenModel, type VoiceUser } from './agent';
export { ELEVEN_MODELS, elevenModel, ttsAvailable, TTS_USD_PER_MCHAR, type ElevenModel };

/**
 * Prémium (felhős) felolvasó hang a hangasszisztenshez (Dani 2026-12-21: „nézzük meg először a prémium hangot”, „Mehet a terv”).
 * A szöveget szó szerint olvassák fel (a jóváhagyásnál ez kötelező) – csak felolvasó (TTS) szolgáltatás, nem beszélgető modell.
 * - Google Cloud Text-to-Speech, Chirp 3: HD magyar hangok, európai végpont (eu-texttospeech.googleapis.com).
 *   Díj: 30 USD / 1 millió karakter (havi 1 millió ingyenes – a becslés ezt NEM vonja le, inkább többet mutat). Forrás: cloud.google.com/text-to-speech/pricing, 2026-12-21.
 *   Kulcs: GOOGLE_TTS_CREDENTIALS (szolgáltatásfiók JSON – a dokumentált mód) vagy GOOGLE_TTS_API_KEY (API-kulcs).
 * - ElevenLabs: 0,04 USD / 1000 karakter (v4 Turbo, Flash v2.5). Forrás: elevenlabs.io/pricing/api, 2026-12-21. Kulcs: ELEVENLABS_API_KEY.
 *   Modell: eleven_v4_turbo (alap) vagy eleven_flash_v2_5 – mindkettő tud magyarul (elevenlabs.io/docs/overview/models).
 * A kulcs csak a Render környezetében van; soha nem kerül naplóba, hibaüzenetbe, a böngészőbe.
 */
export type TtsProvider = 'google' | 'elevenlabs';
export const TTS_PROVIDERS: TtsProvider[] = ['google', 'elevenlabs'];
export const MAX_TTS_CHARS = 2500;                 // egy kérés legfeljebb ennyi karakter (a kliens mondatcsoportokat küld)
const GOOGLE_BASE = 'https://eu-texttospeech.googleapis.com/v1';
const ELEVEN_BASE = 'https://api.elevenlabs.io';
const VOICE_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const TIMEOUT_MS = 20_000;

/** Kulcs / token soha ne kerüljön a hibaszövegbe. */
export function scrub(s: string): string {
  let out = s;
  for (const k of [process.env.GOOGLE_TTS_API_KEY, process.env.ELEVENLABS_API_KEY, googleTok?.token]) if (k && k.length > 6) out = out.split(k).join('***');
  return out.replace(/(key=)[^&\s"]+/gi, '$1***').slice(0, 300);
}

// ---- Google hitelesítés: szolgáltatásfiók → OAuth hozzáférési token (JWT, RS256), 1 órán át él ----
let googleTok: { token: string; exp: number } | null = null;
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
async function googleHeaders(): Promise<Record<string, string>> {
  const raw = process.env.GOOGLE_TTS_CREDENTIALS;
  if (!raw) return { 'x-goog-api-key': process.env.GOOGLE_TTS_API_KEY ?? '' };
  if (googleTok && googleTok.exp > Date.now() + 60_000) return { authorization: `Bearer ${googleTok.token}` };
  let cred: { client_email?: string; private_key?: string; token_uri?: string };
  try { cred = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); }
  catch { throw new VoiceError('NO_KEY', 'A Google-hang kulcsa hibás.', 'GOOGLE_TTS_CREDENTIALS: nem érvényes JSON'); }
  if (!cred.client_email || !cred.private_key) throw new VoiceError('NO_KEY', 'A Google-hang kulcsa hibás.', 'GOOGLE_TTS_CREDENTIALS: hiányzik a client_email vagy a private_key');
  const now = Math.floor(Date.now() / 1000);
  const tokenUri = cred.token_uri ?? 'https://oauth2.googleapis.com/token';
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: cred.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: tokenUri, iat: now, exp: now + 3600 }))}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(cred.private_key.replace(/\\n/g, '\n'));
  const r = await fetchT(tokenUri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }).toString() });
  const j = (await r.json().catch(() => null)) as { access_token?: string; expires_in?: number; error_description?: string; error?: string } | null;
  if (!r.ok || !j?.access_token) throw new VoiceError('HTTP', 'A Google-hang most nem érhető el.', `Google token ${r.status}: ${j?.error_description ?? j?.error ?? 'ismeretlen hiba'}`);
  googleTok = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return { authorization: `Bearer ${googleTok.token}` };
}

async function fetchT(url: string, init: RequestInit): Promise<Response> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: ac.signal }); }
  catch (e) { throw new VoiceError('HTTP', 'A prémium hang most nem érhető el.', `hálózati hiba: ${(e as Error).name === 'AbortError' ? 'időtúllépés' : (e as Error).message}`); }
  finally { clearTimeout(t); }
}
async function apiError(r: Response, who: string): Promise<VoiceError> {
  const t = await r.text().catch(() => '');
  let m = t;
  try { const j = JSON.parse(t) as { error?: { message?: string } | string; detail?: { message?: string } | string }; m = (typeof j.error === 'object' ? j.error?.message : j.error) ?? (typeof j.detail === 'object' ? j.detail?.message : j.detail) ?? t; } catch { /* nem JSON */ }
  return new VoiceError('HTTP', 'A prémium hang most nem érhető el.', scrub(`${who} ${r.status}: ${m || 'ismeretlen hiba'}`));
}

// ---- Hanglista (óránként frissül) ----
export type TtsVoice = { id: string; name: string };
const voiceCache = new Map<TtsProvider, { at: number; list: TtsVoice[] }>();
const GENDER: Record<string, string> = { FEMALE: 'női', MALE: 'férfi', female: 'női', male: 'férfi' };
export async function listVoices(p: TtsProvider): Promise<TtsVoice[]> {
  const c = voiceCache.get(p);
  if (c && Date.now() - c.at < 3600_000) return c.list;
  let list: TtsVoice[];
  if (p === 'google') {
    const r = await fetchT(`${GOOGLE_BASE}/voices?languageCode=hu-HU`, { headers: await googleHeaders() });
    if (!r.ok) throw await apiError(r, 'Google voices');
    const j = (await r.json()) as { voices?: { name: string; ssmlGender?: string; languageCodes?: string[] }[] };
    const hu = (j.voices ?? []).filter((v) => v.languageCodes?.some((l) => l.toLowerCase() === 'hu-hu'));
    // a Chirp 3: HD a természetes hang – elöl; a régebbiek (Standard / WaveNet) a végén
    list = hu.sort((a, b) => Number(/Chirp3-HD/.test(b.name)) - Number(/Chirp3-HD/.test(a.name)) || a.name.localeCompare(b.name))
      .map((v) => ({ id: v.name, name: `${v.name.replace(/^hu-HU-(Chirp3-HD-)?/, '')}${/Chirp3-HD/.test(v.name) ? '' : ' (régebbi)'}${v.ssmlGender && GENDER[v.ssmlGender] ? ` · ${GENDER[v.ssmlGender]}` : ''}` }));
  } else {
    const r = await fetchT(`${ELEVEN_BASE}/v2/voices?page_size=100`, { headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY ?? '' } });
    if (!r.ok) throw await apiError(r, 'ElevenLabs voices');
    const j = (await r.json()) as { voices?: { voice_id: string; name?: string; labels?: Record<string, string> }[] };
    list = (j.voices ?? []).filter((v) => VOICE_ID.test(v.voice_id))
      .map((v) => ({ id: v.voice_id, name: `${(v.name ?? v.voice_id).split(' - ')[0]}${v.labels?.gender && GENDER[v.labels.gender] ? ` · ${GENDER[v.labels.gender]}` : ''}` }));
  }
  voiceCache.set(p, { at: Date.now(), list });
  return list;
}

async function logUsage(userId: string, p: TtsProvider, chars: number, ok: boolean, error: string | null) {
  await q(`INSERT INTO voice_tts_usage (user_id, provider, chars, ok, error) VALUES ($1, $2, $3, $4, $5)`, [userId, p, chars, ok, error]).catch(() => {});
}

/** Felolvasás előtt: jogosult, be van kapcsolva, nincs vészleállítás, van kulcs, belefér a hangasszisztens havi keretébe. */
export async function ttsGate(u: VoiceUser, p: TtsProvider): Promise<void> {
  await voiceAccess(u);
  if (await spendStopped()) throw new VoiceError('PAUSED', 'Vészleállítás: a költés le van állítva.');
  if (!ttsAvailable()[p]) throw new VoiceError('NO_KEY', p === 'google' ? 'Nincs beállítva a Google-hang kulcsa.' : 'Nincs beállítva az ElevenLabs-kulcs.');
  const [spent, cap] = [await voiceSpent(), await voiceCap()];
  if (spent >= cap) throw new VoiceError('BUDGET', `Elértük a hangasszisztens havi keretét (${spent.toFixed(2)} / ${cap.toFixed(0)} USD).`);
}

/** Szöveg → MP3 (szó szerint). A hívó előbb ttsGate-et hív. */
export async function synthesize(u: VoiceUser, p: TtsProvider, text: string, voice: string, rate: number): Promise<Buffer> {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t || t.length > MAX_TTS_CHARS) throw new VoiceError('BAD_INPUT', 'A felolvasandó szöveg üres vagy túl hosszú.');
  if (!VOICE_ID.test(voice)) throw new VoiceError('BAD_INPUT', 'Ismeretlen hang.');
  const speed = Math.min(1.2, Math.max(0.8, Number.isFinite(rate) ? rate : 1));
  try {
    let audio: Buffer;
    if (p === 'google') {
      if (!/^hu-HU-/i.test(voice)) throw new VoiceError('BAD_INPUT', 'Ismeretlen hang.');
      const r = await fetchT(`${GOOGLE_BASE}/text:synthesize`, { method: 'POST', headers: { 'content-type': 'application/json', ...(await googleHeaders()) },
        body: JSON.stringify({ input: { text: t }, voice: { languageCode: 'hu-HU', name: voice }, audioConfig: { audioEncoding: 'MP3', speakingRate: speed } }) });
      if (!r.ok) throw await apiError(r, 'Google TTS');
      const j = (await r.json()) as { audioContent?: string };
      if (!j.audioContent) throw new VoiceError('HTTP', 'A prémium hang most nem érhető el.', 'Google TTS: üres válasz');
      audio = Buffer.from(j.audioContent, 'base64');
    } else {
      const r = await fetchT(`${ELEVEN_BASE}/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'xi-api-key': process.env.ELEVENLABS_API_KEY ?? '' },
        body: JSON.stringify({ text: t, model_id: await elevenModel(), language_code: 'hu', voice_settings: { speed } }) });
      if (!r.ok) throw await apiError(r, 'ElevenLabs TTS');
      audio = Buffer.from(await r.arrayBuffer());
      if (!audio.length) throw new VoiceError('HTTP', 'A prémium hang most nem érhető el.', 'ElevenLabs TTS: üres válasz');
    }
    await logUsage(u.id, p, t.length, true, null);
    return audio;
  } catch (e) {
    const detail = e instanceof VoiceError ? (e.detail ?? e.message) : scrub(String((e as Error)?.message ?? e));
    if (!(e instanceof VoiceError && e.code === 'BAD_INPUT')) await logUsage(u.id, p, 0, false, scrub(detail));
    throw e instanceof VoiceError ? e : new VoiceError('HTTP', 'A prémium hang most nem érhető el.', detail);
  }
}
