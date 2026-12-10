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
          <option value="cc">CC – a partner is látja</option>
          <option value="bcc">BCC – titkos másolat</option>
        </select>
        <span className="tiny muted">Alapból CC. Egyszerre csak az egyik; levelenként a tervezetnél kivehető.</span></div>
      {isAdmin ? <button className="btn">Mentés</button> : <p className="tiny muted">Csak admin módosíthatja.</p>}
      {msg && <p className="small">{msg}</p>}
    </form>
  );
}
