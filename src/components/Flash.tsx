'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

const EVT = 'arctavia-flash', MS = 5000;
/** Rövid visszajelzés, amely az oldalváltást is túléli (Dani 2026-12-27: küldés után az ablak bezárul, és a lista jön – de látszódjon, hogy elment). */
export const flash = (text: string) => window.dispatchEvent(new CustomEvent(EVT, { detail: text }));

export function Flash() {
  const [m, setM] = useState<{ text: string } | null>(null);
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    const on = (e: Event) => setM({ text: (e as CustomEvent<string>).detail });
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  useEffect(() => { if (!m) return; const t = setTimeout(() => setM(null), MS); return () => clearTimeout(t); }, [m]);
  // visszalépéskor a böngésző a régi listát mutatná, benne az épp elküldött levéllel – ezért frissítünk
  useEffect(() => { if (m) router.refresh(); }, [path]);   // eslint-disable-line react-hooks/exhaustive-deps
  return m && <div className="flash" role="status" data-testid="send-result">✓ {m.text}</div>;
}
