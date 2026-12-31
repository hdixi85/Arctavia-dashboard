'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Icon } from './Icon';

/**
 * Vissza gomb. Telepített appban (PWA) nincs böngésző-vissza, ezért minden aloldalon saját gomb van.
 * Az appon belüli lépéseket számoljuk (a document.referrer kliensoldali navigációnál nem frissül):
 * ha jöttél valahonnan az appon belül, oda lép vissza; ha az oldalt közvetlenül nyitottad meg, a szülőoldalra.
 */
let steps = 0;
export function NavTracker() {
  const path = usePathname();
  useEffect(() => { steps += 1; }, [path]);
  return null;
}

/** Oda lép vissza, ahonnan az appon belül jöttél; közvetlenül megnyitott oldalnál a megadott szülőoldalra. */
export function goBack(router: { back(): void; push(h: string): void }, href: string) {
  if (steps > 1 && window.history.length > 1) { steps -= 2; router.back(); } else router.push(href);
}

export function BackButton({ href }: { href: string }) {
  const router = useRouter();
  return (
    <a className="iconbtn" href={href} aria-label="Vissza" data-testid="back" onClick={(e) => {
      e.preventDefault();
      goBack(router, href);
    }}><Icon name="back" size={24} /></a>
  );
}

/** Ahol a fülsor látszik (fül vagy alnézet), ott nincs vissza gomb – máshol a szülő a tartalék cél. */
export const ROOTS = ['/ma', '/feladatok', '/csapat', '/levelek', '/projektek', '/asztalon', '/jatekok', '/jatekok/szakaszok', '/jatekok/megjelenes', '/jatekok/figyelo', '/jatekok/megkeresesek', '/teszteles',
  '/kreatorok', '/kreatorok/kereses', '/kreatorok/megkeresesek', '/kreatorok/sablonok', '/marketing', '/tartalmak', '/tartalmak/kimutatas', '/tartalmak/social'];
const PARENT: [RegExp, string][] = [
  [/^\/kampanyok$/, '/marketing'],
];
export function parentOf(path: string): string | null {
  const p = path.replace(/\/+$/, '') || '/';
  if (ROOTS.includes(p) || p === '/') return null;
  for (const [re, to] of PARENT) if (re.test(p)) return to;
  const up = p.slice(0, p.lastIndexOf('/'));
  return up && up !== '' ? up : '/ma';
}
export function AutoBack() {
  const path = usePathname();
  const to = parentOf(path ?? '/');
  return to ? <BackButton href={to} /> : null;
}
