import { kapuNap, PERIOD_STARTS, PERIODS, type Period, type Theme, type ThemeVars } from './themes';

export { PERIODS, type Period };

/** AZ AKTÍV ARCULAT – csak ezt a sort kell átírni a cseréhez. */
export const ACTIVE_THEME: Theme = kapuNap;

/** Melyik napszak van az adott órában (a készülék helyi ideje). */
export function periodOf(hour: number): Period {
  if (hour >= PERIOD_STARTS.reggel && hour < PERIOD_STARTS.del) return 'reggel';
  if (hour >= PERIOD_STARTS.del && hour < PERIOD_STARTS.delutan) return 'del';
  if (hour >= PERIOD_STARTS.delutan && hour < PERIOD_STARTS.este) return 'delutan';
  return 'este';
}

/** Ezredmásodperc a következő napszak-határig (a helyi idő szerint). */
export function msToNextBoundary(now: Date): number {
  const starts = Object.values(PERIOD_STARTS).sort((a, b) => a - b);
  const next = new Date(now);
  const h = starts.find((s) => s > now.getHours());
  if (h === undefined) { next.setDate(next.getDate() + 1); next.setHours(starts[0], 0, 0, 0); } else next.setHours(h, 0, 0, 0);
  return Math.max(1000, next.getTime() - now.getTime());
}

const KEBAB: Record<keyof ThemeVars, string> = { bg: 'bg', ink: 'ink', sub: 'sub', quiet: 'quiet', surface: 'surface', line: 'line', brand: 'brand', mark: 'mark', nav: 'nav', soft: 'soft', veil: 'veil', heroInk: 'hero-ink' };

/** Az arculat CSS-változói napszakonként (`<html data-period="…">`). Napszak nélkül (JS nélkül) a dél értékei érvényesek. */
export function themeCss(t: Theme = ACTIVE_THEME): string {
  const block = (sel: string, p: Period) => {
    const ps = t.periods[p];
    const vars = Object.entries(ps.vars).map(([k, v]) => `--${KEBAB[k as keyof ThemeVars]}:${v}`);
    vars.push(`--hero-sub:${ps.heroSub ?? ps.vars.heroInk}`, `--hero-img:url("${t.hero.image(p)}")`, `--hero-x:${t.hero.x}`);
    return `${sel}{${vars.join(';')};color-scheme:${ps.dark ? 'dark' : 'light'}}`;
  };
  return [block(':root', 'del'), ...PERIODS.map((p) => block(`:root[data-period="${p}"]`, p))].join('\n');
}

/** A telefon felső sávjának színe napszakonként. */
export const themeColors = (t: Theme = ACTIVE_THEME): Record<Period, string> =>
  Object.fromEntries(PERIODS.map((p) => [p, t.periods[p].vars.bg])) as Record<Period, string>;

/**
 * Megjelenés előtt futó kis szkript: beállítja a napszakot, hogy ne villanjon rossz szín.
 * Ugyanazt számolja, mint a `periodOf` (a határokat a PERIOD_STARTS-ból kapja).
 */
export function themeInitScript(t: Theme = ACTIVE_THEME): string {
  const s = PERIOD_STARTS, dark = PERIODS.filter((p) => t.periods[p].dark);
  return `(function(){try{var h=new Date().getHours(),p=h>=${s.reggel}&&h<${s.del}?'reggel':h>=${s.del}&&h<${s.delutan}?'del':h>=${s.delutan}&&h<${s.este}?'delutan':'este',d=document.documentElement;d.setAttribute('data-period',p);d.setAttribute('data-scheme',${JSON.stringify(dark)}.indexOf(p)>=0?'dark':'light');var c=${JSON.stringify(themeColors(t))}[p],m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',c);}catch(e){}})();`;
}

export const isDarkPeriod = (p: Period, t: Theme = ACTIVE_THEME) => t.periods[p].dark;
