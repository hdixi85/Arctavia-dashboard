import type { Area, Role } from '@/lib/permissions';
import type { IconName } from './Icon';

/**
 * Az app „agent-csoportjai” (Dani 2026-12-20): Ma · Levelezés · Projektek / Játékok · Marketing.
 * Ugyanebből készül az alsó menü (csoportonként egy fül) és az „A” logóra koppintva lenyíló menü.
 * Az oldalak neve azonos a fülek nevével (src/components/HubTabs.ts; tests/menu.test.ts) – az alnézetek a hint sorban.
 * A láthatóság a meglévő szerep-szabályokat követi (src/lib/permissions.ts) – ez csak megjelenítés,
 * a hozzáférést továbbra is a src/proxy.ts és az oldalak ellenőrzik.
 */
/** A „⚙ Beállítások” sorok a Beállítások csoport-fülére visznek (Dani 2026-12-21); a teljes Beállítások oldal Admin / Csapattag (levél-jog) számára él. */
export type NavItem = { href: string; label: string; area?: Area; adminOnly?: boolean; hint?: string; settings?: boolean; /** a menüben a „Továbbiak” alatt (Dani 2026-12-30: négy menüpont, a ritkán kellő dolgok külön) */ more?: boolean };
/** area: a csoport csak ezzel a joggal látszik (pl. a Ma csoport a Ma-joghoz kötött, ahogy eddig a Ma fül). */
export type NavGroup = { id: string; label: string; icon: IconName; area?: Area; match: string[]; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  { id: 'ma', label: 'Ma', icon: 'day', area: 'ma', match: ['/ma', '/feladatok', '/csapat', '/hang'], items: [
    { href: '/ma', label: 'Ma', area: 'ma', hint: 'a teendőid, egyesével' },
    { href: '/feladatok', label: 'Feladatok', area: 'projektek', more: true },
    { href: '/csapat', label: 'Csapat', area: 'ma', more: true, hint: 'kinek mi a feladata, jogosultságok' },
  ] },
  { id: 'levelezes', label: 'Levelek', icon: 'mail', match: ['/levelek'], items: [
    { href: '/levelek', label: 'Levelek', area: 'levelek', hint: 'minden levelezés' },
    { href: '/beallitasok?f=levelezes', label: 'Levelek beállításai', settings: true, more: true, area: 'levelek', hint: 'önálló válaszolás, szabályok, küldés' },
  ] },
  { id: 'projektek', label: 'Játékok', icon: 'folder', match: ['/projektek', '/jatekok', '/asztalon', '/teszteles'], items: [
    { href: '/jatekok/szakaszok', label: 'Játékok', area: 'jatekok', hint: 'Új → Érdekel → Teszt → Döntés → Projekt' },
    { href: '/jatekok/valogatas', label: 'Válogatás', area: 'levelek', more: true, hint: 'játékok és creatorok, húzással' },
    { href: '/jatekok?nezet=bejovo', label: 'Kereső', area: 'jatekok', more: true, hint: 'minket kerestek, mi kerestük; szűrők' },
    { href: '/teszteles', label: 'Tesztelés', area: 'teszteles', more: true, hint: 'tesztek, tesztelők, kulcsok' },
    { href: '/projektek', label: 'Projektek', area: 'projektek', more: true, hint: 'futó projektek, Asztal' },
    { href: '/beallitasok?f=projektek', label: 'Játékok beállításai', settings: true, more: true, area: 'levelek', hint: 'források, pontozás, pénzügy' },
  ] },
  { id: 'marketing', label: 'Marketing', icon: 'people', match: ['/kreatorok', '/kampanyok', '/tartalmak', '/marketing'], items: [
    { href: '/kreatorok', label: 'Creatorok', area: 'kreatorok', hint: 'creatorok, posztok, videók, kommentek' },
    { href: '/marketing', label: 'Heti csomag', area: 'levelek', more: true, hint: 'posztok terve, jóváhagyás, kitétel' },
    { href: '/tartalmak', label: 'Tartalmak', area: 'jatekok', more: true, hint: 'kiment posztok, videók, számok' },
    { href: '/tartalmak/social', label: 'Social', area: 'levelek', more: true, hint: 'kommentek, üzenetek' },
    { href: '/beallitasok/sajat-adatok', label: 'Saját eladások', adminOnly: true, more: true, hint: 'bizalmas' },
    { href: '/beallitasok?f=marketing', label: 'Marketing beállításai', settings: true, more: true, area: 'levelek', hint: 'marketingkeret, fiókok' },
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
    // akinek a csoportból csak egy régi oldal jut (pl. Tesztelő), annál a fül az oldal nevét viseli
    const label = g.id === 'projektek' && home.more ? home.label : g.label;
    return { id: g.id, href: home.href, label, icon: g.icon, match: g.match };
  });
}
