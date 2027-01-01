/**
 * Egy stúdió becsült mérete – tiszta függvények (a kliens is importálhatja). Dani 2026-12-28: a túl nagy stúdió „úgysem áll szóba velünk”.
 * Más cég bevétele nem nyilvános, ezért ez BECSLÉS: értékelésszám × eladás / értékelés (Dani szorzói) × ár, a stúdió minden fizetős játékára összeadva.
 * A hiányzó adat nem nulla: ilyenkor a méret „nem ismert”, és a játék nem kerül külön listába.
 */
import type { Range, Store } from './ps-data';
import { CHECK_FROM_USD, companyLines, officialCounts, type CompanyLine, type StudioCheck } from './studio-check-util';

export const STUDIO_LIMIT_USD = 1_000_000;
export type StudioGame = { store: Store; id: string; name: string; reviews: number | null; priceUsd: number | null; free: boolean; /** ÉÉÉÉ-HH-NN, ha ismert */ releaseOn?: string | null };
export type StudioSize = {
  key: string; name: string; status: 'ismert' | 'ismeretlen';
  games: StudioGame[]; counted: number; min: number; mid: number; max: number;
  /** a Steamen több játéka van, mint amennyit megnéztünk → a becslés alsó határ */ more: boolean;
  sources: { label: string; url: string }[]; at: string;
};

const LEGAL = /\b(llc|ltd|limited|inc|incorporated|corp|corporation|co|gmbh|kft|zrt|s r o|srl|sas|s a|sa|oy|ab|as|bv|b v|pty|plc|ug|sp z o o)\b/g;
/** Stúdiónév összevetéshez: csak a cégforma marad ki – a „Games” / „Studio” számít, különben két külön céget egynek vennénk. */
export const studioKey = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();

const num = (s: string) => { const m = /^([\d.,]+)\s*([KM])?$/i.exec(s.trim()); if (!m) return null; const n = Number(m[2] ? m[1].replace(',', '.') : m[1].replace(/,/g, '')); return Number.isFinite(n) ? Math.round(n * (/k/i.test(m[2] ?? '') ? 1000 : /m/i.test(m[2] ?? '') ? 1_000_000 : 1)) : null; };
const ENT: Record<string, string> = { amp: '&', quot: '"', '#39': "'", '#x27': "'", lt: '<', gt: '>', nbsp: ' ' };
const text = (h: string) => h.replace(/<[^>]+>/g, '|').replace(/&(amp|quot|#39|#x27|lt|gt|nbsp);/g, (_, e: string) => ENT[e]).replace(/\s+/g, ' ');

/** A vrdb.app stúdióoldala (Meta Quest-játékok értékelésszámmal és mostani árral). */
export function parseVrdbStudio(html: string): { title: string; games: StudioGame[] } {
  const h = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<!--[\s\S]*?-->/g, '');
  const title = text(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(h)?.[1] ?? '').replace(/\|/g, '').trim();
  const out = new Map<string, StudioGame>();
  for (const [row] of h.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
    const id = /href="(?:https:\/\/vrdb\.app)?\/game\/[a-z0-9-]+\/(\d{6,})"/i.exec(row)?.[1];
    if (!id || out.has(id)) continue;   // ugyanaz a sor mobilra és gépre is benne van
    const cells = text(row).split('|').map((x) => x.trim()).filter(Boolean);
    const r = /\(([\d.,]+\s*[KM]?)\s+ratings?\)/i.exec(row);
    // az ár az értékelés utáni első összeg (akciónál a mostani; az áthúzott alapár utána jön)
    const price = /\$(\d[\d,]*(?:\.\d{2})?)/.exec(text(r ? row.slice(r.index + r[0].length) : row))?.[1];
    out.set(id, { store: 'quest', id, name: cells.find((c) => !/^\d+\.$/.test(c)) ?? '', reviews: r ? num(r[1]) : null, priceUsd: price ? Number(price.replace(/,/g, '')) : null, free: !price && cells.some((c) => /^free$/i.test(c)) });
  }
  return { title, games: [...out.values()] };
}

export function estimateStudio(games: StudioGame[], ratio: Record<Store, Range>) {
  let min = 0, max = 0, counted = 0;
  for (const g of games) {
    if (g.free || !g.reviews || !g.priceUsd) continue;
    min += g.reviews * ratio[g.store].min * g.priceUsd; max += g.reviews * ratio[g.store].max * g.priceUsd; counted++;
  }
  return { min: Math.round(min), max: Math.round(max), mid: Math.round((min + max) / 2), counted, status: counted ? 'ismert' as const : 'ismeretlen' as const };
}

/** Nagyságrend, nem pontos szám: két értékes jegyre kerekítve. */
export function usdText(n: number): string {
  if (n <= 0) return '0 USD';
  const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1), r = Math.round(n / p) * p;
  if (r >= 1_000_000) return `${String(Math.round(r / 100_000) / 10).replace('.', ',')} millió USD`;
  return r >= 1000 ? `${Math.round(r / 100) / 10 >= 10 ? Math.round(r / 1000) : String(Math.round(r / 100) / 10).replace('.', ',')} ezer USD` : `${r} USD`;
}

export type StudioView = { big: boolean; text: string; details: string[]; sources: { label: string; url: string }[]; /** ellenőrzött cégadatok; null: még nincs */ company: CompanyLine[] | null; companyWaiting: boolean };
/** interested: „Érdekel” jelölésű játék – a cégadatoknak a Claude ilyenkor becslés nélkül is utánanéz. open: még nyitott a kérdés (nem „Nem érdekel”, és nem ment ki a levél). A friss hivatalos bevétel dönt a becslés helyett. */
export function studioView(s: StudioSize | null | undefined, limitUsd: number, check: StudioCheck | null = null, interested = false, open = true): StudioView {
  const base = estimateView(s, limitUsd);
  const company = check ? companyLines(check) : null;
  const companyWaiting = open && !check && !!s?.key && (interested || (s.status === 'ismert' && s.mid >= CHECK_FROM_USD));
  if (!check || !officialCounts(check)) return { ...base, company, companyWaiting };
  const usd = check.official_revenue_usd!, big = usd >= limitUsd, known = s?.status === 'ismert';
  return { ...base, big, company, companyWaiting,
    text: `${big ? 'túl nagy lehet nekünk – ' : ''}hivatalos éves bevétel (${check.official_year}): kb. ${usdText(usd)}${known ? `. A mi becslésünk az összes eladásra: kb. ${usdText(s!.mid)}` : ''}${known && Math.max(usd, s!.mid) >= 10 * Math.min(usd, s!.mid) ? ' – a kettő nagyon eltér, nézd meg a forrást' : ''}` };
}
function estimateView(s: StudioSize | null | undefined, limitUsd: number): Omit<StudioView, 'company' | 'companyWaiting'> {
  if (!s) return { big: false, text: 'még nem néztük meg', details: [], sources: [] };
  if (s.status !== 'ismert') return { big: false, details: [], sources: s.sources, text: !s.name ? 'nem ismert – a stúdió nevét még nem tudjuk' : s.games.length ? 'nem ismert – nincs fizetős játéka értékelésszámmal' : 'nem ismert – nem találtuk meg a játékait' };
  const big = s.mid >= limitUsd;
  return {
    big, sources: s.sources,
    text: `${big ? 'túl nagy lehet nekünk – ' : ''}${s.more ? 'legalább ' : ''}kb. ${usdText(s.mid)} összes eladás (becslés, ${s.counted} fizetős játékból)`,
    details: [...s.games].filter((g) => !g.free && g.reviews && g.priceUsd).sort((a, b) => b.reviews! * b.priceUsd! - a.reviews! * a.priceUsd!)
      .map((g) => `${g.name} – ${g.store === 'steam' ? 'Steam' : 'Meta Quest'}: ${g.reviews!.toLocaleString('hu-HU')} értékelés, ${g.priceUsd} USD`),
  };
}
