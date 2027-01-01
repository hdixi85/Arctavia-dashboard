/**
 * Ki adja ki a játékot, mikor és hol jelent meg, hol találtuk (Dani 2027-01-01) – tiszta függvények, a kliens is importálhatja.
 * A szín csak tájékoztat: nem utasít el játékot, és a pontszámot sem változtatja. Ami nem ismert, az szürke – nem találgatunk.
 */
import type { StoreCheck } from './inbox';
import type { MetaCheck } from './market/meta-page';
import { samePublisherAsDeveloper } from './release-watch-util';
import { companyLines, officialCounts, type CompanyLine, type StudioCheck } from './studio-check-util';
import { studioKey, usdText, type StudioSize } from './studio-size-util';

/** Kis kiadó: legfeljebb ennyi játék ÉS a túl nagy stúdió határa alatti becsült eladás (Dani 2027-01-01: „Igen”). */
export const PUB_GAMES_LIMIT = 10;
/** Ennyi értékelésű ingyenes játéknál a cég eladása ebből nem becsülhető (az ingyenes játék bevétele nem látszik). */
const FREE_BIG = 1000;
/** Ennél nem több értékelés minden játékánál: a becslés nélkül is biztosan kicsi. */
const FEW_REVIEWS = 50;

export type PubProfile = StudioSize & { /** a Steam kiadó-keresője ennyi játékot talált (50 = legalább 50) */ steamTotal?: number };
export type PubKind = 'sajat' | 'kicsi' | 'nagy' | 'ismeretlen';
export const PUB_COLOR: Record<PubKind, 'zold' | 'narancs' | 'piros' | 'szurke'> = { sajat: 'zold', kicsi: 'narancs', nagy: 'piros', ismeretlen: 'szurke' };
export const PUB_WORD: Record<PubKind, string> = { sajat: 'saját', kicsi: 'kicsi', nagy: 'nagy', ismeretlen: 'nem tudjuk' };
export type Limits = { usd: number; games: number };

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Hány különböző játéka van (ugyanaz a játék két boltban egynek számít); atLeast: lehet több is. */
export function gameCount(p: PubProfile): { n: number; atLeast: boolean } {
  const names = new Set(p.games.map((g) => norm(g.name) || g.id)).size, seen = p.games.filter((g) => g.store === 'steam').length;
  const rest = p.steamTotal !== undefined ? Math.max(0, p.steamTotal - seen) : 0;
  return { n: names + rest, atLeast: (p.steamTotal ?? 0) >= 50 || (p.steamTotal === undefined && p.more) };
}
/** Kicsi vagy nagy a cég? Hiányzó adatnál „ismeretlen”, nem „kicsi”. */
export function sizeClass(p: PubProfile | null, limits: Limits, official: number | null = null): Exclude<PubKind, 'sajat'> {
  if (official !== null && official >= limits.usd) return 'nagy';
  if (!p) return 'ismeretlen';
  const c = gameCount(p);
  if (c.n > limits.games || (p.status === 'ismert' && p.mid >= limits.usd)) return 'nagy';
  if (!c.n || p.games.some((g) => g.free && (g.reviews ?? 0) >= FREE_BIG)) return 'ismeretlen';
  if (p.status === 'ismert' || official !== null) return 'kicsi';
  return p.games.every((g) => g.reviews !== null && g.reviews <= FEW_REVIEWS) ? 'kicsi' : 'ismeretlen';
}

export type Companies = { publishers: string[]; developers: string[]; /** a boltban van kiadó mező, de üres */ emptyField: boolean; /** a Claude igazolt forrással: a kiadó maga a fejlesztő */ provenSelf: boolean };
/** A külső kiadó, vagy – ha a fejlesztő maga adja ki – a fejlesztő: ennek a cégnek nézünk utána. */
export function pubTarget(c: Companies): { self: boolean | null; name: string } {
  const pubs = c.publishers.map((x) => x.trim()).filter((x) => studioKey(x).length >= 2), devs = c.developers.map((x) => x.trim()).filter((x) => studioKey(x).length >= 2);
  if (!pubs.length) return { self: c.emptyField || c.provenSelf ? true : null, name: c.emptyField || c.provenSelf ? devs[0] ?? '' : '' };
  const same = (p: string) => samePublisherAsDeveloper([p], devs) || devs.some((d) => studioKey(d) === studioKey(p));
  const outer = pubs.find((p) => !same(p));
  if (c.provenSelf || !outer) return { self: true, name: devs[0] ?? pubs[0] };
  return { self: devs.length ? false : null, name: outer };   // ismeretlen fejlesztőnél nem tudjuk, hogy a kiadó külső cég-e
}

export type PubView = {
  kind: PubKind; color: (typeof PUB_COLOR)[PubKind]; word: string; name: string;
  /** mit jelent ez nekünk */ forUs: string; lines: string[]; games: string[]; company: CompanyLine[]; sources: { label: string; url: string }[]; checkedAt: string | null;
};
export function publisherView(c: Companies, p: PubProfile | null, limits: Limits, check: StudioCheck | null = null): PubView {
  const t = pubTarget(c), official = check && officialCounts(check) ? check.official_revenue_usd : null, size = sizeClass(p, limits, official);
  const kind: PubKind = t.self === true ? 'sajat' : t.self === null && size !== 'nagy' ? 'ismeretlen' : size;
  const n = p ? gameCount(p) : null, lines: string[] = [];
  if (t.self === true) lines.push(c.publishers.length && t.name ? `A fejlesztő (${t.name}) maga adja ki.` : 'A boltban nincs kiadó megadva.');
  else if (t.name) lines.push(t.self === false ? `Külső kiadó: ${t.name}.` : `A boltban megadott kiadó: ${t.name}. A fejlesztő neve nem ismert, ezért nem tudjuk, hogy külső cég-e.`);
  if (p && n) {
    lines.push(n.n ? `Játékai: ${n.atLeast ? 'legalább ' : ''}${n.n} (Steam és Meta Quest együtt).` : 'Ezen a néven nem találtunk játékot a Steamen és a Meta Questen.');
    const first = p.games.map((g) => g.releaseOn).filter((x): x is string => !!x).sort()[0];
    if (first) lines.push(`A legrégebbi megnézett játéka: ${hu(first)}`);
    if (p.status === 'ismert') lines.push(`Összes eladása: ${p.more ? 'legalább ' : ''}kb. ${usdText(p.mid)} (a mi becslésünk ${p.counted} bolti oldal alapján, nem tényadat).`);
    else if (n.n) lines.push('Összes eladása: nem ismert.');
  } else if (t.name) lines.push('A céget még nem néztük meg, magától sorra kerül.');
  if (official !== null) lines.push(`Hivatalos éves bevétele (${check!.official_year}): kb. ${usdText(official)}.`);
  const forUs = kind === 'sajat' ? (size === 'nagy' ? 'Nincs külső kiadója, de maga a fejlesztő nagy cég, lehet, hogy nincs szüksége ránk.' : 'Nincs külső kiadója, szabad lehet.')
    : kind === 'kicsi' ? 'Van kiadója, de kis cég. Előbb kérdezzük meg, mire szól a szerződésük.'
      : kind === 'nagy' ? 'Nagy kiadó áll mögötte, valószínűleg nincs szüksége ránk.' : 'Nem tudjuk biztosan, van-e kiadója, vagy mekkora. Érdemes megkérdezni.';
  const games = [...(p?.games ?? [])].sort((a, b) => (b.reviews ?? -1) - (a.reviews ?? -1)).slice(0, 5)
    .map((g) => `${g.name} (${g.store === 'steam' ? 'Steam' : 'Meta Quest'}): ${g.reviews === null ? 'értékelésszám nem ismert' : `${g.reviews.toLocaleString('hu-HU')} értékelés`}${g.free ? ', ingyenes' : g.priceUsd ? `, ${String(g.priceUsd).replace('.', ',')} USD` : ''}`);
  return { kind, color: PUB_COLOR[kind], word: PUB_WORD[kind], name: t.self === true ? t.name || 'nincs kiadó' : t.name || 'nincs adat', forUs, lines, games,
    company: check ? companyLines(check).filter((x) => x.url) : [], sources: p?.sources ?? [], checkedAt: p?.at ?? null };
}

// ---------------------------------------------------------------------------------------------
// Mikor, melyik platformra jelent meg – és hol találtuk
// ---------------------------------------------------------------------------------------------
export type Release = { platform: string; text: string; out: boolean | null; url: string | null };
const hu = (d: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${d}T00:00:00Z`));
/** „November 12, 2026” vagy ÉÉÉÉ-HH-NN → ÉÉÉÉ-HH-NN; különben null. */
export function isoDay(s: string | null | undefined): string | null {
  if (!s) return null;
  const i = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (i) return Number.isFinite(Date.parse(i[1])) ? i[1] : null;
  const t = /^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(s.trim()) ? Date.parse(`${s.trim()} UTC`) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}
const EA = /early access/i;
export function releasesOf(store: Pick<StoreCheck, 'items'> | null, meta: MetaCheck | null, questNew: { releaseOn: string; url: string } | null, today: string): Release[] {
  const by = new Map<string, Release>();
  const out = (platform: string, d: string | null, ea: boolean, url: string | null) => by.set(platform, { platform, out: true, url, text: `${ea ? 'Early Access' : 'megjelent'}${d ? `${ea ? ': ' : ' '}${hu(d)}` : ' (a napja nem ismert)'}` });
  const soon = (platform: string, when: string, url: string | null) => by.set(platform, { platform, out: false, url, text: `hamarosan${when ? ` (${when})` : ''}` });
  for (const i of store?.items ?? []) {
    const s = i.steam;
    if (s) {
      if (s.comingSoon) soon('Steam', s.releaseDate && !/coming soon|to be announced/i.test(s.releaseDate) ? `a bolt szerint: ${s.releaseDate}` : '', s.url);
      else if (s.releaseOn || s.releaseDate) out('Steam', s.releaseOn ?? null, !!s.earlyAccess || s.genres?.some((g) => EA.test(g)), s.url);
    }
    const sq = i.sq;
    if (sq) {
      const ea = sq.earlyAccess || sq.genres?.some((g) => EA.test(g)), p = sq.meta ? 'Meta Quest' : 'SideQuest', url = sq.meta ? sq.metaUrl ?? sq.url : sq.url;
      // a SideQuest dátuma hamarosan megjelenőnél sokszor elavult: a már elmúlt napot nem írjuk ki megjelenésnek
      if (sq.comingSoon) soon(p, sq.releaseDate && sq.releaseDate >= today ? `${hu(sq.releaseDate)}, a SideQuest szerint` : '', url);
      else if (sq.releaseStatus === 'RELEASED') out(p, sq.releaseDate && sq.releaseDate <= today ? sq.releaseDate : null, ea, url);
    }
  }
  const ea = /^Early/.test(by.get('Meta Quest')?.text ?? '');
  const quest = (store?.items ?? []).map((i) => i.quest).find((x) => !!x?.releaseDate);
  const qd = questNew ? { d: questNew.releaseOn, url: questNew.url } : quest ? { d: isoDay(quest.releaseDate), url: quest.metaUrl } : null;
  if (qd?.d && qd.d <= today) out('Meta Quest', qd.d, ea, qd.url);
  // a Meta saját oldala a legfrissebb: ha ott még nem kapható, nem írjuk megjelentnek
  if (meta?.ok) {
    const cur = by.get('Meta Quest');
    if (meta.status === 'megjelent' && !cur?.out) out('Meta Quest', null, false, meta.url);
    if (meta.status === 'elorendelheto' && cur?.out !== false) soon('Meta Quest', 'előrendelhető', meta.url);
    if (meta.status === 'nem_kaphato' && cur?.out) by.set('Meta Quest', { platform: 'Meta Quest', out: null, url: meta.url, text: 'most nem kapható a Metán' });
  }
  return [...by.values()].sort((a, b) => Number(b.out === true) - Number(a.out === true));
}

/** Hol akadtunk rá: nem ugyanaz, mint hogy hol kapható. */
export function foundAtText(f: { found: boolean; origin: string; sidequest: boolean; vrdb: boolean; steam: boolean; leads: string[]; links: string[] }): string {
  const at = [f.sidequest && 'SideQuest', f.vrdb && 'Meta Quest bolt (a vrdb.app listájából)', f.steam && 'Steam', ...f.leads].filter((x): x is string => !!x);
  if (!f.found) return f.origin === 'pitch' ? 'levélben kerestek minket' : f.origin === 'csv' ? 'CSV-ből vettük fel' : 'kézzel vettük fel';
  return at.length ? at.join(', ') : f.links.length ? f.links.join(', ') : 'nem ismert';
}

export type GameInfo = { publisher: PubView; releases: Release[]; foundAt: string; /** bolti értékelés boltonként */ ratings: string[] };
export function ratingsOf(store: Pick<StoreCheck, 'items'> | null, questNew: { rating: number | null; count: number } | null): string[] {
  const items = store?.items ?? [], out: string[] = [];
  const s = items.map((i) => i.steam?.reviews).find((x) => !!x && x.total > 0);
  if (s) out.push(`Steam: ${s.pct !== null ? `${Math.round(s.pct)}% pozitív, ` : ''}${s.total.toLocaleString('hu-HU')} értékelés`);
  const q = [questNew && { r: questNew.rating, n: questNew.count, l: 'Meta Quest' }, ...items.map((i) => i.quest && { r: i.quest.rating, n: i.quest.ratingCount, l: 'Meta Quest' }), ]
    .filter((x): x is { r: number; n: number; l: string } => !!x && typeof x.r === 'number' && x.r > 0 && x.r <= 5 && (x.n ?? 0) > 0).sort((a, z) => z.n - a.n)[0];
  if (q) out.push(`${q.l}: ${String(Math.round(q.r * 10) / 10).replace('.', ',')} / 5, ${q.n.toLocaleString('hu-HU')} értékelés`);
  // a SideQuest pontskáláját nem ismerjük biztosan → csak a darabszám
  const sq = items.map((i) => i.sq?.ratingCount ?? 0).sort((a, z) => z - a)[0] ?? 0;
  if (sq > 0 && !q) out.push(`SideQuest-adat: ${sq.toLocaleString('hu-HU')} értékelés`);
  return out;
}
