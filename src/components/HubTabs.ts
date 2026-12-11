/** A „Játékok” fül alnézetei: Játékok, Tartalmak (kiment posztok), Asztalon (csak projekt-joggal), Tesztelés (csak Admin/Csapattag – QA-beérkező). */
export const hubTabs = (active: 'jatekok' | 'tartalmak' | 'asztalon' | 'teszteles', projects = true, qa = projects) => [
  { href: '/jatekok', label: 'Játékok', active: active === 'jatekok', testid: 'tab-jatekok' },
  { href: '/tartalmak', label: 'Tartalmak', active: active === 'tartalmak', testid: 'tab-tartalmak' },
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
