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
  const id = same?.id ?? await createGame({ name, origin, developer: extra.developer, platforms: extra.platforms, genre: extra.genre, vr: /meta\.com|oculus\.com/.test(url) });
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
