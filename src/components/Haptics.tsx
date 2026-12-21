'use client';
import { useEffect } from 'react';
import { haptic } from '@/lib/haptic';

/** Koppintásra rövid rezgés minden „akció” elemnél: gomb, kapcsoló, fül, menüpont, lenyíló, szűrő-chip. */
const ACTION = 'button, [role="switch"], input[type="checkbox"], input[type="radio"], summary, .tabbar a, .toptabs a, .appmenu a, a.cta, a.pbtn, a.chip2, a.btn';

export function Haptics() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t || t.closest('[data-haptic-ignore]')) return;
      const el = t.closest(ACTION) as HTMLButtonElement | null;
      if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
      haptic();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  return null;
}
