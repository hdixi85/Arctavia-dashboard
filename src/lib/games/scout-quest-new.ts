import { q, q1 } from '../db';
import { questStorePage, VRDB_NEW_GAP, vrdbNewPage, type QuestData, type QuestNewItem } from '../market/sources';
import { WATCH_DAYS } from '../release-watch-util';
import { addEvent, addLink, createGame, findGameByLink, recordMetrics, suggestMerge } from './index';
import { devOverlap, loadStoreCheck, markWatch, mergeStoreItem, type ScoutRun } from './scout';
import { normName } from './util';

/**
 * Az elmúlt 90 napban megjelent Meta Quest-játékok a vrdb.app „New Releases” listájából (Dani 2026-12-29: egy friss Quest-játék „hogyhogy nem került fel a listámra?”).
 * A SideQuest listájából sok Meta-játék hiányzik, ezért ez a második forrás. Engedély: a vrdb.app szóban (Dani, 2026-12-29).
 * Naponta egyszer, legalább 3 mp szünettel; elutasításnál (401 / 403 / 429) a forrás magától leáll.
 *  1) olvasás: a legújabb oldalak minden nap, a régebbiek lapozva (a hely a cursor-ban), amíg 90 napnál régebbi rész nem jön → quest_new_releases;
 *  2) felvétel: naponta legfeljebb 40 új adatlap; elöl, aminek van videója, azon belül a sok értékelésű, utána a frissebb. Ami már megvan, annak csak a hiányzó adata pótlódik.
 * Levelet nem ír, feladatot nem hoz létre; a szűrő és a pontozás ugyanaz, mint a többi talált játéknál.
 */
export const NEW_PAGES = 6, BACK_PAGES = 10;
const refused = (s: number) => s === 401 || s === 403 || s === 429;
const MOD = /\b(mods?|modded|port|emulator|launcher)\b/i;
type Row = { meta_id: string; name: string; developer: string; publisher: string; genres: string[]; release_on: string; rating: string | null; rating_count: number; trailer: string | null; image: string | null; vrdb_url: string };
const metaUrlOf = (id: string) => `https://www.meta.com/experiences/${id}/`;

async function store(items: QuestNewItem[]) {
  for (const i of items) {
    if (i.category !== 'Games') continue;   // „Apps”: nem játék
    await q(`INSERT INTO quest_new_releases (meta_id, name, developer, publisher, genres, release_on, rating, rating_count, trailer, image, vrdb_url)
        SELECT $1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11 WHERE $6::date BETWEEN current_date - $12::int AND current_date + 1
      ON CONFLICT (meta_id) DO UPDATE SET name = EXCLUDED.name, developer = EXCLUDED.developer, publisher = EXCLUDED.publisher, genres = EXCLUDED.genres, release_on = EXCLUDED.release_on,
        rating = EXCLUDED.rating, rating_count = EXCLUDED.rating_count, trailer = EXCLUDED.trailer, image = EXCLUDED.image, seen_at = now()`,
    [i.metaId, i.name, i.developer, i.publisher, i.genres, i.releaseOn, i.rating, i.ratingCount, i.trailer, i.image, i.vrdbUrl, WATCH_DAYS]);
  }
}

const questItem = (r: Row, description: string | null): QuestData => ({ metaId: r.meta_id, vrdbUrl: r.vrdb_url, metaUrl: metaUrlOf(r.meta_id), fetchedAt: new Date().toISOString(), image: r.image,
  rating: r.rating === null ? null : Number(r.rating), ratingCount: r.rating_count,
  releaseDate: new Date(`${r.release_on}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), price: null,
  trailer: r.trailer ? { mp4: r.trailer, poster: r.image } : null, description });

/** A már meglévő adatlap kiegészítése: csak ami hiányzik (fejlesztő, kiadó, videó, értékelésszám). Levelezésben lévő játékhoz nem nyúlunk, a döntés soha nem változik. */
async function fill(gameId: string, r: Row): Promise<boolean> {
  const g = await q1<{ developer: string; trailer: boolean; watch: string | null; quest: boolean }>(`SELECT developer, trailer IS NOT NULL AS trailer, release_watch AS watch,
      EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(store_check->'items') = 'array' THEN store_check->'items' ELSE '[]'::jsonb END) i WHERE i ? 'sq' OR i ? 'quest') AS quest
    FROM games WHERE id = $1 AND origin IN ('scout', 'kezi', 'csv') AND NOT EXISTS (SELECT 1 FROM mail_threads t WHERE t.game_id = games.id)`, [gameId]);
  if (!g) return false;
  const missing = (!g.developer && !!r.developer) || (!g.trailer && !!r.trailer) || !g.watch || !g.quest;
  if (!missing) return false;
  await write(gameId, r, null, g.quest);
  return true;
}
async function write(gameId: string, r: Row, description: string | null, keepStore = false) {
  const qd = questItem(r, description);
  if (!keepStore) await q(`UPDATE games SET store_check = $2 WHERE id = $1`, [gameId, JSON.stringify(mergeStoreItem(await loadStoreCheck(gameId), { store: 'quest', url: qd.metaUrl, quest: qd }))]);
  await q(`UPDATE games SET developer = CASE WHEN developer = '' THEN $2 ELSE developer END, publisher = CASE WHEN publisher = '' THEN $3 ELSE publisher END,
      platforms = CASE WHEN 'Quest' = ANY(platforms) THEN platforms ELSE array_append(platforms, 'Quest') END, platform_group = 'vr',
      trailer = coalesce(trailer, $4::jsonb), trailer_at = CASE WHEN trailer IS NULL AND $4::jsonb IS NOT NULL THEN now() ELSE trailer_at END WHERE id = $1`,
  [gameId, r.developer, r.publisher, qd.trailer ? JSON.stringify({ store: 'quest', hls: null, mp4: qd.trailer.mp4, webm: null, poster: qd.trailer.poster, page: qd.metaUrl }) : null]);
  await markWatch(gameId, 'megjelent', r.release_on, false);
  await recordMetrics(gameId, 'quest', { rating: qd.rating, rating_count: qd.ratingCount }, qd.fetchedAt, { filter: 'vrdb.app (a Meta Quest store másolata)', sourceUrl: qd.vrdbUrl });
}

/** quick: kézi „Átnézés most” – csak a legújabb oldalak és kevés új adatlap (a kérés ne fusson sokáig); a napi teljes futást nem váltja ki. */
export async function scoutQuestNew(opts: { quick?: boolean; adds?: number } = {}): Promise<ScoutRun | null> {
  const src = await q1<{ active: boolean; cursor: number; due: boolean }>(`SELECT active, cursor, (last_run_at IS NULL OR last_run_at < now() - interval '20 hours') AS due FROM scout_sources WHERE key = 'quest_new'`);
  if (!src?.active) return null;
  const run: ScoutRun = { seen: 0, added: 0, updated: 0, excluded: 0, merges: 0, blocked: false, note: '' };
  if (!src.due) return { ...run, note: 'A vrdb.app-lista ma már lefutott (naponta egyszer).' };
  const limit = opts.adds ?? 40;
  let stop = '', cursor = src.cursor;
  const oldest = new Date(Date.now() - WATCH_DAYS * 86_400_000).toISOString().slice(0, 10);
  /** true = van még 90 napon belüli rész a következő oldalon */
  const read = async (p: number): Promise<boolean> => {
    const r = await vrdbNewPage(p);
    if (!r.ok) {
      run.blocked = refused(r.status);
      stop = run.blocked ? `A vrdb.app elutasította a lekérést (HTTP ${r.status}) – a forrás leállt. Admin kapcsolhatja vissza.`
        : r.status === 200 ? 'A vrdb.app listája más alakú lett – most nem tudom olvasni, a forrás frissítést kér.' : `A vrdb.app most nem érhető el${r.status ? ` (HTTP ${r.status})` : ''} – legközelebb újra próbálom.`;
      return false;
    }
    run.seen += r.items.length;
    await store(r.items);
    return r.items.length > 0 && r.items.some((i) => i.releaseOn >= oldest);
  };
  let more = true, page = 1;
  for (; page <= (opts.quick ? 3 : NEW_PAGES) && more && !stop; page++) more = await read(page);
  if (!opts.quick && !stop) {
    let c = more ? Math.max(cursor, NEW_PAGES + 1) : 0;
    for (let i = 0; i < BACK_PAGES && c && !stop; i++) { const go = await read(c); if (stop) break; c = go ? c + 1 : 0; }
    cursor = c;   // 0 = a 90 nap végére értünk, legközelebb elölről
  }
  // felvétel: videós → sok értékelésű → frissebb
  const rows = await q<Row>(`SELECT meta_id, name, developer, publisher, genres, release_on::text, rating, rating_count, trailer, image, vrdb_url FROM quest_new_releases
    WHERE verdict IS NULL AND release_on >= current_date - $1::int ORDER BY (trailer IS NOT NULL) DESC, rating_count DESC, release_on DESC, meta_id`, [WATCH_DAYS]);
  const settle = (r: Row, verdict: 'felveve' | 'ismert' | 'kizart', gameId: string | null) => q(`UPDATE quest_new_releases SET verdict = $2, game_id = $3 WHERE meta_id = $1`, [r.meta_id, verdict, gameId]);
  const known = new Map((await q<{ external_id: string }>(`SELECT external_id FROM game_links WHERE kind = 'quest' AND external_id = ANY($1)`, [rows.map((r) => r.meta_id)])).map((x) => [x.external_id, true]));
  let waiting = 0;
  for (const r of rows) {
    const url = metaUrlOf(r.meta_id);
    if (known.has(r.meta_id)) {
      const id = await findGameByLink(url);
      if (id && await fill(id, r)) run.updated++;
      await settle(r, 'ismert', id);
      continue;
    }
    if (MOD.test(r.name)) {
      await q(`INSERT INTO scout_excluded (source, ext_id, name, url, reason, detail) VALUES ('quest', $1, $2, $3, 'mod', 'Mod / port a neve szerint.') ON CONFLICT (source, ext_id) DO UPDATE SET seen_at = now()`, [r.meta_id, r.name, url]);
      await settle(r, 'kizart', null); run.excluded++;
      continue;
    }
    if (run.added >= limit) { waiting++; continue; }
    const same = await q<{ id: string; developer: string; publisher: string }>(`SELECT id, developer, publisher FROM games WHERE norm_name = $1 AND merged_into IS NULL AND deleted_at IS NULL AND origin <> 'versenytars' ORDER BY created_at LIMIT 5`, [normName(r.name)]);
    const hit = same.find((g) => devOverlap([g.developer, g.publisher].filter(Boolean), [r.developer, r.publisher].filter(Boolean)));
    if (hit) {
      await addLink(hit.id, url, { sourceType: 'scout', sourceRef: r.vrdb_url, sourceAt: new Date() });
      if (await fill(hit.id, r)) run.updated++;
      await settle(r, 'ismert', hit.id);
      continue;
    }
    // a bolti leírás a pontozáshoz kell; kézi indításnál kimarad, hogy a kérés rövid legyen
    const page = opts.quick || stop ? null : await questStorePage(r.meta_id, VRDB_NEW_GAP);
    const id = await createGame({ name: r.name, origin: 'scout', developer: r.developer, publisher: r.publisher, platforms: ['Quest'], vr: true, genre: r.genres.slice(0, 3).join(', ').toLowerCase(), releaseState: 'megjelent', stage: 'felderitve' });
    await addLink(id, url, { sourceType: 'scout', sourceRef: r.vrdb_url, sourceAt: new Date() });
    await write(id, r, page?.description?.slice(0, 1500) ?? null);
    await addEvent(id, { at: new Date(), kind: 'felderites', text: `Felderítve: Meta Quest – megjelent ${r.release_on} (vrdb.app-lista)`, sourceType: 'scout', sourceRef: r.vrdb_url, dedupe: 'felderites' });
    if (same[0]) { await suggestMerge(same[0].id, id, 'Azonos név, de a fejlesztő nem egyezik (vagy nincs adat) – a felderítés talált egy azonos nevű játékot.'); run.merges++; }
    await settle(r, 'felveve', id); run.added++;
  }
  // ami videó nélkül került be, és azóta lett videója a listában: pótoljuk (így magától sorra kerül)
  for (const r of await q<Row & { game_id: string }>(`SELECT n.meta_id, n.name, n.developer, n.publisher, n.genres, n.release_on::text, n.rating, n.rating_count, n.trailer, n.image, n.vrdb_url, n.game_id FROM quest_new_releases n
      JOIN games g ON g.id = n.game_id WHERE n.verdict IN ('felveve', 'ismert') AND n.trailer IS NOT NULL AND g.trailer IS NULL AND g.merged_into IS NULL AND g.deleted_at IS NULL LIMIT 100`)) if (await fill(r.game_id, r)) run.updated++;
  // régebben kézzel, Meta-linkkel felvett játék fejlesztő nélkül: a bolti oldaláról pótoljuk (futásonként legfeljebb 10)
  if (!opts.quick && !stop) for (const g of await q<{ id: string; external_id: string }>(`SELECT DISTINCT ON (g.id) g.id, l.external_id FROM games g JOIN game_links l ON l.game_id = g.id AND l.kind = 'quest' AND l.external_id IS NOT NULL
      WHERE g.origin IN ('kezi', 'csv') AND g.platform_group = 'vr' AND g.developer = '' AND g.merged_into IS NULL AND g.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM mail_threads t WHERE t.game_id = g.id) LIMIT 10`)) {
    const st = await questStorePage(g.external_id, VRDB_NEW_GAP);
    if (!st?.developer && !st?.publisher) continue;
    await q(`UPDATE games SET developer = $2, publisher = CASE WHEN publisher = '' THEN $3 ELSE publisher END, studio_size_at = NULL WHERE id = $1 AND developer = ''`, [g.id, st.developer || st.publisher, st.publisher]);
    run.updated++;
  }
  const note = `${stop ? `${stop} ` : ''}${run.seen} tételt néztem meg a vrdb.app listájában: ${run.added} új adatlap, ${run.updated} kiegészítve${run.excluded ? `, ${run.excluded} kizárva` : ''}${waiting ? `; még ${waiting} játék vár a felvételre (naponta legfeljebb 40)` : ''}.`;
  if (!opts.quick || run.blocked) await q(`UPDATE scout_sources SET last_run_at = now(), last_result = $1, cursor = $2, active = active AND NOT $3, blocked_at = CASE WHEN $3 THEN now() ELSE blocked_at END WHERE key = 'quest_new'`, [note, cursor, run.blocked]);
  return { ...run, note };
}
