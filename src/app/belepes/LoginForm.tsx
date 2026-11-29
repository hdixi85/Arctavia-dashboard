'use client';
import { useState } from 'react';
import { api } from '@/components/api';

export function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr('');
      const r = await api<{ error?: string }>('/api/auth/login', 'POST', { email, password });
      setBusy(false);
      if (r.ok) location.href = '/levelek'; else setErr(r.data?.error ?? 'Sikertelen belépés.');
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
