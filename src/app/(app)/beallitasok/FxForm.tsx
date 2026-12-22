'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

/** USD/HUF árfolyam – a döntési számok alapdevizája USD (Dani 2026-12-21). Csak admin; az app nem tölti le magától, az előző érték megmarad. */
export function FxForm({ fx, history }: { fx: { rate: number; date: string; source: string }; history: { rate: string; d: string; source: string; created_at: string; by_name: string | null }[] }) {
  const router = useRouter();
  const [rate, setRate] = useState(String(fx.rate).replace('.', ','));
  const [date, setDate] = useState(fx.date);
  const [source, setSource] = useState('');
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const save = async () => {
    setMsg(null);
    const r = Number(rate.replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(r)) return setMsg({ t: 'bad', m: 'Az árfolyam szám legyen (1 USD = ? Ft).' });
    const res = await api<{ error?: string }>('/api/settings/fx', 'PUT', { rate: r, date, source });
    if (!res.ok) return setMsg({ t: 'bad', m: res.data?.error ?? 'Mentés sikertelen.' });
    setMsg({ t: 'ok', m: 'Mentve. A döntési kártyák a következő megnyitáskor már ezzel számolnak.' }); setSource(''); router.refresh();
  };
  return (
    <div className="stack" data-testid="fx-settings">
      <div className="small">Most: <b data-testid="fx-current">1 USD = {fx.rate.toLocaleString('hu-HU', { maximumFractionDigits: 4 })} Ft</b> <span className="muted">({fx.date}; {fx.source})</span></div>
      <div className="small muted">A belső pénzügyi számítás forintban fut; a döntési kártyán a profit USD-ben jelenik meg ezzel az árfolyammal. Az app nem tölti le magától – ha változtatni kell, itt írd át.</div>
      <div className="field"><label htmlFor="fx-rate">1 USD = ? Ft</label><input id="fx-rate" type="text" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} data-testid="fx-rate" /></div>
      <div className="field"><label htmlFor="fx-date">Az árfolyam dátuma</label><input id="fx-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="fx-date" /></div>
      <div className="field"><label htmlFor="fx-source">Forrás (pl. „MNB hivatalos árfolyam”)</label><input id="fx-source" type="text" value={source} onChange={(e) => setSource(e.target.value)} data-testid="fx-source" /></div>
      <button className="btn primary" onClick={save} data-testid="fx-save" disabled={source.trim().length < 3}>Mentés</button>
      {msg && <div className={`alert ${msg.t === 'ok' ? 'ok' : 'bad'} small`}>{msg.m}</div>}
      {history.length > 1 && <details className="small"><summary>Korábbi árfolyamok</summary><ul style={{ margin: '2px 0 0 18px' }}>
        {history.map((h, i) => <li key={i}>{Number(h.rate).toLocaleString('hu-HU', { maximumFractionDigits: 4 })} Ft ({h.d}; {h.source}) – {h.by_name ?? 'kezdőérték'}</li>)}</ul></details>}
    </div>
  );
}
