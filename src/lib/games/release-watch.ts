import { scoutQuestNew } from './scout-quest-new';
import { q, q1 } from '../db';
import { getJsonStatus, steamData, steamReleaseOn, type SteamData } from '../market/sources';
import { daysSince, FRESH_DAYS, pubKey, publisherVerdict, watchKindOf, WATCH_LABEL, type PubCheck, type PubStats, type WatchKind } from '../release-watch-util';
import { addEvent, addLink, createGame, findGameByLink, suggestMerge } from './index';
import { appIdsFromSearch, devOverlap, markWatch, mergeStoreItem, scoutQuestAll, storeSteamFacts, VR_SEARCH, type ScoutRun, type SearchJson } from './scout';
import type { StoreCheck } from '../inbox';
import { normName } from './util';

/**
 * Megjelent VR- és Early Access-játékok figyelése a Steamen (Dani 2026-12-19 / 12-20; V1.8 7.). Forrás: a Steam bolt nyilvános keresője (VR, csak játékok),
 * a játék adatai a nyilvános appdetails-ből. Quest-változat NEM kell (Dani: „steamen is lehet külön, questen is lehet külön”).
 * Naponta egyszer; elutasításnál (401 / 403 / 429) a forrás magától leáll. Levelet nem ír, senkit nem keres meg, feladatot nem hoz létre.
 *  1) legújabb megjelenések (Released_DESC): oldalanként, amíg az oldalon van 90 napon belül megjelent játék (legfeljebb 6 oldal);
 *  2) Early Access VR-játékok (tags=493, legújabb elöl): lapozva, naponta 2 oldal (a hely a cursor-ban; a végén elölről) – a Steamen ezernél is több van, ezért lassan.
 * A már megnézett, nem releváns tételeket (régi, hamarosan, ismeretlen) a release_watch_seen jegyzi, hogy a bolti adatot ne kérjük le újra feleslegesen.
 */
export const RECENT_PAGES = 6;
export const EA_PAGES = 2;
const refused = (s: number) => s === 401 || s === 403 || s === 429;

type Budget = { details: number; adds: number };
type Outcome = 'uj' | 'frissitve' | 'regi' | 'hamarosan' | 'ismeretlen' | 'kihagyva' | 'limit' | 'hiba' | 'nincs_keret';

async function seenRecently(appId: number): Promise<boolean> {
  const r = await q1<{ ok: boolean }>(`SELECT (verdict = 'regi' OR seen_at > now() - interval '7 days') AS ok FROM release_watch_seen WHERE source = 'steam' AND ext_id = $1`, [String(appId)]);
  return !!r?.ok;
}
async function markSeen(appId: number, verdict: 'regi' | 'hamarosan' | 'ismeretlen') {
  await q(`INSERT INTO release_watch_seen (source, ext_id, verdict, seen_at) VALUES ('steam', $1, $2, now())
    ON CONFLICT (source, ext_id) DO UPDATE SET verdict = EXCLUDED.verdict, seen_at = now()`, [String(appId), verdict]);
}

const GENRE_SKIP = /early access|free to play|indie|singleplayer|multiplayer|massively/i;

/** Egy Steam-tétel: ismert játéknál a figyelés-jelölés frissül (levelezésben lévőt nem írunk át); új játéknál adatlap (ha van még keret). */
async function handleSteam(it: { id: number; name: string }, listUrl: string, b: Budget, today: Date): Promise<Outcome> {
  const url = `https://store.steampowered.com/app/${it.id}/`;
  const gid = await findGameByLink(url);
  let g: { origin: string; threads: number; store_check: StoreCheck | null; release_watch_at: string | null } | null = null;
  if (gid) {
    g = await q1(`SELECT origin, store_check, release_watch_at, (SELECT count(*)::int FROM mail_threads t WHERE t.game_id = games.id) AS threads FROM games WHERE id = $1`, [gid]);
    // levelezésben lévő (pitch) vagy versenytárs-adatlapot nem érintünk; a ma már frissítettet sem kérjük le újra
    if (!g || g.threads > 0 || !['scout', 'kezi', 'csv'].includes(g.origin)) return 'kihagyva';
    if (g.release_watch_at && Date.now() - Date.parse(g.release_watch_at) < 20 * 3600_000) return 'kihagyva';
  }
  if (await seenRecently(it.id)) return 'kihagyva';
  if (b.details <= 0) return 'nincs_keret';
  b.details--;
  const sd = (await steamData(it.id, null)).data;
  if (!sd) return 'hiba';
  if (sd.comingSoon) { await markSeen(it.id, 'hamarosan'); return 'hamarosan'; }
  const watch = watchKindOf({ comingSoon: false, releaseOn: sd.releaseOn ?? null, earlyAccess: !!sd.earlyAccess }, today);
  if (!watch) { await markSeen(it.id, sd.releaseOn ? 'regi' : 'ismeretlen'); return sd.releaseOn ? 'regi' : 'ismeretlen'; }
  if (gid && g) {
    await q(`UPDATE games SET store_check = $2, scout_vr = coalesce(scout_vr, $3), publisher = CASE WHEN publisher = '' THEN $4 ELSE publisher END WHERE id = $1`,
      [gid, JSON.stringify(mergeStoreItem(g.store_check, { store: 'steam', url: sd.url, steam: sd })), sd.vrOnly ? 'vr_only' : 'vr_supported', (sd.publishers?.[0] ?? '').slice(0, 200)]);
    await storeSteamFacts(gid, sd);
    await markWatch(gid, watch, sd.releaseOn ?? null, !!sd.earlyAccess);
    return 'frissitve';
  }
  if (b.adds <= 0) return 'limit';
  b.adds--;
  await createFromSteam(sd, watch, listUrl);
  return 'uj';
}

/** Új adatlap Steam-adatból. Azonos nevű és fejlesztőjű játéknál nem duplikál (a Steam-link a meglévőhöz kerül); azonos név más fejlesztővel → összevonási javaslat. */
async function createFromSteam(sd: SteamData, watch: WatchKind, listUrl: string): Promise<string> {
  const same = await q<{ id: string; developer: string; publisher: string; threads: number }>(`SELECT id, developer, publisher,
      (SELECT count(*)::int FROM mail_threads t WHERE t.game_id = games.id) AS threads FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL
      AND origin <> 'versenytars' ORDER BY created_at LIMIT 5`, [normName(sd.name)]);
  const hit = same.find((x) => devOverlap([x.developer, x.publisher].filter(Boolean), [...(sd.developers ?? []), ...(sd.publishers ?? [])]));
  if (hit) {
    await addLink(hit.id, sd.url, { sourceType: 'scout', sourceRef: listUrl, sourceAt: sd.fetchedAt });
    if (hit.threads === 0) { await storeSteamFacts(hit.id, sd); await markWatch(hit.id, watch, sd.releaseOn ?? null, !!sd.earlyAccess); }
    return hit.id;
  }
  const gid = await createGame({ name: sd.name, origin: 'scout', developer: sd.developers?.[0] ?? '', publisher: sd.publishers?.[0] ?? '', platforms: ['PC VR'], vr: true,
    genre: sd.genres.filter((x) => !GENRE_SKIP.test(x)).slice(0, 3).join(', '), releaseState: 'megjelent', stage: 'felderitve' });
  await addLink(gid, sd.url, { sourceType: 'scout', sourceRef: listUrl, sourceAt: sd.fetchedAt });
  await q(`UPDATE games SET store_check = $2, scout_vr = $3 WHERE id = $1`, [gid, JSON.stringify(mergeStoreItem(null, { store: 'steam', url: sd.url, steam: sd })), sd.vrOnly ? 'vr_only' : 'vr_supported']);
  await storeSteamFacts(gid, sd);
  await markWatch(gid, watch, sd.releaseOn ?? null, !!sd.earlyAccess);
  await addEvent(gid, { at: new Date(), kind: 'felderites', text: `Felderítve: Steam – ${WATCH_LABEL[watch]}${sd.earlyAccess && watch === 'megjelent' ? ', Early Access' : ''} (Steam ${sd.appId})`, sourceType: 'scout', sourceRef: sd.url, dedupe: 'felderites' });
  if (same[0]) await suggestMerge(same[0].id, gid, 'Azonos név, de a fejlesztő nem egyezik (vagy nincs adat) – a megjelent / Early Access figyelés talált egy azonos nevű játékot.');
  return gid;
}

export async function watchSteamReleased(opts: { details?: number; adds?: number; today?: Date } = {}): Promise<ScoutRun> {
  const run: ScoutRun = { seen: 0, added: 0, updated: 0, excluded: 0, merges: 0, blocked: false, note: '' };
  const src = await q1<{ active: boolean; cursor: number }>(`SELECT active, cursor FROM scout_sources WHERE key = 'steam_released'`);
  if (!src?.active) return { ...run, note: 'A Steam megjelent / Early Access figyelés ki van kapcsolva.' };
  const today = opts.today ?? new Date();
  const b: Budget = { details: opts.details ?? 40, adds: opts.adds ?? 20 };
  let fails = 0, stop = false, stopNote = '', fresh = 0, ea = 0;
  const list = async (extra: string, start: number): Promise<{ id: number; name: string }[] | null> => {
    const url = VR_SEARCH(extra, start);
    const r = await getJsonStatus<SearchJson>(url);
    if (refused(r.status)) {
      run.blocked = true; stop = true;
      stopNote = `A Steam elutasította a lekérést (HTTP ${r.status}) – a megjelent / Early Access figyelés leállt. Admin kapcsolhatja vissza.`;
      await q(`UPDATE scout_sources SET active = false, blocked_at = now() WHERE key = 'steam_released'`);
      return null;
    }
    if (!r.json) { stop = true; stopNote = 'A Steam keresője most nem érhető el – legközelebb újra próbálom.'; return null; }
    return appIdsFromSearch(r.json);
  };
  const handle = async (it: { id: number; name: string }, listUrl: string): Promise<Outcome> => {
    run.seen++;
    const o = await handleSteam(it, listUrl, b, today);
    if (o === 'uj') run.added++;
    if (o === 'frissitve') run.updated++;
    if (o === 'hiba') { if (++fails >= 3) { stop = true; stopNote = 'A Steam háromszor egymás után nem adott adatot – a futást megszakítottam, legközelebb folytatom.'; } } else fails = 0;
    return o;
  };
  // 1) legújabb megjelenések – amíg az oldalon van 90 napon belüli (vagy még meg nem nézett) tétel
  for (let p = 0; p < RECENT_PAGES && !stop; p++) {
    const items = await list('&sort_by=Released_DESC', p * 50);
    if (!items) break;
    let inWindow = 0, old = 0;
    for (const it of items) {
      if (stop) break;
      const o = await handle(it, VR_SEARCH('&sort_by=Released_DESC', p * 50));
      if (o === 'uj' || o === 'frissitve') { inWindow++; fresh++; }
      if (o === 'regi') old++;
      if (o === 'nincs_keret' || o === 'limit') inWindow++;   // nem tudjuk – ne álljunk meg emiatt (a keret a végén állít meg)
    }
    if (items.length < 50 || (inWindow === 0 && old > 0) || b.details <= 0) break;
  }
  // 2) Early Access – lapozva, a hely a cursor-ban
  let cursor = Math.max(0, src.cursor);
  for (let p = 0; p < EA_PAGES && !stop && b.details > 0; p++) {
    const items = await list('&tags=493&sort_by=Released_DESC', cursor);
    if (!items) break;
    for (const it of items) { if (stop) break; const o = await handle(it, VR_SEARCH('&tags=493&sort_by=Released_DESC', cursor)); if (o === 'uj' || o === 'frissitve') ea++; }
    if (items.length < 50) { cursor = 0; break; }
    if (b.details > 0 && !stop) cursor += 50;
  }
  const result = stopNote && run.seen === 0 ? stopNote
    : `${run.seen} Steam VR-tételt néztem meg: ${run.added} új adatlap, ${run.updated} frissítve (90 napon belül megjelent: ${fresh}, Early Access-listáról: ${ea}).${stopNote ? ` ${stopNote}` : ''}${b.adds <= 0 ? ' A napi új adatlap-keret (20) elfogyott – holnap folytatom.' : ''}`;
  await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1, cursor = $2 WHERE key = 'steam_released'`, [result, cursor]);
  return { ...run, note: result };
}

// ---------------------------------------------------------------------------------------------
// Kiadó-ellenőrzés (Dani 2026-12-19: „a kiadó mezőt kötelező kitölteni, ezért utána kell nézni a kiadónak”)
// ---------------------------------------------------------------------------------------------
export const PUB_SEARCH = (name: string) => `https://store.steampowered.com/search/results/?json=1&publisher=${encodeURIComponent(name)}&category1=998&count=50&cc=us&l=english`;
const STATS_DAYS = 30, SAMPLE = 6;

/**
 * A kiadó Steam-játékai a Steam kiadó-keresője szerint (a pontos nevet keresi). Kiadónként 30 naponta egyszer (steam_publisher_stats).
 * Az első megjelenés: legfeljebb 6 játékának megjelenési napja; ha közben 90 napnál régebbit találunk, ott megállunk (akkor biztosan nem „friss”).
 */
export async function steamPublisherStats(name: string, today = new Date()): Promise<{ stats: PubStats | null; blocked: boolean }> {
  const key = pubKey(name);
  if (!key) return { stats: null, blocked: false };
  const c = await q1<{ steam_count: number | null; capped: boolean; first_release: string | null; first_complete: boolean; source_url: string }>(
    `SELECT steam_count, capped, first_release::text, first_complete, source_url FROM steam_publisher_stats WHERE norm = $1 AND checked_at > now() - make_interval(days => $2)`, [key, STATS_DAYS]);
  if (c && c.steam_count !== null) return { stats: { steamCount: c.steam_count, capped: c.capped, firstRelease: c.first_release, firstComplete: c.first_complete, sourceUrl: c.source_url }, blocked: false };
  const url = PUB_SEARCH(name.trim());
  const r = await getJsonStatus<SearchJson>(url);
  if (refused(r.status)) return { stats: null, blocked: true };
  if (!r.json) return { stats: null, blocked: false };
  const items = appIdsFromSearch(r.json);
  let first: string | null = null, complete = items.length <= SAMPLE, older = false;
  for (const it of items.slice(0, SAMPLE)) {
    const d = await steamReleaseOn(it.id);
    if (d && refused(d.status)) return { stats: null, blocked: true };
    if (!d) { complete = false; continue; }
    if (d.comingSoon) continue;
    if (!d.releaseOn) { complete = false; continue; }
    if (!first || d.releaseOn < first) first = d.releaseOn;
    const age = daysSince(d.releaseOn, today);
    if (age !== null && age > FRESH_DAYS) { older = true; break; }
  }
  const stats: PubStats = { steamCount: items.length, capped: items.length >= 50, firstRelease: first, firstComplete: complete && !older, sourceUrl: url };
  await q(`INSERT INTO steam_publisher_stats (norm, name, steam_count, capped, first_release, first_complete, source_url, checked_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now())
    ON CONFLICT (norm) DO UPDATE SET name = EXCLUDED.name, steam_count = EXCLUDED.steam_count, capped = EXCLUDED.capped, first_release = EXCLUDED.first_release,
      first_complete = EXCLUDED.first_complete, source_url = EXCLUDED.source_url, checked_at = now()`,
  [key, name.trim().slice(0, 200), stats.steamCount, stats.capped, stats.firstRelease, stats.firstComplete, url]);
  return { stats, blocked: false };
}

/** A játék kiadója és fejlesztője a bolti adatból (Steam / SideQuest), különben az adatlapról. */
export function companiesOf(g: { publisher: string; developer: string; store_check: StoreCheck | null }): { publishers: string[]; developers: string[] } {
  const items = g.store_check?.items ?? [];
  const steam = items.map((i) => i.steam).find((x) => !!x && (x.publishers?.length || x.developers?.length));
  const sq = items.map((i) => i.sq).find((x) => !!x && (x.publishers.length || x.developers.length));
  const publishers = steam?.publishers?.length ? steam.publishers : sq?.publishers?.length ? sq.publishers : g.publisher ? [g.publisher] : [];
  const developers = steam?.developers?.length ? steam.developers : sq?.developers?.length ? sq.developers : g.developer ? [g.developer] : [];
  return { publishers, developers };
}

/**
 * A figyelt (megjelent / Early Access) játékok kiadó-ellenőrzése: futásonként legfeljebb `limit` játék, 30 naponta újra. Csak a Steam nyilvános keresőjét kérdezi.
 * A Steam elutasító válaszánál abbahagyja (a következő futás újra próbálja).
 */
export async function checkPublishers(limit = 5, today = new Date()): Promise<{ checked: number; likelyNone: number; blocked: boolean }> {
  const out = { checked: 0, likelyNone: 0, blocked: false };
  const rows = await q<{ id: string; publisher: string; developer: string; store_check: StoreCheck | null }>(`SELECT id, publisher, developer, store_check FROM games
    WHERE release_watch IS NOT NULL AND merged_into IS NULL AND deleted_at IS NULL AND (publisher_checked_at IS NULL OR publisher_checked_at < now() - interval '30 days')
    ORDER BY publisher_checked_at NULLS FIRST, release_watch_at DESC LIMIT $1`, [limit]);
  for (const g of rows) {
    const { publishers, developers } = companiesOf(g);
    const pub = publishers.map((p) => p.trim()).find(Boolean) ?? '';
    // saját kiadásnál / kiadó nélkül nem kell Steam-lekérés
    const needStats = !!pub && publisherVerdict(publishers, developers, null, today).status === 'ismeretlen';
    const res = needStats ? await steamPublisherStats(pub, today) : { stats: null, blocked: false };
    if (res.blocked) { out.blocked = true; break; }
    const check: PubCheck = publisherVerdict(publishers, developers, res.stats, today);
    await q(`UPDATE games SET publisher_check = $2, publisher_checked_at = now() WHERE id = $1`, [g.id, JSON.stringify({ ...check, at: new Date().toISOString() })]);
    out.checked++;
    if (check.likelyNone) out.likelyNone++;
  }
  return out;
}

/**
 * Minden bekapcsolt felderítési forrás egymás után (a worker naponta egyszer, vagy az „Átnézés most” gomb): Meta Quest / SideQuest (hamarosan + megjelent / Early Access),
 * Steam hamarosan megjelenő VR, Steam megjelent / Early Access VR; utána néhány kiadó-ellenőrzés.
 */
export async function scoutAll(opts: { details?: number; adds?: number; quick?: boolean } = {}): Promise<{ sidequest: ScoutRun; questNew: ScoutRun | null; steam: ScoutRun | null; released: ScoutRun | null; publishers: { checked: number; likelyNone: number; blocked: boolean } }> {
  const r = await scoutQuestAll({ quick: opts.quick });
  // a SideQuest után: ami ott már megvan, annak bővebb az adata, és itt csak kiegészítjük
  const questNew = await scoutQuestNew(opts.quick ? { quick: true, adds: opts.adds } : {});
  const on = (await q1<{ active: boolean }>(`SELECT active FROM scout_sources WHERE key = 'steam_released'`))?.active ?? false;
  const released = on ? await watchSteamReleased(opts) : null;
  const publishers = await checkPublishers(5);
  return { ...r, questNew, released, publishers };
}
