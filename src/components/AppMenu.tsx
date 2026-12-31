'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { Area, Role } from '@/lib/permissions';
import { ArctaviaLogo, Icon } from './Icon';
import { groupsFor } from './nav';
import { UxMiss } from './UxMiss';

const OPEN_EVENT = 'arctavia:app-menu';

/**
 * A fejléc Arctavia-logója. Az „A” betű a Ma oldalra visz (Dani 2026-12-21: „az A betűre kattintva visszahozna a főoldalra”);
 * az „ARCTAVIA ˅” felirat / nyíl nyitja az agent-csoportos menüt (Dani 2026-12-20). Akinek nincs Ma oldala, a proxy a saját kezdőoldalára viszi.
 */
export function MenuButton({ withName = false }: { withName?: boolean }) {
  return (
    <span className="brandwrap">
      <Link href="/ma" className="brandhome" aria-label="Főoldal (Ma)" data-testid="brand-home"><ArctaviaLogo /></Link>
      <button type="button" className={withName ? 'brand menubtn' : 'iconbtn menubtn'} aria-haspopup="dialog" aria-label="Menü – az app részei" data-testid="app-menu-button"
        onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
        {withName && <span>ARCTAVIA</span>}<Icon name="down" size={16} stroke={2} className="menubtn-chev" />
      </button>
    </span>
  );
}

/**
 * A lenyíló menü: csoportonként (Ma · Levelezés · Projektek / Játékok · Marketing), a szerep szerint látható oldalakkal,
 * alul a Beállítások. Navigáláskor, Esc-re és a háttérre koppintva bezárul.
 */
export function AppMenu({ areas, role }: { areas: Area[]; role: Role }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const view = useSearchParams().get('nezet');
  useEffect(() => {
    const show = () => setOpen(true);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener(OPEN_EVENT, show); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener(OPEN_EVENT, show); window.removeEventListener('keydown', esc); };
  }, []);
  useEffect(() => { setOpen(false); }, [path, view]);
  if (!open) return null;
  const groups = groupsFor(areas, role), more = groups.flatMap((g) => g.items.slice(1));
  // a Kereső a Játékok oldal egyik nézete (?nezet=bejovo / uj) – a kettő közül csak az egyik lehet aktív
  const isOn = (href: string) => (path === '/jatekok' && (view === 'uj' || view === 'bejovo') ? href === '/jatekok?nezet=bejovo' : path === href);
  return (
    <div className="sheet-bg appmenu-bg" onClick={() => setOpen(false)}>
      <nav className="appmenu" role="dialog" aria-modal="true" aria-label="Menü" data-testid="app-menu" onClick={(e) => e.stopPropagation()}>
        <div className="appmenu-head">
          <span className="brand"><ArctaviaLogo /><span>ARCTAVIA</span></span>
          <span className="spacer" />
          <button type="button" className="iconbtn" aria-label="Bezárás" onClick={() => setOpen(false)}><Icon name="close" /></button>
        </div>
        {groups.map((g) => (
          <section key={g.id} className="appmenu-group" data-testid={`app-menu-${g.id}`}>
            <h2><Link href={g.items[0].href} aria-current={g.match.some((m) => path === m || path.startsWith(m + '/')) ? 'page' : undefined} onClick={() => setOpen(false)} data-testid={`app-menu-head-${g.id}`}><Icon name={g.icon} size={19} />{g.id === 'projektek' && g.items[0].more ? g.items[0].label : g.label}<Icon name="next" size={15} stroke={2} /></Link></h2>
            {g.items[0].hint && <small className="appmenu-hint">{g.items[0].hint}</small>}
          </section>
        ))}
        {more.length > 0 && <details className="appmenu-group appmenu-more" open={more.some((it) => isOn(it.href))} data-testid="app-menu-more"><summary>Továbbiak</summary>
          {more.map((it) => (
            <Link key={it.href} href={it.href} aria-current={isOn(it.href) ? 'page' : undefined} onClick={() => setOpen(false)}>
              <span>{it.settings && <Icon name="settings" size={17} />}{it.label}</span>{it.hint && <small>{it.hint}</small>}<Icon name="next" size={15} stroke={2} />
            </Link>
          ))}
        </details>}
        <section className="appmenu-group">
          <Link href="/beallitasok" aria-current={isOn('/beallitasok') ? 'page' : undefined} onClick={() => setOpen(false)}>
            <span><Icon name="settings" size={18} /> Beállítások</span><Icon name="next" size={15} stroke={2} />
          </Link>
          <UxMiss row onDone={() => setOpen(false)} />
        </section>
      </nav>
    </div>
  );
}
