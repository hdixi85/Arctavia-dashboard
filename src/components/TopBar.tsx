import { Children } from 'react';
import Link from 'next/link';
import { TabsIntoView } from './TabsIntoView';
import { Bell } from './Bell';
import { AutoBack, BackButton } from './BackButton';
import { Icon } from './Icon';
import { UxMiss } from './UxMiss';
import { MenuButton } from './AppMenu';

type Tab = { href: string; label: string; active: boolean; testid?: string };

/** A fülek sora (pl. Új / Folyamatban / Lezárt) – a fejléc alatt, görgetéskor felül marad. */
function TopTabs({ tabs }: { tabs: Tab[] }) {
  return (
    <nav className={`toptabs ${tabs.length > 4 ? 'five' : ''}`} aria-label="Nézetek">
      {tabs.map((t) => <Link key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} data-testid={t.testid}>{t.label}</Link>)}
      <TabsIntoView key={tabs.find((t) => t.active)?.href ?? ''} />
    </nav>
  );
}

/** Alnézetek a fül alatt (pl. Játékok: Összes / Megjelenés után). */
function SubTabs({ tabs }: { tabs: Tab[] }) {
  return <nav className="subtabs" aria-label="Alnézetek">{tabs.map((t) => <Link key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} data-testid={t.testid}>{t.label}</Link>)}</nav>;
}

function HeaderIcons() {
  return (
    <>
      <UxMiss />
      <Bell />
      <Link className="iconbtn hset" href="/beallitasok" aria-label="Beállítások"><Icon name="settings" /></Link>
    </>
  );
}

/**
 * Fejléc. Fő oldalakon (vissza gomb nélkül) a nagy, képes arculati fejléc: logó, ARCTAVIA, „PC & VR publishing”, nagy cím
 * narancs ponttal, mögötte a napszakhoz illő illusztráció. Aloldalakon (`back`) kisebb fejléc vissza gombbal.
 * A kép és a színek az arculatból jönnek (src/theme) – itt nincs beégetett szín.
 */
export function TopBar({ title, back, children, tabs, subs, slim = false }: {
  /** alacsonyabb fejléc, ahol a teendő és a gombjai férjenek az első képernyőre (Ma) */ slim?: boolean; title: string; back?: string; children?: React.ReactNode; tabs?: Tab[]; subs?: Tab[];
}) {
  if (back === undefined) {
    const size = title.length > 22 ? 'xlong' : title.length > 13 ? 'long' : '';
    const dot = !/[.!?]$/.test(title);
    return (
      <>
        <header className={`topbar hero ${slim ? 'slim' : ''}`}>
          <div className="hero-top">
            <AutoBack />
            <MenuButton withName />
            <span className="spacer" />
            <HeaderIcons />
          </div>
          <div className="hero-text">
            <div className="hero-sub">PC &amp; VR publishing</div>
            <h1 className={size}>{title}{dot && <span className="hero-dot" aria-hidden="true">.</span>}</h1>
            {Children.toArray(children).length > 0 && <div className="hero-actions">{children}</div>}
          </div>
        </header>
        {tabs && tabs.length > 1 && <TopTabs tabs={tabs} />}
        {subs && subs.length > 1 && <SubTabs tabs={subs} />}
      </>
    );
  }
  return (
    <header className="topbar compact">
      <div className="topbar-row">
        {back ? <BackButton href={back} /> : <AutoBack />}
        <MenuButton />
        <h1>{title}</h1>
        {children}
        <HeaderIcons />
      </div>
      {tabs && <TopTabs tabs={tabs} />}
    </header>
  );
}
