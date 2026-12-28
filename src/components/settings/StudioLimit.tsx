'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../api';

/** Mekkora stúdió túl nagy nekünk (Dani 2026-12-28) – csak admin állítja. */
export function StudioLimit({ initial }: { initial: number }) {
  const router = useRouter();
  const [v, setV] = useState(String(initial)), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const n = Number(v);
  const save = async () => {
    setBusy(true); setMsg('');
    const r = await api('/api/settings/studio-size', 'PUT', { usd: n });
    setBusy(false); setMsg(r.ok ? 'Mentve.' : (r.data as { error?: string })?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="studio-limit">
      <label className="stack" style={{ gap: 4 }}><b>Túl nagy stúdió ettől a becsült összes eladástól (USD)</b>
        <input type="number" inputMode="numeric" min={10000} step={10000} value={v} onChange={(e) => setV(e.target.value)} data-testid="studio-limit-usd" /></label>
      <div className="tiny muted">Az ilyen stúdió játéka a Keresőben a „Túl nagy stúdió” listába kerül, és levél magától nem megy nekik. A becslés: értékelésszám × eladás/értékelés szorzó × ár, a stúdió minden fizetős játékára.</div>
      <div className="row" style={{ gap: 8 }}><button type="button" className="btn small" disabled={busy || !Number.isInteger(n) || n < 10000 || n === initial} onClick={save} data-testid="studio-limit-save">Mentés</button>
        {msg && <span className="tiny" role="status">{msg}</span>}</div>
    </div>
  );
}
