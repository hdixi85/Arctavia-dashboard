'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { Toggle } from '@/components/Toggle';
import { fmtDateTime } from '@/lib/time';
import type { FindingView } from '@/lib/ux';

const KIND = {
  enabled: { label: 'Használat feljegyzése', testid: 'ux-toggle', note: 'Mindenkinél, aki belép. Előtte szólj a csapatnak és a tesztelőnek.' },
  daily: { label: 'Lista minden reggel', testid: 'ux-daily', note: 'Reggel 7 után az előző napról. Kikapcsolva hetente egyszer, hétfőn készül.' },
};
export function UxToggle({ on, kind }: { on: boolean; kind: keyof typeof KIND }) {
  const router = useRouter();
  const [v, setV] = useState(on), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const change = async (next: boolean) => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>('/api/settings/ux', 'PUT', { [kind]: next }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(r?.data?.error ?? 'Nem sikerült, próbáld újra.'); return; }
    setV(next); router.refresh();
  };
  return <>
    <Toggle on={v} busy={busy} onChange={change} {...KIND[kind]} />
    {err && <div className="alert bad small" role="alert">{err}</div>}
  </>;
}

export function FindingCard({ f, live = false }: { f: FindingView; live?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const decide = async (decision: 'javitsuk' | 'nem_kell' | null) => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>(`/api/ux/findings/${f.id}`, 'POST', { decision }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(r?.data?.error ?? 'Nem sikerült, próbáld újra.'); return; }
    router.refresh();
  };
  return (
    <article className="card stack" style={{ gap: 8 }} data-testid={live ? 'ux-live' : 'ux-finding'}>
      <div><b style={{ overflowWrap: 'anywhere' }}>{f.title}</b>{f.where !== f.title && <span className="small muted"> · {f.where}</span>}</div>
      <div className="small">{f.what.map((w) => <div key={w}>{w}</div>)}<div className="muted">Kinél: {f.roles}</div></div>
      {f.suggestion ? <div className="small" data-testid="ux-suggestion"><b>A Claude javaslata:</b> {f.suggestion}</div> : !live && !f.decision && <div className="small muted">A Claude a következő futáskor ír hozzá javaslatot.</div>}
      <details className="small" data-testid="ux-cases"><summary>Mi történt lépésről lépésre? ({f.cases.length})</summary>
        {f.cases.map((c, i) => <div key={i} style={{ marginTop: 8 }}><b>{fmtDateTime(c.at)}, {c.role}</b>: {c.what}
          <ol style={{ margin: '4px 0 0 20px', padding: 0, overflowWrap: 'anywhere' }}>{c.steps.map((s, j) => <li key={j}>{s}</li>)}</ol></div>)}
      </details>
      {!live && (f.decision
        ? <div className="row small" style={{ gap: 8 }} data-testid="ux-decided"><b>{f.decision === 'javitsuk' ? '✓ Javítsuk' : '✕ Nem kell'}</b><span className="spacer" /><button type="button" className="pbtn" disabled={busy} onClick={() => decide(null)} data-testid="ux-undo">Visszavonás</button></div>
        : <div className="row" style={{ gap: 8 }}><button type="button" className="btn primary" disabled={busy} onClick={() => decide('javitsuk')} data-testid="ux-yes">Javítsuk</button>
          <button type="button" className="btn" disabled={busy} onClick={() => decide('nem_kell')} data-testid="ux-no">Nem kell</button></div>)}
      {err && <div className="alert bad small" role="alert">{err}</div>}
    </article>
  );
}
