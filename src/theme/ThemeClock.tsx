'use client';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { ACTIVE_THEME, isDarkPeriod, msToNextBoundary, periodOf, sectionOf, themeColors } from '@/theme';

/**
 * Napszakváltás a készülék helyi ideje szerint: megnyitáskor (a fejben futó szkript), előtérbe visszatéréskor és a
 * következő időhatáron. Csak a <html> két attribútumát írja át – az oldal nem töltődik újra, így a megnyitott levél,
 * a szűrő, a görgetés és a félig megírt válasz megmarad.
 */
export function ThemeClock() {
  // fő téma (fejléckép): oldalváltáskor frissül; az első megjelenéskor a fejben futó szkript állítja be
  const path = usePathname();
  useEffect(() => { document.documentElement.setAttribute('data-section', sectionOf(path ?? '/')); }, [path]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const colors = themeColors(ACTIVE_THEME);
    const apply = () => {
      const now = new Date(), p = periodOf(now.getHours()), d = document.documentElement;
      if (d.getAttribute('data-period') !== p) d.setAttribute('data-period', p);
      d.setAttribute('data-scheme', isDarkPeriod(p, ACTIVE_THEME) ? 'dark' : 'light');
      // a meta-címkét a Next a fejléc-szkript után is beszúrhatja – ezért itt mindig beállítjuk
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', colors[p]));
      clearTimeout(timer);
      timer = setTimeout(apply, msToNextBoundary(now) + 500);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') apply(); };
    apply();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', apply);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', apply); };
  }, []);
  return null;
}
