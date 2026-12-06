/** A „Játékok” fül alnézetei: Játékok, Asztalon (a korábbi külön fül – az adatai változatlanok; csak projekt-joggal). */
export const hubTabs = (active: 'jatekok' | 'asztalon', projects = true) => [
  { href: '/jatekok', label: 'Játékok', active: active === 'jatekok', testid: 'tab-jatekok' },
  ...(projects ? [{ href: '/asztalon', label: 'Asztalon', active: active === 'asztalon', testid: 'tab-asztalon' }] : []),
];
/** A „Creatorok” fül alnézetei: Keresés (influencer-kereső a netről), Lista, Megkeresések, Sablonok, Kampányok. */
export const creatorTabs = (active: 'kereses' | 'kreatorok' | 'megkeresesek' | 'sablonok' | 'kampanyok') => [
  { href: '/kreatorok/kereses', label: 'Keresés', active: active === 'kereses', testid: 'tab-kereses' },
  { href: '/kreatorok', label: 'Lista', active: active === 'kreatorok', testid: 'tab-kreatorok' },
  { href: '/kreatorok/megkeresesek', label: 'Megkeresések', active: active === 'megkeresesek', testid: 'tab-megkeresesek' },
  { href: '/kreatorok/sablonok', label: 'Sablonok', active: active === 'sablonok', testid: 'tab-sablonok' },
  { href: '/kampanyok', label: 'Kampányok', active: active === 'kampanyok', testid: 'tab-kampanyok' },
];
