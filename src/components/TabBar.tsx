'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/ma', label: 'Ma', ico: '◉' },
  { href: '/levelek', label: 'Levelek', ico: '✉' },
  { href: '/projektek', label: 'Projektek', ico: '▤' },
  { href: '/asztalon', label: 'Asztalon', ico: '◇' },
];

export function TabBar({ badges = {} }: { badges?: Record<string, number> }) {
  const path = usePathname();
  return (
    <nav className="tabbar" aria-label="Fő nézetek">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path.startsWith(t.href) ? 'page' : undefined}>
          <span className="ico" aria-hidden>{t.ico}{(badges[t.href] ?? 0) > 0 && <span className="tbadge" data-testid={`badge-${t.href.slice(1)}`}>{badges[t.href] > 99 ? '99+' : badges[t.href]}</span>}</span>{t.label}
        </Link>
      ))}
    </nav>
  );
}
