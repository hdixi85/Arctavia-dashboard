'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { SimilarView } from '@/lib/similar-view';

/** 4. rész – 3 hasonló játék (Dani 2026-12-20 / 12-22). A számok a hivatalos boltból; a becsült eladás csak adminnak, sávval, feltételezésként. */
const big = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('hu-HU'));
const dec = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
const storeUrl = (s: 'steam' | 'quest', id: string) => (s === 'steam' ? `https://store.steampowered.com/app/${id}` : `https://www.meta.com/experiences/${id}/`);

export function SimilarGames({ v, target, canEdit }: { v: SimilarView; target: { threadId: string } | { gameId: string }; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function mark(p: { store?: 'steam' | 'quest'; id?: string; name: string }, exclude: boolean) {
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/similar-games', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...target, store: p.store, id: p.id, name: p.name, exclude }) });
      if (!r.ok) { setMsg((await r.json().catch(() => ({}))).error ?? 'Nem sikerült.'); return; }
      router.refresh();
    } catch { setMsg('Nem sikerült – próbáld újra.'); } finally { setBusy(false); }
  }
  const sales = new Map((v.sales?.perGame ?? []).map((x) => [x.id, x]));
  const cell = { padding: '3px 4px 3px 0', verticalAlign: 'top' as const, overflowWrap: 'anywhere' as const };
  const row = (label: string, f: (g: SimilarView['games'][number]) => React.ReactNode, id?: string) => (
    <tr style={{ borderTop: '1px solid var(--line, #eee)' }} data-testid={id}><td className="muted" style={{ ...cell, width: '24%' }}>{label}</td>{v.games.map((g, i) => <td key={g.id ?? i} style={cell}>{f(g)}</td>)}</tr>
  );
  const excluded = v.skipped.filter((x) => x.excluded), others = v.skipped.filter((x) => !x.excluded);
  return (
    <div className="tiny stack" style={{ gap: 6 }} data-testid="ps-peers">
      <div><b>Hasonló játékok</b> <span className="muted">(a számok a hivatalos boltból: Steam értékelés-API, Quest: vrdb.app)</span></div>
      {v.games.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }} data-testid="similar-table">
          <tbody>
            {row('', (g) => <a className="lnk" href={storeUrl(g.store, g.id)} target="_blank" rel="noreferrer"><b data-testid="similar-name">{g.name}</b></a>)}
            {row('Értékelés', (g) => `${big(g.reviews)} db`)}
            {row('Pozitív', (g) => (typeof g.positivePct !== 'number' ? '–' : `${dec(g.positivePct)}%`))}
            {row('Ár', (g) => (typeof g.listUsd !== 'number' ? '–' : `${g.listUsd.toLocaleString('hu-HU')} USD`))}
            {row('Megjelent', (g) => (typeof g.ageYears !== 'number' ? '–' : `${dec(g.ageYears)} éve`))}
            {row('Bolt', (g) => (g.store === 'steam' ? 'Steam' : 'Quest'))}
            {v.sales && row('Becsült eladás', (g) => { const s = sales.get(g.id); return s ? `kb. ${big(s.low)}–${big(s.high)} db` : '–'; }, 'similar-sales')}
            {v.games.some((g) => g.why) && row('Miért hasonló', (g) => g.why || '–')}
            {canEdit && row('', (g) => g.id && <button type="button" className="btn ghost small" disabled={busy} data-testid="similar-drop" onClick={() => mark(g, true)}>Nem hasonló</button>)}
          </tbody>
        </table>
      )}
      {v.games.length < 3 && <div data-testid="similar-few">{v.games.length ? `Csak ${v.games.length} valóban hasonló játék van` : 'Nincs használható hasonló játék'} – nem töltöm fel gyengébb találattal{excluded.length ? '; a Claude a következő futáskor másikat keres' : ''}.</div>}
      {v.sales && <div className="muted" data-testid="similar-sales-note">Becslés, nem valódi eladási adat (csak admin látja): {v.sales.from === 'sajat' ? 'a saját játékaink aránya szerint' : 'a Beállításokban megadott feltételezés szerint'} 1 értékelés ≈ {dec(v.sales.min)}–{dec(v.sales.max)} eladott darab.</div>}
      {v.market && <div data-testid="similar-market">{v.market.chance && <div><b>Piaci esély:</b> {v.market.chance}</div>}{v.market.risk && <div><b>Fő kockázat:</b> {v.market.risk}</div>}</div>}
      {excluded.map((x) => <div key={`${x.store}-${x.id}`} className="muted" data-testid="similar-excluded">{x.name} – „Nem hasonló” {canEdit && x.id && <button type="button" className="btn ghost small" disabled={busy} data-testid="similar-restore" onClick={() => mark(x, false)}>Mégis hasonló</button>}</div>)}
      {others.length > 0 && <details><summary className="muted">Kihagyott jelöltek ({others.length})</summary><ul style={{ margin: '2px 0 0 18px' }}>{others.map((x, i) => <li key={i} className="muted">{x.name} – {x.why}</li>)}</ul></details>}
      {msg && <div style={{ color: 'var(--bad, #b00)' }} data-testid="similar-msg">{msg}</div>}
    </div>
  );
}
