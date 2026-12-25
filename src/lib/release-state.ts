import type { StoreCheck } from './inbox';
import type { MetaCheck } from './market/meta-page';

/**
 * A játék állapota röviden, a kártya tetejére (Dani 2026-12-25: „a játék milyen állapotban van, EA, kiadott vagy coming soonban”).
 * Csak bolti adatból, boltonként; ha a boltok eltérnek, mindkettőt kiírjuk („Steam: megjelent · Meta Quest: hamarosan”), adat nélkül „nem ismert” – nem találgatunk.
 */
export type ReleaseKind = 'megjelent' | 'early_access' | 'hamarosan' | 'ismeretlen';
export type ReleaseState = { kind: ReleaseKind | 'vegyes'; label: string };
export const RELEASE_LABEL: Record<ReleaseKind, string> = { megjelent: 'Megjelent', early_access: 'Early Access', hamarosan: 'Hamarosan', ismeretlen: 'Állapot nem ismert' };
const LOW: Record<ReleaseKind, string> = { megjelent: 'megjelent', early_access: 'Early Access', hamarosan: 'hamarosan', ismeretlen: 'nem ismert' };
const EA = /early access/i;

export function releaseState(store: Pick<StoreCheck, 'items'> | null, meta: MetaCheck | null, watch?: { kind?: string | null; ea?: boolean | null }): ReleaseState {
  const by = new Map<string, ReleaseKind>();
  for (const i of store?.items ?? []) {
    if (i.steam) {
      const s = i.steam;
      const ea = s.earlyAccess || s.genres?.some((g) => EA.test(g));
      if (s.comingSoon) by.set('Steam', 'hamarosan');
      else if (ea) by.set('Steam', 'early_access');
      else if (s.releaseDate || s.releaseOn) by.set('Steam', 'megjelent');
    }
    if (i.sq && (i.sq.comingSoon || i.sq.releaseStatus === 'RELEASED')) {
      const k: ReleaseKind = i.sq.comingSoon ? 'hamarosan' : i.sq.earlyAccess || i.sq.genres?.some((g) => EA.test(g)) ? 'early_access' : 'megjelent';
      if (i.sq.meta) by.set('Meta Quest', k); else by.set('SideQuest', k);
    }
    if (i.quest?.releaseDate && !by.has('Meta Quest')) {
      const t = Date.parse(i.quest.releaseDate);
      if (Number.isFinite(t) && t <= Date.now()) by.set('Meta Quest', 'megjelent');
    }
  }
  // a Meta-oldal frissebb a SideQuest másolatánál; az „Early Access” jelölést viszont nem tartalmazza, ezért azt nem írja felül
  if (meta?.ok) {
    if (meta.status === 'elorendelheto') by.set('Meta Quest', 'hamarosan');
    else if (meta.status === 'megjelent' && by.get('Meta Quest') !== 'early_access') by.set('Meta Quest', 'megjelent');
    // a SideQuest szerint megjelent, a Meta-oldalon mégsem kapható: ellentmondás, nem döntjük el
    else if (meta.status === 'nem_kaphato') by.set('Meta Quest', (by.get('Meta Quest') ?? 'hamarosan') === 'hamarosan' ? 'hamarosan' : 'ismeretlen');
  }
  if (!by.size && watch?.kind) by.set('', watch.ea || watch.kind === 'early_access' ? 'early_access' : 'megjelent');
  const kinds = [...new Set(by.values())];
  if (!kinds.length) return { kind: 'ismeretlen', label: RELEASE_LABEL.ismeretlen };
  if (kinds.length === 1) return { kind: kinds[0], label: RELEASE_LABEL[kinds[0]] };
  return { kind: 'vegyes', label: [...by].map(([s, k]) => `${s}: ${LOW[k]}`).join(' · ') };
}
