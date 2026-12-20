/**
 * Arculatok (UI-szál, 2026-12-20). Egy arculat = 4 napszak színei + a fejléc háttérképe.
 * A színek az arctavia-ui/themes.json-ból (390 × 844 nézetből kiolvasva), változtatás nélkül.
 * Új arculat: ide egy új bejegyzés, és az `index.ts`-ben az ACTIVE_THEME átírása – más nem kell.
 */
export const PERIODS = ['reggel', 'del', 'delutan', 'este'] as const;
export type Period = (typeof PERIODS)[number];

/** A napszakok kezdő órája a készülék helyi ideje szerint: reggel 06–11, dél 11–14, délután 14–19, este 19–06. */
export const PERIOD_STARTS: Record<Period, number> = { reggel: 6, del: 11, delutan: 14, este: 19 };

export type ThemeVars = {
  bg: string; ink: string; sub: string; quiet: string; surface: string; line: string;
  brand: string; mark: string; nav: string; soft: string; veil: string; heroInk: string;
};
/** heroSub: a fejléc kis felirata („PC & VR publishing”) – este a mintában narancsos. */
export type PeriodStyle = { vars: ThemeVars; dark: boolean; heroSub?: string };
/** hero: a fejléc háttérképe napszakonként (az eredeti képsávból kivágva, public/theme/<id>/<napszak>.webp) és a vízszintes igazítás. */
export type Theme = { id: string; name: string; periods: Record<Period, PeriodStyle>; hero: { image: (p: Period) => string; x: string } };

const morning: ThemeVars = { bg: '#fffaf6', ink: '#221e25', sub: '#4c4648', quiet: '#726764', surface: '#f3eae4', line: '#e6ded9', brand: '#a13d09', mark: '#ed7128', nav: '#ffffff', soft: '#ffeadc', veil: '#fff4ea', heroInk: '#241c25' };
const noon: ThemeVars = { bg: '#fcfdff', ink: '#141e2c', sub: '#3a495a', quiet: '#566779', surface: '#edf2f7', line: '#dce4ec', brand: '#ad4108', mark: '#ed7128', nav: '#ffffff', soft: '#fee9dc', veil: '#e9f5ff', heroInk: '#0e223a' };
const afternoon: ThemeVars = { bg: '#fff7ec', ink: '#291d17', sub: '#534037', quiet: '#775e4e', surface: '#f6e8d6', line: '#e9d8c6', brand: '#a13d09', mark: '#ed7128', nav: '#ffffff', soft: '#ffdfc5', veil: '#ffebcf', heroInk: '#2e190e' };
const evening: ThemeVars = { bg: '#0b141f', ink: '#f7f9ff', sub: '#d7dde4', quiet: '#adb7c1', surface: '#182432', line: '#273440', brand: '#ff965e', mark: '#ff9657', nav: '#17222e', soft: '#38302d', veil: '#061728', heroInk: '#ffffff' };

/** Kapu + Nap (kapu-nap, CSS-osztály a mintában: sunlit). */
export const kapuNap: Theme = {
  id: 'kapu-nap', name: 'Kapu + Nap',
  periods: {
    reggel: { vars: morning, dark: false },
    del: { vars: noon, dark: false },
    delutan: { vars: afternoon, dark: false },
    este: { vars: evening, dark: true, heroSub: '#ffbc95' },
  },
  hero: { image: (p) => `/theme/kapu-nap/${p}.webp`, x: '64%' },
};

export const THEMES: Record<string, Theme> = { [kapuNap.id]: kapuNap };
