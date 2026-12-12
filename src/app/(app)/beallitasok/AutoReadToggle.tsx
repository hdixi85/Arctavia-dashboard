'use client';
import { useState } from 'react';
import { api } from '@/components/api';

/** Feldolgozott levél automatikusan olvasott – az appban és a Gmailben (csak admin kapcsolja). */
export function AutoReadToggle({ on, isAdmin, gmailModify }: { on: boolean; isAdmin: boolean; gmailModify: boolean }) {
  const [v, setV] = useState(on);
  const [msg, setMsg] = useState('');
  const change = async (next: boolean) => {
    setV(next); setMsg('');
    const r = await api<{ error?: string }>('/api/settings/auto-read', 'PUT', { on: next });
    if (!r.ok) { setV(!next); setMsg(r.data?.error ?? 'Nem sikerült menteni.'); } else setMsg('Mentve.');
  };
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="auto-read">
      <label className="checkline"><input type="checkbox" checked={v} disabled={!isAdmin} onChange={(e) => change(e.target.checked)} data-testid="auto-read-toggle" />
        <span><b>Feldolgozott levél automatikusan olvasott</b> (az appban és a Gmailben is)</span></label>
      <div className="tiny muted" data-testid="auto-read-spec"><b>Alapból kikapcsolva.</b> A leírás (V1.8) szerint a levél csak sikeres küldés után vagy kézzel lesz olvasott, a döntésre váró levél olvasatlan marad. Bekapcsolva eltér ettől:</div>
      <div className="tiny muted">Hírlevél, tájékoztató, „Nem kell válasz”, „Később” és a törölt levelezés azonnal; amire válasz kell, az akkor, amikor a Claude megírta az összefoglalót és a választervet. A teendő a Ma oldalon „válaszra vár” marad. Levelet ettől semmi nem küld ki.</div>
      {!gmailModify && <div className="alert warn small" data-testid="auto-read-noscope">A Gmail-kapcsolatnak nincs „olvasottság” joga, ezért a levél csak az appban lesz olvasott, a Gmailben nem. Kapcsold újra a Gmailt (fent).</div>}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
