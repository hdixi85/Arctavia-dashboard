'use client';
import { useState } from 'react';
import { api } from '@/components/api';

type Grant = { id: string; user: string; client: string; created_at: string; last_used_at: string | null };
const when = (s: string | null) => (s ? new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' }) : '–');

/** Claude-csatlakozó (hangasszisztens „B”): be/ki + hozzáférések – csak admin módosít. */
export function McpPanel({ on, grants, url, isAdmin }: { on: boolean; grants: Grant[]; url: string; isAdmin: boolean }) {
  const [v, setV] = useState(on);
  const [list, setList] = useState(grants);
  const [msg, setMsg] = useState('');
  const change = async (next: boolean) => {
    setV(next); setMsg('');
    const r = await api<{ error?: string }>('/api/settings/mcp', 'PUT', { on: next });
    if (!r.ok) { setV(!next); setMsg(r.data?.error ?? 'Nem sikerült menteni.'); } else setMsg('Mentve.');
  };
  const revoke = async (id: string) => {
    const r = await api<{ error?: string }>(`/api/settings/mcp?id=${id}`, 'DELETE', {});
    if (r.ok) setList((l) => l.filter((g) => g.id !== id)); else setMsg(r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="mcp-panel">
      <label className="checkline"><input type="checkbox" checked={v} disabled={!isAdmin} onChange={(e) => change(e.target.checked)} data-testid="mcp-toggle" />
        <span><b>Claude-csatlakozó bekapcsolva</b> (a Claude-app – szövegben és hangmódban – olvashatja az Arctavia adatait)</span></label>
      <div className="tiny muted"><b>Alapból kikapcsolva.</b> Csak olvasás: levelet nem küld, semmit nem módosít. Admin és Csapattag a saját fiókjával lép be és hagyja jóvá. Kikapcsolva minden hozzáférés azonnal megszűnik.</div>
      <div className="small">A Claude-ba ezt a címet kell beírni (Beállítások → Csatlakozók → Egyéni csatlakozó hozzáadása):</div>
      <code className="small" data-testid="mcp-url" style={{ wordBreak: 'break-all' }}>{url}</code>
      <div className="small"><b>Hozzáférések</b> ({list.length})</div>
      {list.length === 0 ? <div className="tiny muted">Még senki nem kapcsolta össze.</div> : (
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }} data-testid="mcp-grants">
          {list.map((g) => <li key={g.id}>{g.user} – {g.client} · engedélyezve {when(g.created_at)} · utoljára {when(g.last_used_at)}
            {isAdmin && <> <button className="btn ghost small" onClick={() => revoke(g.id)} data-testid="mcp-revoke">Visszavonás</button></>}</li>)}
        </ul>)}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
