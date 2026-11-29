'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

export function SettingsForm({ from, bcc, isAdmin }: { from: string; bcc: string; isAdmin: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(from);
  const [b, setB] = useState(bcc);
  const [msg, setMsg] = useState('');
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault();
      const r = await api<{ error?: string }>('/api/settings', 'PUT', { fromAddress: f, bccAddress: b });
      setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Hiba'); router.refresh();
    }}>
      <div className="field"><label htmlFor="from">Feladói cím</label><input id="from" type="text" value={f} onChange={(e) => setF(e.target.value)} disabled={!isAdmin} /></div>
      <div className="field"><label htmlFor="bcc">Kötelező titkos másolat (Márk)</label><input id="bcc" type="text" value={b} onChange={(e) => setB(e.target.value)} disabled={!isAdmin} /></div>
      {isAdmin ? <button className="btn">Mentés</button> : <p className="tiny muted">Csak admin módosíthatja.</p>}
      {msg && <p className="small">{msg}</p>}
    </form>
  );
}
