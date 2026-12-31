'use client';
import { useRef, useState } from 'react';
import { haptic } from '@/lib/haptic';

/** Ennyi képpont húzás kell a döntéshez (keskeny kártyán a szélesség harmada), és a képernyő széléről induló mozdulat (iPhone „vissza”) nem számít. */
const NEED = 110, EDGE = 28;
export type SwipeSide = 'right' | 'left';

/**
 * Húzással dönthető kártya (Dani 2026-12-25). Csak érintéssel (gépen a gombok); a függőleges görgetést nem zavarja.
 * right / left: a zöld, ill. szürke sávban látszó felirat; blocked: ezt az irányt nem lehet (már ez a döntés), ott csak rugózik.
 */
export function Swipe({ right, left, blocked, busy, enabled = true, fly = false, onSwipe, footer, children }: { /** elengedéskor a kártya kirepül, csak utána jön a döntés (Válogatás) */ fly?: boolean; right: string; left: string; blocked?: SwipeSide | null; busy?: boolean; enabled?: boolean; onSwipe: (s: SwipeSide) => Promise<unknown> | void; footer?: React.ReactNode; children: React.ReactNode }) {
  const [dx, setDx] = useState(0);
  const g = useRef<{ id: number; x: number; y: number; axis: 'x' | 'y' | null; need: number; armed: boolean; dx: number } | null>(null);
  const [gone, setGone] = useState(false);
  const suppress = useRef(false);
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    suppress.current = false;
    if (!enabled || busy || e.pointerType === 'mouse' || !e.isPrimary || e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) { g.current = null; return; }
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
    const stop = blocked === (x > 0 ? 'right' : 'left');
    s.dx = stop ? Math.sign(x) * Math.min(24, Math.abs(x) / 5) : x;
    const armed = !stop && Math.abs(x) >= s.need;
    if (armed && !s.armed) haptic();
    s.armed = armed;
    setDx(s.dx);
  };
  const onUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    g.current = null;
    if (!s || s.id !== e.pointerId || s.axis !== 'x') return;
    suppress.current = true;
    if (s.armed && fly) { setGone(true); setDx(Math.sign(s.dx) * window.innerWidth); await new Promise((r) => setTimeout(r, 170)); }
    try { if (s.armed) await onSwipe(s.dx > 0 ? 'right' : 'left'); } finally { setDx(0); setGone(false); }
  };
  const side: SwipeSide = dx > 0 ? 'right' : 'left';
  return (
    <div className="swipe" data-testid="swipe" data-side={dx ? side : undefined}>
      {dx !== 0 && <div className={`swbg ${side}`} aria-hidden><span>{side === 'right' ? right : left}</span></div>}
      <div className="swcard" style={dx ? { transform: `translateX(${dx}px)${fly ? ` rotate(${Math.max(-7, Math.min(7, dx / 30))}deg)` : ''}`, transition: gone ? 'transform .17s ease-in' : 'none' } : undefined}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { g.current = null; setDx(0); }}
        onClickCapture={(e) => { if (suppress.current) { suppress.current = false; e.preventDefault(); e.stopPropagation(); } }}>
        {children}
        {footer}
      </div>
    </div>
  );
}
