/** A „Játékok” fül alnézetei: Játékok, Creatorok, Kampányok. */
export const hubTabs = (active: 'jatekok' | 'kreatorok' | 'kampanyok') => [
  { href: '/jatekok', label: 'Játékok', active: active === 'jatekok', testid: 'tab-jatekok' },
  { href: '/kreatorok', label: 'Creatorok', active: active === 'kreatorok', testid: 'tab-kreatorok' },
  { href: '/kampanyok', label: 'Kampányok', active: active === 'kampanyok', testid: 'tab-kampanyok' },
];
