'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

/** A régi #horgony-linkek (pl. /beallitasok#gmail) a megfelelő fülre visznek – a horgony a szervernek nem jut el, ezért itt döntünk. */
const HASH_TAB: Record<string, string> = {
  gmail: 'levelezes', kuldesek: 'levelezes',
  forrasok: 'projektek', penzugy: 'projektek', 'publisher-score': 'projektek', arfolyam: 'projektek', 'versenytars-jelzesek': 'projektek', ajanlo: 'projektek',
  marketing: 'marketing',
  veszleallitas: 'altalanos', hatter: 'altalanos', 'ai-keret': 'altalanos', hangasszisztens: 'altalanos', 'claude-csatlakozo': 'altalanos', felhasznalok: 'altalanos',
};

export function SettingsHashTab() {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    const want = HASH_TAB[hash];
    const cur = sp.get('f') ?? 'altalanos';
    if (want && want !== cur) router.replace(`${path}?f=${want}#${hash}`);
    else if (hash) document.getElementById(hash)?.scrollIntoView();
  }, [path, router, sp]);
  return null;
}
