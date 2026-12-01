/**
 * Az értékelések SZÁMA is számít: 95% pozitív 12 értékelésből gyenge bizonyíték, 85% 5 000-ből erős.
 * Egyszerű, átlátható sávok (nem statisztikai modell) – az elemzések és a javaslatok ezt kapják meg.
 */
export type ReviewStrength = { level: 0 | 1 | 2 | 3 | 4; label: string };

export function reviewStrength(total: number | null | undefined): ReviewStrength {
  const n = total ?? 0;
  if (n < 10) return { level: 0, label: 'nagyon kevés értékelés – a % nem megbízható' };
  if (n < 50) return { level: 1, label: 'kevés értékelés' };
  if (n < 500) return { level: 2, label: 'közepes mennyiségű értékelés' };
  if (n < 5000) return { level: 3, label: 'sok értékelés' };
  return { level: 4, label: 'nagyon sok értékelés' };
}
export const STRENGTH_SHORT = ['nagyon kevés', 'kevés', 'közepes', 'sok', 'nagyon sok'] as const;
