import type { Profile } from './util';
import type { CreatorFilter } from './index';

/** A Creator-lista szűrői URL-paraméterekből (oldal és CSV-export ugyanígy olvassa). */
export type CreatorSP = { q?: string; pl?: string; c?: string; l?: string; prof?: string; g?: string; sort?: string; blk?: string; mu?: string; fmin?: string; fmax?: string; med?: string; akt?: string; rel?: string };
const num = (s?: string) => { const t = (s ?? '').replace(/[\s.,]/g, ''); return t && /^\d+$/.test(t) ? Number(t) : null; };
export function parseCreatorFilter(sp: CreatorSP): CreatorFilter {
  const prof = (['vr', 'pc', 'mobil', 'egyeb'] as const).includes(sp.prof as Profile) ? (sp.prof as Profile) : undefined;
  return { q: sp.q, platform: sp.pl, country: sp.c, language: sp.l, profile: prof, gameId: sp.g && /^[0-9a-f-]{36}$/i.test(sp.g) ? sp.g : undefined, sort: sp.sort, showBlocked: sp.blk === '1',
    genre: sp.mu, minFollowers: num(sp.fmin), maxFollowers: num(sp.fmax), minMedian: num(sp.med), active: sp.akt === '1', relevant: sp.rel === '1' };
}
