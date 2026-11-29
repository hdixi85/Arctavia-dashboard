'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/levelek', label: 'Levelek', ico: '✉' },
  { href: '/projektek', label: 'Futó projektek', ico: '▤' },
  { href: '/asztalon', label: 'Asztalon', ico: '◇' },
];

export function TabBar() {
  const path = usePathname();
  return (
    <nav className="tabbar" aria-label="Fő nézetek">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path.startsWith(t.href) ? 'page' : undefined}>
          <span className="ico" aria-hidden>{t.ico}</span>{t.label}
        </Link>
      ))}
    </nav>
  );
}
