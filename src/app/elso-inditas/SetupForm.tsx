'use client';
import { useState } from 'react';
import { api } from '@/components/api';
export function SetupForm() {
  const [v, setV] = useState({ code: '', name: '', email: '', password: '', password2: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const f = (k: keyof typeof v, label: string, type = 'text', ac?: string) => (
    <div className="field"><label htmlFor={'s-' + k}>{label}</label>
      <input id={'s-' + k} type={type} autoComplete={ac} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>);
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault(); setErr('');
      if (v.password !== v.password2) return setErr('A két jelszó nem egyezik.');
      setBusy(true);
      const r = await api<{ error?: string }>('/api/setup', 'POST', { code: v.code, name: v.name, email: v.email, password: v.password });
      setBusy(false);
      if (r.ok) location.href = '/belepes?kesz=1'; else setErr(r.data?.error ?? 'Nem sikerült.');
    }}>
      {f('code', 'Telepítési kód (SETUP_CODE)', 'password', 'off')}
      {f('name', 'Neved')}
      {f('email', 'E-mail-címed', 'email', 'username')}
      {f('password', 'Jelszó (min. 10 karakter)', 'password', 'new-password')}
      {f('password2', 'Jelszó újra', 'password', 'new-password')}
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary" disabled={busy}>{busy ? 'Létrehozás…' : 'Admin fiók létrehozása'}</button>
    </form>
  );
}
