'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Ennyi szünet után az app a kezdőoldalon (Ma) nyílik meg (Dani 2026-12-30: „nem a mával kezdődik”): a telefon napokig ott tartja az appot, ahol legutóbb abbahagytad. */
export const RESUME_MIN = 30;
export const shouldGoHome = (o: { hiddenMs: number; path: string; home: string; typed: boolean; standalone: boolean }) =>
  o.standalone && !o.typed && o.path !== o.home && o.hiddenMs >= RESUME_MIN * 60_000;

/** Csak a telepített appban; elkezdett szövegnél és értesítésből megnyitva marad, ahol van. */
export function ResumeHome({ home }: { home: string }) {
  const router = useRouter(), path = usePathname();
  const cur = useRef(path), typed = useRef(false);
  useEffect(() => { cur.current = path; typed.current = false; }, [path]);
  useEffect(() => {
    let at = 0, notified = 0, t = 0;
    const input = () => { typed.current = true; };
    const vis = () => {
      if (document.visibilityState === 'hidden') { at = Date.now(); clearTimeout(t); return; }
      const hiddenMs = at ? Date.now() - at : 0; at = 0;
      const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
      const go = () => { if (Date.now() - notified > 5000 && shouldGoHome({ hiddenMs, path: cur.current, home, typed: typed.current, standalone })) router.replace(home); };
      t = window.setTimeout(go, 250);   // az értesítés jelzése előbb érjen ide
    };
    const msg = (e: MessageEvent) => { if ((e.data as { type?: string } | null)?.type === 'ertesites') notified = Date.now(); };
    document.addEventListener('visibilitychange', vis); document.addEventListener('input', input, true);
    navigator.serviceWorker?.addEventListener('message', msg);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis); document.removeEventListener('input', input, true); navigator.serviceWorker?.removeEventListener('message', msg); };
  }, [router, home]);
  return null;
}
