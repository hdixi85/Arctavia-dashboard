'use client';
import { useState } from 'react';
import { Toggle } from '@/components/Toggle';
import { api } from '@/components/api';

/** Hangasszisztens (az appba építve, „A”): be/ki + havi keret – csak admin. A költés becslés a listaár alapján. */
export function VoicePanel({ on, cap, spent, hasKey, lastError, tts = { google: false, elevenlabs: false }, elevenModel = 'eleven_v4_turbo' }: { on: boolean; cap: number; spent: number; hasKey: boolean; lastError?: { at: string; error: string } | null;
  tts?: { google: boolean; elevenlabs: boolean }; elevenModel?: string }) {
  const [em, setEm] = useState(elevenModel);
  const [v, setV] = useState(on);
  const [c, setC] = useState(String(cap));
  const [saved, setSaved] = useState(cap);   // a mentett keret (a kiírás ezt mutatja, nem a betöltéskorit)
  const [msg, setMsg] = useState('');
  const save = async (body: { on?: boolean; cap?: number; elevenModel?: string }) => {
    setMsg('');
    const r = await api<{ error?: string }>('/api/settings/voice', 'PUT', body);
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült menteni.');
    if (r.ok && typeof body.cap === 'number') setSaved(body.cap);
    return r.ok;
  };
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="voice-panel">
      <Toggle on={v} onChange={async (n) => { setV(n); if (!(await save({ on: n }))) setV(!n); }} testid="voice-toggle" label="Hangasszisztens" note="Ma oldal → 🎙️; Admin és Csapattag kérdezhet" />
      <div className="tiny muted"><b>Alapból kikapcsolva.</b> Kérdésre a saját adatainkból válaszol; adminnak szóban kiadott döntést csak a pontos tartalom felolvasása és a kimondott „igen” után hajt végre (levél 10 perc múlva, visszavonható). A Claude API-t hívja (Sonnet 5.5), ezért kredit kell hozzá;
        a külső AI módtól független, a levélfeldolgozás marad a chatnél. A vészleállítás itt is megállít.</div>
      {!hasKey && <div className="alert warn small" data-testid="voice-nokey">Nincs beállítva az <code>ANTHROPIC_API_KEY</code> (Render → web szolgáltatás → Environment) – kulcs nélkül nem tud válaszolni.</div>}
      <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="small">Havi keret (USD):</span>
        <input type="number" min={1} max={1000} step={1} value={c} onChange={(e) => setC(e.target.value)} style={{ width: 100 }} data-testid="voice-cap" />
        <button className="btn small" onClick={() => save({ cap: Number(c) })} disabled={!(Number(c) >= 1 && Number(c) <= 1000)} data-testid="voice-cap-save">Mentés</button>
      </div>
      <div className="small" data-testid="voice-spent">E havi becsült költés: {spent.toFixed(2).replace('.', ',')} / {saved} USD (listaár alapján). A keret elérésekor a hónap végéig nem válaszol.</div>
      <div className="small stack" style={{ gap: 4 }} data-testid="voice-tts-status">
        <b>Prémium felolvasó hang</b>
        <span>Google (Chirp 3: HD): {tts.google ? '✅ kulcs beállítva' : '– nincs kulcs (GOOGLE_TTS_CREDENTIALS vagy GOOGLE_TTS_API_KEY)'}</span>
        <span>ElevenLabs: {tts.elevenlabs ? '✅ kulcs beállítva' : '– nincs kulcs (ELEVENLABS_API_KEY)'}</span>
        <label className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>ElevenLabs-modell:
          <select value={em} onChange={async (e) => { const n = e.target.value, old = em; setEm(n); if (!(await save({ elevenModel: n }))) setEm(old); }} data-testid="voice-eleven-model">
            <option value="eleven_v4_turbo">v4 Turbo (kifejezőbb)</option>
            <option value="eleven_flash_v2_5">Flash v2.5 (leggyorsabb)</option>
          </select></label>
        <span className="tiny muted">A hangot a Hang oldalon választod („Hang forrása”). Díj (listaár, 2026-12-21): Google 30 USD / 1 millió karakter (havi 1 millió ingyenes), ElevenLabs 0,04 USD / 1000 karakter – a hangasszisztens havi keretébe számít.
          A kulcs csak a Renderben (web szolgáltatás → Environment) lehet.</span>
      </div>
      {lastError && <div className="alert warn small" data-testid="voice-last-error" style={{ overflowWrap: 'anywhere' }}>
        <b>Utolsó hiba</b> ({new Date(lastError.at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' })}): {lastError.error}</div>}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
