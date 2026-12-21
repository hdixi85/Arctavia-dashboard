'use client';
import { useState } from 'react';
import { api } from '@/components/api';
import { Status } from '@/components/Toggle';

type Mode = 'ki' | 'nem_kell' | 'minden';
const OPTS: { v: Mode; label: string; help: string }[] = [
  { v: 'nem_kell', label: 'Csak ami nem igényel választ', help: 'Hírlevél, tájékoztató, „Nem kell válasz”, „Később”, megválaszolt és a törölt levelezés a következő percben olvasott lesz. Ami válaszra vár, olvasatlan marad, amíg a válasz el nem megy – így a Gmailben az olvasatlan = teendő van.' },
  { v: 'minden', label: 'Minden feldolgozott', help: 'Mint az előző, és a válaszra váró is olvasott lesz, amikor a Claude megírta az összefoglalót és a választervet (a teendő a Ma oldalon „válaszra vár” marad).' },
  { v: 'ki', label: 'Kikapcsolva', help: 'A leírás (V1.8) alapértéke: a levél csak sikeres küldés után vagy kézzel lesz olvasott.' },
];

/** Automatikus olvasottság – az appban és a Gmailben (csak admin állítja). */
export function AutoReadToggle({ mode, isAdmin, gmailModify }: { mode: Mode; isAdmin: boolean; gmailModify: boolean }) {
  const [v, setV] = useState<Mode>(mode);
  const [msg, setMsg] = useState('');
  const change = async (next: Mode) => {
    const prev = v;
    setV(next); setMsg('');
    const r = await api<{ error?: string }>('/api/settings/auto-read', 'PUT', { mode: next });
    if (!r.ok) { setV(prev); setMsg(r.data?.error ?? 'Nem sikerült menteni.'); } else setMsg('Mentve.');
  };
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="auto-read" data-mode={v}>
      <div className="row" style={{ gap: 8 }}><b>Automatikus olvasottság</b>
        {v === 'ki' ? <Status kind="ki" testid="auto-read-status">KI</Status> : <Status kind="fut" testid="auto-read-status">BE</Status>}
        <span className="tiny muted">(az appban és a Gmailben is)</span></div>
      {OPTS.map((o) => (
        <label key={o.v} className="checkline">
          <input type="radio" name="auto-read" value={o.v} checked={v === o.v} disabled={!isAdmin} onChange={() => change(o.v)} data-testid={`auto-read-${o.v}`} />
          <span><b>{o.label}</b><span className="tiny muted" style={{ display: 'block' }}>{o.help}</span></span>
        </label>
      ))}
      <div className="tiny muted" data-testid="auto-read-spec">A leírás (V1.8) szerint alapból kikapcsolva; Dani 2026-12-15-én a „Csak ami nem igényel választ” beállítást választotta. Levelet ettől semmi nem küld ki.</div>
      {!gmailModify && <div className="alert warn small" data-testid="auto-read-noscope">A Gmail-kapcsolatnak nincs „olvasottság” joga, ezért a levél csak az appban lesz olvasott, a Gmailben nem. Kapcsold újra a Gmailt (fent).</div>}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
