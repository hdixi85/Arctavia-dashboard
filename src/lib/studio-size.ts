import { audit } from './audit';
import { q, q1 } from './db';
import { companiesOf, PUB_SEARCH } from './games/release-watch';
import { appIdsFromSearch, type SearchJson } from './games/scout';
import type { StoreCheck } from './inbox';
import { getJsonStatus, metaIdFromUrl, vrdbStudioPage } from './market/sources';
import { storePeer } from './ps-data';
import { getPsSettings } from './publisher-score';
import { SCOUT_BIG_SQL, SCOUT_PASSED_SQL } from './scout-filter';
import { SCOUT_BASE_SQL } from './games';
import { PUB_GAMES_LIMIT, type Limits } from './publisher-info-util';
import { estimateStudio, STUDIO_LIMIT_USD, studioKey, type StudioGame, type StudioSize } from './studio-size-util';

/**
 * A talált játékok stúdiójának becsült mérete (Dani 2026-12-28). Források: a vrdb.app stúdióoldala (Meta Quest) és a Steam nyilvános fejlesztő-keresője.
 * Stúdiónként 30 naponta egyszer; csak olvas, levelet nem ír, döntést nem állít.
 */
const LIMIT_KEY = 'studio_size.limit', MAX_STEAM = 12;
export async function studioLimit(): Promise<number> {
  const n = Number((await q1<{ value: { usd?: number } }>(`SELECT value FROM app_settings WHERE key = $1`, [LIMIT_KEY]))?.value?.usd);
  return Number.isFinite(n) && n > 0 ? n : STUDIO_LIMIT_USD;
}
/** A kis és a nagy kiadó határa: a túl nagy stúdió összege és a játékok száma (Dani 2027-01-01). */
export async function pubLimits(): Promise<Limits> {
  const v = (await q1<{ value: { usd?: number; games?: number } }>(`SELECT value FROM app_settings WHERE key = $1`, [LIMIT_KEY]))?.value, usd = Number(v?.usd), games = Number(v?.games);
  return { usd: Number.isFinite(usd) && usd > 0 ? usd : STUDIO_LIMIT_USD, games: Number.isInteger(games) && games > 0 ? games : PUB_GAMES_LIMIT };
}
export async function saveStudioLimit(usd: number, userId: string, games?: number) {
  const before = await pubLimits(), after = { usd, games: games ?? before.games };
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [LIMIT_KEY, JSON.stringify(after), userId]);
  await audit({ userId, action: 'studio_size_limit', entityType: 'settings', entityId: null, details: { before, after } });
}
export async function isBigStudio(gameId: string): Promise<boolean> {
  return !!(await q1<{ big: boolean }>(`SELECT ${SCOUT_BIG_SQL} AS big FROM games g WHERE g.id = $1`, [gameId]))?.big;
}

const refused = (s: number) => s === 401 || s === 403 || s === 429;
export const DEV_SEARCH = (name: string) => `https://store.steampowered.com/search/results/?json=1&developer=${encodeURIComponent(name)}&category1=998&count=50&cc=us&l=english`;

/** A Steam fejlesztő-keresője kis- és nagybetűre is érzékeny, és ugyanannak a cégnek több írásmódja is lehet: a szokásos írásmódok találatait összevonjuk. */
export const nameSpellings = (name: string, storeTitle?: string | null) => {
  const legal = /[\s,]+(llc|ltd|limited|inc|corp|gmbh|kft)\.?$/i, base = [name, storeTitle ?? ''].map((x) => x.trim()).filter(Boolean);
  const all = base.flatMap((x) => [x, x.replace(legal, '')]);
  const title = (x: string) => x.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return [...new Set([...all, ...all.map((x) => x.toUpperCase()), ...all.map(title)])].filter(Boolean).slice(0, 6);
};

/** null = a források most nem válaszoltak (később újra). */
export async function lookupStudio(name: string, metaId: string | null, role: 'developer' | 'publisher' = 'developer'): Promise<{ size: (StudioSize & { steamTotal: number }) | null; blocked: boolean }> {
  const games: StudioGame[] = [], sources: StudioSize['sources'] = [];
  const v = await vrdbStudioPage(name, metaId);
  if (refused(v.status)) return { size: null, blocked: true };
  if (v.page) { games.push(...v.page.games); sources.push({ label: 'vrdb.app (Meta Quest)', url: v.page.url }); }
  const items: { id: number; name: string }[] = [], urls: string[] = [];
  for (const n of nameSpellings(name, v.page?.title)) {
    const url = (role === 'publisher' ? PUB_SEARCH : DEV_SEARCH)(n), s = await getJsonStatus<SearchJson>(url);
    if (refused(s.status)) return { size: null, blocked: true };
    // ha bármelyik forrás kiesett, nem mentünk fél eredményt: abból egy nagy stúdió kicsinek látszana
    if (!s.json || (!v.page && v.status !== 200)) return { size: null, blocked: false };
    const fresh = appIdsFromSearch(s.json).filter((x) => !items.some((y) => y.id === x.id));
    if (fresh.length) { items.push(...fresh); urls.push(url); }
  }
  for (const it of items.slice(0, MAX_STEAM)) {
    const p = await storePeer('steam', String(it.id), it.name);
    if (p) games.push({ store: 'steam', id: p.id, name: p.name, reviews: p.reviews, priceUsd: p.listUsd, free: p.free, releaseOn: p.releaseOn });
  }
  sources.push(...urls.map((url) => ({ label: 'Steam', url })));
  const set = await getPsSettings();
  const est = estimateStudio(games, { steam: { min: set.sprSteamMin, max: set.sprSteamMax }, quest: { min: set.sprQuestMin, max: set.sprQuestMax } });
  return { blocked: false, size: { key: studioKey(name), name, games, ...est, more: items.length > MAX_STEAM, steamTotal: items.length, sources, at: new Date().toISOString() } };
}

/** Worker: körönként legfeljebb `limit` stúdió. Elöl az „Érdekel”, utána a szűrőn átment, végül a többi – hogy a levél előtt meglegyen a méret. */
export async function checkStudioSizes(limit = 2): Promise<{ checked: number; reused: number; failed: number; blocked: boolean }> {
  const out = { checked: 0, reused: 0, failed: 0, blocked: false };
  const rows = await q<{ id: string; publisher: string; developer: string; store_check: StoreCheck | null; links: string[] }>(`SELECT g.id, g.publisher, g.developer, g.store_check,
      coalesce((SELECT array_agg(l.url) FROM game_links l WHERE l.game_id = g.id AND l.kind = 'quest'), '{}') AS links
    FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${SCOUT_BASE_SQL} AND g.scout_decision IS DISTINCT FROM 'nem_erdekel'
      AND (g.studio_size_at IS NULL OR g.studio_size_at < now() - CASE WHEN g.studio_size IS NULL THEN interval '1 day' WHEN g.studio_size->>'key' = '' THEN interval '7 days' ELSE interval '30 days' END)
    ORDER BY (g.scout_decision = 'erdekel') DESC NULLS LAST, g.studio_size_at NULLS FIRST, ${SCOUT_PASSED_SQL} DESC, g.created_at DESC LIMIT 40`);
  for (const g of rows) {
    if (out.checked + out.failed >= limit) break;
    const { publishers, developers } = companiesOf(g);
    const name = [...developers, ...(developers.length ? [] : publishers)].map((x) => x.trim()).find((x) => studioKey(x).length >= 2) ?? '';
    const key = studioKey(name);
    const save = (size: StudioSize | null) => q(`UPDATE games SET studio_size = coalesce($2::jsonb, studio_size), studio_size_at = now() WHERE id = $1`, [g.id, size ? JSON.stringify(size) : null]);
    if (!key) { await save({ key: '', name: '', games: [], ...estimateStudio([], { steam: { min: 0, max: 0 }, quest: { min: 0, max: 0 } }), more: false, sources: [], at: new Date().toISOString() }); continue; }
    const same = await q1<{ studio_size: StudioSize }>(`SELECT studio_size FROM games WHERE studio_size->>'key' = $1 AND (studio_size->>'at')::timestamptz > now() - interval '30 days' AND id <> $2 LIMIT 1`, [key, g.id]);
    if (same) { await save(same.studio_size); out.reused++; continue; }
    const r = await lookupStudio(name, g.links.map((u) => metaIdFromUrl(u)).find(Boolean) ?? null);
    if (r.blocked) { out.blocked = true; break; }
    await save(r.size);
    if (r.size) out.checked++; else out.failed++;
  }
  return out;
}
