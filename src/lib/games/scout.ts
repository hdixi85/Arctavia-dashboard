import { audit } from '../audit';
import { q, q1 } from '../db';
import { createHash } from 'node:crypto';
import type { StoreCheck } from '../inbox';
import { classifySq, sqList, type SqData } from '../market/sidequest';
import { fetchMetaPage, metaStatusLine, type MetaCheck } from '../market/meta-page';
import { getJson, metaIdFromUrl, questData, steamAppIdFromUrl, steamData, steamReviewsUrl, type SteamData } from '../market/sources';
import { addEvent, addFact, addLink, createGame, findGameByLink, recordMetrics, SCOUT_BASE_SQL, scoreGame, suggestMerge } from './index';
import { normName, normUrl } from './util';
import { daysSince, WATCH_DAYS, WATCH_LABEL, watchKindOf, type WatchKind } from '../release-watch-util';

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
  { filter: sd.reviews.scope, sourceUrl: steamReviewsUrl(sd.appId), currency: pd?.currency ?? null });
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
// Új vizsgált Quest VR-játékok (Dani 2026-12-17): Steam – csak a hamarosan megjelenő VR-játékok; Meta Quest „Coming soon” és SideQuest (minden)
// a SideQuest adatszolgáltatásából. Csak Quest-játék kerül be; egy játék = egy adatlap (bolti link, ill. név + fejlesztő szerint), a döntés frissítéskor megmarad.
// ---------------------------------------------------------------------------------------------
/** A Steam bolt nyilvános keresője (vrsupport=402: „VR Supported”, ebben a „VR Only” is benne van; ellenőrizve 2026-12-17). */
export type SearchJson = { items?: { name?: string; logo?: string }[] };
export const VR_SEARCH = (extra: string, start: number) =>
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

type ScoutStoreItem = StoreCheck['items'][number];
/** A bolti adat változás-ujjlenyomata: csak ha ez változik, akkor kell újrapontozni (az értékelésszám ingadozása nem indít újrapontozást). */
const sqHash = (d: SqData) => createHash('sha1').update(JSON.stringify([d.name, d.releaseStatus, d.releaseDate, d.earlyAccess, d.genres, d.developers, d.publishers, d.description,
  d.trailer?.mp4 ?? null, d.metaUrl, d.steamUrl, d.native])).digest('hex').slice(0, 12);
const itemHash = (i: ScoutStoreItem) => (i.sq ? `sq:${i.sq.appsId}:${sqHash(i.sq)}` : i.steam ? `steam:${i.steam.appId}:${i.steam.comingSoon}:${i.steam.releaseDate ?? ''}:${i.steam.name}` : `${i.store}:${i.url}`);
/** Bolti tétel beillesztése / cseréje a játék bolti adatában. A változás ideje (at) csak akkor frissül, ha a tartalom tényleg változott. */
export function mergeStoreItem(sc: StoreCheck | null, item: ScoutStoreItem, at = new Date().toISOString()): StoreCheck {
  const same = (i: ScoutStoreItem) => (item.sq ? i.sq?.appsId === item.sq.appsId : item.steam ? i.steam?.appId === item.steam.appId : i.url === item.url);
  const old = (sc?.items ?? []).find(same);
  const items = [...(sc?.items ?? []).filter((i) => !same(i)), item].sort((a, b) => (a.sq ? 0 : 1) - (b.sq ? 0 : 1));
  const changed = !old || itemHash(old) !== itemHash(item);
  const key = items.map((i) => (i.sq ? `sq:${i.sq.appsId}` : i.steam ? `steam:${i.steam.appId}` : i.store)).sort().join('|');
  return { key, at: changed || !sc ? at : sc.at, verdict: 'bizonytalan', reason: '', similar: [], items };
}

export async function loadStoreCheck(gameId: string): Promise<StoreCheck | null> {
  return (await q1<{ store_check: StoreCheck | null }>(`SELECT store_check FROM games WHERE id = $1`, [gameId]))?.store_check ?? null;
}
export const normDev = (s: string) => normName(s.replace(/\b(studios?|games?|entertainment|interactive|llc|ltd|inc|gmbh|kft|s\.?r\.?o|vr)\b/gi, ' '));
export const devOverlap = (a: string[], b: string[]) => { const x = new Set(a.map(normDev).filter((n) => n.length >= 3)); return b.map(normDev).some((n) => n.length >= 3 && x.has(n)); };

export type ScoutRun = { seen: number; added: number; updated: number; excluded: number; merges: number; blocked: boolean; note: string };

/** Egy SideQuest-tétel felvétele / frissítése. Már ismert játéknál csak a bolti adat és a hiányzó linkek frissülnek – a döntés soha. */
async function upsertSq(d: SqData, canAdd: boolean, watch: WatchKind | null = null): Promise<'uj' | 'frissitve' | 'ismert' | 'limit' | 'osszevonasi_javaslat'> {
  const links = [d.native ? d.url : null, d.metaUrl, d.steamUrl].filter((x): x is string => !!x);
  let id: string | null = null;
  for (const u of [d.url, d.metaUrl, d.steamUrl]) { if (u && !id) id = await findGameByLink(u); }
  let suggestWith: string | null = null;
  if (!id) {
    const same = await q<{ id: string; developer: string; publisher: string }>(`SELECT id, developer, publisher FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL
      AND origin <> 'versenytars' ORDER BY created_at LIMIT 5`, [normName(d.name)]);
    const hit = same.find((g) => devOverlap([g.developer, g.publisher].filter(Boolean), [...d.developers, ...d.publishers]));
    if (hit) id = hit.id; else if (same[0]) suggestWith = same[0].id;
  }
  if (id) {
    const g = await q1<{ origin: string; threads: number; developer: string; publisher: string }>(`SELECT origin, developer, publisher,
        (SELECT count(*)::int FROM mail_threads t WHERE t.game_id = games.id) AS threads FROM games WHERE id = $1`, [id]);
    for (const u of links) await addLink(id, u, { sourceType: 'scout', sourceRef: d.url, sourceAt: d.fetchedAt });
    // levelezésben lévő (pitch) játékot nem írunk át – csak a linkek kerülnek hozzá
    if (!g || g.threads > 0 || !['scout', 'kezi', 'csv'].includes(g.origin)) return 'ismert';
    const sc = mergeStoreItem(await loadStoreCheck(id), { store: 'sidequest', url: d.url, sq: d });
    await q(`UPDATE games SET store_check = $2, platforms = CASE WHEN 'Quest' = ANY(platforms) THEN platforms ELSE array_append(platforms, 'Quest') END, platform_group = 'vr',
        developer = CASE WHEN developer = '' THEN $3 ELSE developer END, publisher = CASE WHEN publisher = '' THEN $4 ELSE publisher END WHERE id = $1`,
    [id, JSON.stringify(sc), (d.developers[0] ?? '').slice(0, 200), (d.publishers[0] ?? '').slice(0, 200)]);
    if (watch) await markWatch(id, watch, d.releaseDate, d.earlyAccess);
    await unexclude(d);
    return 'frissitve';
  }
  if (!canAdd) return 'limit';
  const gid = await createGame({ name: d.name, origin: 'scout', developer: d.developers[0] ?? '', publisher: d.publishers[0] ?? '', platforms: d.steamUrl ? ['Quest', 'PC VR'] : ['Quest'],
    vr: true, genre: d.genres.filter((x) => !/early access|free|indie|vr|singleplayer|multiplayer/.test(x)).slice(0, 3).join(', '), releaseState: d.comingSoon ? 'hamarosan' : 'megjelent', stage: 'felderitve' });
  for (const u of links) await addLink(gid, u, { sourceType: 'scout', sourceRef: d.url, sourceAt: d.fetchedAt });
  await q(`UPDATE games SET store_check = $2 WHERE id = $1`, [gid, JSON.stringify(mergeStoreItem(null, { store: 'sidequest', url: d.url, sq: d }))]);
  if (watch) await markWatch(gid, watch, d.releaseDate, d.earlyAccess);
  await unexclude(d);
  const where = [d.meta && 'Meta Quest', d.native && 'SideQuest'].filter(Boolean).join(' + ');
  await addEvent(gid, { at: new Date(), kind: 'felderites', text: `Felderítve: ${where}${d.comingSoon ? ' – hamarosan megjelenő' : watch ? ` – ${WATCH_LABEL[watch]}` : ''} (SideQuest-adat ${d.appsId})`, sourceType: 'scout', sourceRef: d.url, dedupe: 'felderites' });
  if (suggestWith) { await suggestMerge(suggestWith, gid, 'Azonos név, de a fejlesztő nem egyezik (vagy nincs adat) – a felderítés talált egy azonos nevű játékot.'); return 'osszevonasi_javaslat'; }
  return 'uj';
}

/** A megjelent / Early Access figyelés eredménye a játékon (Dani 2026-12-20). A megjelenés napja csak ha ismert (ÉÉÉÉ-HH-NN). */
export async function markWatch(gameId: string, watch: WatchKind, releaseOn: string | null, earlyAccess: boolean) {
  await q(`UPDATE games SET release_watch = $2, release_watch_on = coalesce($3::date, release_watch_on), release_watch_ea = $4, release_watch_at = now() WHERE id = $1`,
    [gameId, watch, releaseOn && /^\d{4}-\d{2}-\d{2}$/.test(releaseOn) ? releaseOn : null, earlyAccess]);
}

/** Ha a játéknak adatlapja lett (vagy frissült), a korábbi „Kizárva” bejegyzése (SideQuest- vagy Steam-azonosítóval) törlődik. */
const unexclude = (d: SqData) => q(`DELETE FROM scout_excluded WHERE (source = 'sidequest' AND ext_id = $1) OR (source = 'steam' AND ext_id = $2)`, [d.appsId, d.steamAppId ? String(d.steamAppId) : '']);

async function exclude(source: 'sidequest' | 'steam', extId: string, name: string, url: string, reason: string, detail: string) {
  await q(`INSERT INTO scout_excluded (source, ext_id, name, url, reason, detail, seen_at) VALUES ($1,$2,$3,$4,$5,$6, now())
    ON CONFLICT (source, ext_id) DO UPDATE SET name = EXCLUDED.name, reason = EXCLUDED.reason, detail = EXCLUDED.detail, seen_at = now()`, [source, extId, name.slice(0, 200), url.slice(0, 500), reason, detail.slice(0, 300)]);
}

/** Van-e az oldalon 90 napon belül megjelent tétel (a SideQuest megjelenési napja szerint) – ameddig van, lapozunk tovább a legújabbak között. */
export const recentOnPage = (items: SqData[], today = new Date()) => items.some((d) => { const n = daysSince(d.releaseDate, today); return n !== null && n <= WATCH_DAYS; });

/**
 * SideQuest adatszolgáltatás – csak ha az admin bekapcsolta (sq_meta: Meta Quest hamarosan megjelenők; sq_native: SideQuest minden). Futásonként legfeljebb
 * `limit` új adatlap; a hamarosan megjelenők listája a végéig (Dani 2026-12-29: eddig 10 oldalnál megállt), a megjelent SideQuest-játékok lapozva (≤ 5 oldal, a hely a cursor-ban).
 * Elutasító válasznál (401 / 403 / 429) mindkét forrás magától kikapcsol, és ezt kiírja.
 */
export async function scoutSideQuest(limit = 40, opts: { quick?: boolean } = {}): Promise<ScoutRun> {
  const maxSoon = opts.quick ? 5 : 30, maxRecent = opts.quick ? 5 : 40;   // csak végtelen lapozás ellen: a lista vége / a 90 nap állít meg
  const src = await q<{ key: string; active: boolean; cursor: number; due: boolean }>(`SELECT key, active, cursor, (last_run_at IS NULL OR last_run_at < now() - interval '20 hours') AS due
    FROM scout_sources WHERE key IN ('sq_meta', 'sq_native', 'quest_released')`);
  // 2026-12-20 (átnézés): a SideQuest-et naponta egyszer kérdezzük („Please follow our rate limits”) – akkor is, ha egy másik forrás miatt
  // indult a felderítés, vagy kézzel nyomták meg az „Átnézés most”-ot
  if (src.some((x) => x.active) && !src.some((x) => x.active && x.due))
    return { seen: 0, added: 0, updated: 0, excluded: 0, merges: 0, blocked: false, note: 'A SideQuest-felderítés ma már lefutott (naponta egyszer).' };
  const metaOn = !!src.find((s) => s.key === 'sq_meta')?.active, nativeOn = !!src.find((s) => s.key === 'sq_native')?.active;
  const releasedOn = !!src.find((s) => s.key === 'quest_released')?.active;   // Meta Quest: elmúlt 90 napban megjelent + Early Access (Dani 2026-12-20)
  const run: ScoutRun = { seen: 0, added: 0, updated: 0, excluded: 0, merges: 0, blocked: false, note: '' };
  if (!metaOn && !nativeOn && !releasedOn) return { ...run, note: 'A Meta Quest- és a SideQuest-felderítés ki van kapcsolva.' };
  let watched = 0;
  const handle = async (d: SqData) => {
    const v = classifySq(d, { meta: metaOn, native: nativeOn, released: releasedOn });
    if (v.kind === 'kivul') return;
    run.seen++;
    if (v.kind === 'kizart') {
      // ha már adatlapja van (pl. kézi linkből), nem zárjuk ki utólag – csak az új tételeket
      if (!(await findGameByLink(d.url)) && !(d.metaUrl && (await findGameByLink(d.metaUrl)))) { await exclude('sidequest', d.appsId, d.name, d.metaUrl ?? d.steamUrl ?? d.url, v.reason, v.detail); run.excluded++; }
      return;
    }
    const r = await upsertSq(d, run.added < limit, v.watch);
    if (v.watch && r !== 'limit' && r !== 'ismert') watched++;
    if (r === 'uj' || r === 'osszevonasi_javaslat') run.added++;
    if (r === 'osszevonasi_javaslat') run.merges++;
    if (r === 'frissitve' || r === 'ismert') run.updated++;
  };
  let stopped = false;
  const notes = new Set<string>();   // tartalék (v2) jelzése a futás eredményében
  const stop = async (status: number, blocked: boolean) => {
    stopped = true;
    run.blocked = blocked;
    run.note = blocked ? `A SideQuest elutasította a lekérést (HTTP ${status}) – a Meta Quest- és a SideQuest-felderítés leállt. Admin kapcsolhatja vissza.`
      : `A SideQuest most nem érhető el${status ? ` (HTTP ${status})` : ''} – legközelebb újra próbálom.`;
    if (blocked) await q(`UPDATE scout_sources SET active = false, blocked_at = now() WHERE key IN ('sq_meta', 'sq_native', 'quest_released')`);
  };
  // 1) hamarosan megjelenők (Meta Quest + SideQuest-saját; a Steam-tételek csak a kizártak közé – csak PC-s VR)
  for (let p = 0; p < maxSoon && (metaOn || nativeOn); p++) {
    const page = await sqList('COMING_SOON', p * 100);
    if (!page.ok) { await stop(page.status, page.blocked); break; }
    if (page.note) notes.add(page.note);
    for (const d of page.items) await handle(d);
    if (page.raw < 100) break;
  }
  // 2) megjelent játékok: a legújabb oldal (új megjelenések) + a régebbiek lapozva (a hely a cursor-ban; a végén elölről).
  //    Meta Quest megjelent / Early Access (quest_released): a legújabbak oldalanként, amíg az oldalon van 90 napon belül megjelent játék.
  let cursor = src.find((s) => s.key === 'sq_native')?.cursor ?? 0;
  if ((nativeOn || releasedOn) && !stopped) {
    const first = await sqList('RELEASED', 0);
    if (!first.ok) await stop(first.status, first.blocked);
    else {
      if (first.note) notes.add(first.note);
      for (const d of first.items) await handle(d);
      let recent = recentOnPage(first.items) && first.raw === 100;
      for (let p = 1; releasedOn && recent && p < maxRecent && !stopped; p++) {
        const page = await sqList('RELEASED', p * 100);
        if (!page.ok) { await stop(page.status, page.blocked); break; }
        for (const d of page.items) await handle(d);
        recent = recentOnPage(page.items) && page.raw === 100;
      }
      let c = Math.max(cursor, 100);
      for (let i = 0; i < 4 && first.raw === 100 && !stopped; i++) {
        const page = await sqList('RELEASED', c);
        if (!page.ok) { await stop(page.status, page.blocked); break; }
        if (page.note) notes.add(page.note);
        for (const d of page.items) await handle(d);
        if (page.raw < 100) { c = 0; break; }
        c += 100;
      }
      cursor = c;
    }
  }
  const result = [run.note || `${run.seen} Quest / SideQuest-tételt néztem meg: ${run.added} új adatlap, ${run.updated} frissítve, ${run.excluded} kizárva${run.merges ? `, ${run.merges} összevonási javaslat` : ''}${releasedOn ? `; megjelent / Early Access Meta Quest-játék: ${watched}` : ''}.`,
    ...notes].join(' ');
  await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1 WHERE key IN ('sq_meta', 'sq_native', 'quest_released') AND (active OR $2)`, [result, run.blocked]);
  // a lapozás helye a sq_native sorban (a quest_released is ezt használja, akkor is, ha a sq_native ki van kapcsolva)
  await q(`UPDATE scout_sources SET cursor = $1 WHERE key = 'sq_native'`, [cursor]);
  return { ...run, note: result };
}

/**
 * Steam: csak a hamarosan megjelenő VR-játékok (Dani 2026-12-17). A Steam nem mondja meg, van-e Quest-változat – ezért a Steam-tétel csak akkor kerül be,
 * ha a játék már ismert (a SideQuest / Meta adatból, Meta-linkkel); különben a kizártak közé kerül („Quest-változat nem ismert”).
 * Az ismert felderített játékoknál a Steam bolti adata is bekerül a pontozáshoz (futásonként legfeljebb `limit`).
 */
export async function scoutSteamVr(limit = 5): Promise<ScoutRun> {
  const run: ScoutRun = { seen: 0, added: 0, updated: 0, excluded: 0, merges: 0, blocked: false, note: '' };
  let enriched = 0, pages = 0;
  for (let p = 0; p < 6; p++) {
    const page = await getJson<SearchJson>(VR_SEARCH('&filter=comingsoon', p * 50));
    if (!page) { if (!pages) run.note = 'A Steam VR-lista most nem érhető el.'; break; }
    pages++;
    const items = appIdsFromSearch(page);
    for (const it of items) {
      run.seen++;
      const url = `https://store.steampowered.com/app/${it.id}/`;
      const gid = await findGameByLink(url);
      if (!gid) { await exclude('steam', String(it.id), it.name, url, 'nincs_quest', 'Steamen hamarosan megjelenő VR-játék – Meta Quest-változat nem ismert.'); run.excluded++; continue; }
      await q(`UPDATE game_links SET checked_at = now() WHERE kind = 'steam' AND external_id = $1`, [String(it.id)]);
      const g = await q1<{ store_check: StoreCheck | null; scoutish: boolean }>(`SELECT store_check, (platform_group = 'vr' AND origin IN ('scout','kezi','csv') AND 'Quest' = ANY(platforms)
          AND NOT EXISTS (SELECT 1 FROM mail_threads t WHERE t.game_id = games.id)) AS scoutish FROM games WHERE id = $1`, [gid]);
      run.updated++;
      if (!g?.scoutish || enriched >= limit || (g.store_check?.items ?? []).some((i) => i.steam?.appId === it.id)) continue;
      const sd = (await steamData(it.id, null)).data;
      if (!sd) continue;
      await q(`UPDATE games SET store_check = $2, scout_vr = $3 WHERE id = $1`, [gid, JSON.stringify(mergeStoreItem(g.store_check, { store: 'steam', url: sd.url, steam: sd })), sd.vrOnly ? 'vr_only' : 'vr_supported']);
      await storeSteamFacts(gid, sd);
      enriched++;
    }
    if (items.length < 50) break;
  }
  const result = run.note || `${run.seen} hamarosan megjelenő Steam VR-játék: ${run.updated} már ismert játék${enriched ? `, ${enriched} Steam-adata frissítve` : ''}, ${run.excluded} Quest-változat nélkül (kizárva).`;
  await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1 WHERE key = 'steam_vr'`, [result]);
  return { ...run, note: result };
}

/** Az összes bekapcsolt forrás egymás után: előbb a SideQuest (Meta Quest + SideQuest), utána a Steam – így a Steam-tétel már a Quest-változat ismeretében dől el. */
export async function scoutQuestAll(opts: { quick?: boolean } = {}): Promise<{ sidequest: ScoutRun; steam: ScoutRun | null }> {
  const sidequest = await scoutSideQuest(40, opts);
  const steamOn = (await q1<{ active: boolean }>(`SELECT active FROM scout_sources WHERE key = 'steam_vr'`))?.active ?? false;
  return { sidequest, steam: steamOn ? await scoutSteamVr(5) : null };
}

/**
 * Csak a hamarosan megjelenő játékok (Dani 2026-12-17: „a metán elég lenne, ha csak a coming soont nézné”): a bolti adat (SideQuest / Steam) vagy a játék állapota szerint
 * „hamarosan”, és a Meta-oldal még nem írta, hogy kapható. Amint a Meta szerint megjelent, azt egyszer bejegyzi, utána többet nem nézi.
 */
export const META_SOON_SQL = `(g.release_state = 'hamarosan' OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(g.store_check->'items') = 'array' THEN g.store_check->'items' ELSE '[]'::jsonb END) i
      WHERE i->'sq'->>'comingSoon' = 'true' OR i->'steam'->>'comingSoon' = 'true'))
    AND coalesce(g.meta_check->>'status', '') <> 'megjelent'`;
/**
 * A felderített Quest-játékok Meta-oldalának ellenőrzése (Dani 2026-12-17) – csak ha az admin bekapcsolta (meta_pages), és csak a hamarosan megjelenőket. Játékonként naponta legfeljebb egyszer,
 * workerfutásonként legfeljebb `limit` oldal (3 mp szünettel, hogy a többi háttérmunka ne álljon). A „Nem érdekel” jelölésűeket nem nézi.
 * Az átmeneti hiba nem írja felül a korábbi adatot; a „nincs ilyen oldal” mentődik (a kártyán látszik). Elutasító válasznál (401 / 403 / 429) a forrás magától leáll.
 * A döntést (Érdekel / Nem érdekel) soha nem érinti; levelet nem ír.
 */
export async function checkMetaPages(limit = 20): Promise<{ checked: number; released: number; gone: number; failed: number; remaining: number; blocked: boolean; note: string }> {
  const out = { checked: 0, released: 0, gone: 0, failed: 0, remaining: 0, blocked: false, note: '' };
  const src = await q1<{ active: boolean }>(`SELECT active FROM scout_sources WHERE key = 'meta_pages'`);
  if (!src?.active) return { ...out, note: 'A Meta-oldalak ellenőrzése ki van kapcsolva.' };
  const due = `FROM games g JOIN LATERAL (SELECT external_id FROM game_links WHERE game_id = g.id AND kind = 'quest' AND external_id ~ '^[0-9]{6,20}$' ORDER BY created_at LIMIT 1) l ON true
    WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${SCOUT_BASE_SQL} AND g.scout_decision IS DISTINCT FROM 'nem_erdekel'
      AND ${META_SOON_SQL}
      AND (g.meta_checked_at IS NULL OR g.meta_checked_at < now() - interval '20 hours')`;
  const rows = await q<{ id: string; name: string; meta_id: string; prev: MetaCheck | null; rs0: string }>(`SELECT g.id, g.name, l.external_id AS meta_id, g.meta_check AS prev, g.release_state AS rs0 ${due}
    ORDER BY g.meta_checked_at NULLS FIRST, g.created_at DESC LIMIT $1`, [Math.max(1, Math.min(200, limit))]);
  if (!rows.length) return { ...out, note: '' };
  for (const g of rows) {
    const r = await fetchMetaPage(g.meta_id);
    if (!r.ok && r.reason === 'letiltva') {
      out.blocked = true;
      out.note = `A Meta elutasította a lekérést (HTTP ${r.status}) – a Meta-oldalak ellenőrzése leállt. Admin kapcsolhatja vissza.`;
      await q(`UPDATE scout_sources SET active = false, blocked_at = now() WHERE key = 'meta_pages'`);
      break;
    }
    out.checked++;
    if (!r.ok && r.reason !== 'nincs_oldal') { out.failed++; await q(`UPDATE games SET meta_checked_at = now() WHERE id = $1`, [g.id]); continue; }
    if (!r.ok) out.gone++;
    const rs = r.ok ? (r.status === 'megjelent' ? 'megjelent' : r.status === 'elorendelheto' ? 'hamarosan' : null) : null;
    await q(`UPDATE games SET meta_check = $2, meta_checked_at = now(), release_state = coalesce($3, release_state),
        publisher = CASE WHEN publisher = '' AND $4 <> '' THEN $4 ELSE publisher END, developer = CASE WHEN developer = '' AND $5 <> '' THEN $5 ELSE developer END WHERE id = $1`,
    [g.id, JSON.stringify(r), rs, r.ok ? r.publisher ?? '' : '', r.ok ? r.creator ?? '' : '']);
    await q(`UPDATE game_links SET checked_at = now() WHERE game_id = $1 AND kind = 'quest'`, [g.id]);
    // állapotváltozás → bejegyzés a játék történetébe. Első ellenőrzésnél csak akkor, ha a „hamarosan” jelölésű játék már kapható, vagy az oldalt levették.
    const prevKey = g.prev ? (g.prev.ok ? g.prev.status : 'nincs_oldal') : null;
    const key = r.ok ? r.status : 'nincs_oldal';
    if (key !== prevKey && (prevKey !== null || (key === 'megjelent' && g.rs0 === 'hamarosan') || key === 'nincs_oldal')) {
      if (key === 'megjelent') out.released++;
      await addEvent(g.id, { at: new Date(), kind: 'felderites', text: `Meta-oldal: ${metaStatusLine(r as MetaCheck)}`, sourceType: 'scout', sourceRef: r.url, dedupe: `meta:${key}:${r.fetchedAt.slice(0, 10)}` });
    }
  }
  out.remaining = Number((await q1<{ n: number }>(`SELECT count(*)::int AS n ${due}`))?.n ?? 0);
  const result = out.note || `${out.checked} Meta-oldal ellenőrizve: ${out.released} újonnan kapható, ${out.gone} nem érhető el${out.failed ? `, ${out.failed} most nem sikerült` : ''}; hátra ma: ${out.remaining}.`;
  await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1 WHERE key = 'meta_pages' AND (active OR $2)`, [result, out.blocked]);
  return { ...out, note: result };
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
  // Meta-linknél a játék neve, fejlesztője, műfaja a bolti másolatból jön (Dani 2026-12-29: a kézzel felvett játéknál üres maradt a fejlesztő, ezért a stúdióméret sem készült el)
  const metaId = metaIdFromUrl(url);
  const qd = metaId ? await questData(name, metaId) : null, st = qd?.store ?? null;
  name = name.trim() || st?.name || '';
  extra = { ...extra, developer: extra.developer?.trim() || st?.developer || st?.publisher || '', genre: extra.genre || st?.genres.slice(0, 3).join(', ').toLowerCase() || '' };
  if (!name.trim()) throw new Error('Ehhez a linkhez add meg a játék nevét is (nem Steam-link, vagy a Steam nem adott adatot).');
  // azonos nevű játék már van → nem hozunk létre újat, csak a linket tesszük hozzá
  const same = await q1<{ id: string }>(`SELECT id FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL LIMIT 1`, [normName(name)]);
  // Meta Quest / SideQuest link kézzel (Dani 2026-12-17: amit böngészés közben találtok): VR-játék, az „Új vizsgált játékok” közé kerül. A SideQuest oldalát az app NEM kéri le
  // (a SideQuest feltételei tiltják a gépi lekérést) – csak a linket menti; a chat a nyílt weben néz utána a fejlesztőnek.
  const vrStore = /(^|\.)(meta\.com|oculus\.com|sidequestvr\.com)\//i.test(url.replace(/^https?:\/\/(www\.)?/i, '.'));
  const id = same?.id ?? await createGame({ name, origin, developer: extra.developer, platforms: extra.platforms?.length ? extra.platforms : vrStore ? ['Quest'] : extra.platforms, genre: extra.genre,
    publisher: st?.publisher, releaseState: st?.comingSoon ? 'hamarosan' : undefined, vr: vrStore, stage: vrStore && origin === 'kezi' ? 'felderitve' : undefined });
  const r = await addLink(id, url, { sourceType: origin === 'versenytars' ? 'kezi' : origin, sourceRef: url, sourceAt: new Date() });
  if (r.conflictGameId) return { id: r.conflictGameId, existed: true };
  let note: string | undefined;
  if (qd) {
    if (same) await q(`UPDATE games SET developer = CASE WHEN developer = '' THEN $2 ELSE developer END, publisher = CASE WHEN publisher = '' THEN $3 ELSE publisher END WHERE id = $1 AND origin IN ('scout', 'kezi', 'csv')`, [id, extra.developer ?? '', st?.publisher ?? '']);
    if (qd.data) {
      if (st?.description) qd.data.description = st.description.slice(0, 1500);
      const on = dayOf(qd.data.releaseDate), kind = origin === 'kezi' ? watchKindOf({ comingSoon: !!st?.comingSoon, releaseOn: on, earlyAccess: false }) : null;
      if (kind) await markWatch(id, kind, on, false);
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

/** „December 28, 2026” → 2026-12-28 (a bolti másolat dátuma; időzóna nélkül). */
export function dayOf(text: string | null | undefined): string | null {
  const t = text ? Date.parse(`${text} UTC`) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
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
