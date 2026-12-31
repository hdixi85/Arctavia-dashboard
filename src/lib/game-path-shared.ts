/** A játék útja: öt szakasz (Dani 2026-12-30: „nehezen megtalálható, nem eléggé intuitív” → képek: „1 ok”). Kliensről is importálható. */
export const PATH_STAGES = ['uj', 'erdekel', 'teszt', 'dontes', 'projekt'] as const;
export type PathStage = (typeof PATH_STAGES)[number];
export const PATH_LABEL: Record<PathStage, string> = { uj: 'Új', erdekel: 'Érdekel', teszt: 'Teszt', dontes: 'Döntés', projekt: 'Projekt' };
/** Kinél van a labda: rád vár / a Claude dolgozik / fejlesztőnél / tesztelőnél / senkinél (magától halad). */
export type PathWho = 'te' | 'claude' | 'fejleszto' | 'tesztelo' | 'magatol';
export const WHO_LABEL: Record<PathWho, string> = { te: 'Rád vár', claude: 'A Claude-nál', fejleszto: 'A fejlesztőnél', tesztelo: 'A tesztelőnél', magatol: 'Magától halad' };
export type PathStep = { who: PathWho; text: string; /** hol lehet elintézni (üres: a játék oldalán) */ href?: string; button?: string };
export const stageHref = (s: PathStage) => `/jatekok/szakaszok?s=${s}`;
