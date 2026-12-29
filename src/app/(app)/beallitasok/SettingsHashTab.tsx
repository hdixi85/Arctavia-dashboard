'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

/** A régi #horgony-linkek (pl. /beallitasok#gmail) a megfelelő fülre visznek – a horgony a szervernek nem jut el, ezért itt döntünk. */
const HASH_TAB: Record<string, string> = {
  gmail: 'levelezes', kuldesek: 'levelezes', 'rad-var': 'levelezes',
  forrasok: 'projektek', penzugy: 'projektek', 'publisher-score': 'projektek', arfolyam: 'projektek', 'versenytars-jelzesek': 'projektek', ajanlo: 'projektek',
  marketing: 'marketing', videotar: 'marketing',
  veszleallitas: 'altalanos', hatter: 'altalanos', 'ai-keret': 'altalanos', hangasszisztens: 'altalanos', 'claude-csatlakozo': 'altalanos', felhasznalok: 'altalanos',
};

export function SettingsHashTab() {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  useEffect(() => {
    const go = () => {
      const hash = window.location.hash.replace(/^#/, '');
      const want = HASH_TAB[hash];
      if (want && want !== (sp.get('f') ?? 'altalanos')) { router.replace(`${path}?f=${want}#${hash}`); return; }
      const el = hash ? document.getElementById(hash) : null;
      if (el instanceof HTMLDetailsElement) el.open = true;   // az összecsukott szakasz a rá mutató linkre kinyílik
      el?.scrollIntoView();
    };
    go();
    // ugyanezen az oldalon lévő #horgony-link (pl. „Mi fut most?”): a Next.js ilyenkor nem küld hashchange eseményt, ezért a koppintást figyeljük
    let t: ReturnType<typeof setTimeout> | undefined;
    const click = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.('a[href*="#"]')) { clearTimeout(t); t = setTimeout(go, 150); } };
    document.addEventListener('click', click); window.addEventListener('hashchange', go);
    return () => { clearTimeout(t); document.removeEventListener('click', click); window.removeEventListener('hashchange', go); };
  }, [path, router, sp]);
  return null;
}
