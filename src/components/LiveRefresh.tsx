'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * Élő frissítés: 30 mp-enként (és amikor az app újra előtérbe kerül) megnézi, jött-e új levél vagy változás; ha igen,
 * frissíti az oldalt. Gépelés közben (fókuszban lévő mező) nem frissít, hogy ne vesszen el semmi.
 */
export function LiveRefresh() {
  const router = useRouter();
  const last = useRef<string | null>(null);
  useEffect(() => {
    let stop = false;
    const check = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      try {
        const r = await fetch('/api/changes', { cache: 'no-store' });
        if (!r.ok) return;
        const { v } = (await r.json()) as { v: string };
        const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
        if (last.current !== null && v !== last.current && !typing) router.refresh();
        if (!typing) last.current = v;
      } catch { /* offline: a következő körben újra */ }
    };
    check();
    const t = setInterval(check, 30_000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis);
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [router]);
  return null;
}
