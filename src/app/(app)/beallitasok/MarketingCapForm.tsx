'use client';
import { useState } from 'react';
import { api } from '@/components/api';

/** Havi portfólió-plafon az összes játék marketingköltésére (V1.8 10.; nem kötelező) – csak admin. */
export function MarketingCapForm({ cap }: { cap: number | null }) {
  const [v, setV] = useState(cap === null ? '' : String(cap));
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const t = v.replace(/\s/g, '').replace(',', '.');
    const n = t === '' ? null : Number(t);
    if (n !== null && (!Number.isFinite(n) || n < 0)) return setMsg({ t: 'bad', m: 'Nem negatív számot adj meg, vagy hagyd üresen.' });
    setBusy(true);
    const r = await api<{ error?: string }>('/api/settings/marketing-cap', 'PUT', { capHuf: n });
    setBusy(false);
    setMsg(r.ok ? { t: 'ok', m: n === null ? 'Plafon kikapcsolva.' : 'Plafon mentve.' } : { t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
  };
  return (
    <div className="stack" data-testid="mkt-cap">
      <div className="field"><label htmlFor="mkt-cap-input">Havi plafon az összes játékra (Ft) – üresen nincs plafon</label>
        <input id="mkt-cap-input" type="text" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} data-testid="mkt-cap-input" /></div>
      <button className="btn small" disabled={busy} onClick={save} data-testid="mkt-cap-save">Mentés</button>
      {msg && <div className={`alert ${msg.t} small`} role="status">{msg.m}</div>}
      <p className="tiny muted" style={{ margin: 0 }}>A játékonkénti havi keretet a játék adatlapján állítod. 80%-nál figyelmeztetés, a túllépés csak admin jóváhagyásával kerül be. Az app nem fizet, csak naplóz.</p>
    </div>
  );
}
