'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

export function SettingsForm({ from, bcc, copyMode, isAdmin }: { from: string; bcc: string; copyMode: 'cc' | 'bcc'; isAdmin: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(from);
  const [b, setB] = useState(bcc);
  const [m, setM] = useState(copyMode);
  const [msg, setMsg] = useState('');
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault();
      const r = await api<{ error?: string }>('/api/settings', 'PUT', { fromAddress: f, bccAddress: b, copyMode: m });
      setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Hiba'); router.refresh();
    }}>
      <div className="field"><label htmlFor="from">Feladói cím</label><input id="from" type="text" value={f} onChange={(e) => setF(e.target.value)} disabled={!isAdmin} /></div>
      <div className="field"><label htmlFor="bcc">Márk címe (minden válasz másolatot kap róla)</label><input id="bcc" type="text" value={b} onChange={(e) => setB(e.target.value)} disabled={!isAdmin} /></div>
      <div className="field"><label htmlFor="copymode">Márk másolata</label>
        <select id="copymode" value={m} onChange={(e) => setM(e.target.value as 'cc' | 'bcc')} disabled={!isAdmin} data-testid="copy-mode">
          <option value="cc">Másolat (CC) – a partner is látja (alapértelmezés)</option>
          <option value="bcc">Titkos másolat (BCC) – a partner nem látja</option>
        </select>
        <span className="tiny muted">Egyszerre csak az egyik; levelenként a tervezetnél kivehető.</span></div>
      {isAdmin ? <button className="btn">Mentés</button> : <p className="tiny muted">Csak admin módosíthatja.</p>}
      {msg && <p className="small">{msg}</p>}
    </form>
  );
}
