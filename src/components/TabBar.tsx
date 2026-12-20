'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { Area } from '@/lib/permissions';
import { Icon, type IconName } from './Icon';

// solo: csak akkor külön fül, ha a Játékok fül nem látszik (Tesztelő); máskor a Játékok fül alnézete
const TABS: { href: string; label: string; ico: IconName; also?: string[]; area: Area; solo?: boolean }[] = [
  { area: 'ma', href: '/ma', label: 'Ma', ico: 'day' },
  { area: 'levelek', href: '/levelek', label: 'Levelek', ico: 'mail' },
  { area: 'projektek', href: '/projektek', label: 'Projektek', ico: 'folder' },
  { area: 'jatekok', href: '/jatekok', label: 'Játékok', ico: 'games', also: ['/asztalon', '/teszteles', '/tartalmak'] },
  { area: 'kreatorok', href: '/kreatorok', label: 'Creatorok', ico: 'people', also: ['/kampanyok'] },
  { area: 'teszteles', href: '/teszteles', label: 'Tesztelés', ico: 'check', solo: true },
];

/** Alsó menü (lebegő, lekerekített sáv az arculat szerint). Koppintásra azonnal átvált az aktív fül (nem várja meg a szervert), és a vékony csík jelzi a töltést. */
export function TabBar({ badges = {}, areas }: { badges?: Record<string, number>; areas: Area[] }) {
  const path = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => { setPending(null); }, [path]);
  const active = pending ?? path;
  const shown = TABS.filter((t) => areas.includes(t.area) && !(t.solo && areas.includes('jatekok')));
  return (
    <>
      {pending && <div className="navbar-progress" aria-hidden />}
      <div className="dockwrap">
        <nav className="tabbar" aria-label="Fő nézetek" style={{ gridTemplateColumns: `repeat(${Math.max(1, shown.length)}, 1fr)` }}>
          {shown.map((t) => {
            const on = [t.href, ...(t.also ?? [])].some((h) => active.startsWith(h));
            return (
              <Link key={t.href} href={t.href} prefetch aria-current={on ? 'page' : undefined}
                onClick={() => { if (path !== t.href) setPending(t.href); }}>
                <span className="ico" aria-hidden><Icon name={t.ico} size={24} stroke={on ? 2 : 1.7} />{(badges[t.href] ?? 0) > 0 && <span className="tbadge" data-testid={`badge-${t.href.slice(1)}`}>{badges[t.href] > 99 ? '99+' : badges[t.href]}</span>}</span>{t.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </>
  );
}
