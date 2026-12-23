/** Divíziók (Dani 2026-12-22) – tiszta függvények, kliensen és szerveren is. A három divízió a menü három csoportja. */
export const DIVISIONS = ['levelezes', 'projektek', 'marketing'] as const;
export type Division = (typeof DIVISIONS)[number];
export const DIVISION_LABEL: Record<Division, string> = { levelezes: 'Levelezés', projektek: 'Projektek / Játékok', marketing: 'Marketing' };
export const isDivision = (s: unknown): s is Division => (DIVISIONS as readonly unknown[]).includes(s);

const MARKETING = /creator|kreátor|influencer|youtuber|streamer|marketing|kampány|poszt|közösségi|sajtó|hírlevél|trailer/i;
const PROJECT = /játék|build|demó|demo|piac|versenytárs|steam|quest|döntés|kiadás|projekt|teszt/i;

/** Melyik divízió való a feladathoz, és miért. A Claude javaslata az első; nélküle a feladat címéből és típusából. */
export function suggestDivision(t: { title: string; kind: string; source: string; division_hint?: string | null; division_why?: string }): { division: Division; why: string } {
  if (isDivision(t.division_hint)) return { division: t.division_hint, why: t.division_why || 'A Claude javaslata a levél alapján.' };
  if (t.source === 'social' || MARKETING.test(t.title)) return { division: 'marketing', why: 'Marketinges teendő (a címe alapján).' };
  if (t.kind === 'adatbekeres') return { division: 'levelezes', why: 'Adatbekérés – a levelezéshez tartozik.' };
  if (t.kind === 'qa' || t.kind === 'bug') return { division: 'projektek', why: 'Játékteszthez vagy hibához tartozik.' };
  if (t.kind === 'dontes_elokeszites' || t.kind === 'fejlesztesi_javaslat' || t.source === 'versenytars' || t.source === 'projekt' || PROJECT.test(t.title))
    return { division: 'projektek', why: 'Játékról vagy projektdöntésről szól.' };
  return { division: 'levelezes', why: 'Nincs egyértelmű jel – alapból a Levelezés.' };
}

/** Amit divízió nem zárhat le: játékot kipróbálni és a végső döntést meghozni csak ember tudja. */
export const humanOnly = (t: { title: string; kind: string }) => t.kind === 'qa' || (t.kind === 'dontes_elokeszites' && /te döntesz/i.test(t.title));
