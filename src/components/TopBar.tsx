import Link from 'next/link';
import { Bell } from './Bell';
export function TopBar({ title, back, children }: { title: string; back?: string; children?: React.ReactNode }) {
  return (
    <header className="topbar">
      {back && <Link className="iconbtn" href={back} aria-label="Vissza">‹</Link>}
      <h1>{title}</h1>
      {children}
      <Bell />
      <Link className="iconbtn" href="/beallitasok" aria-label="Beállítások">⚙</Link>
    </header>
  );
}
