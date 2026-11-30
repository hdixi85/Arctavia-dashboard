'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { WEIGHT_LABEL, fmtHuf, type Weights } from '@/lib/finance';
import type { FinanceSettings } from '@/lib/settings';

const KEYS = [
  ['teamMonthlyCostHuf', 'Csapat havi költsége (Ft)'], ['teamSize', 'Létszám (fő)'], ['hoursPerPersonMonth', 'Havi óra / fő'],
  ['platformFeePct', 'Alap platformdíj (%)'], ['targetMarginPct', 'Célfedezet (%)'], ['companyMinFeeHuf', 'Céges minimumdíj (Ft)'],
] as const;
const toNum = (x: string) => { const t = x.replace(/\s/g, '').replace(',', '.'); return t === '' ? null : Number(t); };

export function FinanceSettingsForm({ s, isAdmin }: { s: FinanceSettings; isAdmin: boolean }) {
  const router = useRouter();
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(KEYS.map(([k]) => [k, s[k] === null ? '' : String(s[k])])));
  const [w, setW] = useState<Weights>(s.weights);
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const n = Object.fromEntries(KEYS.map(([k]) => [k, toNum(v[k])])) as Record<(typeof KEYS)[number][0], number | null>;
  const bad = Object.values(n).some((x) => x !== null && !Number.isFinite(x));
  const hourly = n.teamMonthlyCostHuf && n.teamSize && n.hoursPerPersonMonth ? n.teamMonthlyCostHuf / (n.teamSize * n.hoursPerPersonMonth) : null;
  const sumW = Object.values(w).reduce((a, b) => a + b, 0);
  const save = async () => {
    setMsg(null);
    const r = await api<{ error?: string }>('/api/settings/finance', 'PUT', { ...n, weights: w });
    if (!r.ok) return setMsg({ t: 'bad', m: r.data?.error ?? 'Mentés sikertelen.' });
    setMsg({ t: 'ok', m: 'Mentve. Az Asztalon lista az új értékekkel számol.' }); router.refresh();
  };
  return (
    <div className="stack">
      {KEYS.map(([k, l]) => (
        <div key={k} className="field"><label htmlFor={'fs-' + k}>{l}</label>
          <input id={'fs-' + k} type="text" inputMode="decimal" disabled={!isAdmin} value={v[k]} placeholder="nincs megadva" onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>
      ))}
      <div className="alert info small" data-testid="hourly">Óraköltség: {hourly !== null ? `${fmtHuf(hourly)}/óra = ${fmtHuf(n.teamMonthlyCostHuf)} / (${n.teamSize} fő × ${n.hoursPerPersonMonth} óra)` : 'nem számolható (hiányzó adat)'}.
        {' '}A havi 168 óra/fő feltételezés (21 munkanap × 8 óra); szabadság és nem projektre fordított idő nélkül – ha kevesebb a ténylegesen projektre fordítható idő, csökkentsd.</div>
      <div className="lbl">Rangsor súlyai (összesen {sumW}; a pontszám arányosan számol)</div>
      {(Object.keys(WEIGHT_LABEL) as (keyof Weights)[]).map((k) => (
        <div key={k} className="row small"><label htmlFor={'w-' + k} style={{ flex: 1 }}>{WEIGHT_LABEL[k]}</label>
          <input id={'w-' + k} type="range" min={0} max={100} step={5} value={w[k]} disabled={!isAdmin} onChange={(e) => setW({ ...w, [k]: Number(e.target.value) })} style={{ width: 140 }} />
          <span className="num" style={{ width: 32 }}>{w[k]}</span></div>
      ))}
      {msg && <div className={`alert ${msg.t} small`} role="status">{msg.m}</div>}
      {isAdmin ? <button className="btn primary" disabled={bad || sumW === 0} onClick={save}>Pénzügyi beállítások mentése</button>
        : <p className="tiny muted">Csak admin módosíthatja.</p>}
    </div>
  );
}
