/** Egy csoport = egy fülsor, minden oldalán ugyanaz. */
export const projectTabs = (a: 'projektek' | 'jatekok' | 'kereso' | 'teszteles') => [
  { href: '/projektek', label: 'Projektek', active: a === 'projektek', testid: 'tab-projektek' },
  { href: '/jatekok', label: 'Játékok', active: a === 'jatekok', testid: 'tab-jatekok' },
  { href: '/jatekok?nezet=uj', label: 'Kereső', active: a === 'kereso', testid: 'tab-kereso' },
  { href: '/teszteles', label: 'Tesztelés', active: a === 'teszteles', testid: 'tab-teszteles' },
];
export const projectSubs = (a: 'futo' | 'asztalon' | 'temak', n?: { futo?: number; temak?: number }) => [
  { href: '/projektek', label: `Futó${n?.futo !== undefined ? ` · ${n.futo}` : ''}`, active: a === 'futo', testid: 'tab-futo' },
  { href: '/asztalon', label: 'Asztalon', active: a === 'asztalon', testid: 'tab-asztalon' },
  { href: '/projektek?f=temak', label: `Új témák${n?.temak !== undefined ? ` · ${n.temak}` : ''}`, active: a === 'temak', testid: 'tab-temak' },
];
export const gameSubs = (a: 'mind' | 'megjelenes') => [
  { href: '/jatekok', label: 'Összes', active: a === 'mind' }, { href: '/jatekok/megjelenes', label: 'Megjelenés után', active: a === 'megjelenes' },
];
export const scoutSubs = (a: 'talalat' | 'megkereses') => [
  { href: '/jatekok?nezet=uj', label: 'Találatok', active: a === 'talalat' }, { href: '/jatekok/megkeresesek', label: 'Fejlesztő-megkeresések', active: a === 'megkereses' },
];
export const mktTabs = (a: 'creatorok' | 'csomag' | 'tartalmak' | 'social') => [
  { href: '/kreatorok', label: 'Creatorok', active: a === 'creatorok' }, { href: '/marketing', label: 'Heti csomag', active: a === 'csomag' },
  { href: '/tartalmak', label: 'Tartalmak', active: a === 'tartalmak' }, { href: '/tartalmak/social', label: 'Social', active: a === 'social' },
];
export const creatorSubs = (a: 'lista' | 'kereses' | 'megkeresesek' | 'sablonok') => [
  { href: '/kreatorok', label: 'Lista', active: a === 'lista' }, { href: '/kreatorok/kereses', label: 'Keresés', active: a === 'kereses' },
  { href: '/kreatorok/megkeresesek', label: 'Megkeresések', active: a === 'megkeresesek' }, { href: '/kreatorok/sablonok', label: 'Sablonok', active: a === 'sablonok' },
];
export const contentSubs = (a: 'lista' | 'szamok') => [
  { href: '/tartalmak', label: 'Kiment posztok', active: a === 'lista' }, { href: '/tartalmak/kimutatas', label: 'Számok', active: a === 'szamok' },
];
export const maTabs = (a: 'ma' | 'feladatok' | 'csapat') => [
  { href: '/ma', label: 'Teendők', active: a === 'ma' }, { href: '/feladatok', label: 'Feladatok', active: a === 'feladatok' }, { href: '/csapat', label: 'Csapat', active: a === 'csapat' },
];
