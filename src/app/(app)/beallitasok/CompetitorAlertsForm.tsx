'use client';
import { useState } from 'react';
import { Toggle } from '@/components/Toggle';
import { api } from '@/components/api';
import type { AlertThresholds } from '@/lib/games/competitor-util';

/** Versenytárs-jelzések: mikor szóljon az app (csak belső értesítés; külső félnek semmi nem megy). */
export function CompetitorAlertsForm({ t }: { t: AlertThresholds }) {
  const [v, setV] = useState(t);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await api<{ error?: string }>('/api/settings/competitor-alerts', 'PUT', v);
    setBusy(false);
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.');
  };
  const num = (k: 'pctPoints' | 'minReviews' | 'jumpFactor', label: string, step: number) => (
    <label className="stack small" style={{ gap: 2 }}>{label}
      <input type="number" step={step} value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} data-testid={`ca-${k}`} />
    </label>
  );
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="competitor-alerts-form">
      <Toggle on={v.enabled} onChange={(n) => setV({ ...v, enabled: n })} testid="ca-enabled" label="Versenytárs-jelzések" note="A változás a „Mentés” gombbal lép életbe." />
      {num('pctPoints', 'Romlás / javulás: ennyi százalékpont eltérés az utolsó 30 nap és az összesített pozitív % között', 1)}
      {num('minReviews', 'Legalább ennyi új értékelés kell a jelzéshez (kis mintára nem szól)', 1)}
      {num('jumpFactor', 'Megugrás: az utolsó hét új értékelése az előző hetek átlagának hányszorosa', 0.5)}
      <div className="tiny muted">Új hivatalos Steam-bejelentésnél (frissítés, akció, hír) is szól. Ugyanarra a változásra 14 napon belül nem szól újra. Csak a belső csapat kap értesítést.</div>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <button className="btn small" disabled={busy} onClick={save} data-testid="ca-save">Mentés</button>
        {msg && <span className="tiny" role="status" data-testid="ca-msg">{msg}</span>}
      </div>
    </div>
  );
}
