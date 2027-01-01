'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Ennyi szünet után az app a kezdőoldalon (Ma) nyílik meg (Dani 2026-12-30: „nem a mával kezdődik”): a telefon napokig ott tartja az appot, ahol legutóbb abbahagytad. */
export const RESUME_MIN = 10;
export const shouldGoHome = (o: { hiddenMs: number; path: string; home: string; typed: boolean; standalone: boolean }) =>
  o.standalone && !o.typed && o.path !== o.home && o.hiddenMs >= RESUME_MIN * 60_000;
/** Elkezdett szöveg: ami még ott van és nem üres. A kereső és a szűrő nem az (Dani 2027-01-01: a Levelek keresője miatt maradt ott az app). */
export const isDraftField = (e: { isConnected: boolean; tagName: string; value?: string; isContentEditable?: boolean; textContent?: string | null; type?: string; name?: string }) =>
  e.isConnected && e.type !== 'search' && e.name !== 'q' && (e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !['checkbox', 'radio', 'range'].includes(e.type ?? '')))
  && !!(e.isContentEditable ? e.textContent : e.value)?.trim();

const KEY = 'desk.hatterben';   // mikor került a háttérbe – a telefon közben be is zárhatja az appot, ezért nem elég a memóriában
const read = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };
const write = (n: number) => { try { if (n) localStorage.setItem(KEY, String(n)); else localStorage.removeItem(KEY); } catch { /* privát mód */ } };
/** Értesítésre koppintva nyílt? (a service worker írja be, sw.js) */
const fromPush = async () => { try { return Date.now() - Number(await (await caches.match('/__ertesites'))?.text()) < 15_000; } catch { return false; } };

/** Csak a telepített appban; elkezdett szövegnél és értesítésből megnyitva marad, ahol van. */
export function ResumeHome({ home }: { home: string }) {
  const router = useRouter(), path = usePathname();
  const cur = useRef(path), fields = useRef(new Set<HTMLInputElement>());
  useEffect(() => { cur.current = path; fields.current.clear(); }, [path]);
  useEffect(() => {
    let notified = 0, t = 0;
    const input = (e: Event) => { if (e.target instanceof HTMLElement) fields.current.add(e.target as HTMLInputElement); };
    const back = () => {
      const at = read(); write(0);
      const hiddenMs = at ? Date.now() - at : 0;
      const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
      const ok = () => Date.now() - notified > 5000 && shouldGoHome({ hiddenMs, path: cur.current, home, typed: [...fields.current].some(isDraftField), standalone });
      if (!ok()) return;
      t = window.setTimeout(async () => { if (ok() && !(await fromPush())) router.push(home); }, 250);   // az értesítés jelzése előbb érjen ide; push: a „vissza” visszavisz oda, ahol abbahagytad
    };
    const vis = () => { clearTimeout(t); if (document.visibilityState === 'hidden') write(Date.now()); else back(); };
    const msg = (e: MessageEvent) => { if ((e.data as { type?: string } | null)?.type === 'ertesites') notified = Date.now(); };
    if (document.visibilityState === 'visible') back();   // a telefon bezárta, és most az utolsó oldalt tölti vissza
    document.addEventListener('visibilitychange', vis); document.addEventListener('input', input, true);
    navigator.serviceWorker?.addEventListener('message', msg);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis); document.removeEventListener('input', input, true); navigator.serviceWorker?.removeEventListener('message', msg); };
  }, [router, home]);
  return null;
}
