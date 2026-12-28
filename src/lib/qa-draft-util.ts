/**
 * A teszt-űrlap piszkozata – kliensen is használható (Dani 2026-12-28: „Igen, csináld meg a javításokat”): az űrlap magától ment, hogy a tesztelő munkája
 * akkor se vesszen el, ha mentés nélkül átlép egy másik oldalra.
 */
export type QaForm = Record<string, string | boolean>;
const MAX: Record<string, number> = { device: 120, build: 120 };
/** A még nem mentett mezőkből a kérés. bad = ami így nem menthető (nem egész szám, túl hosszú): ezt kiírjuk, a többi attól még mentődik. */
export function patchOf(f: QaForm): { set: Record<string, unknown>; clear: string[]; bad: string[] } {
  const set: Record<string, unknown> = {}, clear: string[] = [], bad: string[] = [];
  for (const [k, x] of Object.entries(f)) {
    if (typeof x === 'boolean') set[k] = x;
    else if (x === '') clear.push(k);
    else if (k === 'playtimeMin' || k.startsWith('s_')) { const n = Number(x); if (Number.isSafeInteger(n)) set[k] = n; else bad.push(k); }
    else if (x.length > (MAX[k] ?? 4000)) bad.push(k);
    else set[k] = x;
  }
  return { set, clear, bad };
}
/** A telefonon őrzött, még nem mentett mezőkből az, amelynél a szerveren nincs frissebb válasz (Slack vagy másik eszköz). */
export function restorable(local: { t: string; f: QaForm }, serverAt: Record<string, string>): QaForm {
  return Object.fromEntries(Object.entries(local.f).filter(([k]) => !(serverAt[k] && new Date(serverAt[k]) > new Date(local.t))));
}
/**
 * Az app memóriájában lévő legutóbbi állapot, amíg az oldal nincs újratöltve: a böngésző „vissza” gombja a régi oldalt mutatja, és abból egy újabb mentés
 * a frissebb piszkozatot írná felül. base = a szerver piszkozata, amelyre a szerkesztés épült; ha a szerver már mást ad, az a frissebb.
 */
const kept = new Map<string, { f: QaForm; base: string }>();
export const keepForm = (id: string, f: QaForm, draft: unknown) => { kept.set(id, { f, base: JSON.stringify(draft ?? null) }); };
export const keptForm = (id: string, draft: unknown): QaForm | null => { const k = kept.get(id); return k && k.base === JSON.stringify(draft ?? null) ? k.f : null; };
export const dropForm = (id: string) => { kept.delete(id); };
