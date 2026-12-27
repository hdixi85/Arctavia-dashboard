/** Az önállósági kimutatás alakja (a felület is ezt használja, adatbázis nélkül). */
export const PERIODS = [['7', '7 nap'], ['30', '30 nap'], ['all', 'Összes']] as const;
export type PeriodKey = (typeof PERIODS)[number][0];
/** auto + approved = total; az edited az approved része. */
export type Tally = { total: number; auto: number; approved: number; edited: number };
export type ShareRow = Tally & { key: string; label: string };
export type Share = {
  all: Tally;
  byOrdinal: ShareRow[]; byKind: ShareRow[]; byCategory: ShareRow[];
  reasons: { letters: number; unknown: number; noData: number; items: { code: string; label: string; n: number }[] };
  other: { outreach: number; outside: number; internal: number; dryRun: number };
};
export type AutoShare = { firstLetter: string | null; reasonsSince: string | null; periods: Record<PeriodKey, Share> };
export const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
export type HumanReason = { id: string; threadId: string; subject: string; reason: string; at: string };
