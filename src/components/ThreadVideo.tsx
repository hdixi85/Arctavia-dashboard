'use client';
import { useEffect, useRef, useState } from 'react';
import type { ThreadMedia } from '@/lib/thread-media';
import { Media } from './FeaturedGames';

/** Kis videó a levélkártyán: a lejátszó és a kép is csak akkor töltődik be, amikor a kártya a képernyő közelébe ér (hosszú listánál kíméli az adatforgalmat). */
export function ThreadVideo({ m }: { m: ThreadMedia }) {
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
  return <div ref={ref} className="tvid" data-testid="thread-video">{near && <Media g={{ ...m, score: null }} />}</div>;
}
