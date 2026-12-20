'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { Area, Role } from '@/lib/permissions';
import { Icon } from './Icon';
import { tabsFor } from './nav';

/**
 * Alsó menü (lebegő, lekerekített sáv az arculat szerint): csoportonként egy fül – Ma · Levelek · Projektek · Marketing
 * (Dani 2026-12-20). A csoportok és a láthatóság a src/components/nav.ts-ben. Koppintásra azonnal átvált az aktív fül
 * (nem várja meg a szervert), és a vékony csík jelzi a töltést.
 */
export function TabBar({ badges = {}, areas, role }: { badges?: Record<string, number>; areas: Area[]; role: Role }) {
  const path = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => { setPending(null); }, [path]);
  const active = pending ?? path;
  const shown = tabsFor(areas, role);
  return (
    <>
      {pending && <div className="navbar-progress" aria-hidden />}
      <div className="dockwrap">
        <nav className="tabbar" aria-label="Fő nézetek" style={{ gridTemplateColumns: `repeat(${Math.max(1, shown.length)}, 1fr)` }}>
          {shown.map((t) => {
            const on = [t.href, ...t.match].some((h) => active === h || active.startsWith(h + '/') || active.startsWith(h + '?'));
            return (
              <Link key={t.id} href={t.href} prefetch aria-current={on ? 'page' : undefined}
                onClick={() => { if (path !== t.href) setPending(t.href); }}>
                <span className="ico" aria-hidden><Icon name={t.icon} size={24} stroke={on ? 2 : 1.7} />{(badges[t.href] ?? 0) > 0 && <span className="tbadge" data-testid={`badge-${t.href.slice(1)}`}>{badges[t.href] > 99 ? '99+' : badges[t.href]}</span>}</span>{t.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </>
  );
}
