import Link from 'next/link';
import { Bell } from './Bell';
import { AutoBack, BackButton } from './BackButton';

/** Sötét fejléc a logóval; opcionális fülek alatta (pl. Új / Folyamatban / Lezárt). */
export function TopBar({ title, back, children, tabs }: {
  title: string; back?: string; children?: React.ReactNode;
  tabs?: { href: string; label: string; active: boolean; testid?: string }[];
}) {
  return (
    <header className="topbar">
      <div className="topbar-row">
        {back ? <BackButton href={back} /> : <AutoBack />}
        <svg className="logo" width="26" height="28" viewBox="20 60 150 165" aria-hidden="true">
          <polygon points="82,64 107,64 167,212 141,212 123.6,169 68,169 52,212 27,212" fill="#FF8046" />
          <polygon points="94.5,94 115.5,147 74.3,147" fill="#101923" />
          <polygon points="157,169 88,194 97,222 166,197" fill="#2A3340" />
        </svg>
        <h1>{title}</h1>
        {children}
        <Bell />
        <Link className="iconbtn" href="/beallitasok" aria-label="Beállítások">⚙</Link>
      </div>
      {tabs && (
        <nav className="toptabs" aria-label="Nézetek">
          {tabs.map((t) => <Link key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} data-testid={t.testid}>{t.label}</Link>)}
        </nav>
      )}
    </header>
  );
}
