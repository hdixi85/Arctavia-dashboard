/**
 * A Tesztelés oldal szűrői (Dani 2026-12-28: „lehetne szűrni platformra és pontozásra”; pontszűrő: Publisher Score ÉS tesztpont).
 * Csak tiszta függvények – a böngészőben és a szerveren is használható.
 */
export type PlatTag = 'quest' | 'pcvr' | 'pc' | 'egyeb';
export type Band = 'magas' | 'kozepes' | 'alacsony' | 'nincs';
export type QaFilter = { plat: PlatTag | null; ps: Band | null; tp: Band | null };
export type GameTags = { plats: PlatTag[]; platLabel: string; ps: number | null };

export const PLAT_OPTS: [PlatTag, string][] = [['quest', 'Quest'], ['pcvr', 'PC VR'], ['pc', 'PC'], ['egyeb', 'Egyéb / nem ismert']];
export const BAND_OPTS: [Band, string][] = [['magas', '80 vagy több'], ['kozepes', '60–79'], ['alacsony', '60 alatt'], ['nincs', 'Még nincs pont']];

const PCVR = /\bpc\s*[-/]?\s*vr\b|\bsteam\s*vr\b|\bpcvr\b|\b(index|vive|rift)\b/i;
const QUEST = /\bquest\b|\boculus\b/i;
const FLAT = /\b(pc|windows|steam|mac|macos|linux|epic)\b/i;

/** Egy szövegből (pl. „Quest 3”, „PC VR”, „Steam”) a felismert platformok; üres, ha nem egyértelmű. */
function tagsOfText(s: string): PlatTag[] {
  const out: PlatTag[] = [];
  if (QUEST.test(s)) out.push('quest');
  if (PCVR.test(s)) out.push('pcvr');
  if (FLAT.test(s.replace(new RegExp(PCVR.source, 'gi'), ' '))) out.push('pc');
  return out;
}

/**
 * Mire készül a játék. Egy játék több platformhoz is tartozhat (pl. Quest + PC VR), ilyenkor mindkét szűrőnél látszik.
 * A bolti adat (Steam VR-jelölés, Quest-bolt) az adatlap szövegénél erősebb; amit nem tudunk, az „Egyéb / nem ismert”.
 */
export function gamePlatforms(g: { platforms: string[]; group: string; quest: boolean; steam: { vr: boolean; vrOnly: boolean } | null }): PlatTag[] {
  const t = new Set(g.platforms.flatMap(tagsOfText));
  if (g.quest) t.add('quest');
  if (g.steam) {
    t.delete('pc');
    if (g.steam.vr) t.add('pcvr');
    if (!g.steam.vrOnly) t.add('pc');
  } else if (g.group === 'vr' && t.has('pc') && !t.has('pcvr') && !t.has('quest')) { t.delete('pc'); t.add('pcvr'); }   // VR-játék, amelynél csak „PC” / „Steam” szerepel
  if (!t.size && g.group === 'pc') t.add('pc');
  return t.size ? PLAT_OPTS.map(([k]) => k).filter((k) => t.has(k)) : ['egyeb'];
}
export function platLabel(plats: PlatTag[], g: { platforms: string[]; group: string }): string {
  if (!plats.includes('egyeb')) return plats.map((p) => PLAT_OPTS.find(([k]) => k === p)![1]).join(' + ');
  return g.platforms.join(', ') || (g.group === 'vr' ? 'VR – eszköz nem ismert' : g.group === 'mobil' ? 'Mobil' : 'Platform nem ismert');
}

/** A tesztfeladatnál megadott eszköz az erősebb: azt mutatja, min tesztelik. Ha nincs vagy nem felismerhető, a játék platformja. */
export function taskTags(platform: string, g: GameTags): GameTags {
  const own = tagsOfText(platform);
  if (!own.length && /ps\s*vr|playstation|\bps\s?5\b|mobil|android|\bios\b/i.test(platform)) own.push('egyeb');
  return own.length ? { ...g, plats: own, platLabel: platform } : g;
}

export const bandOf = (n: number | null): Band => (n === null ? 'nincs' : n >= 80 ? 'magas' : n >= 60 ? 'kozepes' : 'alacsony');

export function parseQaFilter(sp: { plat?: string; ps?: string; tp?: string }): QaFilter {
  const band = (v?: string) => BAND_OPTS.find(([k]) => k === v)?.[0] ?? null;
  return { plat: PLAT_OPTS.find(([k]) => k === sp.plat)?.[0] ?? null, ps: band(sp.ps), tp: band(sp.tp) };
}
export const filterOn = (f: QaFilter) => !!(f.plat || f.ps || f.tp);
export const qaMatch = (f: QaFilter, t: GameTags, testScore: number | null) =>
  (!f.plat || t.plats.includes(f.plat)) && (!f.ps || bandOf(t.ps) === f.ps) && (!f.tp || bandOf(testScore) === f.tp);
