'use client';
import { useState } from 'react';
import { api } from '@/components/api';
export function PasswordForm() {
  const [cur, setCur] = useState(''); const [n1, setN1] = useState(''); const [n2, setN2] = useState('');
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const save = async () => {
    if (n1 !== n2) return setMsg({ t: 'bad', m: 'A két új jelszó nem egyezik.' });
    if (n1.length < 10) return setMsg({ t: 'bad', m: 'Az új jelszó legalább 10 karakter legyen.' });
    const r = await api<{ error?: string }>('/api/auth/password', 'POST', { current: cur, next: n1 });
    setMsg(r.ok ? { t: 'ok', m: 'Jelszó megváltoztatva.' } : { t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    if (r.ok) { setCur(''); setN1(''); setN2(''); }
  };
  return (
    <div className="stack small">
      <div className="field"><label htmlFor="pw-cur">Jelenlegi jelszó</label><input id="pw-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></div>
      <div className="field"><label htmlFor="pw-new">Új jelszó (min. 10 karakter)</label><input id="pw-new" type="password" autoComplete="new-password" value={n1} onChange={(e) => setN1(e.target.value)} /></div>
      <div className="field"><label htmlFor="pw-new2">Új jelszó újra</label><input id="pw-new2" type="password" autoComplete="new-password" value={n2} onChange={(e) => setN2(e.target.value)} /></div>
      {msg && <div className={`alert ${msg.t}`} role="status">{msg.m}</div>}
      <button className="btn" disabled={!cur || !n1} onClick={save}>Jelszó módosítása</button>
    </div>
  );
}
