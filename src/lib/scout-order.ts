import type { GameCard } from './game-cards';

/**
 * A Kereső sorrendje (Dani 2026-12-29: „a legjobbak/leg potencialisabbak legyenek legelol”). Elöl a szűrőn átment játékok a várható Publisher Score szerint:
 * ez a szűrőt eldöntő részpontokból áll, de a hiányzó adat átlagosnak számít, ezért a kevés adatból jött magas arányos pont nem előzi meg a jól alátámasztottat.
 * Azonos pontnál az van előrébb, amelyikről több az ismert adat. A még át nem mentek utánuk, a Projekt-pont szerint (ott még nincs összemérhető Publisher Score).
 */
export type ScoutRank = { expected: number; /** ugyanaz egészre kerekítve, mint mindenhol máshol */ shown: number; known: number };

const total = (c: GameCard) => c.scout?.project.total ?? -1;
export function orderScout(cards: GameCard[]): GameCard[] {
  return [...cards].sort((a, b) => {
    const x = a.scout?.rank, y = b.scout?.rank;
    if (x && y) return y.expected - x.expected || y.known - x.known || total(b) - total(a) || a.name.localeCompare(b.name, 'hu');
    if (x || y) return x ? -1 : 1;
    return total(b) - total(a);
  });
}

export const PROJ_TITLE = 'Projekt-pont (projektkereső): csak mért és nyilvános adatból, a hiányzó adat 0';
/** Kért rendezés a Projekt-pont szerint: ilyenkor a kártya fő száma is a Projekt-pont, hogy a sorrend és a szám egyezzen. */
export function orderByProject(cards: GameCard[]): GameCard[] {
  return cards.map((c) => (c.scout ? { ...c, score: c.scout.project.total, scoreTitle: PROJ_TITLE, scout: { ...c.scout, rank: null } } : c)).sort((a, b) => total(b) - total(a));
}
