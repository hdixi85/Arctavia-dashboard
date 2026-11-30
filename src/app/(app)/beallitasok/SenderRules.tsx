'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

type Rule = { id: string; pattern: string; category: 'tajekoztato' | 'normal' };
export function SenderRules({ rules }: { rules: Rule[] }) {
  const router = useRouter();
  const [pattern, setPattern] = useState('');
  const [cat, setCat] = useState<Rule['category']>('tajekoztato');
  const [err, setErr] = useState('');
  const call = async (b: unknown) => { setErr(''); const r = await api<{ error?: string }>('/api/sender-rules', 'POST', b); if (!r.ok) setErr(r.data?.error ?? 'Nem sikerült.'); else { setPattern(''); router.refresh(); } };
  return (
    <div className="stack small">
      <p className="muted" style={{ margin: 0 }}>„Tájékoztató”: az ilyen feladók levelei nem kerülnek a Döntésre vár közé, és nem mennek AI-hoz. „Mindig rendes”: akkor is rendes levélként kezeli, ha hírlevélnek látszik.</p>
      {!rules.length && <div className="muted">Nincs feladói szabály.</div>}
      {rules.map((r) => (
        <div key={r.id} className="row" data-testid="sender-rule"><span style={{ flex: 1, overflowWrap: 'anywhere' }}>{r.pattern}</span>
          <span className="badge">{r.category === 'tajekoztato' ? 'Tájékoztató' : 'Mindig rendes'}</span>
          <button className="btn small ghost" aria-label={`Szabály törlése: ${r.pattern}`} onClick={() => call({ removeId: r.id })}>✕</button></div>
      ))}
      <div className="row" style={{ alignItems: 'stretch' }}>
        <input type="text" aria-label="Cím vagy domain" placeholder="nev@ceg.hu vagy @ceg.hu" value={pattern} onChange={(e) => setPattern(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
        <select aria-label="Kezelés" value={cat} onChange={(e) => setCat(e.target.value as Rule['category'])} style={{ width: 'auto' }}><option value="tajekoztato">Tájékoztató</option><option value="normal">Mindig rendes</option></select>
        <button className="btn" disabled={!pattern.trim()} onClick={() => call({ pattern, category: cat })}>Hozzáadás</button>
      </div>
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}
