'use client';
import { useRef, useState } from 'react';
import { haptic } from '@/lib/haptic';
import { api } from './api';

export type Decision = 'erdekel' | 'nem_erdekel';
const LABEL: Record<Decision, string> = { erdekel: 'Érdekel', nem_erdekel: 'Nem érdekel' };
/** Ennyi képpont húzás kell a döntéshez (keskeny kártyán a szélesség harmada), és a képernyő széléről induló mozdulat (iPhone „vissza”) nem számít. */
const NEED = 110, EDGE = 28;

/**
 * Húzással dönthető játékkártya (Dani 2026-12-25: „jobbra húzom érdekel, balra húzom nem érdekel”). Csak érintéssel; a függőleges görgetést nem zavarja.
 * Döntés után a kártya helyén egy sor marad „Visszavonás” gombbal. Levelet, megkeresést nem indít – ugyanaz a mentés, mint a gomboknál.
 * buttons: a kártya alatt két gomb is legyen (gépen nincs húzás) – ahol a kártyán már vannak gombok, nem kell.
 */
export function SwipeDecide({ gameId, name, decision, enabled, buttons = false, children }: { gameId: string; name: string; decision: Decision | null; enabled: boolean; buttons?: boolean; children: React.ReactNode }) {
  const [dx, setDx] = useState(0);
  const [saved, setSaved] = useState<Decision | null>(null);   // most, ebben a listában hozott döntés
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const g = useRef<{ id: number; x: number; y: number; axis: 'x' | 'y' | null; need: number; armed: boolean; dx: number } | null>(null);
  const suppress = useRef(false);
  if (!enabled) return <>{children}</>;

  const send = async (next: Decision | null) => {
    if (busy) return;
    setBusy(true); setErr('');
    const r = await api(`/api/games/${gameId}/scout`, 'POST', { decision: next }).catch(() => null);
    setBusy(false); setDx(0);
    if (!r?.ok) { setErr((r?.data as { error?: string } | undefined)?.error ?? 'Nem sikerült menteni – próbáld újra.'); return; }
    setSaved(next === decision ? null : next);
  };
  if (saved) return (
    <div className={`swdone ${saved}`} role="status" data-testid="swipe-done">
      <span className="ellipsis"><b>{saved === 'erdekel' ? '✓' : '✕'} {LABEL[saved]}</b> – {name}</span>
      <button type="button" className="pbtn" disabled={busy} onClick={() => send(decision)} data-testid="swipe-undo">Visszavonás</button>
      {err && <span className="tiny bad">{err}</span>}
    </div>
  );

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    suppress.current = false;
    if (busy || e.pointerType === 'mouse' || !e.isPrimary || e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) { g.current = null; return; }
    g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, need: Math.min(NEED, e.currentTarget.offsetWidth / 3), armed: false, dx: 0 };
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    const x = e.clientX - s.x, y = e.clientY - s.y;
    if (!s.axis) {
      if (Math.abs(x) < 12 && Math.abs(y) < 12) return;
      s.axis = Math.abs(x) > Math.abs(y) * 1.5 ? 'x' : 'y';
      if (s.axis === 'x') { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* régi böngésző */ } }
    }
    if (s.axis !== 'x') return;
    const same = (x > 0 ? 'erdekel' : 'nem_erdekel') === decision;   // ami már ez a döntés, arra csak rugózik
    s.dx = same ? Math.sign(x) * Math.min(24, Math.abs(x) / 5) : x;
    const armed = !same && Math.abs(x) >= s.need;
    if (armed && !s.armed) haptic();
    s.armed = armed;
    setDx(s.dx);
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    g.current = null;
    if (!s || s.id !== e.pointerId || s.axis !== 'x') return;
    suppress.current = true;
    if (s.armed) send(s.dx > 0 ? 'erdekel' : 'nem_erdekel'); else setDx(0);
  };
  const side = dx > 0 ? 'erdekel' : 'nem_erdekel';
  return (
    <div className="swipe" data-testid="swipe" data-side={dx ? side : undefined}>
      {dx !== 0 && <div className={`swbg ${side}`} aria-hidden><span>{side === 'erdekel' ? '✓ Érdekel' : 'Nem érdekel ✕'}</span></div>}
      <div className="swcard" style={dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { g.current = null; setDx(0); }}
        onClickCapture={(e) => { if (suppress.current) { suppress.current = false; e.preventDefault(); e.stopPropagation(); } }}>
        {children}
        {buttons && (
          <div className="swbtns">
            {decision !== 'nem_erdekel' && <button type="button" className="pbtn" disabled={busy} onClick={() => send('nem_erdekel')} data-testid="swipe-no">Nem érdekel</button>}
            {decision !== 'erdekel' && <button type="button" className="pbtn accent" disabled={busy} onClick={() => send('erdekel')} data-testid="swipe-yes">Érdekel</button>}
          </div>
        )}
      </div>
      {err && <div className="tiny bad" role="alert" data-testid="swipe-err">{err}</div>}
    </div>
  );
}
