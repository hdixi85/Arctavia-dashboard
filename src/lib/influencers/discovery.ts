import { audit } from '../audit';
import { q, q1 } from '../db';
import { ConflictError } from '../errors';
import { measure, median } from '../creators/util';
import { twitchChannel, twitchConfigured, twitchGet } from '../creators/twitch';
import { youtubeKey, ytChannel, ytGet, ytRecentVideos } from '../creators/youtube';
import { insertRow } from './database';
import { cleanList, DEFAULT_QUERIES, DEFAULT_TWITCH_GAMES, DISCOVERY_TARGET, linksToProfile, pacificDay, profileHandle, ytChannelUrlsIn, type XChannel } from './discovery-util';
import { HW_TERMS, normKey, scoreResults, type Channel, type Hardware } from './util';

/**
 * Mély creator-felderítés (CLAUDE.md 4. pont): a YouTube / Twitch HIVATALOS API-jával az app maga gyűjt jelölteket – AI és költség nélkül.
 *  - YouTube: videókeresés a célhardver kulcsszavaira (utolsó 90 nap); jelölt csak az a csatorna, amelynek videócíme a célhardverre utal
 *    (ez a „releváns tartalom”, linkkel, dátummal); utána csatornaadat + a legutóbbi feltöltések nézettsége a hivatalos API-ból.
 *  - Twitch: a megadott játékkategóriák (pontos név, Get Games) elmúlt havi legnézettebb VOD-jai és élő adásai → csatornák, követő / VOD-nézettség.
 *  - Lépésenként fut a háttérben (worker), a YouTube napi keretén belül; ha elfogy, másnap (PT éjfél után) magától folytatja.
 *  - A végén csatornánként rangsorol (ugyanaz a dokumentált pontozás), és a legjobb N kerül az Influencer-adatbázisba. Senkit nem keres meg.
 * YouTube-kereszthivatkozás (TikTok / Instagram / X profiloknál): lásd runCrossrefStep.
 */
export type DiscoveryParams = { targets: { youtube: number; twitch: number }; queries: string[]; twitchGames: string[]; language: string };
type Evidence = { title: string; url: string; date: string; query: string; language?: string };
export type DiscoveryProgress = {
  phase: 'yt_search' | 'yt_enrich' | 'tw_games' | 'tw_collect' | 'tw_enrich' | 'rank';
  yt: { qi: number; page: number; token: string | null; calls: number; units: number };
  tw: { games: { id: string; name: string }[]; gi: number; missing: string[] };
  waiting: string | null;
  errors: Partial<Record<Channel, string>>;
  counts: Partial<Record<Channel, number>>;
  pool: Partial<Record<Channel, number>>;
  notes: string[];
  // a találati oldal közös mezői
  done: Channel[]; current: Channel | null;
};

const MAX_PAGES = 4;            // kulcsszavanként legfeljebb 4 × 50 találat
const POOL_FACTOR = 2;          // a cél kétszereséig gyűjt / mér, ebből rangsorol
const YT_ENRICH_BATCH = 15;     // lépésenként ennyi csatorna (1 + 2 × 15 egység)
const TW_ENRICH_BATCH = 10;
const envInt = (k: string, d: number, min: number, max: number) => { const n = Number(process.env[k]); return Number.isFinite(n) && process.env[k] !== '' && process.env[k] !== undefined ? Math.min(max, Math.max(min, Math.round(n))) : d; };
/** A YouTube napi kerete (alapból): 100 keresésből 80 a felderítésé; a 10 000 egységből 4000 a felderítésé, 1000 a kereszthivatkozásé. */
export const ytLimits = () => ({ searches: envInt('YOUTUBE_DISCOVERY_DAILY_SEARCHES', 80, 0, 100), units: envInt('YOUTUBE_DISCOVERY_DAILY_UNITS', 4000, 0, 9000), xref: envInt('YOUTUBE_XREF_DAILY_UNITS', 1000, 0, 5000) });

// ---------------------------------------------------------------------------------------------
// YouTube-kvóta napló (PT nap szerint)
type Quota = { day: string; searches: number; units: number; xrefUnits: number; projectSearches?: number };
export async function ytQuota(now = new Date()): Promise<Quota> {
  const r = await q1<{ value: Quota }>(`SELECT value FROM app_settings WHERE key = 'youtube.quota'`);
  const day = pacificDay(now);
  const v = r?.value;
  return v?.day === day ? { day, searches: Number(v.searches) || 0, units: Number(v.units) || 0, xrefUnits: Number(v.xrefUnits) || 0, projectSearches: Number(v.projectSearches) || 0 }
    : { day, searches: 0, units: 0, xrefUnits: 0, projectSearches: 0 };
}
/** A közös YouTube-kvóta könyvelése (a projektkereső keresései a `searches`-be is beszámítanak – a napi 100 közös –, és külön a `projectSearches`-be). */
export async function spendYt(now: Date, d: Partial<Omit<Quota, 'day'>>) { return spend(now, d); }
async function spend(now: Date, d: Partial<Omit<Quota, 'day'>>) {
  // QA 2026-12-19: egyetlen atomi lépés (a worker párhuzamos feladatai és a webes gomb egyszerre is könyvelhet – olvasás + írás elveszítette a növelést)
  const day = (await ytQuota(now)).day;
  const add = { searches: d.searches ?? 0, units: d.units ?? 0, xrefUnits: d.xrefUnits ?? 0, projectSearches: d.projectSearches ?? 0 };
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('youtube.quota', jsonb_build_object('day', $1::text, 'searches', $2::int, 'units', $3::int, 'xrefUnits', $4::int, 'projectSearches', $5::int), now())
    ON CONFLICT (key) DO UPDATE SET updated_at = now(), value = CASE WHEN app_settings.value->>'day' = $1 THEN jsonb_build_object('day', $1::text,
      'searches', coalesce((app_settings.value->>'searches')::int, 0) + $2, 'units', coalesce((app_settings.value->>'units')::int, 0) + $3,
      'xrefUnits', coalesce((app_settings.value->>'xrefUnits')::int, 0) + $4, 'projectSearches', coalesce((app_settings.value->>'projectSearches')::int, 0) + $5)
      ELSE EXCLUDED.value END`, [day, add.searches, add.units, add.xrefUnits, add.projectSearches]);
}
const quotaExceeded = (e: unknown) => /\b403\b/.test((e as Error).message) && /quota/i.test((e as Error).message);

// ---------------------------------------------------------------------------------------------
export async function requestDiscovery(input: { hardware: Hardware; target?: number; queries?: string; twitchGames?: string; language?: string }, userId: string): Promise<string> {
  const hw = input.hardware;
  const yt = !!youtubeKey(), tw = twitchConfigured();
  if (!yt && !tw) throw new ConflictError('NO_KEY', 'A felderítéshez YouTube-kulcs (YOUTUBE_API_KEY) vagy Twitch-kulcs (TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET) kell a Renderben.');
  if (await q1(`SELECT 1 FROM influencer_searches WHERE kind = 'api' AND status = 'sorban'`)) throw new ConflictError('BUSY', 'Már fut egy felderítés – várd meg, amíg elkészül.');
  const target = Math.min(200, Math.max(5, Math.round(input.target ?? DISCOVERY_TARGET[hw])));
  const queries = input.queries === undefined ? DEFAULT_QUERIES[hw] : cleanList(input.queries, 12);
  const games = input.twitchGames === undefined ? DEFAULT_TWITCH_GAMES[hw] : cleanList(input.twitchGames, 15);
  const channels: Channel[] = [...(yt && queries.length ? ['youtube' as const] : []), ...(tw && games.length ? ['twitch' as const] : [])];
  if (!channels.length) throw new ConflictError('NOTHING', yt ? 'Adj meg legalább egy YouTube-kulcsszót.' : 'Adj meg legalább egy Twitch-kategóriát (a YouTube-kulcs még nincs beállítva).');
  const language = /^[a-z]{2}$/.test(input.language ?? '') ? input.language! : 'en';
  const params: DiscoveryParams = { targets: { youtube: target, twitch: target }, queries, twitchGames: games, language };
  const progress: DiscoveryProgress = { phase: channels[0] === 'youtube' ? 'yt_search' : 'tw_games', yt: { qi: 0, page: 0, token: null, calls: 0, units: 0 }, tw: { games: [], gi: 0, missing: [] },
    waiting: null, errors: {}, counts: {}, pool: {}, notes: [], done: [], current: channels[0] };
  const r = await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, language, per_channel, status, kind, label, demo, params, progress, created_by, started_at)
    VALUES ($1,$2,$3,$4,'sorban','api',$5,false,$6,$7,$8,now()) RETURNING id`,
  [hw, channels, language, target, 'Mély felderítés (hivatalos API)', JSON.stringify(params), JSON.stringify(progress), userId]);
  await audit({ userId, action: 'influencer_discovery_requested', entityType: 'influencer_search', entityId: r!.id, details: { hardware: hw, channels, target } });
  return r!.id;
}

type S = { id: string; hardware: Hardware; channels: Channel[]; params: DiscoveryParams; progress: DiscoveryProgress; quota_units: number };
async function save(s: S) {
  await q(`UPDATE influencer_searches SET progress = $2, quota_units = $3 WHERE id = $1`, [s.id, JSON.stringify(s.progress), s.quota_units]);
}
async function addCandidate(searchId: string, ch: 'youtube' | 'twitch', extId: string, name: string, login: string | null, ev: Evidence) {
  await q(`INSERT INTO influencer_candidates (search_id, channel, ext_id, name, login, evidence) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (search_id, channel, ext_id) DO UPDATE SET evidence = CASE
      WHEN jsonb_array_length(influencer_candidates.evidence) >= 5 OR influencer_candidates.evidence @> jsonb_build_array(jsonb_build_object('url', $7::text)) THEN influencer_candidates.evidence
      ELSE influencer_candidates.evidence || $6 END`,
  [searchId, ch, extId, name.slice(0, 200), login, JSON.stringify([ev]), ev.url]);
}
const poolSize = async (id: string, ch: string) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM influencer_candidates WHERE search_id = $1 AND channel = $2`, [id, ch]))!.n;
const enrichedSize = async (id: string, ch: string) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM influencer_candidates WHERE search_id = $1 AND channel = $2 AND enriched_at IS NOT NULL`, [id, ch]))!.n;
function nextChannelPhase(s: S, after: 'youtube' | 'twitch') {
  if (!s.progress.done.includes(after)) s.progress.done.push(after);
  if (after === 'youtube' && s.channels.includes('twitch')) { s.progress.phase = 'tw_games'; s.progress.current = 'twitch'; }
  else { s.progress.phase = 'rank'; s.progress.current = null; }
}

/** Worker: a futó felderítés egy lépése. true = dolgozott (van még mit csinálni), false = nincs mit / várni kell. */
export async function runDiscoveryStep(now = new Date()): Promise<boolean> {
  const s = await q1<S>(`SELECT id, hardware, channels, params, progress, quota_units FROM influencer_searches WHERE kind = 'api' AND status = 'sorban' ORDER BY created_at LIMIT 1`);
  if (!s) return false;
  const p = s.progress, lim = ytLimits();
  p.waiting = null;
  try {
    if (p.phase === 'yt_search') {
      if (!youtubeKey()) { p.errors.youtube = 'A YouTube-kulcs közben megszűnt.'; nextChannelPhase(s, 'youtube'); await save(s); return true; }
      const target = s.params.targets.youtube;
      if (p.yt.qi >= s.params.queries.length || (await poolSize(s.id, 'youtube')) >= target * POOL_FACTOR) { p.phase = 'yt_enrich'; await save(s); return true; }
      const qz = await ytQuota(now);
      if (qz.searches - (qz.projectSearches ?? 0) >= lim.searches || qz.searches >= 100) { p.waiting = 'A mai YouTube-keresési keret elfogyott – holnap (csendes-óceáni éjfél után) magától folytatja.'; await save(s); return false; }
      const query = s.params.queries[p.yt.qi];
      const after = new Date(now.getTime() - 90 * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      let r: { nextPageToken?: string; items?: { id?: { videoId?: string }; snippet?: { channelId?: string; channelTitle?: string; title?: string; publishedAt?: string } }[] };
      try {
        r = await ytGet(`/search?part=snippet&type=video&maxResults=50&order=relevance&publishedAfter=${encodeURIComponent(after)}&relevanceLanguage=${s.params.language}&q=${encodeURIComponent(query)}${p.yt.token ? `&pageToken=${encodeURIComponent(p.yt.token)}` : ''}`);
      } catch (e) {
        await spend(now, { searches: 1 });
        if (quotaExceeded(e)) { p.waiting = 'A YouTube napi kerete elfogyott – holnap magától folytatja.'; await save(s); return false; }
        p.notes = [...p.notes, `„${query}”: ${(e as Error).message.slice(0, 120)}`].slice(-8);
        p.yt.qi++; p.yt.page = 0; p.yt.token = null; await save(s); return true;
      }
      await spend(now, { searches: 1 });
      p.yt.calls++;
      for (const it of r.items ?? []) {
        const cid = it.snippet?.channelId, vid = it.id?.videoId, title = (it.snippet?.title ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
        if (!cid || !vid || !title || !HW_TERMS[s.hardware].test(title)) continue;   // csak célhardveres videócím számít bizonyítéknak
        await addCandidate(s.id, 'youtube', cid, it.snippet?.channelTitle ?? '', null, { title: title.slice(0, 200), url: `https://www.youtube.com/watch?v=${vid}`, date: (it.snippet?.publishedAt ?? '').slice(0, 10), query });
      }
      if (r.nextPageToken && p.yt.page + 1 < MAX_PAGES) { p.yt.page++; p.yt.token = r.nextPageToken; } else { p.yt.qi++; p.yt.page = 0; p.yt.token = null; }
      p.pool.youtube = await poolSize(s.id, 'youtube');
      await save(s); return true;
    }
    if (p.phase === 'yt_enrich') {
      const target = s.params.targets.youtube;
      const todo = await q<{ ext_id: string; evidence: Evidence[] }>(`SELECT ext_id, evidence FROM influencer_candidates WHERE search_id = $1 AND channel = 'youtube' AND enriched_at IS NULL
        ORDER BY jsonb_array_length(evidence) DESC, created_at LIMIT $2`, [s.id, YT_ENRICH_BATCH]);
      if (!todo.length || (await enrichedSize(s.id, 'youtube')) >= target * POOL_FACTOR) { nextChannelPhase(s, 'youtube'); await save(s); return true; }
      const qz = await ytQuota(now);
      if (qz.units + 1 + 2 * todo.length > lim.units) { p.waiting = 'A mai YouTube-keret (mérés) elfogyott – holnap (csendes-óceáni éjfél után) magától folytatja.'; await save(s); return false; }
      let units = 0;
      try {
        type CR = { items?: { id: string; snippet: { title: string; description?: string; defaultLanguage?: string; country?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] };
        const cr = await ytGet<CR>(`/channels?part=snippet,statistics,contentDetails&maxResults=50&id=${todo.map((t) => t.ext_id).join(',')}`);
        units++;
        for (const t of todo) {
          const c = cr.items?.find((x) => x.id === t.ext_id);
          let data: Record<string, unknown> = { missing: true };
          if (c) {
            const uploads = c.contentDetails?.relatedPlaylists?.uploads ?? null;
            const vids = uploads ? await ytRecentVideos(uploads) : [];
            if (uploads) units += 2;
            const main = [...measure(vids.map((v) => ({ id: v.id, format: v.format, publishedAt: v.publishedAt, views: v.views, title: v.title }))).sort((a, b) => b.sampleN - a.sampleN)][0];
            const recent = vids.filter((v) => now.getTime() - v.publishedAt.getTime() <= 90 * 86400_000);
            data = {
              title: c.snippet.title, description: (c.snippet.description ?? '').slice(0, 1000), language: (c.snippet.defaultLanguage ?? '').slice(0, 10),
              subscribers: c.statistics?.hiddenSubscriberCount || c.statistics?.subscriberCount === undefined ? null : Number(c.statistics.subscriberCount),
              avg: main?.sampleN ? main.avg : null, median: main?.sampleN ? main.median : null, sampleN: main?.sampleN ?? null, format: main?.format ?? null,
              lastUpload: vids.length ? vids.map((v) => v.publishedAt).sort((a, b) => b.getTime() - a.getTime())[0].toISOString().slice(0, 10) : null,
              titleShare: recent.length ? recent.filter((v) => HW_TERMS[s.hardware].test(v.title)).length / recent.length : null,
            };
          }
          await q(`UPDATE influencer_candidates SET data = $3, enriched_at = now() WHERE search_id = $1 AND channel = 'youtube' AND ext_id = $2`, [s.id, t.ext_id, JSON.stringify(data)]);
        }
      } catch (e) {
        await spend(now, { units }); s.quota_units += units; p.yt.units += units;
        if (quotaExceeded(e)) { p.waiting = 'A YouTube napi kerete elfogyott – holnap magától folytatja.'; await save(s); return false; }
        p.errors.youtube = `Mérés: ${(e as Error).message.slice(0, 160)}`; nextChannelPhase(s, 'youtube'); await save(s); return true;
      }
      await spend(now, { units }); s.quota_units += units; p.yt.units += units;
      await save(s); return true;
    }
    if (p.phase === 'tw_games') {
      if (!twitchConfigured()) { p.errors.twitch = 'A Twitch-kulcs közben megszűnt.'; nextChannelPhase(s, 'twitch'); await save(s); return true; }
      const g = await twitchGet<{ data: { id: string; name: string }[] }>(`/games?${s.params.twitchGames.map((n) => `name=${encodeURIComponent(n)}`).join('&')}`);
      if (!g.ok) { p.errors.twitch = `Twitch-kategóriák lekérése: HTTP ${g.status}`; nextChannelPhase(s, 'twitch'); await save(s); return true; }
      p.tw.games = (g.j?.data ?? []).map((x) => ({ id: x.id, name: x.name }));
      p.tw.missing = s.params.twitchGames.filter((n) => !p.tw.games.some((x) => x.name.toLowerCase() === n.toLowerCase()));
      p.phase = p.tw.games.length ? 'tw_collect' : 'rank';
      if (!p.tw.games.length) { p.errors.twitch = 'Egyik megadott Twitch-kategória sem található (a névnek pontosan egyeznie kell).'; nextChannelPhase(s, 'twitch'); }
      await save(s); return true;
    }
    if (p.phase === 'tw_collect') {
      const target = s.params.targets.twitch;
      if (p.tw.gi >= p.tw.games.length || (await poolSize(s.id, 'twitch')) >= target * POOL_FACTOR * 1.5) { p.phase = 'tw_enrich'; await save(s); return true; }
      const game = p.tw.games[p.tw.gi];
      const v = await twitchGet<{ data: { user_id: string; user_login: string; user_name: string; title: string; url: string; created_at: string; language?: string }[] }>(
        `/videos?game_id=${game.id}&period=month&sort=views&first=100&language=${s.params.language}`);
      const st = await twitchGet<{ data: { user_id: string; user_login: string; user_name: string; title: string; started_at: string; language?: string }[] }>(`/streams?game_id=${game.id}&first=100`);
      if (!v.ok && !st.ok) p.notes = [...p.notes, `Twitch „${game.name}”: HTTP ${v.status}`].slice(-8);
      for (const x of v.j?.data ?? []) await addCandidate(s.id, 'twitch', x.user_id, x.user_name, x.user_login, { title: (x.title || game.name).slice(0, 200), url: x.url, date: x.created_at.slice(0, 10), query: `Twitch: ${game.name}`, language: x.language });
      for (const x of (st.j?.data ?? []).filter((y) => !y.language || y.language === s.params.language)) await addCandidate(s.id, 'twitch', x.user_id, x.user_name, x.user_login, { title: (x.title || game.name).slice(0, 200), url: `https://www.twitch.tv/${x.user_login}`, date: x.started_at.slice(0, 10), query: `Twitch: ${game.name} (élő)`, language: x.language });
      p.tw.gi++;
      p.pool.twitch = await poolSize(s.id, 'twitch');
      await save(s); return true;
    }
    if (p.phase === 'tw_enrich') {
      const target = s.params.targets.twitch;
      const todo = await q<{ ext_id: string; login: string }>(`SELECT ext_id, login FROM influencer_candidates WHERE search_id = $1 AND channel = 'twitch' AND enriched_at IS NULL
        ORDER BY jsonb_array_length(evidence) DESC, created_at LIMIT $2`, [s.id, TW_ENRICH_BATCH]);
      if (!todo.length || (await enrichedSize(s.id, 'twitch')) >= target * POOL_FACTOR) { nextChannelPhase(s, 'twitch'); await save(s); return true; }
      for (const t of todo) {
        let data: Record<string, unknown> = { missing: true };
        try {
          const c = await twitchChannel(t.login);
          if (c) {
            const recent = c.vods.filter((x) => now.getTime() - x.createdAt.getTime() <= 90 * 86400_000 && now.getTime() - x.createdAt.getTime() >= 7 * 86400_000);
            data = { title: c.name, login: c.login, followers: c.followers, avg: recent.length ? Math.round(recent.reduce((a, x) => a + x.views, 0) / recent.length) : null,
              median: recent.length ? Math.round(median(recent.map((x) => x.views))!) : null, sampleN: recent.length || null,
              lastUpload: c.vods.length ? c.vods.map((x) => x.createdAt).sort((a, b) => b.getTime() - a.getTime())[0].toISOString().slice(0, 10) : null };
          }
        } catch (e) { data = { missing: true, error: (e as Error).message.slice(0, 120) }; }
        await q(`UPDATE influencer_candidates SET data = $3, enriched_at = now() WHERE search_id = $1 AND channel = 'twitch' AND ext_id = $2`, [s.id, t.ext_id, JSON.stringify(data)]);
      }
      await save(s); return true;
    }
    // rang: csatornánként pontozás, a legjobb N az adatbázisba
    for (const ch of s.channels) {
      const target = ch === 'youtube' ? s.params.targets.youtube : s.params.targets.twitch;
      const cands = (await q<{ ext_id: string; name: string; login: string | null; evidence: Evidence[]; data: Record<string, unknown> | null }>(
        `SELECT ext_id, name, login, evidence, data FROM influencer_candidates WHERE search_id = $1 AND channel = $2 AND enriched_at IS NOT NULL`, [s.id, ch]))
        .filter((c) => c.data && !c.data.missing);
      const drafts = cands.map((c) => draftOf(ch as 'youtube' | 'twitch', c, now));
      const scores = scoreResults(drafts.map((d, i) => ({ key: normKey(ch, d.url, d.name), channel: ch, relevanceCount: cands[i].evidence.length,
        titleShare: typeof cands[i].data!.titleShare === 'number' ? cands[i].data!.titleShare as number : null, followers: d.followers, avgViews: d.avg_views,
        lastActivity: d.last_activity ? new Date(d.last_activity) : null, language: d.language })), { language: s.params.language, now });
      const ranked = drafts.map((d) => ({ d, sc: scores.find((x) => x.key === normKey(ch, d.url, d.name))! }))
        .sort((a, b) => (b.sc.score ?? -1) - (a.sc.score ?? -1) || (b.d.followers ?? -1) - (a.d.followers ?? -1)).slice(0, target);
      for (const x of ranked) await insertRow(s.id, x.d, x.sc);
      p.counts[ch] = ranked.length;
    }
    p.current = null;
    await q(`DELETE FROM influencer_candidates WHERE search_id = $1`, [s.id]);
    const allFailed = s.channels.every((c) => p.errors[c]) && !Object.values(p.counts).some(Boolean);
    await q(`UPDATE influencer_searches SET status = $2, progress = $3, finished_at = now(), error = $4 WHERE id = $1`,
      [s.id, allFailed ? 'hiba' : 'kesz', JSON.stringify(p), allFailed ? Object.values(p.errors)[0] ?? 'Ismeretlen hiba' : null]);
    return true;
  } catch (e) {
    // váratlan hiba: a lépés megismételhető; a hibát jelezzük, de nem állunk le végleg (pl. hálózat)
    p.notes = [...p.notes, `Hiba (${p.phase}): ${(e as Error).message.slice(0, 120)}`].slice(-8);
    await save(s);
    return false;
  }
}

function draftOf(ch: 'youtube' | 'twitch', c: { ext_id: string; name: string; login: string | null; evidence: Evidence[]; data: Record<string, unknown> | null }, now: Date) {
  const d = c.data!;
  const num = (k: string) => (typeof d[k] === 'number' ? d[k] as number : null);
  const url = ch === 'youtube' ? `https://www.youtube.com/channel/${c.ext_id}` : `https://www.twitch.tv/${(d.login as string) ?? c.login}`;
  const desc = typeof d.description === 'string' ? d.description : '';
  const mail = ch === 'youtube' ? /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(desc)?.[0] : undefined;
  const langs = c.evidence.map((e) => e.language).filter((x): x is string => !!x);
  const language = ch === 'youtube' ? String(d.language ?? '') : langs.sort((a, b) => langs.filter((x) => x === b).length - langs.filter((x) => x === a).length)[0] ?? '';
  const followers = ch === 'youtube' ? num('subscribers') : num('followers');
  const ev = [...c.evidence].sort((a, b) => b.date.localeCompare(a.date));
  return {
    channel: ch as Channel, name: String(d.title || c.name).slice(0, 200), url, url_checked: true,
    followers, followers_official: followers !== null, followers_source: followers !== null ? url : null, followers_quote: followers !== null ? (ch === 'youtube' ? 'YouTube API' : 'Twitch API') : null,
    followers_at: followers !== null ? now.toISOString() : null,
    avg_views: num('avg'), median_views: num('median'), sample_n: num('sampleN'),
    views_note: num('sampleN') ? (ch === 'youtube' ? `YouTube API, utolsó 90 nap, ${d.format === 'short' ? 'Shorts' : d.format === 'live' ? 'élő' : 'hosszú'} videók` : 'Twitch API, VOD-ok, utolsó 90 nap') : 'nem mért',
    last_activity: typeof d.lastUpload === 'string' ? d.lastUpload : ev[0]?.date || null,
    relevance: ev.slice(0, 3).map((e) => ({ title: e.title, url: e.url, date: e.date })),
    contacts: mail ? [{ kind: 'email', value: mail, source: `${url} (csatornaleírás)` }] : [],
    sources: ev.slice(0, 5).map((e) => ({ title: `${ch === 'youtube' ? 'YouTube Data API – keresés' : 'Twitch API'}: „${e.query}”`, url: e.url })),
    language: language.slice(0, 10),
    topics: `Mély felderítés (${ch === 'youtube' ? 'YouTube' : 'Twitch'} API): ${[...new Set(c.evidence.map((e) => e.query))].join(', ')}`.slice(0, 600), tags: [] as string[],
  };
}

// ---------------------------------------------------------------------------------------------
// YouTube-kereszthivatkozás: TikTok / Instagram / X profil → YouTube-csatorna
export type YtLink = { status: 'megerositett' | 'nem_megerositett' | 'nincs'; at: string; url?: string; title?: string; channelId?: string; how?: string; evidence?: string;
  subscribers?: number | null; avgViews?: number | null; medianViews?: number | null; sampleN?: number | null; viewsNote?: string; lastUpload?: string | null };
let xrefPausedUntil = 0;
export function resetCrossrefPauseForTests() { xrefPausedUntil = 0; }

/**
 * Megerősített csak akkor, ha a YouTube-csatorna leírása a profil linkjére hivatkozik (pl. „tiktok.com/@nev”). Ilyenkor a YouTube-számok
 * (hivatalos API) is megjelennek. Azonos felhasználónév egyedül: „nem megerősített” – szám nélkül, csak link. A forrásban talált
 * YouTube-link (lehet egy listázó csatornáé is) csak visszahivatkozással számít.
 * 30 naponként újraellenőriz. Kulcs nélkül nem fut. A napi egység-keret külön (YOUTUBE_XREF_DAILY_UNITS).
 */
export async function runCrossrefStep(now = new Date(), limit = 8): Promise<number> {
  if (!youtubeKey() || Date.now() < xrefPausedUntil) return 0;
  const lim = ytLimits();
  const rows = await q<{ channel: XChannel; norm_key: string; url: string | null; contacts: { value: string; source: string }[]; sources: { url: string }[]; relevance: { url: string }[] }>(
    `SELECT * FROM (SELECT DISTINCT ON (r.channel, r.norm_key) r.channel, r.norm_key, r.url, r.contacts, r.sources, r.relevance, r.yt_checked_at
       FROM influencer_results r JOIN influencer_searches s ON s.id = r.search_id
      WHERE NOT s.demo AND r.channel IN ('tiktok', 'instagram', 'x') ORDER BY r.channel, r.norm_key, r.created_at DESC) x
     WHERE yt_checked_at IS NULL OR yt_checked_at < $1::timestamptz - interval '30 days' ORDER BY yt_checked_at NULLS FIRST LIMIT $2`, [now.toISOString(), limit]);
  let done = 0;
  for (const r of rows) {
    const qz = await ytQuota(now);
    if (qz.xrefUnits + 3 > lim.xref) break;
    const handle = profileHandle(r.channel, r.url);
    const fromSources = ytChannelUrlsIn([...r.contacts.flatMap((c) => [c.value, c.source]), ...r.sources.map((x) => x.url), ...r.relevance.map((x) => x.url)]);
    const cands = [...fromSources, ...(handle ? [`@${handle}`] : [])].slice(0, 3);
    let units = 0;
    let link: YtLink = { status: 'nincs', at: now.toISOString(), how: handle ? 'nincs ilyen YouTube-csatorna' : 'a profil-linkből nem olvasható ki felhasználónév' };
    try {
      let weak: YtLink | null = null;
      for (const c of cands) {
        const yt = await ytChannel(c);
        units++;
        if (!yt) continue;
        const ev = handle ? linksToProfile(r.channel, handle, yt.description) : null;
        if (ev) {
          const vids = yt.uploads ? await ytRecentVideos(yt.uploads) : [];
          if (yt.uploads) units += 2;
          const main = [...measure(vids.map((v) => ({ id: v.id, format: v.format, publishedAt: v.publishedAt, views: v.views, title: v.title }))).sort((a, b) => b.sampleN - a.sampleN)][0];
          link = { status: 'megerositett', at: now.toISOString(), url: yt.url, title: yt.title, channelId: yt.id, how: c.startsWith('@') ? 'azonos felhasználónév + visszahivatkozás' : 'a forrásban talált link + visszahivatkozás',
            evidence: `A YouTube-csatorna leírásában: „${ev}”`, subscribers: yt.subscribers, avgViews: main?.sampleN ? main.avg : null, medianViews: main?.sampleN ? main.median : null, sampleN: main?.sampleN ?? null,
            viewsNote: main?.sampleN ? `YouTube API, utolsó 90 nap, ${main.format === 'short' ? 'Shorts' : main.format === 'live' ? 'élő' : 'hosszú'} videók` : 'nem mért',
            lastUpload: vids.length ? vids.map((v) => v.publishedAt).sort((a, b) => b.getTime() - a.getTime())[0].toISOString().slice(0, 10) : null };
          weak = null;
          break;
        }
        // a forrásban talált link lehet egy listázó / más csatornáé is → csak visszahivatkozással számít; „nem megerősített” csak az azonos felhasználónév
        if (c.startsWith('@')) weak ??= { status: 'nem_megerositett', at: now.toISOString(), url: yt.url, title: yt.title, channelId: yt.id, how: 'azonos felhasználónév – a csatorna leírása nem hivatkozik a profilra' };
      }
      if (weak && link.status === 'nincs') link = weak;
    } catch (e) {
      await spend(now, { xrefUnits: units });
      xrefPausedUntil = Date.now() + 60 * 60_000;   // API-hiba (pl. kvóta): egy órát vár, a sor ellenőrizetlen marad
      if (!quotaExceeded(e)) console.error(new Date().toISOString(), 'YouTube-kereszthivatkozás hiba:', (e as Error).message.slice(0, 160));
      break;
    }
    await spend(now, { xrefUnits: units });
    await q(`UPDATE influencer_results SET yt_link = $3, yt_checked_at = $4 WHERE channel = $1 AND norm_key = $2`, [r.channel, r.norm_key, JSON.stringify(link), now.toISOString()]);
    done++;
  }
  return done;
}

/** A futó felderítés (ha van) – a kereső oldal jelzéséhez. */
export async function activeDiscovery(): Promise<{ id: string; hardware: string } | null> {
  return q1<{ id: string; hardware: string }>(`SELECT id, hardware FROM influencer_searches WHERE kind = 'api' AND status = 'sorban' ORDER BY created_at LIMIT 1`);
}
