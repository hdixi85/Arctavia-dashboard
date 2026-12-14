'use client';
import { useState } from 'react';
import { api } from '@/components/api';

export function LoginForm({ next }: { next?: string } = {}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'pw' | 'code'>('pw');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (step === 'code') return (
    <form className="stack" data-testid="login-mfa" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr('');
      const r = await api<{ error?: string; restart?: boolean; recoveryUsed?: boolean }>('/api/auth/login/mfa', 'POST', { code });
      setBusy(false);
      if (r.ok) { location.href = r.data.recoveryUsed ? '/beallitasok/ketlepcsos?tartalek=1' : (next ?? '/'); return; }
      setErr(r.data?.error ?? 'Sikertelen belépés.');
      if (r.data?.restart) { setStep('pw'); setCode(''); setPassword(''); }
    }}>
      <div className="small">Kétlépcsős belépés: írd be a hitelesítő appban (pl. Google Authenticator) látható <b>6 jegyű kódot</b>.</div>
      <div className="field"><label htmlFor="mfa-code">Kód</label>
        <input id="mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} required maxLength={20} data-testid="login-mfa-code" /></div>
      <div className="tiny muted">Nincs nálad a telefon? Írd be az egyik tartalékkódodat (pl. abcd-efgh) – mindegyik csak egyszer használható.</div>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary" disabled={busy} data-testid="login-mfa-submit">{busy ? 'Ellenőrzés…' : 'Belépés'}</button>
      <button type="button" className="btn ghost small" onClick={() => { setStep('pw'); setCode(''); setErr(''); }}>Vissza</button>
    </form>
  );
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr('');
      const r = await api<{ error?: string; mfa?: boolean }>('/api/auth/login', 'POST', { email, password });
      setBusy(false);
      if (r.ok && r.data.mfa) { setStep('code'); return; }
      if (r.ok) location.href = next ?? '/'; else setErr(r.data?.error ?? 'Sikertelen belépés.');
    }}>
      <div className="field"><label htmlFor="email">E-mail</label>
        <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
      <div className="field"><label htmlFor="pw">Jelszó</label>
        <input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary" disabled={busy}>{busy ? 'Belépés…' : 'Belépés'}</button>
    </form>
  );
}
