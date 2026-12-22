'use client';
import { useEffect } from 'react';
import { haptic } from '@/lib/haptic';
import { startHapticOverlays } from '@/lib/haptic-overlay';

/** Koppintásra rövid rezgés minden „akció” elemnél (ahol a készülék engedi), és bekapcsolja a látható benyomódást iOS-en. */
const ACTION = 'button, [role="switch"], input[type="checkbox"], input[type="radio"], summary, .tabbar a, .toptabs a, .appmenu a, a.cta, a.pbtn, a.chip2, a.btn';

export function Haptics() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      // a kapcsoló-réteges gombnál a rezgést maga a réteg adja (iOS 26.5+), itt nem kell még egy
      if (!t || t.closest('[data-haptic-ignore]') || t.closest('[data-haptic-attached]')) return;
      const el = t.closest(ACTION) as HTMLButtonElement | null;
      if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
      haptic();
    };
    // iOS-en az :active (a látható benyomódás) csak akkor működik, ha van touchstart-figyelő
    const noop = () => {};
    document.addEventListener('touchstart', noop, { passive: true });
    document.addEventListener('click', onClick, true);
    const stopOverlays = startHapticOverlays();
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('touchstart', noop); stopOverlays(); };
  }, []);
  return null;
}
