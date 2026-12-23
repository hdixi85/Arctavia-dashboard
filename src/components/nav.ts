import type { Area, Role } from '@/lib/permissions';
import type { IconName } from './Icon';

/**
 * Az app „agent-csoportjai” (Dani 2026-12-20): Ma · Levelezés · Projektek / Játékok · Marketing.
 * Ugyanebből készül az alsó menü (csoportonként egy fül) és az „A” logóra koppintva lenyíló menü.
 * A láthatóság a meglévő szerep-szabályokat követi (src/lib/permissions.ts) – ez csak megjelenítés,
 * a hozzáférést továbbra is a src/proxy.ts és az oldalak ellenőrzik.
 */
/** A „⚙ Beállítások” sorok a Beállítások csoport-fülére visznek (Dani 2026-12-21); a teljes Beállítások oldal Admin / Csapattag (levél-jog) számára él. */
export type NavItem = { href: string; label: string; area?: Area; adminOnly?: boolean; hint?: string; settings?: boolean };
/** area: a csoport csak ezzel a joggal látszik (pl. a Ma csoport a Ma-joghoz kötött, ahogy eddig a Ma fül). */
export type NavGroup = { id: string; label: string; tabLabel?: string; icon: IconName; area?: Area; match: string[]; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  { id: 'ma', label: 'Ma', icon: 'day', area: 'ma', match: ['/ma', '/feladatok', '/csapat', '/hang'], items: [
    { href: '/ma', label: 'Áttekintés', area: 'ma' },
    { href: '/feladatok', label: 'Feladatok', area: 'projektek' },
    { href: '/csapat', label: 'Csapat', area: 'ma', hint: 'kinek mi a feladata, jogosultságok' },
  ] },
  { id: 'levelezes', label: 'Levelezés', tabLabel: 'Levelek', icon: 'mail', match: ['/levelek'], items: [
    { href: '/levelek', label: 'Levelek', area: 'levelek' },
    { href: '/beallitasok?f=levelezes', label: 'Beállítások', settings: true, area: 'levelek', hint: 'önálló válaszolás, szabályok, olvasottság, küldés' },
  ] },
  { id: 'projektek', label: 'Projektek / Játékok', icon: 'folder', match: ['/projektek', '/jatekok', '/asztalon', '/teszteles'], items: [
    { href: '/projektek', label: 'Projektek', area: 'projektek' },
    { href: '/jatekok', label: 'Játékok', area: 'jatekok' },
    { href: '/asztalon', label: 'Asztalon', area: 'projektek' },
    { href: '/teszteles', label: 'Tesztelés', area: 'teszteles' },
    { href: '/jatekok/megjelenes', label: 'Megjelenés után', area: 'jatekok' },
    { href: '/beallitasok?f=projektek', label: 'Beállítások', settings: true, area: 'levelek', hint: 'források, pontozás, pénzügy' },
  ] },
  { id: 'marketing', label: 'Marketing', icon: 'people', match: ['/kreatorok', '/kampanyok', '/tartalmak', '/marketing'], items: [
    { href: '/kreatorok', label: 'Creatorok', area: 'kreatorok' },
    { href: '/kampanyok', label: 'Kampányok', area: 'kreatorok' },
    { href: '/marketing', label: 'Heti marketingcsomag', area: 'levelek', hint: 'posztok terve, jóváhagyás, kitétel' },
    { href: '/tartalmak', label: 'Videó kreátor', area: 'jatekok', hint: 'Tartalmak: kiment posztok, videók' },
    { href: '/tartalmak/social', label: 'Social Inbox', area: 'jatekok' },
    { href: '/tartalmak/kimutatas', label: 'Számok – tartalmak', area: 'jatekok' },
    { href: '/beallitasok/sajat-adatok', label: 'Számok – saját eladások', adminOnly: true, hint: 'bizalmas' },
    { href: '/beallitasok?f=marketing', label: 'Beállítások', settings: true, area: 'levelek', hint: 'marketingkeret, fiókok' },
  ] },
];

const visible = (it: NavItem, areas: Area[], role: Role) => (it.adminOnly ? role === 'admin' : !it.area || areas.includes(it.area));

/** A csoportok a szerep szerint látható menüpontokkal; az üres csoport kimarad. */
export function groupsFor(areas: Area[], role: Role) {
  return NAV_GROUPS.filter((g) => !g.area || areas.includes(g.area)).map((g) => ({ ...g, items: g.items.filter((it) => visible(it, areas, role)) })).filter((g) => g.items.length > 0);
}

/** Alsó menü: csoportonként egy fül, a csoport első látható oldalára mutat (pl. Közreműködőnél a Projektek / Játékok → Játékok). */
export function tabsFor(areas: Area[], role: Role) {
  return groupsFor(areas, role).map((g) => {
    const home = g.items[0];
    // egyetlen oldal → annak a neve (pl. Tesztelőnél „Tesztelés”); a vegyes csoport a rövid nevét kapja
    const label = g.id === 'projektek' ? (areas.includes('projektek') ? 'Projektek' : home.label) : (g.tabLabel ?? g.label);
    return { id: g.id, href: home.href, label, icon: g.icon, match: g.match };
  });
}
