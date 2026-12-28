'use client';
import { useState } from 'react';
import type { LeadState } from '@/lib/lead-choice';
import { api } from './api';
import { Swipe } from './Swipe';

/**
 * Kiemelt lehetőség húzása (Dani 2026-12-25): jobbra = továbbvisszük (Asztalon-projekt, nem „Kell”), balra = elutasítjuk – ott valódi levél megy a fejlesztőnek,
 * ezért a sávban és a gombon is látszik, és 10 percig visszavonható. Csak admin (enabled).
 */
export function LeadSwipe({ threadId, name, choice, enabled, keepCard = false, onChange, children }: { /** a már korábban eldöntött játék kártyája is látszik a sáv alatt (Játékok lista) */ keepCard?: boolean; threadId: string; name: string; choice?: LeadState | null; enabled: boolean; onChange?: (decided: boolean) => void; children: React.ReactNode }) {
  const [st, setSt] = useState<{ text: string; right: boolean; undo: boolean; again?: boolean } | null>(choice ? { text: choice.text, right: choice.choice === 'tovabb', undo: choice.undo, again: choice.again } : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async (c: 'tovabb' | 'elutasit' | null) => {
    if (busy) return;
    setBusy(true); setErr('');
    const r = await api(`/api/threads/${threadId}/lead-choice`, 'POST', { choice: c }).catch(() => null);
    setBusy(false);
    const d = r?.data as { error?: string; text?: string } | undefined;
    if (!r?.ok) { setErr(d?.error ?? 'Nem sikerült – próbáld újra.'); return; }
    setSt(c ? { text: d?.text ?? '', right: c === 'tovabb', undo: true } : null);
    onChange?.(!!c);
  };
  if (st) return (
    <div className="stack" style={{ gap: 4 }}>
      <div className={`swdone ${st.right ? 'right' : 'left'}`} role="status" data-testid="lead-done">
        <span style={{ flex: 1, minWidth: 0 }}><b>{st.right ? '✓' : '✕'} {name}</b><br /><span className="tiny muted" data-testid="lead-text">{st.text}</span></span>
        {enabled && st.undo && <button type="button" className="pbtn" disabled={busy} onClick={() => send(null)} data-testid="lead-undo">Visszavonás</button>}
        {enabled && st.again && <button type="button" className="pbtn" disabled={busy} onClick={() => send('tovabb')} data-testid="lead-again">Mégis továbbvisszük</button>}
      </div>
      {err && <div className="tiny bad" role="alert">{err}</div>}
      {keepCard && choice && children}
    </div>
  );
  if (!enabled) return <>{children}</>;
  return (
    <>
      <Swipe right="✓ Továbbvisszük" left="✕ Elutasítjuk, levél megy" busy={busy} onSwipe={(s) => send(s === 'right' ? 'tovabb' : 'elutasit')}
        footer={<div className="swbtns">
          <button type="button" className="pbtn" disabled={busy} onClick={() => send('elutasit')} data-testid="lead-no">✉ Elutasítjuk</button>
          <button type="button" className="pbtn accent" disabled={busy} onClick={() => send('tovabb')} data-testid="lead-yes">Továbbvisszük</button>
        </div>}>{children}</Swipe>
      {err && <div className="tiny bad" role="alert" data-testid="lead-err">{err}</div>}
    </>
  );
}
export const LEAD_HINT = 'Húzd jobbra: továbbvisszük (az Asztalra kerül) · balra: elutasítjuk, és levél megy a fejlesztőnek – 10 percig visszavonhatod.';
