/**
 * Megjelent VR- és Early Access-játékok figyelése + kiadó-ellenőrzés – tiszta függvények (adatbázis nélkül, a kliens is importálhatja).
 * Dani döntései (2026-12-20):
 *  - „nagyon kicsi” kiadó: legfeljebb 3 Steam-játéka van;
 *  - „nagyon friss” kiadó: az első játéka legfeljebb 90 napja jelent meg (a Steam nem adja meg, mikor jött létre egy kiadó – ezért az első játékából számolunk);
 *  - a játék lehet csak Steamen, csak Questen, vagy mindkettőn.
 * Ha a kiadó nincs megadva, vagy azonos a fejlesztővel (saját kiadás), vagy nagyon kicsi / nagyon friss: „valószínűleg nincs valódi kiadója”.
 * Ez jelzés, nem ítélet – a Steam kiadó-keresője csak a pontosan egyező nevet találja meg.
 */

export const WATCH_DAYS = 90;
export const SMALL_MAX = 3;
export const FRESH_DAYS = 90;

export type WatchKind = 'megjelent' | 'early_access';
export const WATCH_LABEL: Record<WatchKind, string> = { megjelent: 'Megjelent (90 napon belül)', early_access: 'Early Access' };

const DAY = 86_400_000;
/** Hány napja volt az adott nap (ÉÉÉÉ-HH-NN) a mai naphoz képest (UTC napokban); érvénytelen / jövőbeli dátumnál null. */
export function daysSince(day: string | null | undefined, today = new Date()): number | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const t = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const d = Math.round((now - t) / DAY);
  return d < 0 ? null : d;
}

/**
 * A bolti állapotból: megjelent az elmúlt 90 napban → 'megjelent'; különben ha Early Access → 'early_access'; különben null (régi / hamarosan / ismeretlen).
 * A 90 napon belül megjelent Early Access játék 'megjelent' (az a frissebb hír); a kártyán az Early Access is látszik.
 */
export function watchKindOf(s: { comingSoon: boolean; releaseOn: string | null; earlyAccess: boolean }, today = new Date()): WatchKind | null {
  if (s.comingSoon) return null;
  const d = daysSince(s.releaseOn, today);
  if (d !== null && d <= WATCH_DAYS) return 'megjelent';
  return s.earlyAccess ? 'early_access' : null;
}

/** Név-összevetés kiadóhoz / fejlesztőhöz: kisbetű, cégforma és gyakori szavak nélkül. */
export function normCompany(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(studios?|games?|gaming|entertainment|interactive|productions?|llc|ltd|limited|inc|corp|co|gmbh|kft|s\.?r\.?o|s\.?a|oy|ab|bv|pty|vr)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
/** A kiadó-statisztika kulcsa: a teljes név normalizálva (a cégforma itt számít – a Steam-keresés is a pontos nevet keresi). */
export const pubKey = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function samePublisherAsDeveloper(publishers: string[], developers: string[]): boolean {
  const dev = new Set(developers.map(normCompany).filter((x) => x.length >= 2));
  return publishers.some((p) => { const n = normCompany(p); return n.length >= 2 && dev.has(n); });
}

export type PubStats = { steamCount: number | null; capped: boolean; firstRelease: string | null; firstComplete: boolean; sourceUrl: string };
export type PubFlag = 'nincs_megadva' | 'sajat' | 'kicsi' | 'friss';
export const FLAG_LABEL: Record<PubFlag, string> = {
  nincs_megadva: 'nincs kiadó megadva', sajat: 'saját kiadás (a kiadó a fejlesztő)', kicsi: 'nagyon kicsi kiadó', friss: 'nagyon friss kiadó',
};
export type PubCheck = {
  publisher: string; flags: PubFlag[]; likelyNone: boolean;
  /** 'ismeretlen': nem tudtuk megnézni (pl. a Steamen nincs ilyen nevű kiadó – Quest-játéknál ez gyakori); a Claude forrással nézhet utána */
  status: 'ok' | 'ismeretlen';
  steamCount: number | null; capped: boolean; firstRelease: string | null; sourceUrl: string; note: string;
};

/**
 * A kiadó-jelzés. `stats` = a Steam kiadó-keresőjének eredménye az első kiadóra (null: nem kérdeztük / nem sikerült).
 * - nincs kiadó → nincs_megadva; a kiadó a fejlesztő → sajat (ilyenkor a Steam-statisztika nem kell);
 * - 0 találat: a név nem pontosan egyezik, vagy nincs Steam-játéka → ismeretlen (NEM „kicsi” – nem tudjuk);
 * - ≤ 3 játék (és nem „legalább”) → kicsi; az első játéka ≤ 90 napja → friss (csak ha minden játékát megnéztük, vagy van 90 napnál régebbi → akkor biztosan nem friss).
 */
export function publisherVerdict(publishers: string[], developers: string[], stats: PubStats | null, today = new Date()): PubCheck {
  const pubs = publishers.map((p) => p.trim()).filter(Boolean);
  const publisher = pubs[0] ?? '';
  const base = { publisher, steamCount: stats?.steamCount ?? null, capped: stats?.capped ?? false, firstRelease: stats?.firstRelease ?? null, sourceUrl: stats?.sourceUrl ?? '' };
  if (!publisher) return { ...base, flags: ['nincs_megadva'], likelyNone: true, status: 'ok', note: 'A bolti oldalon nincs kiadó megadva.' };
  if (samePublisherAsDeveloper(pubs, developers)) return { ...base, flags: ['sajat'], likelyNone: true, status: 'ok', note: `A kiadó (${publisher}) azonos a fejlesztővel – saját kiadás.` };
  if (!stats || stats.steamCount === null) return { ...base, flags: [], likelyNone: false, status: 'ismeretlen', note: `A kiadót (${publisher}) most nem tudtam megnézni a Steamen.` };
  if (stats.steamCount === 0) return { ...base, flags: [], likelyNone: false, status: 'ismeretlen', note: `A Steam kiadó-keresője nem talált „${publisher}” nevű kiadót (a név nem pontosan egyezik, vagy nincs Steam-játéka).` };
  const flags: PubFlag[] = [];
  if (!stats.capped && stats.steamCount <= SMALL_MAX) flags.push('kicsi');
  const age = daysSince(stats.firstRelease, today);
  // friss csak akkor, ha a legrégebbi megnézett játéka is ≤ 90 napos ÉS minden játékát megnéztük (különben lehet régebbi is)
  if (age !== null && age <= FRESH_DAYS && stats.firstComplete) flags.push('friss');
  const countText = `${stats.capped ? 'legalább ' : ''}${stats.steamCount} Steam-játék a Steam kiadó-keresője szerint`;
  const firstText = stats.firstRelease ? `, az első ${stats.firstComplete ? '' : '(a megnézettek közül) '}megjelenése ${stats.firstRelease}` : '';
  return { ...base, flags, likelyNone: flags.length > 0, status: 'ok', note: `${publisher}: ${countText}${firstText}.` };
}

/** A kártya egy sora: „Kiadó: X – ⚠ valószínűleg nincs valódi kiadója (nagyon kicsi kiadó · …)” vagy „Kiadó: X – kiadónak tűnik (…)”. */
export function publisherLine(c: PubCheck | null): { text: string; warn: boolean } | null {
  if (!c) return null;
  if (c.likelyNone) return { text: `⚠ Valószínűleg nincs valódi kiadója: ${c.flags.map((f) => FLAG_LABEL[f]).join(' · ')}. ${c.note}`, warn: true };
  if (c.status === 'ismeretlen') return { text: `Kiadó-ellenőrzés: nem eldönthető. ${c.note}`, warn: false };
  return { text: `Kiadónak tűnik. ${c.note}`, warn: false };
}

/** Steam „Early Access” jelölés az appdetails műfajai között (a Steam a műfajok közé teszi; azonosító 70). */
export function steamEarlyAccess(genres: { id?: string | number; description?: string }[] | undefined): boolean {
  return (genres ?? []).some((g) => String(g.id) === '70' || /^early access$/i.test((g.description ?? '').trim()));
}
