import { describe, expect, it } from 'vitest';
import { contentSubs, creatorSubs, gameSubs, maTabs, mktTabs, projectSubs, projectTabs, scoutSubs, type HubTab } from '@/components/HubTabs';
import { groupsFor, tabsFor } from '@/components/nav';
import { parentOf } from '@/components/BackButton';
import { areasOf, pageArea, type Who } from '@/lib/permissions';

/** Menü 2. lépés (Dani 2026-12-25: „nekem meg kicsit össze-vissza néhol a rendszer” → „Megépítheted”). */
const WHO: Record<string, Who> = {
  admin: { role: 'admin' }, csapattag: { role: 'csapattag' }, kozremukodo: { role: 'kozremukodo' }, tesztelo: { role: 'tesztelo' },
  olvaso: { role: 'olvaso', tabs: ['jatekok'] }, olvaso_mind: { role: 'olvaso', tabs: ['projektek', 'jatekok', 'kreatorok'] }, olvaso_ures: { role: 'olvaso', tabs: [] },
};
const labels = (t: HubTab[]) => t.map((x) => x.label).join('|');
const hubs = (u: Who) => ({ ma: maTabs(u, 'teendok'), projektek: projectTabs(u, 'projektek'), marketing: mktTabs(u, 'creatorok') });

describe('menü: egy oldal = egy név, egy csoport = egy fülsor', () => {
  it('admin: a jóváhagyott fülek, sorrendben', () => {
    const h = hubs(WHO.admin);
    expect(labels(h.ma)).toBe('Teendők|Feladatok|Csapat');
    expect(labels(h.projektek)).toBe('Új|Érdekel|Teszt|Döntés|Projekt');   // Dani 2026-12-30: egy lista öt szakasszal
    expect(labels(h.marketing)).toBe('Creatorok|Heti csomag|Tartalmak|Social');
    expect(labels(projectSubs('futo', { futo: 3, asztalon: 0 }))).toBe('Asztalon|Futó · 3');
    expect(labels(gameSubs(WHO.admin, 'osszes'))).toBe('Folyamatban|Elutasított|Megjelenés után|Játékfigyelő');
    expect(labels(gameSubs(WHO.olvaso, 'osszes'))).toBe('Folyamatban|Elutasított|Megjelenés után');
    expect(labels(scoutSubs(WHO.admin, 'talalatok'))).toBe('Minket kerestek|Mi kerestük|Fejlesztő-megkeresések');
    expect(labels(creatorSubs('lista'))).toBe('Lista|Keresés|Megkeresések|Sablonok');
    expect(labels(contentSubs('posztok'))).toBe('Kiment posztok|Számok');
  });

  it('a lenyíló menüben ugyanazok az oldalak ugyanazzal a névvel, minden szerepnél', () => {
    for (const [name, u] of Object.entries(WHO)) {
      const groups = groupsFor(areasOf(u), u.role), h = hubs(u);
      for (const id of ['ma', 'marketing'] as const) {
        const menu = (groups.find((g) => g.id === id)?.items ?? []).filter((i) => !i.settings && !i.adminOnly).map((i) => `${i.href}=${i.label}`);
        // Olvasónak nincs Ma-joga: a Ma csoport nem látszik (a Feladatok oldal a projektekről linkelve nyílik)
        if (id === 'ma' && !areasOf(u).includes('ma')) { expect(menu, name).toEqual([]); continue; }
        expect(h[id].map((t) => `${t.href}=${t.label}`), `${name} / ${id}`).toEqual(menu.map((m) => m.replace(/^\/ma=Ma$/, '/ma=Teendők')));
      }
    }
  });

  it('négy fő menüpont, a többi a „Továbbiak” alatt; a régi oldalak onnan is elérhetők (Dani 2026-12-30)', () => {
    const g = groupsFor(areasOf(WHO.admin), 'admin');
    expect(g.map((x) => x.items[0].label)).toEqual(['Ma', 'Levelek', 'Játékok', 'Creatorok']);
    for (const x of g) { expect(x.items[0].more).toBeFalsy(); expect(x.items.slice(1).every((i) => i.more), x.id).toBe(true); }
    const all = g.flatMap((x) => x.items.map((i) => i.href));
    for (const h of ['/feladatok', '/csapat', '/jatekok?nezet=bejovo', '/teszteles', '/projektek', '/marketing', '/tartalmak', '/tartalmak/social']) expect(all).toContain(h);
  });

  it('fül csak olyan oldalra visz, amihez a szerepnek joga van', () => {
    for (const [name, u] of Object.entries(WHO)) {
      for (const t of Object.values(hubs(u)).flat()) expect(areasOf(u), `${name}: ${t.href}`).toContain(pageArea(t.href.split('?')[0]));
      const social = mktTabs(u, 'social').some((t) => t.href === '/tartalmak/social');
      expect(social, name).toBe(u.role === 'admin' || u.role === 'csapattag');   // a Social oldal másnak átirányít
      expect(scoutSubs(u, 'talalatok').length, name).toBe(u.role === 'admin' ? 3 : 2);
    }
  });

  it('ahol fülsor van, ott nincs vissza nyíl; a belső oldalakon van', () => {
    const all = [...Object.values(hubs(WHO.admin)).flat(), ...projectSubs('futo'), ...gameSubs(WHO.admin, 'osszes'), ...scoutSubs(WHO.admin, 'talalatok'), ...creatorSubs('lista'), ...contentSubs('posztok')];
    for (const t of all) expect(parentOf(t.href.split('?')[0]), t.href).toBeNull();
    expect(parentOf('/asztalon/abc')).toBe('/asztalon');
    expect(parentOf('/kampanyok')).toBe('/marketing');
    expect(parentOf('/kreatorok/kereses/adatbazis')).toBe('/kreatorok/kereses');
  });

  it('az alsó menü a régi: csoportonként egy fül, az első látható oldalra', () => {
    const t = (u: Who) => tabsFor(areasOf(u), u.role).map((x) => `${x.label}=${x.href}`).join(' ');
    expect(t(WHO.admin)).toBe('Ma=/ma Levelek=/levelek Játékok=/jatekok/szakaszok Marketing=/kreatorok');
    expect(t(WHO.kozremukodo)).toBe('Játékok=/jatekok/szakaszok Marketing=/kreatorok');
    expect(t(WHO.tesztelo)).toBe('Tesztelés=/teszteles');
    expect(t(WHO.olvaso)).toBe('Játékok=/jatekok/szakaszok Marketing=/tartalmak');
  });
});
