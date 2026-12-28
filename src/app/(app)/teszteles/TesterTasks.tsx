'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/components/api';
import { flash } from '@/components/Flash';
import type { TesterTask } from '@/lib/tester-tasks';

type Act = 'kesz' | 'elakadt' | 'megjegyzes';
const ASK: Record<Act, { hold: string; ok: string; sent: string }> = {
  kesz: { hold: 'Mi lett az eredmény? (nem kötelező)', ok: 'Igen, kész', sent: 'Készre jelölve – a kiosztó értesítést kap' },
  elakadt: { hold: 'Min akadtál el? Mi kell hozzá?', ok: 'Elküldöm', sent: 'Jelezve – a kiosztó értesítést kap' },
  megjegyzes: { hold: 'Megjegyzés vagy kérdés', ok: 'Elküldöm', sent: 'Megjegyzés elküldve' },
};
const day = (s: string) => new Date(s).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric' });

/** A tesztelő sima feladatai a saját Tesztelés oldalán (Dani 2026-12-28). Levél, projekt és más feladata itt nem látszik. */
export function TesterTasks({ items }: { items: TesterTask[] }) {
  const router = useRouter();
  const [ask, setAsk] = useState<{ id: string; act: Act } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const open = items.filter((t) => !t.done), done = items.filter((t) => t.done);
  if (!items.length) return null;
  const start = (id: string, act: Act) => { setAsk(ask?.id === id && ask.act === act ? null : { id, act }); setText(''); setErr(''); };
  const send = async (t: TesterTask, act: Act) => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>(`/api/qa/tasks/${t.id}`, 'POST', { action: act, note: text, version: t.updated_at });
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült – próbáld újra.'); return; }
    setAsk(null); setText(''); flash(ASK[act].sent); router.refresh();
  };
  return (
    <div className="stack" style={{ gap: 6 }} id="feladataim" data-testid="tester-tasks">
      <div className="section-title">Feladataim ({open.length})</div>
      {!open.length && <div className="card small muted">Most nincs nyitott feladatod.</div>}
      {open.map((t) => (
        <div key={t.id} className="card small stack" style={{ gap: 6 }} data-testid="tester-task">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {t.priority === 'magas' && <span className="badge b-bad">Magas</span>}
            {t.overdue && <span className="badge b-warn">Lejárt</span>}
            {t.stuck && <span className="badge b-bad" data-testid="tester-task-is-stuck">Elakadt</span>}
          </div>
          <b style={{ overflowWrap: 'anywhere' }}>{t.title}</b>
          {(t.due_at || t.waiting) && <div className="tiny muted">{t.due_at ? `Határidő: ${day(t.due_at)}` : ''}{t.due_at && t.waiting ? ' · ' : ''}{t.waiting ? 'egy másik feladat elkészültére vár' : ''}</div>}
          {t.details && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t.details}</div>}
          {t.notes.map((n, i) => <div key={i} style={{ overflowWrap: 'anywhere' }} data-testid="tester-task-msg"><b>{n.mine ? 'Te: ' : 'Üzenet: '}</b>{n.text}</div>)}
          {t.stuck && <div style={{ overflowWrap: 'anywhere' }}><b>Ezt jelezted: </b>{t.stuck}</div>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn small primary" disabled={busy} onClick={() => start(t.id, 'kesz')} data-testid="tester-task-done">Kész</button>
            <button className="btn small" disabled={busy} onClick={() => start(t.id, 'elakadt')} data-testid="tester-task-stuck">Elakadtam</button>
            <button className="btn small ghost" disabled={busy} onClick={() => start(t.id, 'megjegyzes')} data-testid="tester-task-note">Megjegyzés</button>
          </div>
          {ask?.id === t.id && (
            <div className="stack" style={{ gap: 6 }}>
              <textarea rows={2} maxLength={500} value={text} placeholder={ASK[ask.act].hold} aria-label={ASK[ask.act].hold} onChange={(e) => setText(e.target.value)} data-testid="tester-task-text" />
              <button className="btn small primary" disabled={busy || (ask.act !== 'kesz' && !text.trim())} onClick={() => send(t, ask.act)} data-testid="tester-task-send">{ASK[ask.act].ok}</button>
              {err && <div className="small" role="alert" style={{ color: 'var(--bad)' }} data-testid="tester-task-err">{err}</div>}
            </div>
          )}
        </div>
      ))}
      {done.length > 0 && (
        <details className="card small" data-testid="tester-tasks-done">
          <summary><b>Kész az elmúlt 7 napban ({done.length})</b></summary>
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>{done.map((t) => <div key={t.id} style={{ overflowWrap: 'anywhere' }}>✓ {t.title}</div>)}</div>
        </details>
      )}
    </div>
  );
}
