'use client';
import { useState } from 'react';
import { api } from '@/components/api';

/** Hangasszisztens (az appba építve, „A”): be/ki + havi keret – csak admin. A költés becslés a listaár alapján. */
export function VoicePanel({ on, cap, spent, hasKey, lastError }: { on: boolean; cap: number; spent: number; hasKey: boolean; lastError?: { at: string; error: string } | null }) {
  const [v, setV] = useState(on);
  const [c, setC] = useState(String(cap));
  const [saved, setSaved] = useState(cap);   // a mentett keret (a kiírás ezt mutatja, nem a betöltéskorit)
  const [msg, setMsg] = useState('');
  const save = async (body: { on?: boolean; cap?: number }) => {
    setMsg('');
    const r = await api<{ error?: string }>('/api/settings/voice', 'PUT', body);
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült menteni.');
    if (r.ok && typeof body.cap === 'number') setSaved(body.cap);
    return r.ok;
  };
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="voice-panel">
      <label className="checkline"><input type="checkbox" checked={v} onChange={async (e) => { const n = e.target.checked; setV(n); if (!(await save({ on: n }))) setV(!n); }} data-testid="voice-toggle" />
        <span><b>Hangasszisztens bekapcsolva</b> (Ma oldal → 🎙️; Admin és Csapattag kérdezhet)</span></label>
      <div className="tiny muted"><b>Alapból kikapcsolva.</b> Próbaüzem: csak olvas – levelet nem küld, semmit nem módosít. A Claude API-t hívja (Sonnet 5.5), ezért kredit kell hozzá;
        a külső AI módtól független, a levélfeldolgozás marad a chatnél. A vészleállítás itt is megállít.</div>
      {!hasKey && <div className="alert warn small" data-testid="voice-nokey">Nincs beállítva az <code>ANTHROPIC_API_KEY</code> (Render → web szolgáltatás → Environment) – kulcs nélkül nem tud válaszolni.</div>}
      <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="small">Havi keret (USD):</span>
        <input type="number" min={1} max={1000} step={1} value={c} onChange={(e) => setC(e.target.value)} style={{ width: 100 }} data-testid="voice-cap" />
        <button className="btn small" onClick={() => save({ cap: Number(c) })} disabled={!(Number(c) >= 1 && Number(c) <= 1000)} data-testid="voice-cap-save">Mentés</button>
      </div>
      <div className="small" data-testid="voice-spent">E havi becsült költés: {spent.toFixed(2).replace('.', ',')} / {saved} USD (listaár alapján). A keret elérésekor a hónap végéig nem válaszol.</div>
      {lastError && <div className="alert warn small" data-testid="voice-last-error" style={{ overflowWrap: 'anywhere' }}>
        <b>Utolsó hiba</b> ({new Date(lastError.at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' })}): {lastError.error}</div>}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
