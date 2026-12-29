import { q, q1 } from '@/lib/db';
import { hasArea } from '@/lib/permissions';
import type { User } from '@/lib/auth';

/**
 * Mentett szűrők (V1.8 2. / 5.1: „Szűrhető kereső, mentett szűrők”) – személyenként, a Levelek és a Játékok oldalon.
 * Csak a szűrő URL-paramétereit tároljuk, oldalanként engedélyezett kulcsokkal; ismeretlen kulcs, lapozás (n) kimarad.
 */
export type FilterPage = 'levelek' | 'jatekok';
export const FILTER_KEYS: Record<FilterPage, string[]> = {
  levelek: ['f', 'q', 'ki', 'ma', 'rend'],
  jatekok: ['p', 's', 'demo', 'o', 'honnan', 'q', 'sort', 'nezet', 'dontes', 'allapot'],
};
export const MAX_SAVED = 20;
export type SavedFilter = { id: string; name: string; query: string };

/** A szűrő-paraméterek tisztítása: csak az engedélyezett kulcsok, rövid, üres nélkül, állandó sorrendben (így az aktív szűrő felismerhető). */
export function cleanQuery(page: FilterPage, input: string | Record<string, string | undefined>): string {
  const src = typeof input === 'string' ? new URLSearchParams(input.replace(/^\?/, '')) : null;
  const out = new URLSearchParams();
  for (const k of FILTER_KEYS[page]) {
    const v = (src ? src.get(k) : (input as Record<string, string | undefined>)[k]) ?? '';
    const t = String(v).trim().slice(0, 100);
    if (t) out.set(k, t);
  }
  return out.toString();
}

const area = (page: FilterPage) => (page === 'levelek' ? 'levelek' : 'jatekok') as 'levelek' | 'jatekok';
export const canUse = (u: User, page: FilterPage) => hasArea(u, area(page));

export async function listSaved(userId: string, page: FilterPage): Promise<SavedFilter[]> {
  return q<SavedFilter>(`SELECT id, name, query FROM saved_filters WHERE user_id = $1 AND page = $2 ORDER BY created_at, name`, [userId, page]);
}

/** Mentés (azonos névvel felülírja a sajátját). Hibánál magyar üzenet. */
export async function saveFilter(u: User, page: FilterPage, name: string, query: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!canUse(u, page)) return { ok: false, error: 'Ehhez a részhez nincs hozzáférésed.' };
  const n = name.replace(/\s+/g, ' ').trim();
  if (!n || n.length > 40) return { ok: false, error: 'A név 1–40 karakter legyen.' };
  const qs = cleanQuery(page, query);
  if (!qs) return { ok: false, error: 'Nincs mit menteni: előbb állíts be egy szűrőt.' };
  const cnt = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM saved_filters WHERE user_id = $1 AND page = $2 AND name <> $3`, [u.id, page, n]);
  if ((cnt?.n ?? 0) >= MAX_SAVED) return { ok: false, error: `Legfeljebb ${MAX_SAVED} mentett szűrő lehet oldalanként – törölj egyet.` };
  const r = await q1<{ id: string }>(`INSERT INTO saved_filters (user_id, page, name, query) VALUES ($1, $2, $3, $4)
    ON CONFLICT (user_id, page, name) DO UPDATE SET query = EXCLUDED.query RETURNING id`, [u.id, page, n, qs]);
  return { ok: true, id: r!.id };
}

/** Csak a saját mentett szűrő törölhető. */
export async function deleteSaved(userId: string, id: string): Promise<boolean> {
  const r = await q<{ id: string }>(`DELETE FROM saved_filters WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId]);
  return r.length > 0;
}
