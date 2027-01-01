'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../api';

/** Mekkora stúdió túl nagy nekünk (Dani 2026-12-28) – csak admin állítja. */
export function StudioLimit({ initial, games }: { initial: number; /** kis kiadó: legfeljebb ennyi játék */ games: number }) {
  const router = useRouter();
  const [v, setV] = useState(String(initial)), [g, setG] = useState(String(games)), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const n = Number(v), m = Number(g), bad = !Number.isInteger(n) || n < 10000 || !Number.isInteger(m) || m < 1;
  const save = async () => {
    setBusy(true); setMsg('');
    const r = await api('/api/settings/studio-size', 'PUT', { usd: n, games: m });
    setBusy(false); setMsg(r.ok ? 'Mentve.' : (r.data as { error?: string })?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="studio-limit">
      <label className="stack" style={{ gap: 4 }}><b>Túl nagy stúdió ettől a becsült összes eladástól (USD)</b>
        <input type="number" inputMode="numeric" min={10000} step={10000} value={v} onChange={(e) => setV(e.target.value)} data-testid="studio-limit-usd" /></label>
      <div className="tiny muted">Az ilyen stúdió játéka a Keresőben a „Túl nagy stúdió” listába kerül, és levél magától nem megy nekik. A becslés: értékelésszám × eladás/értékelés szorzó × ár, a stúdió minden fizetős játékára.</div>
      <label className="stack" style={{ gap: 4 }}><b>Nagy kiadó ennél több játéktól</b>
        <input type="number" inputMode="numeric" min={1} value={g} onChange={(e) => setG(e.target.value)} data-testid="publisher-limit-games" /></label>
      <div className="tiny muted">A kiadó neve piros, ha ennél több játéka van, vagy az eladása eléri a fenti összeget; narancs, ha mindkettő alatt van; zöld, ha a fejlesztő maga adja ki. A szín csak tájékoztat, a pontot nem változtatja.</div>
      <div className="row" style={{ gap: 8 }}><button type="button" className="btn small" disabled={busy || bad || (n === initial && m === games)} onClick={save} data-testid="studio-limit-save">Mentés</button>
        {msg && <span className="tiny" role="status">{msg}</span>}</div>
    </div>
  );
}
