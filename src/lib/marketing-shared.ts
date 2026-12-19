/** Marketingbüdzsé – a kliens is használja (nincs adatbázis-import). */
export const STATUSES = ['tervezett', 'lekotott', 'elkoltott', 'visszaterites'] as const;
export type MkStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<MkStatus, string> = { tervezett: 'Tervezett', lekotott: 'Lekötött', elkoltott: 'Elköltött', visszaterites: 'Visszatérítés' };
