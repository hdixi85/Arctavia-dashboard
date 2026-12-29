/** Játékadatbázis – tiszta segédfüggvények (nincs I/O): normalizálás, link-besorolás, állapotok, ötrészes pontszám. */
import { metaIdFromUrl, normTitle, steamAppIdFromUrl } from '../market/sources';
import type { EvaluationAI } from '../ai/types';

export const STAGES = ['felderitve', 'uj_megkereses', 'infora_varunk', 'demora_varunk', 'belso_tesztre_var', 'mark_visszajelzesre_var', 'ertekeles_alatt',
  'finanszirozasi_targyalas', 'szerzodeses_targyalas', 'aktiv_egyuttmukodes', 'elutasitott', 'felfuggesztett', 'lezart'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  felderitve: 'Felderítve (még nem kerestük)', uj_megkereses: 'Új megkeresés', infora_varunk: 'Információkra várunk', demora_varunk: 'Demóra várunk',
  belso_tesztre_var: 'Belső tesztelésre vár', mark_visszajelzesre_var: 'Márk visszajelzésére vár', ertekeles_alatt: 'Üzleti értékelés alatt',
  finanszirozasi_targyalas: 'Finanszírozási tárgyalás', szerzodeses_targyalas: 'Szerződéses tárgyalás', aktiv_egyuttmukodes: 'Aktív együttműködés',
  elutasitott: 'Elutasított', felfuggesztett: 'Felfüggesztett', lezart: 'Lezárt',
};
/** Lezárt állapotok: régi levelezés megtalálása miatt NEM nyílnak újra. */
export const CLOSED: ReadonlySet<Stage> = new Set(['elutasitott', 'felfuggesztett', 'lezart']);
export const BALL_LABEL = { nalunk: 'Nálunk a labda', naluk: 'A másik félnél', kulso: 'Külső félre várunk', '': '—' } as const;

/** Játéknév összehasonlításhoz (kisbetű, ékezet és írásjel nélkül, „VR”/„demo” megtartva – a VR-verzió más játék). */
export function normName(s: string): string { return normTitle(s); }

/** URL normalizálása összevonáshoz: https, www és követőparaméterek nélkül, perjel nélkül a végén. */
export function normUrl(u: string): string {
  try {
    const x = new URL(u.trim());
    x.protocol = 'https:'; x.hostname = x.hostname.replace(/^www\./, '').toLowerCase(); x.hash = '';
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|ref|fbclid|gclid|si|feature|curator_clanid|snr)/i.test(k)) x.searchParams.delete(k);
    return x.toString().replace(/\/+$/, '').replace(/\/(\?|$)/, '$1');
  } catch { return u.trim().toLowerCase(); }
}

/** Link besorolása és a store-azonosító kinyerése (Steam appid, Quest-azonosító). */
export function classifyLink(url: string, label = ''): { kind: 'steam' | 'quest' | 'store' | 'demo' | 'trailer' | 'deck' | 'web' | 'egyeb'; externalId: string | null } {
  const steam = steamAppIdFromUrl(url);
  if (steam) return { kind: 'steam', externalId: String(steam) };
  const quest = metaIdFromUrl(url);
  if (quest) return { kind: 'quest', externalId: quest };
  // SideQuest-adatlap: azonosító szerint (a link végén lévő név nélkül), hogy a kézi link és a felderítés ugyanarra a játékra mutasson
  const sq = /sidequestvr\.com\/app\/(\d{1,12})(?:[/?#]|$)/i.exec(url);
  if (sq) return { kind: 'store', externalId: `sidequest:${sq[1]}` };
  if (/(sidequestvr\.com\/app\/|play\.google\.com\/store|apps\.apple\.com|store\.epicgames\.com|store\.playstation\.com|xbox\.com\/[a-z-]+\/games\/store|nintendo\.com\/[a-z-]+\/store)/i.test(url)) return { kind: 'store', externalId: normUrl(url) };
  if (/(itch\.io|\.apk|\.zip|testflight|\/build|playtest|drive\.google\.com\/.*(build|demo))/i.test(url) || /^(Build|itch\.io)$/.test(label)) return { kind: 'demo', externalId: null };
  if (/(youtube\.com|youtu\.be|vimeo\.com)/i.test(url)) return { kind: 'trailer', externalId: null };
  if (/(pitch|deck|presentation|\.pdf)/i.test(url) || label === 'Deck') return { kind: 'deck', externalId: null };
  return { kind: 'web', externalId: null };
}

/** Platformcsoport a szűréshez: VR/Quest, mobil, PC, egyéb. */
export function platformGroup(platforms: string[], vr = false): 'pc' | 'vr' | 'mobil' | 'egyeb' {
  const p = platforms.join(' ').toLowerCase();
  if (vr || /\b(vr|quest|oculus|pico|psvr|steamvr|index)\b/.test(p)) return 'vr';
  if (/\b(mobil|mobile|ios|android|iphone|ipad)\b/.test(p)) return 'mobil';
  if (/\b(pc|windows|steam|mac|linux|epic)\b/.test(p)) return 'pc';
  return 'egyeb';
}

/**
 * Ötrészes pontszám (0–100): kereslet 25, build és játékosadat 20, megkülönböztethetőség 15, Arctavia-fit 15, üzleti feltételek 25.
 * A 11 szempontos értékelésből számolja (dokumentált hozzárendelés), determinisztikusan – az AI nem ad pontszámot.
 * Hiányzó adat nem nulla: kimarad, és a lefedettség csökken; 50% alatti lefedettségnél a verdikt „kérj adatot”.
 */
export const PARTS = [
  { key: 'kereslet', label: 'Kereslet', weight: 25, from: ['piac'] },
  { key: 'build', label: 'Build és játékosadat', weight: 20, from: ['keszultseg', 'jatekosadatok'] },
  { key: 'egyediseg', label: 'Megkülönböztethetőség', weight: 15, from: ['jatekelmeny'] },
  { key: 'fit', label: 'Arctavia-fit', weight: 15, from: ['illeszkedes'] },
  { key: 'uzleti', label: 'Üzleti feltételek', weight: 25, from: ['bevetel', 'kockazat', 'finanszirozas'] },
] as const;
const BASIS_W = { teny: 1, allitas: 0.6, becsles: 0.3, nincs_adat: 0 } as const;
const BASIS_LABEL = { teny: 'TÉNY', allitas: 'ÁLLÍTÁS', becsles: 'BECSLÉS', nincs_adat: 'nincs adat' } as const;

export type ScorePart = { key: string; label: string; weight: number; score: number | null; basis: string; reason: string };
export type GameScore = { score: number | null; coverage: number; confidence: 'magas' | 'kozepes' | 'alacsony'; verdict: 'teszteld' | 'kerj_adatot' | 'parkold'; parts: ScorePart[] };

export function fiveParts(criteria: EvaluationAI['criteria'] | null, store: { reviews: number | null; pct: number | null } | null): GameScore {
  const parts: ScorePart[] = PARTS.map((p) => {
    const cs = (criteria ?? []).filter((c) => (p.from as readonly string[]).includes(c.key) && Number.isFinite(c.score) && c.basis !== 'nincs_adat');
    if (!cs.length && p.key === 'build' && store?.reviews && store.pct !== null) {
      // csak bolti adat van (pl. felderített játék): az értékelések száma és aránya – kevés értékelés = gyenge bizonyíték
      const s = Math.round(Math.min(10, (store.pct / 10) * Math.min(1, store.reviews / 500)) * 10);
      return { key: p.key, label: p.label, weight: p.weight, score: s, basis: 'TÉNY', reason: `Steam: ${store.pct}% pozitív, ${store.reviews} értékelés (az értékelés nem eladás).` };
    }
    if (!cs.length) return { key: p.key, label: p.label, weight: p.weight, score: null, basis: 'nincs adat', reason: 'Nincs adat – nem számít bele (nem nulla).' };
    const avg = cs.reduce((a, c) => a + (c.score ?? 0), 0) / cs.length;
    const w = cs.reduce((a, c) => a + BASIS_W[c.basis], 0) / cs.length;
    const basis = w >= 0.8 ? 'TÉNY' : w >= 0.5 ? 'ÁLLÍTÁS' : 'BECSLÉS';
    return { key: p.key, label: p.label, weight: p.weight, score: Math.round(avg * 10), basis, reason: cs.map((c) => `${c.note} [${BASIS_LABEL[c.basis]}]`).join(' ') };
  });
  const have = parts.filter((p) => p.score !== null);
  const coverage = have.reduce((a, p) => a + p.weight, 0);
  const score = have.length ? Math.round(have.reduce((a, p) => a + p.score! * p.weight, 0) / coverage) : null;
  const conf = have.length ? have.reduce((a, p) => a + (p.basis === 'TÉNY' ? 1 : p.basis === 'ÁLLÍTÁS' ? 0.6 : 0.3) * p.weight, 0) / coverage : 0;
  const confidence = coverage < 50 || conf < 0.45 ? 'alacsony' : conf >= 0.7 && coverage >= 75 ? 'magas' : 'kozepes';
  const verdict = score === null || coverage < 50 ? 'kerj_adatot' : score >= 65 && confidence !== 'alacsony' ? 'teszteld' : score < 45 ? 'parkold' : 'kerj_adatot';
  return { score, coverage, confidence, verdict, parts };
}
export const VERDICT_LABEL = { teszteld: 'Teszteld', kerj_adatot: 'Kérj adatot', parkold: 'Parkold' } as const;

export const FIELD_LABEL: Record<string, string> = {
  finanszirozasi_igeny: 'Finanszírozási igény', uzleti_ajanlat: 'Üzleti ajánlat', megjelenes: 'Megjelenés', fejlesztesi_allapot: 'Fejlesztési állapot',
  csapatmeret: 'Csapatméret', wishlist: 'Wishlist', eladas: 'Eladás', ar: 'Ár', jatekosadat: 'Játékosadat', motor: 'Motor',
  letoltes: 'Letöltések', aktiv_jatekosok: 'Aktív játékosok', ertekeles: 'Értékelés (szerintük)', uzleti_modell: 'Üzleti modell', hasonlo_jatekok: 'Hasonló játékok (szerintük)', miben_mas: 'Miben más',
  tartalom: 'Tartalom', kozosseg: 'Közösség', marketing: 'Marketing', tervek: 'Tervek', studio: 'Stúdió', platformok: 'Platformok', mit_kernek: 'Mit kérnek tőlünk', egyeb: 'Egyéb',
};
