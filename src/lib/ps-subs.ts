/**
 * Publisher Score 4. szabályverzió (Dani 2026-12-16: „ezeket kellene jobban kibontani és szofisztikálni”; új Platform szempont; háromlépcsős küszöb 40 / 60 / 80).
 *
 * Minden szempont részpontokra bomlik. A részpont pontértéke a 100-as skálán értendő (a szempont súlya = a részpontjai összege).
 * Hiányzó részpont = „nincs adat” (nem nulla) → sáv. Adatból számolt részpont 10-ig mehet; a fejlesztő állítása (levél, deck, bolti leírás) legfeljebb 7.
 *
 * Lépcsők: 1 = első szűrés (pitch), 2 = félúti ellenőrzés (beküldött emberi QA után), 3 = végső kapu (pénzügyi számítással).
 * Egy lépcső csak a hozzá (és a korábbi lépcsőkhöz) tartozó részpontokat nézi – ezért az elején kevesebb pont érhető el, és a küszöb is alacsonyabb.
 */
export type Stage = 1 | 2 | 3;
export type SubSource = 'adat' | 'store' | 'level';
export type Sub = { key: string; label: string; points: number; stage: Stage; rating: number | null; source: SubSource | null; quote: string; note: string; capped?: boolean; weak?: boolean };
export type SubDef = { key: string; label: string; points: number; stage: Stage };

/**
 * 7. szabályverzió (Dani 2026-12-24 / 25): emberi teszt 25 (ebből a QA 19, az első benyomás 6), piaci potenciál 25, megtérülés 10, csapat 5, marketing 5;
 * közönség, platform, készültség marad 10–10 (a készültségen belül build 6 / bolti állapot 3 / ütemterv 1). Az első szűrésnél 79 pont érhető el.
 */
export const SUB_DEFS: Record<string, SubDef[]> = {
  platform: [{ key: 'platform', label: 'Platform (VR / PC / mobil)', points: 10, stage: 1 }],
  piac: [
    { key: 'hasonlok_ertekeles', label: 'Hasonló játékok értékelésszáma', points: 12, stage: 1 },
    { key: 'hasonlok_arany', label: 'Hasonló játékok pozitív értékelési aránya', points: 7, stage: 1 },
    { key: 'trend', label: 'Trend: a friss hasonló játékok a régiekhez képest', points: 6, stage: 1 },
  ],
  minoseg: [
    { key: 'elso_benyomas', label: 'Első benyomás (bolti értékelés vagy előzetes vélemény)', points: 6, stage: 1 },
    { key: 'qa', label: 'Emberi teszt (a QA-űrlap 7 alpontja)', points: 19, stage: 2 },
  ],
  wishlist: [
    { key: 'kozonseg_meret', label: 'Közönség mérete (megjelent játéknál értékelésszám, különben wishlist)', points: 6, stage: 1 },
    { key: 'utem', label: 'Wishlist-ütem', points: 2, stage: 1 },
    { key: 'kozosseg', label: 'Közösség (Discord, követők)', points: 2, stage: 1 },
  ],
  megterules: [
    { key: 'profit', label: 'Várható profit (pénzügyi számítás vagy korai becslés)', points: 6, stage: 1 },
    { key: 'penzugyi_kockazat', label: 'Pénzügyi kockázat (előleg / finanszírozás igénye)', points: 2, stage: 1 },
    { key: 'lefele', label: 'Lefelé mutató kockázat (pesszimista forgatókönyv)', points: 2, stage: 3 },
  ],
  csapat: [
    { key: 'korabbi_jatekok', label: 'Korábbi játékaik a Steamen', points: 3, stage: 1 },
    { key: 'megbizhatosag', label: 'Megbízhatóság (válaszidő a levelezésünkben)', points: 1, stage: 1 },
    { key: 'tapasztalat', label: 'Csapatméret, tapasztalat', points: 1, stage: 1 },
  ],
  keszultseg: [
    { key: 'build', label: 'Build (küldött / kipróbált; csak Windows-build = 0)', points: 6, stage: 1 },
    { key: 'bolti_allapot', label: 'Bolti állapot (oldal, megjelenési dátum, megjelenés)', points: 3, stage: 1 },
    { key: 'utemterv', label: 'Ütemterv', points: 1, stage: 1 },
  ],
  marketing: [
    { key: 'anyagok', label: 'Bolti anyagok (trailer, képek)', points: 2, stage: 1 },
    { key: 'creator_illeszkedes', label: 'Illő creatorok a saját adatbázisunkban', points: 2, stage: 1 },
    { key: 'hook', label: 'Hook, egyedi vonás', points: 1, stage: 1 },
  ],
};

export const STAGE_LABEL: Record<Stage, string> = { 1: 'Első szűrés', 2: 'Félúti ellenőrzés (build kipróbálva)', 3: 'Végső kapu' };

/** Üres részpont a definícióból. */
export const emptySub = (d: SubDef): Sub => ({ ...d, rating: null, source: null, quote: '', note: '' });

/** A szempont kijelzett pontja: az ismert részpontok pontértékkel súlyozott átlaga (egészre); ha egyik sem ismert, null. */
export function dimRating(subs: Sub[]): number | null {
  const known = subs.filter((s) => s.rating !== null);
  const w = known.reduce((a, s) => a + s.points, 0);
  return w ? Math.round(known.reduce((a, s) => a + s.rating! * s.points, 0) / w) : null;
}
/** A szempont forrása a kijelzéshez: a legnagyobb pontértékű ismert részpont forrása. */
export function dimSource(subs: Sub[]): SubSource | null {
  const known = subs.filter((s) => s.rating !== null && s.source).sort((a, b) => b.points - a.points);
  return known[0]?.source ?? null;
}

// ---------------------------------------------------------------------------------------------
// Rögzített szabályok (rubrika) – a részpontok adatból
// ---------------------------------------------------------------------------------------------
/** Pozitív értékelési arány → pont, a Steam hivatalos értékelési sávjai szerint (95% / 80% / 70% / 40%). */
export function pctRating(pct: number | null): number | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  return pct >= 95 ? 9 : pct >= 80 ? 7 : pct >= 70 ? 5 : pct >= 40 ? 3 : 1;
}
export type PlatformTag = 'vr' | 'pc' | 'mobil' | 'konzol';
/** Platform (Dani 2026-12-16): VR (Quest / PC VR / PS VR2) 10, csak PC 6, csak mobil 3, csak konzol 0 („nem kell adni”). Több platformnál a legjobb számít; ismeretlen → null. */
export function platformRating(tags: Set<PlatformTag>): number | null {
  if (tags.has('vr')) return 10;
  if (tags.has('pc')) return 6;
  if (tags.has('mobil')) return 3;
  if (tags.has('konzol')) return 0;
  return null;
}
/** A fejlesztő válaszideje (órában, medián) → pont: 1 nap 9, 3 nap 7, 1 hét 5, 2 hét 3, lassabb 1. */
export function replyRating(hours: number | null): number | null {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return null;
  return hours <= 24 ? 9 : hours <= 72 ? 7 : hours <= 168 ? 5 : hours <= 336 ? 3 : 1;
}
/** Illő creatorok száma a saját adatbázisunkban → pont: 20+ 9, 10+ 7, 5+ 5, 1+ 3, 0 → 1. */
export function creatorRating(n: number | null): number | null {
  if (n === null || n < 0) return null;
  return n >= 20 ? 9 : n >= 10 ? 7 : n >= 5 ? 5 : n >= 1 ? 3 : 1;
}
export type StoreState = { released: boolean; earlyAccess: boolean; comingSoon: boolean; dated: boolean };
/** Bolti állapot → pont: megjelent 10, Early Access 8, dátummal bejelentve 6, dátum nélkül („hamarosan”) 4. */
export function storeStateRating(s: StoreState | null): number | null {
  if (!s) return null;
  if (s.earlyAccess) return 8;
  if (s.released) return 10;
  if (s.comingSoon) return s.dated ? 6 : 4;
  return null;
}
/** Bolti anyagok → pont: van trailer 8; trailer nincs, de van kép 4; semmi 2. Ha nem tudjuk, van-e trailer (régi bolti adat), null. */
export function materialsRating(trailer: boolean | null, screenshot: boolean): number | null {
  if (trailer === null) return null;
  return trailer ? 8 : screenshot ? 4 : 2;
}
/** Megjelenési dátum szövegéből: van-e konkrét év (pl. „Q3 2026”, „Mar 2027”); a „To be announced” / „Coming soon” nem dátum. */
export const isDated = (text: string | null | undefined) => !!text && /\b20\d{2}\b/.test(text) && !/to be announced|\btba\b/i.test(text);

// ---------------------------------------------------------------------------------------------
// Számítás: teljes sáv + a lépcső szerinti eredmény
// ---------------------------------------------------------------------------------------------
type DimLike = { rating: number | null; subs?: Sub[]; overridden?: unknown };
export type StagedResult = {
  scoreMin: number; scoreMax: number; complete: boolean;
  stage: Stage; stageMin: number; stageMax: number; available: number; threshold: number;
  /** csak az első szűrésnél: az ismert részpontokból arányosan számolt pont; null = a részpontok kevesebb mint fele ismert */
  prop: number | null;
  prescreen: 'atment' | 'nem_ment_at' | 'adat_kell';
};
const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * scoreMin / scoreMax: a teljes (100-as) sáv – minden részpont, a későbbi lépcsőké is (hiányzó = nyitott).
 * stageMin / stageMax / available: csak az adott lépcsőig elvárt részpontok. Eredmény: stageMin ≥ küszöb → átment; stageMax < küszöb → nem ment át; különben adat kell.
 * Első szűrés (7. szabályverzió, Dani 2026-12-25: „arányos pont, ha legalább a fele ismert, határ 45. Az elutasítás szabálya ne változzon.”): ha a most elérhető
 * pontok legalább felére van adat, az ismert pontok arányosan felszorozva is elérhetik a küszöböt → átment. A „nem ment át” feltétele változatlan (a legjobb eset sem éri el);
 * aki arányosan nem éri el, az „adat kell” – nem elutasítás.
 * rejectBelow: az elutasítás határa, ha alacsonyabb a küszöbnél (nem VR-játék: küszöb 50, de elutasítás továbbra is csak 45 alatt – Dani 2026-12-25: „Ne utasítsuk el”).
 * Emberi felülbírálásnál a szempont egésze az új ponttal számít (minden lépcsőben).
 */
export function computeStaged(dims: Record<string, DimLike | undefined>, list: readonly { key: string; weight: number }[], stage: Stage, threshold: number, rejectBelow = threshold): StagedResult {
  let known = 0, missing = 0, sKnown = 0, sMissing = 0, available = 0;
  for (const m of list) {
    const d = dims[m.key];
    if (d?.overridden && d.rating !== null || !d?.subs?.length) {
      // felülbírált, vagy régi (részpont nélküli) szempont: egészében, az első lépcsőtől
      const r = d?.rating;
      available += m.weight;
      if (r === null || r === undefined) { missing += m.weight; sMissing += m.weight; } else { known += (r / 10) * m.weight; sKnown += (r / 10) * m.weight; }
      continue;
    }
    for (const s of d.subs) {
      const inStage = s.stage <= stage;
      if (inStage) available += s.points;
      if (s.rating === null) { missing += s.points; if (inStage) sMissing += s.points; }
      else { const v = (s.rating / 10) * s.points; known += v; if (inStage) sKnown += v; }
    }
  }
  const stageMin = round1(sKnown), stageMax = round1(sKnown + sMissing), knownWeight = available - sMissing;
  const prop = stage === 1 && knownWeight > 0 && knownWeight >= available / 2 ? round1((sKnown / knownWeight) * available) : null;
  return {
    scoreMin: round1(known), scoreMax: round1(known + missing), complete: missing === 0,
    stage, stageMin, stageMax, available: round1(available), threshold, prop,
    prescreen: stageMin >= threshold || (prop !== null && prop >= threshold) ? 'atment' : stageMax < Math.min(threshold, rejectBelow) ? 'nem_ment_at' : 'adat_kell',
  };
}

/**
 * A kijelzett EGY szám (Dani 2026-12-16: „ne tól–ig legyen, hanem egy szám”; „Várható pont”): a hiányzó részpont átlagosnak (5/10) számít,
 * vagyis az ismert pontok + a hiányzó részpontok fele. A döntések (első szűrés / félúti ellenőrzés / végső kapu) a belső alsó–felső határ szerint maradnak.
 */
export function expectedScore(min: number, max: number): number {
  return Math.round((min + (max - min) / 2) * 10) / 10;
}

/** A felületen mindenhol ugyanaz az egész szám (2026-12-17: eddig kétszer kerekítettünk – pl. 47,45 → 47,5 → 48 –, és a panel tizedest mutatott). */
export function shownScore(min: number, max: number): number {
  return Math.round(min + (max - min) / 2);
}

/** Lépés-adat a mentett pontból (facts.stage) – a kijelzéshez. */
export type StageBrief = { stage: Stage; stageMin: number; stageMax: number; available: number; threshold: number; prop?: number | null; limit?: LimitKind; proof?: Proof };
/** Mit láttunk eddig a játékból (első szűrés, Dani 2026-12-26): gameplay-videó, megkapott Steam- / Quest-build, mindkettő vagy semmi. Régi pontnál hiányzik (nem tudjuk). */
export type Proof = 'video' | 'build' | 'mindketto' | 'nincs';
/** Az első szűrésen csak az mehet át, akitől van gameplay-videó VAGY megkapott build; a többi „adat kell” – ez soha nem elutasítás. */
export const needsProof = (st: StageBrief | null | undefined): boolean => st?.stage === 1 && st.proof === 'nincs';
export const PROOF_TEXT = 'Nincs gameplay-videó és kipróbálható build – az egyik kell az átmenéshez.';
/** Melyik határ érvényes az első szűrésnél: VR-játék, nem VR-játék, vagy még nem tudjuk a platformot (ilyenkor a nem VR-határ). */
export type LimitKind = 'vr' | 'nem_vr' | 'ismeretlen';
/**
 * A lépés kijelzett pontja: az első szűrésnél az arányos pont (ha van – ez dönt), különben a várható pont. Az egészre kerekítés nem mutathat
 * küszöbön felüli számot annál, aki még nem érte el (44,6 → 44, nem 45).
 */
export function stageShown(st: StageBrief): number {
  const p = st.prop;
  if (p === null || p === undefined) return shownScore(st.stageMin, st.stageMax);
  return p < st.threshold && Math.round(p) >= st.threshold ? Math.floor(p) : Math.round(p);
}
export const STAGE_SHORT: Record<number, string> = { 1: 'Első szűrés', 2: 'Félúti ellenőrzés', 3: 'Végső kapu' };
/** Mire vonatkozik az „átment / adat kell / nem ment át”: emberi teszt után a félúti ellenőrzésre, előtte az első szűrésre (egy név mindenhol, Dani 2026-12-27). */
export const screenName = (st: { stage: number } | null | undefined): string => STAGE_SHORT[st?.stage ?? 1] ?? STAGE_SHORT[1];
/**
 * Dani 2026-12-17 (4A): a 100-as szám mellé az aktuális lépés pontja is kell – az első szűrésnél még nem minden pont szerezhető meg,
 * a küszöb ehhez a lépés-ponthoz mérődik (pl. „Első szűrés: 48 / 79, küszöb 45”). Az első szűrésnél arányos pont (ha legalább a fele ismert), különben várható pont (a hiányzó részpont fele).
 */
export function stageText(st: StageBrief | null | undefined): string {
  if (!st) return '';
  return `${STAGE_SHORT[st.stage] ?? 'Lépés'}: ${stageShown(st)} / ${Math.round(st.available)}, küszöb ${st.threshold}`;
}
/** Rövid forma a keskeny jelvénybe (a teljes szöveg a jelvény feliratában): pl. „szűrés 48/79”. */
export function stageMini(st: StageBrief | null | undefined): string {
  if (!st) return '';
  return `${st.stage === 1 ? 'szűrés' : st.stage === 2 ? 'félút' : 'kapu'} ${stageShown(st)}/${Math.round(st.available)}`;
}

// ---------------------------------------------------------------------------------------------
// Felderítési szakasz (Dani 2026-12-17): levelezés nélküli, boltban talált Quest-játék – a kártyán „szerzett / 60”
// ---------------------------------------------------------------------------------------------
/**
 * Az első szűrés részpontjai közül ezek levelezés nélkül nem szerezhetők meg (válaszidő, előleg-igény, küldött / kipróbált build, ütemterv – 10 pont),
 * ezért a felderítési szakaszból kimaradnak: így 79 helyett 69 pont a nyilvános adatból elérhető maximum, és ezt számoljuk át arányosan 60-ra
 * (Dani 2026-12-17: „korai szakasz max. 60, 45 alatt ne ajánlja”). A hiányzó részpont 0 – értékeletlen marad, nem átlag.
 */
export const SCOUT_NO_PUBLIC: ReadonlySet<string> = new Set(['megbizhatosag', 'penzugyi_kockazat', 'build', 'utemterv']);
export const SCOUT_SCALE = 60;
export const SCOUT_RECOMMEND = 45;
export type ScoutPoints = { earned: number; missing: number; max: number; shown: number; missingShown: number; of: number; recommend: boolean; unrated: number };
export function scoutPoints(dims: Record<string, DimLike | undefined>, list: readonly { key: string; weight: number }[]): ScoutPoints {
  let earned = 0, missing = 0, max = 0, unrated = 0;
  for (const m of list) {
    const d = dims[m.key];
    if (d?.overridden && d.rating !== null || !d?.subs?.length) {
      // felülbírált vagy részpont nélküli szempont: a felderítési szakaszba eső arányával (a részpont-definíciók szerint)
      const defs = SUB_DEFS[m.key as keyof typeof SUB_DEFS] ?? [];
      const all = defs.reduce((a, s) => a + s.points, 0) || m.weight;
      const part = defs.filter((s) => s.stage === 1 && !SCOUT_NO_PUBLIC.has(s.key)).reduce((a, s) => a + s.points, 0) / all * m.weight;
      max += part;
      if (d?.rating === null || d?.rating === undefined) { missing += part; unrated++; } else earned += (d.rating / 10) * part;
      continue;
    }
    for (const s of d.subs) {
      if (s.stage !== 1 || SCOUT_NO_PUBLIC.has(s.key)) continue;
      max += s.points;
      if (s.rating === null) { missing += s.points; unrated++; } else earned += (s.rating / 10) * s.points;
    }
  }
  const scale = max > 0 ? SCOUT_SCALE / max : 0;
  const shown = Math.round(earned * scale);
  return { earned: round1(earned), missing: round1(missing), max: round1(max), shown, missingShown: Math.round(missing * scale), of: SCOUT_SCALE, recommend: shown >= SCOUT_RECOMMEND, unrated };
}
