import { describe, expect, it } from 'vitest';
import { ACTIVE_THEME, msToNextBoundary, periodOf, PERIODS, themeCss, themeInitScript } from '@/theme';

describe('arculat: napszak a helyi idő szerint (reggel 06–11, dél 11–14, délután 14–19, este 19–06)', () => {
  it('a határórák a megfelelő napszakba esnek', () => {
    const want: [number, string][] = [[0, 'este'], [5, 'este'], [6, 'reggel'], [10, 'reggel'], [11, 'del'], [13, 'del'], [14, 'delutan'], [18, 'delutan'], [19, 'este'], [23, 'este']];
    for (const [h, p] of want) expect(periodOf(h), `${h} óra`).toBe(p);
  });
  it('a következő határig hátralévő idő', () => {
    expect(msToNextBoundary(new Date(2026, 11, 20, 10, 59, 0))).toBe(60_000);           // 10:59 → 11:00
    expect(msToNextBoundary(new Date(2026, 11, 20, 18, 30, 0))).toBe(30 * 60_000);      // 18:30 → 19:00
    expect(msToNextBoundary(new Date(2026, 11, 20, 23, 0, 0))).toBe(7 * 3_600_000);     // 23:00 → másnap 06:00
    expect(msToNextBoundary(new Date(2026, 11, 20, 3, 0, 0))).toBe(3 * 3_600_000);      // 03:00 → 06:00
  });
  it('a fejben futó szkript ugyanazt a napszakot adja, mint a periodOf', () => {
    for (let h = 0; h < 24; h++) {
      const attrs: Record<string, string> = {};
      const g = globalThis as unknown as { document: unknown; Date: DateConstructor };
      const RealDate = Date;
      g.document = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } }, querySelector: () => null };
      g.Date = class extends RealDate { getHours() { return h; } } as DateConstructor;
      try { new Function(themeInitScript())(); } finally { g.Date = RealDate; delete (g as { document?: unknown }).document; }
      expect(attrs['data-period'], `${h} óra`).toBe(periodOf(h));
      expect(attrs['data-scheme']).toBe(ACTIVE_THEME.periods[periodOf(h)].dark ? 'dark' : 'light');
    }
  });
  it('mind a négy napszaknak van CSS-blokkja, az este sötét', () => {
    const css = themeCss();
    for (const p of PERIODS) expect(css).toContain(`:root[data-period="${p}"]`);
    expect(css).toMatch(/:root\[data-period="este"\]\{[^}]*--bg:#0b141f[^}]*color-scheme:dark/);
    expect(ACTIVE_THEME.id).toBe('kapu-nap');
  });
});
