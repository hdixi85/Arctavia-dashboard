'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

const TABS: { href: string; label: string; ico: string; also?: string[] }[] = [
  { href: '/ma', label: 'Ma', ico: '◉' },
  { href: '/levelek', label: 'Levelek', ico: '✉' },
  { href: '/projektek', label: 'Projektek', ico: '▤' },
  { href: '/jatekok', label: 'Játékok', ico: '◈', also: ['/asztalon'] },
  { href: '/kreatorok', label: 'Creatorok', ico: '◇', also: ['/kampanyok'] },
];

/** Alsó menü. Koppintásra azonnal átvált az aktív fül (nem várja meg a szervert), és a vékony csík jelzi a töltést. */
export function TabBar({ badges = {} }: { badges?: Record<string, number> }) {
  const path = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => { setPending(null); }, [path]);
  const active = pending ?? path;
  return (
    <>
      {pending && <div className="navbar-progress" aria-hidden />}
      <nav className="tabbar" aria-label="Fő nézetek">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} prefetch aria-current={[t.href, ...(t.also ?? [])].some((h) => active.startsWith(h)) ? 'page' : undefined}
            onClick={() => { if (path !== t.href) setPending(t.href); }}>
            <span className="ico" aria-hidden>{t.ico}{(badges[t.href] ?? 0) > 0 && <span className="tbadge" data-testid={`badge-${t.href.slice(1)}`}>{badges[t.href] > 99 ? '99+' : badges[t.href]}</span>}</span>{t.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
