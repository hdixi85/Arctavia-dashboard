
/**
 * Projekt-pont (Dani 2026-12-17: „erre egy külön pontozási rendszer kell”; „a pontozást a legvégén állítom be”): a felderített (levelezés nélküli)
 * játékok 100-as pontja, a Publisher Score-tól független. A súlyokat és az ajánlott küszöböt az admin állítja (Játékok → Projektkereső → Pontozás).
 * Minden szempont 0–10 értékelést kap; pont = értékelés / 10 × súly. A hiányzó adat 0 pont („nincs adat”) – nem átlag, nem becslés.
 * Az értékelés forrása: bolti adat (Meta Quest / SideQuest / Steam), mért szám (YouTube-nézettség, bolti értékelésszám), vagy a Publisher Score
 * idézettel alátámasztott szempontja (a chat adja, az app ellenőrzi). A pont csak ajánlás: döntést soha nem állít be, levelet nem ír.
 */
export const PROJ_KEYS = ['vr', 'erdeklodes', 'kiado', 'mufaj', 'keszultseg', 'csapat'] as const;
export type ProjKey = (typeof PROJ_KEYS)[number];
export const PROJ_LABEL: Record<ProjKey, string> = {
  vr: 'VR / Quest illeszkedés', erdeklodes: 'Érdeklődés', kiado: 'Van-e kiadója', mufaj: 'Műfaj / piac', keszultseg: 'Készültség', csapat: 'Csapat',
};
/** Induló súlyok (a javaslat, amit Dani a végén átállít). Összegük 100. */
export const DEFAULT_PROJ: ProjSettings = { weights: { vr: 25, erdeklodes: 20, kiado: 15, mufaj: 15, keszultseg: 15, csapat: 10 }, recommend: 60 };
export type ProjSettings = { weights: Record<ProjKey, number>; recommend: number };

/** Induló sávok a mért számokhoz (értékelés 0–10). A Beállításokban látszanak; ha Dani másképp kéri, itt kell átírni. */
export const BANDS = {
  youtubeViews: [[100_000, 10], [25_000, 8], [5_000, 6], [1_000, 4], [1, 2]] as const,
  storeRatings: [[200, 10], [50, 8], [10, 6], [1, 4]] as const,
  steamReviews: [[1_000, 10], [200, 8], [50, 6], [1, 4]] as const,
};
const band = (n: number | null, bands: readonly (readonly [number, number])[]): number | null => {
  if (n === null || !Number.isFinite(n) || n < 0) return null;
  for (const [min, r] of bands) if (n >= min) return r;
  return 0;
};

// ---------------------------------------------------------------------------------------------
// Számítás
// ---------------------------------------------------------------------------------------------
export type ProjInput = {
  /** Quest-jelleg forrása: Meta Quest-bolt (link vagy SideQuest-adat Meta-tétellel), SideQuest-saját (sideload), vagy csak a videó / poszt szövege említi */
  quest: 'meta_store' | 'sidequest' | 'lead' | 'nincs' | null;
  developer: string; publisher: string;
  /** van-e bolti adat (SideQuest / Meta-oldal / Steam) – a kiadó hiánya csak ilyenkor jelent „saját kiadást” */
  hasStoreData: boolean;
  signals: { youtubeViews: number | null; sqRatings: number | null; metaRatings: number | null; steamReviews: number | null };
  /** a Publisher Score idézettel alátámasztott szempontjai (0–10, null = nincs adat) */
  dims: { piac: number | null; wishlist: number | null; keszultseg: number | null; csapat: number | null };
};
export type ProjCriterion = { key: ProjKey; label: string; weight: number; rating: number | null; points: number; note: string };
export type ProjScore = { total: number; of: 100; recommend: boolean; threshold: number; criteria: ProjCriterion[]; missing: number };

const normDev = (s: string) => s.toLowerCase().replace(/\b(studios?|games?|entertainment|interactive|llc|ltd|inc|gmbh|kft|s\.?r\.?o|vr)\b/g, ' ').replace(/[^a-z0-9]+/g, '').trim();
const fmt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export function projectScore(i: ProjInput, s: ProjSettings): ProjScore {
  const out: ProjCriterion[] = [];
  const add = (key: ProjKey, rating: number | null, note: string) => {
    const weight = s.weights[key];
    const r = rating === null ? null : Math.max(0, Math.min(10, rating));
    out.push({ key, label: PROJ_LABEL[key], weight, rating: r, points: r === null ? 0 : Math.round((r / 10) * weight * 10) / 10, note });
  };
  // VR / Quest: a Meta Quest-boltban van → 10; SideQuest-saját (sideload) Quest-játék → 8; csak a videó / poszt szövege említi → 6 (nem ellenőrzött);
  // Quest-változat nem említve (projektkereső, pl. csak PC-s VR – Dani 2026-12-18: megjelenik) → 0
  add('vr', i.quest === 'meta_store' ? 10 : i.quest === 'sidequest' ? 8 : i.quest === 'lead' ? 6 : i.quest === 'nincs' ? 0 : null,
    i.quest === 'meta_store' ? 'Meta Quest-boltban' : i.quest === 'sidequest' ? 'SideQuest (sideload)' : i.quest === 'lead' ? 'a videó / poszt szövege szerint Quest (nem ellenőrzött)'
      : i.quest === 'nincs' ? 'Quest-változat nem említve (a szöveg szerint csak más VR-platform)' : 'nincs adat');
  // Érdeklődés: a legjobb mért jel; ha nincs mért szám, a Publisher Score „Wishlist és közönség” szempontja
  const sig: { r: number; note: string }[] = [];
  const yt = band(i.signals.youtubeViews, BANDS.youtubeViews); if (yt !== null) sig.push({ r: yt, note: `YouTube: ${fmt(i.signals.youtubeViews!)} megtekintés` });
  const sq = band(i.signals.sqRatings, BANDS.storeRatings); if (sq !== null && i.signals.sqRatings! > 0) sig.push({ r: sq, note: `SideQuest: ${fmt(i.signals.sqRatings!)} értékelés` });
  const me = band(i.signals.metaRatings, BANDS.storeRatings); if (me !== null && i.signals.metaRatings! > 0) sig.push({ r: me, note: `Meta Quest: ${fmt(i.signals.metaRatings!)} értékelés` });
  const st = band(i.signals.steamReviews, BANDS.steamReviews); if (st !== null && i.signals.steamReviews! > 0) sig.push({ r: st, note: `Steam: ${fmt(i.signals.steamReviews!)} értékelés` });
  const best = sig.sort((a, b) => b.r - a.r)[0];
  if (best) add('erdeklodes', best.r, best.note);
  else add('erdeklodes', i.dims.wishlist, i.dims.wishlist === null ? 'nincs adat' : 'Publisher Score: közönség (idézettel)');
  // Kiadó: más kiadó a boltban → 0 (már van kiadója); a bolt szerint saját kiadás / nincs kiadó → 10; bolti adat nélkül nem tudjuk
  const pub = i.publisher.trim(), dev = i.developer.trim();
  const other = !!pub && (!dev || normDev(pub) !== normDev(dev));
  add('kiado', other ? 0 : i.hasStoreData ? 10 : null,
    other ? `már van kiadója: ${pub}` : i.hasStoreData ? (pub ? 'saját kiadás (a bolt szerint)' : 'a boltban nincs kiadó') : 'nincs adat');
  add('mufaj', i.dims.piac, i.dims.piac === null ? 'nincs adat' : 'Publisher Score: zsáner piaci potenciál');
  add('keszultseg', i.dims.keszultseg, i.dims.keszultseg === null ? 'nincs adat' : 'Publisher Score: készültség');
  add('csapat', i.dims.csapat, i.dims.csapat === null ? 'nincs adat' : 'Publisher Score: fejlesztőcsapat');
  const total = Math.round(out.reduce((a, c) => a + c.points, 0));
  return { total, of: 100, recommend: total >= s.recommend, threshold: s.recommend, criteria: out, missing: out.filter((c) => c.rating === null).reduce((a, c) => a + c.weight, 0) };
}
