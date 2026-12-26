import { describe, expect, it } from 'vitest';
import { releaseState } from '@/lib/release-state';

/** Állapot a kártya tetején (Dani 2026-12-25): csak bolti adatból; eltérésnél boltonként, adat nélkül „nem ismert”. */
type A = Parameters<typeof releaseState>;
const st = (items: unknown[], meta: unknown = null, watch?: A[2]) => releaseState({ items } as unknown as A[0], meta as A[1], watch);
const steam = (o: object) => ({ store: 'steam', url: '', steam: { comingSoon: false, releaseDate: null, genres: [], ...o } });
const sq = (o: object) => ({ store: 'sidequest', url: '', sq: { meta: true, comingSoon: false, releaseStatus: 'RELEASED', earlyAccess: false, genres: [], ...o } });
const meta = (status: string) => ({ ok: true, status });

describe('releaseState', () => {
  it('adat nélkül nem talál ki semmit', () => {
    expect(releaseState(null, null)).toEqual({ kind: 'ismeretlen', label: 'Állapot nem ismert' });
    expect(st([steam({})]).kind).toBe('ismeretlen');
    expect(st([sq({ releaseStatus: '' })]).kind).toBe('ismeretlen');
  });
  it('egyező boltok: egy szó', () => {
    expect(st([steam({ comingSoon: true }), sq({ comingSoon: true })])).toEqual({ kind: 'hamarosan', label: 'Hamarosan' });
    expect(st([steam({ releaseDate: 'Dec 18, 2026' })]).label).toBe('Megjelent');
  });
  it('Early Access a műfaj-címkéből is (valódi példa: Wade: Fly Fishing – a SideQuest jelzője hamis, a műfajban ott van)', () => {
    expect(st([sq({ genres: ['early access', 'simulation'] }), steam({ releaseDate: 'Dec 21, 2026', genres: ['Simulation', 'Early Access'] })])).toEqual({ kind: 'early_access', label: 'Early Access' });
  });
  it('eltérő boltok: mindkettő kiírva', () => {
    expect(st([steam({ releaseDate: 'Dec 1, 2026' }), sq({ comingSoon: true })])).toEqual({ kind: 'vegyes', label: 'Steam: megjelent · Meta Quest: hamarosan' });
  });
  it('a Meta-oldal frissebb a SideQuest másolatánál; ellentmondásnál nem döntünk', () => {
    expect(st([sq({ comingSoon: true })], meta('megjelent')).label).toBe('Megjelent');
    expect(st([sq({ comingSoon: true })], meta('nem_kaphato')).label).toBe('Hamarosan');
    expect(st([sq({})], meta('nem_kaphato')).kind).toBe('ismeretlen');
    expect(st([sq({ earlyAccess: true })], meta('megjelent')).kind).toBe('early_access');
    expect(st([], meta('elorendelheto')).kind).toBe('hamarosan');
  });
  it('bolti tétel nélkül a megjelent-figyelés jelölése számít', () => {
    expect(st([], null, { kind: 'megjelent', ea: false }).kind).toBe('megjelent');
    expect(st([], null, { kind: 'megjelent', ea: true }).kind).toBe('early_access');
  });
});
