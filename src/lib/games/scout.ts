import { audit } from '../audit';
import { q, q1 } from '../db';
import { getJson, metaIdFromUrl, questData, steamAppIdFromUrl, steamData, type SteamData } from '../market/sources';
import { addEvent, addFact, addLink, createGame, findGameByLink, recordMetrics, scoreGame } from './index';
import { normName, normUrl } from './util';

/**
 * Game Scout: nem csak a beérkező pitchekből – Steam „új” és „hamarosan” listák (a Steam bolt nyilvános végpontja),
 * kézi store-link és CSV-import. Store-azonosító / normalizált URL szerint nem duplikál (a meglévő pitch sem).
 * Minden adatnál a forrás és az ellenőrzés ideje megmarad. A Quest-hez nincs nyilvános lista-forrás: csak kézi link.
 */
type Featured = { coming_soon?: { items?: { id: number; name: string }[] }; new_releases?: { items?: { id: number; name: string }[] } };

async function gameFromSteam(sd: SteamData, origin: 'scout' | 'kezi' | 'csv' | 'versenytars', extra: { developer?: string; platforms?: string[]; genre?: string } = {}): Promise<string> {
  const id = await createGame({
    name: sd.name, origin, developer: extra.developer || sd.developers?.[0] || '', platforms: extra.platforms?.length ? extra.platforms : sd.vr ? ['PC VR'] : ['PC'], vr: sd.vr,
    genre: extra.genre || sd.genres.slice(0, 3).join(', '), releaseState: sd.comingSoon ? 'hamarosan' : sd.releaseDate ? 'megjelent' : '',
  });
  await storeSteamFacts(id, sd);
  return id;
}
/** Bolti adatok (TÉNY) a Steamről, forrással és lekérési idővel; értékelés-pillanatkép az időbeli változáshoz. */
export async function storeSteamFacts(gameId: string, sd: SteamData) {
  await addLink(gameId, sd.url, { sourceType: 'store', sourceRef: sd.url, sourceAt: sd.fetchedAt });
  await q(`UPDATE game_links SET checked_at = $2 WHERE game_id = $1 AND kind = 'steam'`, [gameId, sd.fetchedAt]);
  if (sd.price) await addFact(gameId, { field: 'ar', value: sd.price, kind: 'teny', sourceType: 'store', sourceRef: sd.url, sourceAt: sd.fetchedAt });
  if (sd.releaseDate) await addFact(gameId, { field: 'megjelenes', value: sd.comingSoon ? `hamarosan (${sd.releaseDate})` : sd.releaseDate, kind: 'teny', sourceType: 'store', sourceRef: sd.url, sourceAt: sd.fetchedAt });
  if (sd.releaseOn) await q(`UPDATE games SET release_on = $2 WHERE id = $1 AND release_on IS DISTINCT FROM $2`, [gameId, sd.releaseOn]);
  const pd = sd.priceDetail ?? null;
  if (sd.reviews) await recordMetrics(gameId, 'steam', { reviews_total: sd.reviews.total, positive_pct: sd.reviews.pct, positive: sd.reviews.positive, negative: sd.reviews.negative,
    list_price: pd?.list ?? null, final_price: pd?.final ?? null, discount_pct: pd?.discountPct ?? null }, sd.fetchedAt,
  { filter: sd.reviews.scope, sourceUrl: `https://store.steampowered.com/appreviews/${sd.appId}?json=1&num_per_page=0&language=all&purchase_type=all`, currency: pd?.currency ?? null });
}

/** Steam „új” és „hamarosan” listák – futásonként legfeljebb `limit` új játék (a Steam terhelését kímélve). */
export async function scoutSteamLists(limit = 15): Promise<{ added: number; seen: number }> {
  const j = await getJson<Featured>('https://store.steampowered.com/api/featuredcategories?cc=us&l=english');
  if (!j) { await q(`UPDATE scout_sources SET last_run_at = now(), last_result = 'A Steam lista most nem érhető el.' WHERE key = 'steam_lists'`); return { added: 0, seen: 0 }; }
  const items = [...(j.coming_soon?.items ?? []), ...(j.new_releases?.items ?? [])];
  const seenIds = new Set<number>();
  let added = 0, seen = 0;
  for (const it of items) {
    if (!it.id || seenIds.has(it.id)) continue;
    seenIds.add(it.id); seen++;
    const url = `https://store.steampowered.com/app/${it.id}/`;
    const existing = await findGameByLink(url);
    if (existing) { await q(`UPDATE game_links SET checked_at = now() WHERE kind = 'steam' AND external_id = $1`, [String(it.id)]); continue; }
    if (added >= limit) continue;
    const sd = (await steamData(it.id, null)).data;
    if (!sd) continue;
    const gid = await gameFromSteam(sd, 'scout');
    await addEvent(gid, { at: new Date(), kind: 'felderites', text: `Felderítve: Steam ${it.id} (${j.coming_soon?.items?.some((x) => x.id === it.id) ? 'hamarosan megjelenő' : 'új megjelenés'} lista)`, sourceType: 'scout', sourceRef: url, dedupe: 'felderites' });
    await scoreGame(gid);
    added++;
  }
  await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1 WHERE key = 'steam_lists'`, [`${seen} játék a listákon, ${added} új adatlap.`]);
  return { added, seen };
}

// ---------------------------------------------------------------------------------------------
// Steam VR-felderítés (Dani 2026-12-17: csak VR, minden VR-játék, a legújabbakkal kezdve)
// ---------------------------------------------------------------------------------------------
/** A Steam bolt nyilvános keresője (vrsupport=402: „VR Supported”, ebben a „VR Only” is benne van; ellenőrizve 2026-12-17). */
type SearchJson = { items?: { name?: string; logo?: string }[] };
const VR_SEARCH = (extra: string, start: number) =>
  `https://store.steampowered.com/search/results/?json=1&vrsupport=402&category1=998&count=50&start=${Math.max(0, Math.floor(start))}${extra}&cc=us&l=english`;
/** A találatok Steam-azonosítója a kép URL-jéből (…/apps/<appid>/…) – a keresés JSON-ja azonosítót külön nem ad. */
export function appIdsFromSearch(j: SearchJson | null): { id: number; name: string }[] {
  const out: { id: number; name: string }[] = [];
  for (const it of j?.items ?? []) {
    const m = /\/apps\/(\d{1,10})\//.exec(it.logo ?? '');
    if (m && !out.some((x) => x.id === Number(m[1]))) out.push({ id: Number(m[1]), name: (it.name ?? '').slice(0, 200) });
  }
  return out;
}
/** A felderített játék bolti adata a pontozáshoz (ugyanolyan alakú, mint a levelezés store-ellenőrzése). */
export const scoutStoreCheck = (sd: SteamData) => ({ key: `steam:${sd.appId}`, at: sd.fetchedAt, verdict: 'bizonytalan' as const, reason: '', similar: [],
  items: [{ store: 'steam', url: sd.url, steam: sd }] });
async function saveScoutSteam(gameId: string, sd: SteamData) {
  const t = sd.trailer ? { store: 'steam', hls: sd.trailer.hls, mp4: sd.trailer.mp4, webm: sd.trailer.webm, poster: sd.trailer.poster, page: sd.url } : null;
  await q(`UPDATE games SET store_check = $2, scout_vr = $3, trailer = coalesce($4, trailer), trailer_at = CASE WHEN $4::jsonb IS NULL THEN trailer_at ELSE now() END WHERE id = $1`,
    [gameId, JSON.stringify(scoutStoreCheck(sd)), sd.vrOnly ? 'vr_only' : 'vr_supported', t ? JSON.stringify(t) : null]);
}

/**
 * Futásonként legfeljebb `limit` új VR-játék: a hamarosan megjelenők és a legújabbak első oldala, utána a régebbiek lapozva (a hely a scout_sources.cursor-ban).
 * Már ismert játékot (pitchből, kézzel vagy korábbról) nem vesz fel újra. A régebbi, bolti adat nélküli felderített VR-játékoknak pótolja a bolti adatot.
 */
export async function scoutSteamVr(limit = 30): Promise<{ added: number; seen: number; cursor: number; backfilled: number }> {
  const src = await q1<{ cursor: number }>(`SELECT cursor FROM scout_sources WHERE key = 'steam_vr'`);
  let cursor = src?.cursor ?? 0, added = 0, seen = 0, backfilled = 0;
  const done = new Set<number>();
  const handle = async (it: { id: number; name: string }, origin: string): Promise<'ismert' | 'uj' | 'kihagyva' | 'limit'> => {
    if (done.has(it.id)) return 'ismert';
    done.add(it.id); seen++;
    const url = `https://store.steampowered.com/app/${it.id}/`;
    if (await findGameByLink(url)) { await q(`UPDATE game_links SET checked_at = now() WHERE kind = 'steam' AND external_id = $1`, [String(it.id)]); return 'ismert'; }
    if (added >= limit) return 'limit';
    const sd = (await steamData(it.id, null)).data;
    if (!sd || !sd.vr) return 'kihagyva';
    const gid = await gameFromSteam(sd, 'scout');
    await saveScoutSteam(gid, sd);
    await addEvent(gid, { at: new Date(), kind: 'felderites', text: `Felderítve: Steam ${it.id} (${origin})`, sourceType: 'scout', sourceRef: url, dedupe: 'felderites' });
    await scoreGame(gid);
    added++;
    return 'uj';
  };
  const soon = await getJson<SearchJson>(VR_SEARCH('&filter=comingsoon', 0));
  const fresh = await getJson<SearchJson>(VR_SEARCH('&sort_by=Released_DESC', 0));
  if (!soon && !fresh) {
    await q(`UPDATE scout_sources SET last_run_at = now(), last_result = 'A Steam VR-lista most nem érhető el.' WHERE key = 'steam_vr'`);
    return { added: 0, seen: 0, cursor, backfilled: 0 };
  }
  for (const it of appIdsFromSearch(soon)) await handle(it, 'hamarosan megjelenő VR-játék');
  for (const it of appIdsFromSearch(fresh)) await handle(it, 'új VR-megjelenés');
  // régebbiek: legfeljebb 3 oldal futásonként; csak akkor lép tovább, ha az oldal minden játéka már ismert
  for (let p = 0; p < 3 && added < limit; p++) {
    const page = await getJson<SearchJson>(VR_SEARCH('&sort_by=Released_DESC', cursor));
    if (!page) break;
    const items = appIdsFromSearch(page);
    if (!items.length) { cursor = 0; break; }           // a lista végére értünk – legközelebb elölről (az új megjelenéseket a fenti oldal hozza)
    const res: string[] = [];
    for (const it of items) res.push(await handle(it, 'Steam VR-katalógus'));
    if (res.includes('limit')) break;
    cursor += 50;
  }
  // bolti adat pótlása a régebben (a régi Steam-listáról) felderített VR-játékoknál
  const old = await q<{ id: string; ext: string }>(
    `SELECT g.id, l.external_id AS ext FROM games g JOIN game_links l ON l.game_id = g.id AND l.kind = 'steam' AND l.external_id ~ '^[0-9]+$'
      WHERE g.origin = 'scout' AND g.platform_group = 'vr' AND g.store_check IS NULL AND g.merged_into IS NULL AND g.deleted_at IS NULL LIMIT 5`);
  for (const o of old) {
    const sd = (await steamData(Number(o.ext), null)).data;
    if (sd) { await saveScoutSteam(o.id, sd); await storeSteamFacts(o.id, sd); backfilled++; }
  }
  await q(`UPDATE scout_sources SET last_run_at = now(), cursor = $2, last_result = $1 WHERE key = 'steam_vr'`,
    [`${seen} VR-játékot néztem meg, ${added} új adatlap${backfilled ? `, ${backfilled} régebbi bolti adata pótolva` : ''}.`, cursor]);
  return { added, seen, cursor, backfilled };
}

/** Kézi felvitel store-linkkel. Ha már van ilyen játék (pl. pitchből), azt adja vissza – nem duplikál. */
export async function addGameByLink(url: string, name: string, userId: string | null, origin: 'kezi' | 'csv' | 'versenytars' = 'kezi', extra: { developer?: string; platforms?: string[]; genre?: string } = {}): Promise<{ id: string; existed: boolean; note?: string }> {
  const existing = await findGameByLink(url);
  if (existing) return { id: existing, existed: true };
  const appId = steamAppIdFromUrl(url);
  if (appId) {
    const sd = (await steamData(appId, null)).data;
    if (sd) { const id = await gameFromSteam(sd, origin, extra); await audit({ userId, action: 'game_added', entityType: 'game', entityId: id, details: { url, origin } }); return { id, existed: false }; }
  }
  if (!name.trim()) throw new Error('Ehhez a linkhez add meg a játék nevét is (nem Steam-link, vagy a Steam nem adott adatot).');
  // azonos nevű játék már van → nem hozunk létre újat, csak a linket tesszük hozzá
  const same = await q1<{ id: string }>(`SELECT id FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL LIMIT 1`, [normName(name)]);
  // Meta Quest / SideQuest link kézzel (Dani 2026-12-17: amit böngészés közben találtok): VR-játék, az „Új vizsgált játékok” közé kerül. A SideQuest oldalát az app NEM kéri le
  // (a SideQuest feltételei tiltják a gépi lekérést) – csak a linket menti; a chat a nyílt weben néz utána a fejlesztőnek.
  const vrStore = /(^|\.)(meta\.com|oculus\.com|sidequestvr\.com)\//i.test(url.replace(/^https?:\/\/(www\.)?/i, '.'));
  const id = same?.id ?? await createGame({ name, origin, developer: extra.developer, platforms: extra.platforms?.length ? extra.platforms : vrStore ? ['Quest'] : extra.platforms, genre: extra.genre,
    vr: vrStore, stage: vrStore && origin === 'kezi' ? 'felderitve' : undefined });
  const r = await addLink(id, url, { sourceType: origin === 'versenytars' ? 'kezi' : origin, sourceRef: url, sourceAt: new Date() });
  if (r.conflictGameId) return { id: r.conflictGameId, existed: true };
  const metaId = metaIdFromUrl(url);
  let note: string | undefined;
  if (metaId) {
    const qd = await questData(name, metaId);
    if (qd.data) {
      if (qd.data.rating !== null || qd.data.ratingCount !== null) await recordMetrics(id, 'quest', { rating: qd.data.rating, rating_count: qd.data.ratingCount }, qd.data.fetchedAt, { filter: 'vrdb.app (a Meta Quest store másolata)', sourceUrl: qd.data.vrdbUrl });
      if (qd.data.price) await addFact(id, { field: 'ar', value: qd.data.price, kind: 'teny', sourceType: 'store', sourceRef: qd.data.vrdbUrl, sourceAt: qd.data.fetchedAt });
      await q(`UPDATE game_links SET checked_at = now() WHERE game_id = $1 AND kind = 'quest'`, [id]);
      // felderített Quest-játék: a vrdb.app-adat a pontozás bolti adata, a Quest-trailer a kártya videója (a Meta oldalát az app nem nyitja meg)
      const sc = { key: `quest:${metaId}`, at: qd.data.fetchedAt, verdict: 'bizonytalan', reason: '', similar: [], items: [{ store: 'quest', url, quest: qd.data }] };
      const tr = qd.data.trailer ? { store: 'quest', hls: null, mp4: qd.data.trailer.mp4, webm: null, poster: qd.data.trailer.poster, page: qd.data.metaUrl } : null;
      await q(`UPDATE games SET store_check = coalesce(store_check, $2), trailer = coalesce(trailer, $3), trailer_at = CASE WHEN trailer IS NULL AND $3::jsonb IS NOT NULL THEN now() ELSE trailer_at END
        WHERE id = $1 AND platform_group = 'vr'`, [id, JSON.stringify(sc), tr ? JSON.stringify(tr) : null]);
    } else note = qd.note;
  }
  await scoreGame(id);
  await audit({ userId, action: 'game_added', entityType: 'game', entityId: id, details: { url, origin } });
  return { id, existed: !!same, note };
}

/** CSV-import: oszlopok (fejléc szerint): name / nev, store_url / url, developer / fejleszto, platform, genre / mufaj. */
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const split = (l: string) => {
    const out: string[] = []; let cur = '', inQ = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') { if (inQ && l[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
      else if (ch === sep && !inQ) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim());
  };
  const head = split(lines[0]).map((h) => h.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''));
  return lines.slice(1, 501).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i] ?? `c${i}`, v])));
}
export async function importCsv(text: string, userId: string): Promise<{ created: number; existing: number; errors: { row: number; error: string }[] }> {
  const rows = parseCsv(text);
  let created = 0, existing = 0;
  const errors: { row: number; error: string }[] = [];
  for (const [i, r] of rows.entries()) {
    const name = r.name || r.nev || r.title || '';
    const url = r.store_url || r.url || r.link || '';
    const extra = { developer: r.developer || r.fejleszto || '', platforms: (r.platform || r.platforms || '').split(/[|/]/).map((x) => x.trim()).filter(Boolean), genre: r.genre || r.mufaj || '' };
    try {
      if (url) { const x = await addGameByLink(url, name, userId, 'csv', extra); if (x.existed) existing++; else created++; }
      else if (name) {
        const same = await q1<{ id: string }>(`SELECT id FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL`, [normName(name)]);
        if (same) existing++; else { await createGame({ name, origin: 'csv', ...extra }); created++; }
      } else errors.push({ row: i + 2, error: 'Nincs név és link.' });
    } catch (e) { errors.push({ row: i + 2, error: (e as Error).message.slice(0, 160) }); }
  }
  await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1 WHERE key = 'csv'`, [`${created} új, ${existing} meglévő, ${errors.length} hibás sor.`]);
  await audit({ userId, action: 'games_csv_import', entityType: 'game', details: { created, existing, errors: errors.length } });
  return { created, existing, errors };
}
export { normUrl };
