import { PATH_LABEL, PATH_STAGES, stageHref, type PathStage } from '@/lib/game-path-shared';
import { canSendMail, hasArea, isAdmin, isQaManager, type Who } from '@/lib/permissions';

/**
 * A csoportok fülei és alnézetei – EGY helyen (Dani 2026-12-25: „nekem meg kicsit össze-vissza néhol a rendszer” → „Megépítheted”).
 * Szabály: egy csoport minden oldalán ugyanaz a fülsor, és egy oldalnak egy neve van (a lenyíló menü, src/components/nav.ts, ugyanezeket használja;
 * a tests/menu.test.ts ellenőrzi). Csak az látszik, amihez a szerepnek joga van – a hozzáférést továbbra is a proxy és az oldalak ellenőrzik.
 */
export type HubTab = { href: string; label: string; active: boolean; testid: string };
const row = <K extends string>(a: K, items: ([K, string, string] | false)[]): HubTab[] =>
  items.filter((x): x is [K, string, string] => !!x).map(([k, href, label]) => ({ href, label, active: k === a, testid: `tab-${k}` }));
const n = (label: string, count?: number) => (count ? `${label} · ${count}` : label);

export const maTabs = (u: Who, a: 'teendok' | 'feladatok' | 'csapat') => row(a, [
  hasArea(u, 'ma') && ['teendok', '/ma', 'Teendők'],
  hasArea(u, 'projektek') && ['feladatok', '/feladatok', 'Feladatok'],
  hasArea(u, 'ma') && ['csapat', '/csapat', 'Csapat'],
]);

/** A régi listák helye a játék útján: Kereső → Új, Játékok → Érdekel, Tesztelés → Teszt, Projektek → Projekt. */
const AT = { kereso: 'uj', jatekok: 'erdekel', teszteles: 'teszt', projektek: 'projekt' } as const;
/** A játékok közös fülsora: az öt szakasz (Dani 2026-12-30: egy lista a négy külön oldal helyett). Akinek nincs Játékok-joga, a saját oldalát látja. */
export const projectTabs = (u: Who, a: keyof typeof AT | PathStage, c?: Partial<Record<PathStage, number>>): HubTab[] => {
  const at = a in AT ? AT[a as keyof typeof AT] : (a as PathStage), staff = isQaManager(u);
  if (!hasArea(u, 'jatekok')) return row(a as string, [hasArea(u, 'teszteles') && ['teszteles', '/teszteles', 'Tesztelés'], hasArea(u, 'projektek') && ['projektek', '/projektek', 'Projektek']]);
  return row<string>(at, PATH_STAGES.map((s) => ((s === 'teszt' || s === 'dontes') && !staff) || (s === 'projekt' && !hasArea(u, 'projektek')) ? false : [s, stageHref(s), n(PATH_LABEL[s], c?.[s])]));
};
// Dani 2026-12-29: az „Új témák” fül megszűnt – a játék a Játékok fülön van, a többi „Javaslat levélből” néven a Futó oldal alján
export const projectSubs = (a: 'futo' | 'asztalon', c: { futo?: number; asztalon?: number } = {}) => row(a, [
  ['asztalon', '/asztalon', n('Asztalon', c.asztalon)], ['futo', '/projektek', n('Futó', c.futo)],
]);
export const gameSubs = (u: Who, a: 'osszes' | 'elutasitott' | 'megjelenes' | 'figyelo', c: { elutasitott?: number } = {}) => row(a, [
  ['osszes', '/jatekok', 'Folyamatban'], ['elutasitott', '/jatekok?s=elutasitott', n('Elutasított', c.elutasitott)], ['megjelenes', '/jatekok/megjelenes', 'Megjelenés után'],
  canSendMail(u) && ['figyelo', '/jatekok/figyelo', 'Játékfigyelő'],
]);
export const scoutSubs = (u: Who, a: 'bejovo' | 'talalatok' | 'fejlesztok', c: { bejovo?: number; talalatok?: number; varo?: number } = {}) => row(a, [
  // Dani 2026-12-29: „jól elkülönítve, hogy bejövő keresés vagy mi kerestük”
  ['bejovo', '/jatekok?nezet=bejovo', n('Minket kerestek', c.bejovo)], ['talalatok', '/jatekok?nezet=uj', n('Mi kerestük', c.talalatok)],
  isAdmin(u) && ['fejlesztok', '/jatekok/megkeresesek', n('Fejlesztő-megkeresések', c.varo)],
]);

export const mktTabs = (u: Who, a: 'creatorok' | 'csomag' | 'tartalmak' | 'social') => row(a, [
  hasArea(u, 'kreatorok') && ['creatorok', '/kreatorok', 'Creatorok'],
  canSendMail(u) && ['csomag', '/marketing', 'Heti csomag'],
  hasArea(u, 'jatekok') && ['tartalmak', '/tartalmak', 'Tartalmak'],
  canSendMail(u) && ['social', '/tartalmak/social', 'Social'],
]);
export const creatorSubs = (a: 'lista' | 'kereses' | 'megkeresesek' | 'sablonok') => row(a, [
  ['lista', '/kreatorok', 'Lista'], ['kereses', '/kreatorok/kereses', 'Keresés'], ['megkeresesek', '/kreatorok/megkeresesek', 'Megkeresések'], ['sablonok', '/kreatorok/sablonok', 'Sablonok'],
]);
export const contentSubs = (a: 'posztok' | 'szamok') => row(a, [['posztok', '/tartalmak', 'Kiment posztok'], ['szamok', '/tartalmak/kimutatas', 'Számok']]);
