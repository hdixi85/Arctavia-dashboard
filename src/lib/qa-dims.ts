/** A 8. fejezet hét kötelező QA-dimenziója (1–10 egész pont) és a QA-pont – tiszta, függőség nélküli modul (app és Slack közös). */
export const DIMENSIONS = [
  { key: 's_gameplay', label: 'Játékmenet / élvezet' },
  { key: 's_visual', label: 'Vizuális minőség' },
  { key: 's_technical', label: 'Technikai állapot / teljesítmény' },
  { key: 's_vr', label: 'VR-mechanika / irányítás / komfort' },
  { key: 's_unique', label: 'Egyediség' },
  { key: 's_replay', label: 'Újrajátszhatóság' },
  { key: 's_commercial', label: 'Kereskedelmi potenciál' },
] as const;
export type DimKey = (typeof DIMENSIONS)[number]['key'];
/** QA-pont egy értékelésre: a 7 pont átlaga / 10 × 100, egészre kerekítve (tájékoztató, nem a teljes Publisher Score). */
export const qaScore = (r: Record<DimKey, number>) => Math.round((DIMENSIONS.reduce((a, d) => a + r[d.key], 0) / DIMENSIONS.length) * 10);
