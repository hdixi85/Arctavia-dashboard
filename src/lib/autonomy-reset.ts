import { CATEGORIES, CAT_LABEL, type Category } from './autonomy-categories';
import type { Tx } from './db';
import { q } from './db';

/**
 * Mely témák számlálását érinti egy szabály: a hatókör (scope) egy téma neve → csak az a téma;
 * üres hatókör (minden levélre) vagy témához nem köthető szöveg → minden téma (óvatos olvasat).
 * Több hatókör (pl. szerkesztésnél a régi és az új) → az összes érintett téma.
 */
export function categoriesForScopes(scopes: readonly (string | null | undefined)[]): Category[] {
  const hit = new Set<Category>();
  for (const s of scopes) {
    const t = (s ?? '').trim().toLowerCase();
    const k = CATEGORIES.find((c) => CAT_LABEL[c].toLowerCase() === t);
    if (!k) return [...CATEGORIES];
    hit.add(k);
  }
  return hit.size ? [...hit] : [...CATEGORIES];
}

/**
 * 5.3: a kapu „kategóriánként … az utolsó érdemi szabályváltozás óta” számolt eseteket nézi. Hogy mi érdemi, gép nem dönti el, ezért
 * minden közös szabályváltozás (bekapcsolás, szerkesztés, kikapcsolás, visszaállítás) újraindítja a számlálást – de csak abban a témában,
 * amelyre a szabály szól (Dani döntése 2026-12-15: „csináld meg a számlálást”); a minden levélre szóló szabály minden témát újraindít.
 * A már bekapcsolt AUTO kategória nem kapcsol ki tőle – azt a szúrópróba figyeli.
 */
export async function restartCounting(reason: string, c?: Tx, scopes: readonly (string | null | undefined)[] = ['']) {
  const sql = `UPDATE autonomy_categories SET count_from = now(), count_reason = $1 WHERE key = ANY($2)`;
  const args = [reason, categoriesForScopes(scopes)];
  if (c) await c.query(sql, args); else await q(sql, args);
}
