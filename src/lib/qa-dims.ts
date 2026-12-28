/** A 8. fejezet hét kötelező QA-dimenziója (0–10 egész pont) és a QA-pont – tiszta, függőség nélküli modul (app és Slack közös). */
export const DIMENSIONS = [
  { key: 's_gameplay', label: 'Játékmenet / élvezet' },
  { key: 's_visual', label: 'Vizuális minőség' },
  { key: 's_technical', label: 'Technikai állapot / teljesítmény' },
  { key: 's_vr', label: 'VR-mechanika / irányítás / komfort' },
  { key: 's_unique', label: 'Egyediség' },
  { key: 's_replay', label: 'Újrajátszhatóság' },
  { key: 's_commercial', label: 'Kereskedelmi potenciál' },
] as const;
/** Történet: csak ha a kiosztó bekapcsolta („van története”). Külön pont, a tesztpontba nem számít bele (a játékok így összehasonlíthatók). */
export const STORY = { key: 's_story', label: 'Történet' } as const;
/** Adható pont: 0–10 egész; a 0 = játszhatatlan (Dani 2026-12-27, a tesztelő kérése). */
export const isPoint = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10;
export const SCALE = '0 = játszhatatlan, 1 = nagyon gyenge, 5 = átlagos, 10 = kivételes';
export type DimKey = (typeof DIMENSIONS)[number]['key'];
/** QA-pont egy értékelésre: a 7 pont átlaga / 10 × 100, egészre kerekítve (tájékoztató, nem a teljes Publisher Score). */
export const qaScore = (r: Record<DimKey, number>) => Math.round((DIMENSIONS.reduce((a, d) => a + r[d.key], 0) / DIMENSIONS.length) * 10);

/** A javaslatból kiosztott tesztfeladat általános szövege. A Slackben nem ismételjük meg: a threadben ott vannak a kérdések. */
export const AUTO_BRIEF = 'Próbáld ki a játékot, és töltsd ki az értékelő űrlapot (7 szempont, 0–10 pont, szöveges értékelés). Ha valami nem indul vagy hiányzik a hozzáférés, írd meg a feladatnál.';
/** A 2026-12-27 előtti általános szöveg – a régi feladatoknál se ismételjük meg a Slackben. */
export const AUTO_BRIEF_OLD = AUTO_BRIEF.replace('0–10 pont', '1–10 pont');
