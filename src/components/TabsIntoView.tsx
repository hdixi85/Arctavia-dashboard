'use client';
import { useEffect, useRef } from 'react';

/** Sok fülnél (pl. Creatorok, projekt-adatlap) a kijelölt fül ne lógjon ki a képből: a fülsort úgy görgeti, hogy látszódjon. */
export function TabsIntoView() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const nav = ref.current?.parentElement;
    const a = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !a || nav.scrollWidth <= nav.clientWidth) return;
    const left = a.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + a.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - (nav.clientWidth - a.offsetWidth) / 2);
  }, []);
  return <span ref={ref} hidden />;
}
