'use client';
import { useEffect, useRef, useState } from 'react';

/** Összecsukható rész a levél oldalán (Dani 2026-12-30: „az egész levelezés nagyon átláthatatlan”): felül csak a lényeg, minden más egy koppintásra. */
export function Fold({ id, title, note, open: initial = false, children }: { id: string; title: string; note?: string; open?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(initial), me = useRef<HTMLDetailsElement>(null);
  // a címben lévő #hely (pl. értesítésből, másik oldalról) kinyitja azt a részt, amelyikben van – különben a link egy csukott dobozra vinne
  useEffect(() => {
    const go = () => {
      const el = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
      if (!el || !me.current?.contains(el)) return;
      setOpen(true); setTimeout(() => el.scrollIntoView({ block: 'start' }), 60);
    };
    go(); window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, []);
  return (
    <details ref={me} className="fold" id={id} data-testid={`fold-${id}`} open={open} onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open); }}>
      <summary><b>{title}</b>{note && <span className="fold-note">{note}</span>}</summary>
      <div className="stack fold-body">{children}</div>
    </details>
  );
}
/** Kinyitja és a képernyőre görgeti. */
export function openFold(id: string) {
  const el = document.getElementById(id) as HTMLDetailsElement | null;
  if (!el) return;
  el.open = true;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
