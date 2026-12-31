'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, use, useEffect, useRef, useState } from 'react';

import type { Area, Role } from '@/lib/permissions';
import { Icon } from './Icon';
import { tabsFor } from './nav';
import { haptic } from '@/lib/haptic';
import { TAB_TICK } from '@/lib/haptic-overlay';

/** Egy fül száma – külön érkezik, a menü maga nem vár rá és nem cserélődik ki (Dani 2026-12-30: lassú betöltés; kicserélt menün elveszne a koppintás). */
function TabBadge({ badges, href }: { badges: Promise<Record<string, number>>; href: string }) {
  const n = use(badges)[href] ?? 0;
  return n > 0 ? <span className="tbadge" data-testid={`badge-${href.slice(1)}`}>{n > 99 ? '99+' : n}</span> : null;
}

/**
 * Alsó menü (lebegő, lekerekített sáv az arculat szerint): csoportonként egy fül – Ma · Levelek · Projektek · Marketing
 * (Dani 2026-12-20). A csoportok és a láthatóság a src/components/nav.ts-ben. Koppintásra azonnal átvált az aktív fül
 * (nem várja meg a szervert), és a vékony csík jelzi a töltést.
 */
export function TabBar({ badges, areas, role }: { badges: Promise<Record<string, number>>; areas: Area[]; role: Role }) {
  const path = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => { setPending(null); }, [path]);
  const active = pending ?? path;
  const shown = tabsFor(areas, role);
  const router = useRouter();
  const drag = useRef<{ id: number; x: number; moved: boolean; last: string | null } | null>(null);
  const suppress = useRef(false);
  const tabAt = (nav: HTMLElement, x: number) => {
    const r = nav.getBoundingClientRect();
    const i = Math.min(shown.length - 1, Math.max(0, Math.floor(((x - r.left) / r.width) * shown.length)));
    return shown[i]?.href ?? null;
  };
  const onDown = (e: React.PointerEvent<HTMLElement>) => { suppress.current = false; drag.current = { id: e.pointerId, x: e.clientX, moved: false, last: null }; };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 10) return;
      d.moved = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* régi böngésző */ }
    }
    const href = tabAt(e.currentTarget, e.clientX);
    if (!href || href === d.last) return;
    d.last = href;
    if (href !== (pending ?? path)) {
      // iPhone: a kapcsoló-réteg rezeg (haptic-overlay.ts), máshol a készülék saját rezgése
      if (e.currentTarget.querySelector('[data-haptic-attached]')) e.currentTarget.dispatchEvent(new Event(TAB_TICK));
      else haptic();
      setPending(href); router.push(href);
    }
  };
  const onUp = () => { if (drag.current?.moved) suppress.current = true; drag.current = null; };
  return (
    <>
      {pending && <div className="navbar-progress" aria-hidden />}
      <div className="dockwrap">
        <nav className="tabbar" aria-label="Fő nézetek" style={{ gridTemplateColumns: `repeat(${Math.max(1, shown.length)}, 1fr)` }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}
          onClickCapture={(e) => { if (suppress.current) { suppress.current = false; e.preventDefault(); e.stopPropagation(); } }}>
          {shown.map((t) => {
            const on = [t.href, ...t.match].some((h) => active === h || active.startsWith(h + '/') || active.startsWith(h + '?'));
            return (
              <Link key={t.id} href={t.href} prefetch aria-current={on ? 'page' : undefined}
                onClick={() => { if (path !== t.href) setPending(t.href); }}>
                <span className="ico" aria-hidden><Icon name={t.icon} size={24} stroke={on ? 2 : 1.7} /><Suspense fallback={null}><TabBadge badges={badges} href={t.href} /></Suspense></span>{t.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </>
  );
}
