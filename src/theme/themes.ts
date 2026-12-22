/**
 * Arculatok (UI-szál, 2026-12-20). Egy arculat = 4 napszak színei + a fejléc háttérképe.
 * A színek az arctavia-ui/themes.json-ból (390 × 844 nézetből kiolvasva). Eltérés (Dani 2026-12-21: „ez a sárga háttér nem tetszik” → „B – semleges meleg fehér”, reggel is):
 * reggel és délután a háttér / kártya / vonal / halvány kiemelés semleges meleg fehér, nem krémsárga.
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
export type Theme = { id: string; name: string; periods: Record<Period, PeriodStyle>; hero: { image: (p: Period) => string; x: string };
  /** fő témánként más fejléckép (napszakonként); ami nincs itt, az a `hero.image`-et kapja */
  sections?: Partial<Record<Section, (p: Period) => string>> };

/** Fő témák (az alsó menü csoportjai) – a fejléckép ezek szerint is válthat. */
export const SECTIONS = ['ma', 'levelezes', 'projektek', 'marketing'] as const;
export type Section = (typeof SECTIONS)[number];
/** Útvonal-előtag → fő téma (a src/components/nav.ts csoportjai szerint); a többi oldal (pl. Beállítások) a Ma képét kapja. */
export const SECTION_PREFIXES: [string, Section][] = [
  ['/levelek', 'levelezes'],
  ['/projektek', 'projektek'], ['/jatekok', 'projektek'], ['/asztalon', 'projektek'], ['/teszteles', 'projektek'],
  ['/kreatorok', 'marketing'], ['/kampanyok', 'marketing'], ['/tartalmak', 'marketing'], ['/marketing', 'marketing'],
];

const morning: ThemeVars = { bg: '#fdfcfb', ink: '#221e25', sub: '#4c4648', quiet: '#726764', surface: '#f2efed', line: '#e7e2de', brand: '#a13d09', mark: '#ed7128', nav: '#ffffff', soft: '#ffe9dc', veil: '#f7f3f0', heroInk: '#241c25' };
const noon: ThemeVars = { bg: '#fcfdff', ink: '#141e2c', sub: '#3a495a', quiet: '#566779', surface: '#edf2f7', line: '#dce4ec', brand: '#ad4108', mark: '#ed7128', nav: '#ffffff', soft: '#fee9dc', veil: '#e9f5ff', heroInk: '#0e223a' };
const afternoon: ThemeVars = { bg: '#fdfcfb', ink: '#291d17', sub: '#534037', quiet: '#775e4e', surface: '#f2efed', line: '#e7e2de', brand: '#a13d09', mark: '#ed7128', nav: '#ffffff', soft: '#ffe9dc', veil: '#f7f3f0', heroInk: '#2e190e' };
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
  // Dani 2026-12-21: „a különböző fő témák háttere is változzon” → javasolt kiosztás: Ma = Kapu + Nap, Levelezés = Hegyek, Projektek / Játékok = Orbit, Marketing = Titán
  sections: {
    levelezes: (p) => `/theme/hegyek/${p}.webp`,
    projektek: (p) => `/theme/orbit/${p}.webp`,
    marketing: (p) => `/theme/titan/${p}.webp`,
  },
};

export const THEMES: Record<string, Theme> = { [kapuNap.id]: kapuNap };
