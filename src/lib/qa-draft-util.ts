/**
 * A teszt-űrlap piszkozata – kliensen is használható (Dani 2026-12-28: „Igen, csináld meg a javításokat”): az űrlap magától ment, hogy a tesztelő munkája
 * akkor se vesszen el, ha mentés nélkül átlép egy másik oldalra.
 */
export type QaForm = Record<string, string | boolean>;
/** Az űrlapból a mentendő piszkozat: az üres mező kimarad, a szám szám lesz; ami még nem érvényes szám, az is kimarad (a többi attól még mentődik). */
export function draftOf(f: QaForm): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(f)) {
    if (typeof x === 'boolean') out[k] = x;
    else if (x === '') continue;
    else if (k === 'playtimeMin' || k.startsWith('s_')) { const n = Number(x); if (Number.isInteger(n)) out[k] = n; }
    else out[k] = x;
  }
  return out;
}
/**
 * Az app memóriájában lévő legutóbbi állapot, amíg az oldal nincs újratöltve: a böngésző „vissza” gombja a régi oldalt mutatja, és abból egy újabb mentés
 * a frissebb piszkozatot írná felül. base = a szerver piszkozata, amelyre a szerkesztés épült; ha a szerver már mást ad, az a frissebb.
 */
const kept = new Map<string, { f: QaForm; base: string }>();
export const keepForm = (id: string, f: QaForm, draft: unknown) => { kept.set(id, { f, base: JSON.stringify(draft ?? null) }); };
export const keptForm = (id: string, draft: unknown): QaForm | null => { const k = kept.get(id); return k && k.base === JSON.stringify(draft ?? null) ? k.f : null; };
export const dropForm = (id: string) => { kept.delete(id); };
