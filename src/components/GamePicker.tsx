'use client';
import { useState } from 'react';

export type PickGame = { id: string; name: string; hint: string; first: boolean; url: string };
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const MAX = 8;

/**
 * Játékválasztó kereséssel (Dani 2026-12-27: „kerestem egy játékot … tesztelés kiosztásra és azért kellett kattintgatnom, mire megtaláltam”). Keresés nélkül azokat mutatja elöl,
 * amelyek most tesztelhetők (kulcs / build van hozzájuk), utána a legutóbb levelezett játékokat; a többi 2 betű után megvan.
 */
export function GamePicker({ games, value, onChange, testid }: { games: PickGame[]; value: string; onChange: (id: string) => void; testid: string }) {
  const [s, setS] = useState('');
  const cur = games.find((g) => g.id === value);
  if (cur) return (
    <div className="row small" style={{ gap: 8 }} data-testid={`${testid}-picked`} data-value={value}>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{cur.name}</b>{cur.hint && <span className="tiny muted"> · {cur.hint}</span>}</span>
      <button type="button" className="btn ghost small" onClick={() => { setS(''); onChange(''); }} data-testid={`${testid}-change`}>Másik játék</button>
    </div>
  );
  const n = norm(s);
  const hits = n ? games.map((g) => ({ g, at: ` ${norm(g.name)}`.indexOf(n) })).filter((x) => x.at >= 0)
    .sort((a, b) => Number(norm(b.g.name).startsWith(n)) - Number(norm(a.g.name).startsWith(n))).map((x) => x.g) : games.filter((g) => g.first);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <input type="search" value={s} placeholder="Kezdd el írni a játék nevét…" aria-label="Játék keresése" autoComplete="off" onChange={(e) => setS(e.target.value)} data-testid={`${testid}-search`} />
      {!n && hits.length > 0 && <div className="tiny muted">Legvalószínűbbek:</div>}
      {hits.slice(0, MAX).map((g) => (
        <button key={g.id} type="button" className="btn ghost small" style={{ justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal' }} onClick={() => onChange(g.id)} data-testid={`${testid}-option`} data-id={g.id}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{g.name}</b>{g.hint && <span className="tiny muted"> · {g.hint}</span>}</span>
        </button>
      ))}
      {n && !hits.length && <div className="tiny muted" data-testid={`${testid}-none`}>Nincs ilyen nevű játék.</div>}
      {hits.length > MAX && <div className="tiny muted">Még {hits.length - MAX} találat – írj be többet a névből.</div>}
    </div>
  );
}
