'use client';
import { useState } from 'react';
import { api } from '@/components/api';

export function AcceptForm({ token, email }: { token: string; email: string }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="stack" data-testid="invite-form" onSubmit={async (e) => {
      e.preventDefault(); setErr('');
      if (pw.length < 10) return setErr('A jelszó legalább 10 karakter legyen.');
      if (pw !== pw2) return setErr('A két jelszó nem egyezik.');
      setBusy(true);
      const r = await api<{ error?: string }>('/api/auth/invite', 'POST', { token, password: pw });
      setBusy(false);
      if (r.ok) location.href = '/'; else setErr(r.data?.error ?? 'Nem sikerült.');
    }}>
      <input type="email" value={email} autoComplete="username" readOnly hidden />
      <div className="field"><label htmlFor="pw">Új jelszó (legalább 10 karakter)</label>
        <input id="pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required data-testid="invite-pw" /></div>
      <div className="field"><label htmlFor="pw2">Jelszó még egyszer</label>
        <input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required data-testid="invite-pw2" /></div>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary" disabled={busy} data-testid="invite-accept">{busy ? 'Pillanat…' : 'Fiók létrehozása és belépés'}</button>
    </form>
  );
}
