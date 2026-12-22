import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setStop } from '@/lib/stops';
import { setVoiceSettings, voiceSpent, voiceStatus, VoiceError, type VoiceUser } from '@/lib/voice/agent';
import { listVoices, scrub, synthesize, ttsAvailable, ttsGate } from '@/lib/voice/tts';
import { cloudChunks } from '@/app/(app)/hang/VoiceChat';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Prémium felolvasó hang (Dani 2026-12-21: „nézzük meg először a prémium hangot”, „Mehet a terv”): Google Chirp 3: HD / ElevenLabs, szó szerint, a havi keretbe számít. */
let dani: VoiceUser, mark: VoiceUser;
type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
const MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3]);
function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => { calls.push({ url: String(url), init }); return handler(String(url), init); }));
}
const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof VoiceError ? e.code : String(e); } };
const ENV = ['GOOGLE_TTS_API_KEY', 'GOOGLE_TTS_CREDENTIALS', 'ELEVENLABS_API_KEY'];

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const u = async (email: string) => (await q1<{ id: string; name: string; role: VoiceUser['role'] }>(`SELECT id, name, role FROM users WHERE email = $1`, [email]))!;
  dani = await u('dani@arctavia.games');
  mark = await u('mark.ablonczy@arctavia.games');
  calls = [];
  for (const k of ENV) delete process.env[k];
});
afterEach(() => { vi.unstubAllGlobals(); for (const k of ENV) delete process.env[k]; });
afterAll(closePool);

describe('Prémium hang – kapu', () => {
  it('kikapcsolt hangasszisztens, rossz szerep, kulcs nélkül, vészleállítás, keret → nem hív ki', async () => {
    fakeFetch(() => json(200, {}));
    process.env.ELEVENLABS_API_KEY = 'el-titkos-kulcs-123';
    expect(await code(ttsGate(dani, 'elevenlabs'))).toBe('OFF');
    await setVoiceSettings({ on: true }, dani.id);
    expect(await code(ttsGate({ ...dani, role: 'olvaso' }, 'elevenlabs'))).toBe('ROLE');
    expect(await code(ttsGate(dani, 'google'))).toBe('NO_KEY');
    expect(await code(ttsGate(mark, 'elevenlabs'))).toBe('ok');   // csapattag is hallhatja a választ
    await setStop('spend', true, dani, 'teszt');
    expect(await code(ttsGate(dani, 'elevenlabs'))).toBe('PAUSED');
    await setStop('spend', false, dani);
    await setVoiceSettings({ cap: 1 }, dani.id);
    // 25 000 karakter ElevenLabs (0,04 USD / 1000) = 1 USD → a keret elfogyott
    await q(`INSERT INTO voice_tts_usage (user_id, provider, chars, ok) VALUES ($1, 'elevenlabs', 25000, true)`, [dani.id]);
    expect(await voiceSpent()).toBeCloseTo(1, 5);
    expect(await code(ttsGate(dani, 'elevenlabs'))).toBe('BUDGET');
    expect(calls.length).toBe(0);
  });

  it('a költés: Google 30 USD / millió, ElevenLabs 0,04 USD / ezer karakter; a hibás hívás nem számít; állapot a beállításokban', async () => {
    await q(`INSERT INTO voice_tts_usage (user_id, provider, chars, ok) VALUES ($1, 'google', 100000, true), ($1, 'elevenlabs', 10000, true), ($1, 'google', 999999, false)`, [dani.id]);
    expect(await voiceSpent()).toBeCloseTo(3 + 0.4, 5);
    process.env.GOOGLE_TTS_API_KEY = 'g-kulcs';
    expect(ttsAvailable()).toEqual({ google: true, elevenlabs: false });
    const s = await voiceStatus();
    expect(s.tts).toEqual({ google: true, elevenlabs: false });
    expect(s.elevenModel).toBe('eleven_v4_turbo');
    await setVoiceSettings({ elevenModel: 'eleven_flash_v2_5' }, dani.id);
    expect((await voiceStatus()).elevenModel).toBe('eleven_flash_v2_5');
  });
});

describe('Prémium hang – Google (Chirp 3: HD)', () => {
  it('API-kulccsal: európai végpont, magyar hang, MP3, tempó, szó szerinti szöveg; naplóz', async () => {
    process.env.GOOGLE_TTS_API_KEY = 'g-titkos-kulcs-999';
    fakeFetch(() => json(200, { audioContent: MP3.toString('base64') }));
    const out = await synthesize(dani, 'google', '  Szia!  Holnap   2 levél vár. ', 'hu-HU-Chirp3-HD-Kore', 1.1);
    expect(Buffer.compare(out, MP3)).toBe(0);
    expect(calls[0].url).toBe('https://eu-texttospeech.googleapis.com/v1/text:synthesize');
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe('g-titkos-kulcs-999');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ input: { text: 'Szia! Holnap 2 levél vár.' }, voice: { languageCode: 'hu-HU', name: 'hu-HU-Chirp3-HD-Kore' }, audioConfig: { audioEncoding: 'MP3', speakingRate: 1.1 } });
    expect((await q1<{ chars: number; ok: boolean }>(`SELECT chars, ok FROM voice_tts_usage`))).toEqual({ chars: 25, ok: true });
  });

  it('szolgáltatásfiókkal: aláírt JWT → token (egyszer kér, utána újrahasználja), Bearer fejléc', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.GOOGLE_TTS_CREDENTIALS = Buffer.from(JSON.stringify({ client_email: 'tts@proj.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' })).toString('base64');
    fakeFetch((url) => url.includes('oauth2') ? json(200, { access_token: 'ya29.proba-token', expires_in: 3600 }) : json(200, { audioContent: MP3.toString('base64') }));
    await synthesize(dani, 'google', 'Egy.', 'hu-HU-Chirp3-HD-Puck', 1);
    await synthesize(dani, 'google', 'Kettő.', 'hu-HU-Chirp3-HD-Puck', 1);
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(1);
    const assertion = new URLSearchParams(String(calls[0].init.body)).get('assertion')!;
    const [h, p, sig] = assertion.split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64'))).toBe(true);
    const claims = JSON.parse(Buffer.from(p, 'base64').toString());
    expect(claims.iss).toBe('tts@proj.iam.gserviceaccount.com');
    expect(claims.scope).toBe('https://www.googleapis.com/auth/cloud-platform');
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe('Bearer ya29.proba-token');
  });

  it('hanglista: csak magyar, a Chirp 3: HD elöl, nemmel', async () => {
    process.env.GOOGLE_TTS_API_KEY = 'g-kulcs';
    fakeFetch(() => json(200, { voices: [
      { name: 'hu-HU-Wavenet-B', ssmlGender: 'FEMALE', languageCodes: ['hu-HU'] },
      { name: 'hu-HU-Chirp3-HD-Kore', ssmlGender: 'FEMALE', languageCodes: ['hu-HU'] },
      { name: 'hu-HU-Chirp3-HD-Charon', ssmlGender: 'MALE', languageCodes: ['hu-HU'] },
      { name: 'en-US-Chirp3-HD-Kore', ssmlGender: 'FEMALE', languageCodes: ['en-US'] }] }));
    const v = await listVoices('google');
    expect(calls[0].url).toBe('https://eu-texttospeech.googleapis.com/v1/voices?languageCode=hu-HU');
    expect(v).toEqual([{ id: 'hu-HU-Chirp3-HD-Charon', name: 'Charon · férfi' }, { id: 'hu-HU-Chirp3-HD-Kore', name: 'Kore · női' }, { id: 'hu-HU-Wavenet-B', name: 'Wavenet-B (régebbi) · női' }]);
  });

  it('hiba: érthető mondat, a technikai ok naplózva – a kulcs soha nem kerül bele; nem magyar hang elutasítva hívás nélkül', async () => {
    process.env.GOOGLE_TTS_API_KEY = 'g-titkos-kulcs-999';
    fakeFetch(() => json(403, { error: { message: 'API key g-titkos-kulcs-999 not valid. key=g-titkos-kulcs-999' } }));
    await setVoiceSettings({ on: true }, dani.id);
    let err: VoiceError | null = null;
    try { await synthesize(dani, 'google', 'Szia.', 'hu-HU-Chirp3-HD-Kore', 1); } catch (e) { err = e as VoiceError; }
    expect(err?.code).toBe('HTTP');
    expect(err?.message).not.toContain('kulcs-999');
    const row = await q1<{ ok: boolean; error: string; chars: number }>(`SELECT ok, error, chars FROM voice_tts_usage`);
    expect(row?.ok).toBe(false); expect(row?.chars).toBe(0);
    expect(row?.error).toContain('Google TTS 403');
    expect(row?.error).not.toContain('g-titkos-kulcs-999');
    expect((await voiceStatus()).lastError?.error).toContain('Prémium hang (google)');
    calls = [];
    expect(await code(synthesize(dani, 'google', 'Szia.', 'en-US-Chirp3-HD-Kore', 1))).toBe('BAD_INPUT');
    expect(await code(synthesize(dani, 'google', 'Szia.', '../../v1/x', 1))).toBe('BAD_INPUT');
    expect(await code(synthesize(dani, 'google', 'x'.repeat(2501), 'hu-HU-Chirp3-HD-Kore', 1))).toBe('BAD_INPUT');
    expect(calls.length).toBe(0);
    expect(scrub('key=abc&x=1')).toBe('key=***&x=1');
  });
});

describe('Prémium hang – ElevenLabs', () => {
  it('xi-api-key, a választott modell, magyar nyelvkód, tempó (0,8–1,2 közé szorítva), MP3', async () => {
    process.env.ELEVENLABS_API_KEY = 'el-titkos';
    fakeFetch(() => new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    const out = await synthesize(dani, 'elevenlabs', 'Jó reggelt!', 'abcDEF123', 1.5);
    expect(Buffer.compare(out, MP3)).toBe(0);
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/text-to-speech/abcDEF123?output_format=mp3_44100_128');
    expect((calls[0].init.headers as Record<string, string>)['xi-api-key']).toBe('el-titkos');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ text: 'Jó reggelt!', model_id: 'eleven_v4_turbo', language_code: 'hu', voice_settings: { speed: 1.2 } });
    await setVoiceSettings({ elevenModel: 'eleven_flash_v2_5' }, dani.id);
    await synthesize(dani, 'elevenlabs', 'Szia.', 'abcDEF123', 0.9);
    expect(JSON.parse(String(calls[1].init.body)).model_id).toBe('eleven_flash_v2_5');
  });

  it('hanglista a v2/voices végpontról', async () => {
    process.env.ELEVENLABS_API_KEY = 'el-titkos';
    fakeFetch(() => json(200, { voices: [{ voice_id: 'v1', name: 'Rachel - calm', labels: { gender: 'female' } }, { voice_id: 'bad/id', name: 'X' }] }));
    expect(await listVoices('elevenlabs')).toEqual([{ id: 'v1', name: 'Rachel · női' }]);
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v2/voices?page_size=100');
  });
});

describe('Prémium hang – darabolás', () => {
  it('az első darab rövid (hamar megszólal), a többi ~400 karakteres csomag, semmi nem vész el', () => {
    const t = 'Szia Dani! ' + Array.from({ length: 30 }, (_, i) => `Ez a ${i + 1}. mondat, benne némi tartalommal.`).join(' ');
    const c = cloudChunks(t);
    expect(c[0].length).toBeLessThanOrEqual(60);
    expect(c.slice(1).every((x) => x.length <= 400)).toBe(true);
    expect(c.join(' ')).toBe(t.replace(/\s+/g, ' ').trim());
    const long = 'szó '.repeat(1500).trim() + '.';
    expect(cloudChunks(long).every((x) => x.length <= 2000)).toBe(true);
    expect(cloudChunks(long).join(' ')).toBe(long);
  });
});
