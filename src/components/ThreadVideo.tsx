'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ThreadMedia } from '@/lib/thread-media';
import { Media } from './FeaturedGames';

/** Kis videó a levélkártyán: a lejátszó és a kép is csak akkor töltődik be, amikor a kártya a képernyő közelébe ér (hosszú listánál kíméli az adatforgalmat). */
export function ThreadVideo({ m, href, label }: { m: ThreadMedia; /** a képre koppintva ide visz (Dani 2026-12-29) */ href?: string; label?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setNear(true); }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return <div ref={ref} className="tvid" data-testid="thread-video">{near && <Media g={{ ...m, score: null }} />}{href && <Link href={href} className="fopen" aria-label={`${label || m.name || 'Megnyitás'} – megnyitás`} data-testid="video-open" />}</div>;
}

/** Játékról szóló levél, amelyhez nincs videó (Dani 2026-12-22: „ahol nincs videó, ott írja ki”). */
export function NoVideo() {
  return <div className="tiny muted" data-testid="no-video">🎬 Nincs videó a projekthez</div>;
}
