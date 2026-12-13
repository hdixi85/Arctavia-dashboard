'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { fmtDateTime } from '@/lib/time';

type Cmd = { id: string; user_name: string; text: string; status: string; answer: string; result: { threadId: string; ok: boolean }[]; created_at: string; mine: boolean };
const STATUS: Record<string, [string, string]> = { var: ['Feldolgozásra vár', 'b-muted'], kesz: ['Kész', 'b-ok'], hiba: ['Nem sikerült', 'b-warn'], visszavonva: ['Visszavonva', 'b-muted'] };

/**
 * 5.2 közös utasítássor a Levelek tetején: egy utasítás több levélre (pl. „a VR-pitcheknél kérj store linket”).
 * A chat (Claude) dolgozza fel; az érintett levelek tervezete új változatot kap; levél NEM megy ki.
 */
export function CommandBar({ recent, visibleIds, pendingRules }: { recent: Cmd[]; visibleIds: string[]; pendingRules: number }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [onlyVisible, setOnlyVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; k: string } | null>(null);
  const send = async () => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string }>('/api/coach', 'POST', { text, targets: onlyVisible ? visibleIds.slice(0, 40) : [] });
    setBusy(false);
    if (!r.ok) { setMsg({ t: r.data?.error ?? 'Nem sikerült.', k: 'bad' }); return; }
    setText(''); setMsg({ t: 'Rögzítve. A következő feldolgozáskor elkészülnek az új változatok – levél nem megy ki.', k: 'ok' }); router.refresh();
  };
  const cancel = async (id: string) => { setBusy(true); await api(`/api/coach/${id}`, 'DELETE'); setBusy(false); router.refresh(); };
  return (
    <details className="card" data-testid="command-bar">
      <summary className="small"><b>Utasítás több levélre</b> <span className="muted">· pl. „a VR-pitcheknél kérj store linket”</span>
        {pendingRules > 0 && <span className="badge b-warn" style={{ marginLeft: 6 }}>{pendingRules} szabályjavaslat vár</span>}</summary>
      <div className="stack" style={{ gap: 8, marginTop: 8 }}>
        <textarea rows={2} style={{ minHeight: 76 }} maxLength={1500} aria-label="Közös utasítás" placeholder="Mit változtassak a választerveken?" value={text} onChange={(e) => setText(e.target.value)} data-testid="command-text" />
        {visibleIds.length > 0 && <label className="row small" style={{ gap: 8 }}><input type="checkbox" style={{ width: 20, height: 20 }} checked={onlyVisible} onChange={(e) => setOnlyVisible(e.target.checked)} data-testid="command-only-visible" />
          Csak az itt látható, válaszra váró levelekre ({Math.min(visibleIds.length, 40)} db)</label>}
        <div className="row"><span className="tiny muted">Kijelölés nélkül a chat választja ki az érintett nyitott leveleket. Semmi nem megy ki jóváhagyás nélkül.</span><span className="spacer" />
          <button className="tbtn" disabled={busy || text.trim().length < 2} onClick={send} data-testid="command-send">Kérés</button></div>
        {msg && <div className={`alert ${msg.k} small`}>{msg.t}</div>}
        {recent.length > 0 && <div className="stack" style={{ gap: 4 }} data-testid="command-recent">
          <div className="lbl">Legutóbbi utasítások</div>
          {recent.map((c) => {
            const [label, cls] = STATUS[c.status] ?? STATUS.var;
            const ok = c.result.filter((x) => x.ok).length;
            return <div key={c.id} className="small"><span className={`badge ${cls}`}>{label}</span> „{c.text}” <span className="tiny muted">· {c.user_name} · {fmtDateTime(c.created_at)}{c.status !== 'var' ? ` · ${ok} levél frissült` : ''}</span>
              {c.answer && <div className="tiny muted">↳ {c.answer}</div>}
              {c.status === 'var' && c.mine && <button className="tbtn sub" style={{ minHeight: 26, marginLeft: 6 }} disabled={busy} onClick={() => cancel(c.id)}>Visszavonás</button>}</div>;
          })}
        </div>}
        <Link className="lnk small" href="/levelek/szabalyok" data-testid="rules-link">Válaszszabályok („mostantól mindig így”) →</Link>
      </div>
    </details>
  );
}
