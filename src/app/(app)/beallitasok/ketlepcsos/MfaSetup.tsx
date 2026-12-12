'use client';
import { useState } from 'react';
import { api } from '@/components/api';

type Msg = { t: 'ok' | 'bad'; m: string } | null;
const group = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

/** Bekapcsolás (QR / link / kézi kulcs → kód) · tartalékkódok egyszeri megmutatása · új tartalékkódok · kikapcsolás. */
export function MfaSetup({ enabled, required, recoveryLeft }: { enabled: boolean; required: boolean; recoveryLeft: number }) {
  const [enroll, setEnroll] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [copied, setCopied] = useState(false);

  const call = async <T,>(b: object) => {
    setBusy(true); setMsg(null);
    const r = await api<T & { error?: string }>('/api/auth/mfa', 'POST', b);
    setBusy(false);
    if (!r.ok) setMsg({ t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    return r.ok ? r.data : null;
  };

  // 1) a tartalékkódok – egyszer látszanak
  if (codes) return (
    <div className="stack small" data-testid="mfa-codes">
      {!enabled && <div className="alert ok" role="status">✓ A kétlépcsős belépés bekapcsolva. A következő belépéstől a jelszó után a kódot is kéri.</div>}
      <div className="alert warn" role="status"><b>Mentsd el most ezt a 10 tartalékkódot</b> (pl. jelszókezelőbe vagy papírra). Ha elveszik a telefonod, ezekkel tudsz belépni – mindegyik <b>csak egyszer</b> használható. Később nem jelennek meg újra.</div>
      <ol style={{ fontFamily: 'ui-monospace, monospace', fontSize: '1.05em', columns: 2, margin: 0 }}>
        {codes.map((c) => <li key={c} data-testid="mfa-code-item">{c}</li>)}
      </ol>
      <div className="row">
        <button className="btn" type="button" onClick={async () => { try { await navigator.clipboard.writeText(codes.join('\n')); setCopied(true); } catch { setCopied(false); } }}>{copied ? 'Kimásolva ✓' : 'Másolás'}</button>
        <button className="btn primary" type="button" data-testid="mfa-codes-done" onClick={() => { location.href = required && !enabled ? '/' : '/beallitasok/ketlepcsos'; }}>Elmentettem</button>
      </div>
    </div>
  );

  // 2) bekapcsolás folyamatban
  if (enroll) return (
    <div className="stack small" data-testid="mfa-enroll">
      <div><b>1.</b> Telepíts egy hitelesítő appot a telefonodra (pl. Google Authenticator vagy Microsoft Authenticator), ha még nincs.</div>
      <div><b>2.</b> Add hozzá ezt a fiókot:</div>
      <ul style={{ margin: 0 }}>
        <li>telefonon: <a href={enroll.uri} data-testid="mfa-otpauth">Megnyitás a hitelesítő appban</a></li>
        <li>számítógépen: olvasd be a QR-kódot a telefon appjával:<br />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enroll.qr} alt="QR-kód a hitelesítő apphoz" width={180} height={180} style={{ background: '#fff', padding: 4, marginTop: 6 }} data-testid="mfa-qr" /></li>
        <li>vagy írd be kézzel a kulcsot: <code style={{ userSelect: 'all', wordBreak: 'break-all' }} data-testid="mfa-secret">{group(enroll.secret)}</code></li>
      </ul>
      <div className="field"><label htmlFor="mfa-confirm"><b>3.</b> Írd be az appban most látható 6 jegyű kódot</label>
        <input id="mfa-confirm" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} data-testid="mfa-confirm-code" /></div>
      {msg && <div className={`alert ${msg.t}`} role="alert">{msg.m}</div>}
      <div className="row">
        <button className="btn primary" type="button" disabled={busy || code.replace(/\s/g, '').length !== 6} data-testid="mfa-confirm" onClick={async () => {
          const d = await call<{ recoveryCodes: string[] }>({ action: 'confirm', code });
          if (d) { setCodes(d.recoveryCodes); setCode(''); setEnroll(null); }
        }}>Bekapcsolás megerősítése</button>
        <button className="btn ghost" type="button" onClick={() => { setEnroll(null); setCode(''); setMsg(null); }}>Mégse</button>
      </div>
    </div>
  );

  // 3) kikapcsolt állapot
  if (!enabled) return (
    <div className="stack small">
      {msg && <div className={`alert ${msg.t}`} role="alert">{msg.m}</div>}
      <button className="btn primary" type="button" disabled={busy} data-testid="mfa-start" onClick={async () => {
        const d = await call<{ secret: string; uri: string; qr: string }>({ action: 'start' });
        if (d) setEnroll({ secret: d.secret, uri: d.uri, qr: d.qr });
      }}>Bekapcsolás</button>
    </div>
  );

  // 4) bekapcsolt állapot
  return (
    <div className="stack small">
      <div className="section-title" style={{ marginTop: 0 }}>Új tartalékkódok</div>
      <div className="muted">{recoveryLeft} tartalékkód maradt. Újak kérésekor a régiek érvénytelenek lesznek. Ehhez az app mostani kódja kell.</div>
      <div className="field"><label htmlFor="mfa-regen">6 jegyű kód az appból</label>
        <input id="mfa-regen" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} data-testid="mfa-regen-code" /></div>
      <button className="btn" type="button" disabled={busy || !code} data-testid="mfa-regen" onClick={async () => {
        const d = await call<{ recoveryCodes: string[] }>({ action: 'recovery', code });
        if (d) { setCodes(d.recoveryCodes); setCode(''); }
      }}>Új tartalékkódok</button>

      <div className="section-title">Kikapcsolás</div>
      {required ? <div className="muted" data-testid="mfa-required-note">A csapatnak kötelező, ezért nem kapcsolható ki. Új telefonnál: egy admin visszaállíthatja, utána újra beállíthatod.</div> : <>
        <div className="field"><label htmlFor="mfa-off-pw">Jelszó</label>
          <input id="mfa-off-pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="mfa-off-pw" /></div>
        <div className="field"><label htmlFor="mfa-off-code">6 jegyű kód az appból (vagy tartalékkód)</label>
          <input id="mfa-off-code" type="text" autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} data-testid="mfa-off-code" /></div>
        <button className="btn danger" type="button" disabled={busy || !pw || !code} data-testid="mfa-off" onClick={async () => {
          if (!confirm('Biztosan kikapcsolod a kétlépcsős belépést? Utána a jelszó önmagában elég a belépéshez.')) return;
          const d = await call<{ ok: boolean }>({ action: 'disable', password: pw, code });
          if (d) location.reload();
        }}>Kikapcsolás</button>
      </>}
      {msg && <div className={`alert ${msg.t}`} role="alert">{msg.m}</div>}
    </div>
  );
}
