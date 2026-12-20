/**
 * Fizetett creator-együttműködés – tiszta függvények (kliensről is importálható, nincs adatbázis).
 * V1.8 11.: „A creator kampánynál fizetett együttműködés költsége, ad disclosure, affiliate/UTM, státusz és teljesítés.”
 * V1.8 20.: „Fizetett promóciónál megfelelő disclosure.”
 */
export const DEAL_STATUSES = ['egyeztetes', 'megallapodva', 'teljesitve', 'elmaradt'] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
export const DEAL_STATUS_LABEL: Record<DealStatus, string> = { egyeztetes: 'Egyeztetés alatt', megallapodva: 'Megállapodva', teljesitve: 'Teljesítve', elmaradt: 'Elmaradt' };

/** Állapotváltások: teljesítés csak megállapodás után; lezárt (teljesítve / elmaradt) nem nyílik újra. */
export const DEAL_NEXT: Record<DealStatus, DealStatus[]> = { egyeztetes: ['megallapodva', 'elmaradt'], megallapodva: ['teljesitve', 'elmaradt'], teljesitve: [], elmaradt: [] };

/** URL-be illő rövid azonosító (ékezet nélkül, kisbetűvel, kötőjellel). */
export function slugify(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export const isHttpUrl = (s: string | null | undefined): boolean => {
  if (!s) return false;
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; }
};

/**
 * UTM-link a játék bolti linkjéből (a meglévő paramétereket és a #részt megtartja; a régi utm_* értéket felülírja).
 * null, ha nincs érvényes alaplink.
 */
export function utmLink(base: string | null | undefined, p: { source: string; campaign: string; content?: string; medium?: string }): string | null {
  if (!isHttpUrl(base)) return null;
  const u = new URL(base!);
  const set = (k: string, v: string | undefined) => { const x = v ? slugify(v) : ''; if (x) u.searchParams.set(k, x); else u.searchParams.delete(k); };
  set('utm_source', p.source);
  set('utm_medium', p.medium ?? 'creator');
  set('utm_campaign', p.campaign);
  set('utm_content', p.content);
  return u.toString();
}

/** Késik-e: lejárt határidő, és még nincs teljesítve / lezárva. A nap Budapest szerint (ÉÉÉÉ-HH-NN). */
export const dealLate = (d: { status: DealStatus; due_date: string | null }, today: string): boolean =>
  (d.status === 'egyeztetes' || d.status === 'megallapodva') && !!d.due_date && d.due_date < today;
