/** A „Játékok” fül alnézetei: Játékok, Asztalon (csak projekt-joggal), Tesztelés (csak Admin/Csapattag – QA-beérkező). A Tartalmak 2026-12-20 óta a Marketing alatt van (marketingTabs). */
export const hubTabs = (active: 'jatekok' | 'tartalmak' | 'asztalon' | 'teszteles', projects = true, qa = projects) => [
  { href: '/jatekok', label: 'Játékok', active: active === 'jatekok', testid: 'tab-jatekok' },
  ...(projects ? [{ href: '/asztalon', label: 'Asztalon', active: active === 'asztalon', testid: 'tab-asztalon' }] : []),
  ...(qa ? [{ href: '/teszteles', label: 'Tesztelés', active: active === 'teszteles', testid: 'tab-teszteles' }] : []),
];
/** A „Creatorok” fül alnézetei: Keresés (influencer-kereső a netről), Lista, Megkeresések, Sablonok, Kampányok. */
export const creatorTabs = (active: 'kereses' | 'kreatorok' | 'megkeresesek' | 'sablonok' | 'kampanyok') => [
  { href: '/kreatorok/kereses', label: 'Keresés', active: active === 'kereses', testid: 'tab-kereses' },
  { href: '/kreatorok', label: 'Lista', active: active === 'kreatorok', testid: 'tab-kreatorok' },
  { href: '/kreatorok/megkeresesek', label: 'Megkeresések', active: active === 'megkeresesek', testid: 'tab-megkeresesek' },
  { href: '/kreatorok/sablonok', label: 'Sablonok', active: active === 'sablonok', testid: 'tab-sablonok' },
  { href: '/kampanyok', label: 'Kampányok', active: active === 'kampanyok', testid: 'tab-kampanyok' },
];

/** A Marketing csoport alnézetei (Dani 2026-12-20): Creatorok (csak creator-joggal), Videó kreátor (a Tartalmak: kiment posztok / videók), Social Inbox, Számok (tartalmak kimutatás). */
export const marketingTabs = (active: 'csomag' | 'tartalmak' | 'social' | 'kimutatas', creators = true, staff = false) => [
  ...(creators ? [{ href: '/kreatorok', label: 'Creatorok', active: false, testid: 'tab-mkt-kreatorok' }] : []),
  ...(staff ? [{ href: '/marketing', label: 'Heti csomag', active: active === 'csomag', testid: 'tab-mkt-csomag' }] : []),
  { href: '/tartalmak', label: 'Videó kreátor', active: active === 'tartalmak', testid: 'tab-tartalmak' },
  { href: '/tartalmak/social', label: 'Social Inbox', active: active === 'social', testid: 'tab-social' },
  { href: '/tartalmak/kimutatas', label: 'Számok', active: active === 'kimutatas', testid: 'tab-kimutatas' },
];
