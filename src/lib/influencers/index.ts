import { aiProvider, externalActive } from '../ai/index';
import { AIError } from '../ai/anthropic';
import { audit } from '../audit';
import { q, q1 } from '../db';
import { ConflictError } from '../errors';
import { measure, median } from '../creators/util';
import { twitchChannel, twitchConfigured } from '../creators/twitch';
import { youtubeKey, ytChannel, ytRecentVideos } from '../creators/youtube';
import { researchChannel, type Candidates, type Src } from './ai';
import {
  CHANNEL_LABEL, CHANNELS, contactSeen, HW_TERMS, isEmail, normKey, profileFromHandle, scoreResults, urlFitsChannel, verifiedCount,
  type Channel, type Hardware, type ScoreInput,
} from './util';

/**
 * Influencer-kereső: a megadott célhardverhez és csatornákhoz a netről gyűjt jelölteket (webes keresés, forrással), ellenőrzi a számokat
 * (YouTube / Twitch: hivatalos API, ha van kulcs; máshol csak forrásban szó szerint idézett szám), és csatornánként rangsorol.
 * Senkit nem keres meg, semmit nem küld. Kulcs nélkül (demó) csak jelölt mintaadat készül, „DEMÓ” felirattal.
 */
export type SearchRow = { id: string; kind?: 'kereses' | 'import' | 'api'; params?: { targets?: { youtube: number; twitch: number }; queries?: string[]; twitchGames?: string[] }; quota_units?: number; label?: string; hardware: Hardware; channels: Channel[]; language: string; per_channel: number; refresh_known: boolean; status: 'sorban' | 'fut' | 'kesz' | 'hiba' | 'chatre_var'; external?: boolean; game_id?: string | null;
  progress: { phase?: string; waiting?: string | null; pool?: Partial<Record<Channel, number>>; notes?: string[]; tw?: { missing?: string[] }; done?: Channel[]; current?: Channel | null; errors?: Partial<Record<Channel, string>>; counts?: Partial<Record<Channel, number>>; filtered?: Partial<Record<Channel, number>>; known?: Partial<Record<Channel, number>> };
  error: string | null; demo: boolean; searches: number; cost_usd: string; created_at: string; started_at: string | null; finished_at: string | null; results?: number };
export type ResultRow = { id: string; search_id: string; channel: Channel; name: string; url: string | null; url_checked: boolean; followers: number | null; followers_official: boolean;
  followers_source: string | null; followers_quote: string | null; followers_at: string | null; avg_views: number | null; median_views: number | null; sample_n: number | null; views_note: string;
  last_activity: string | null; relevance: { title: string; url: string; date: string }[]; contacts: { kind: string; value: string; source: string }[]; sources: { title: string; url: string }[];
  language: string; score: number | null; confidence: string; parts: { key: string; label: string; weight: number; value: number | null }[]; why: string; known: boolean; first_seen_at: string | null;
  yt_link?: import('./discovery').YtLink | null };

export async function requestSearch(input: { hardware: Hardware; channels: Channel[]; language: string; perChannel: number; refreshKnown?: boolean; gameId?: string | null }, userId: string): Promise<string> {
  const channels = CHANNELS.filter((c) => input.channels.includes(c));
  if (!channels.length) throw new ConflictError('NO_CHANNEL', 'Válassz legalább egy csatornát.');
  const busy = await q1(`SELECT 1 FROM influencer_searches WHERE status IN ('sorban', 'fut') AND kind <> 'api' AND created_at > now() - interval '1 hour'`);
  if (busy) throw new ConflictError('BUSY', 'Már fut egy keresés – várd meg, amíg elkészül.');
  if (externalActive()) {
    // külső AI mód: az app nem keres (nincs API-költség) – a kérés a chatre vár, a chat futtatja és betöltési kulccsal tölti be
    // a játékhoz illő creatorok (Dani 2026-12-18: YouTuber-felkutatás a saját játékunkhoz) – a chat a játék adataival keres
    const gameId = input.gameId && await q1(`SELECT 1 FROM games WHERE id = $1 AND merged_into IS NULL AND deleted_at IS NULL`, [input.gameId]) ? input.gameId : null;
    const w = await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, language, per_channel, refresh_known, demo, external, status, created_by, game_id)
      VALUES ($1,$2,$3,$4,$5,false,true,'chatre_var',$6,$7) RETURNING id`,
      [input.hardware, channels, (input.language || 'en').slice(0, 10), Math.min(100, Math.max(5, Math.round(input.perChannel || 30))), !!input.refreshKnown, userId, gameId]);
    await audit({ userId, action: 'influencer_search_requested', entityType: 'influencer_search', entityId: w!.id, details: { hardware: input.hardware, channels, external: true } });
    return w!.id;
  }
  const demo = aiProvider().name !== 'anthropic';
  const r = await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, language, per_channel, refresh_known, demo, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [input.hardware, channels, (input.language || 'en').slice(0, 10), Math.min(50, Math.max(5, Math.round(input.perChannel || 30))), !!input.refreshKnown, demo, userId]);
  await audit({ userId, action: 'influencer_search_requested', entityType: 'influencer_search', entityId: r!.id, details: { hardware: input.hardware, channels } });
  if (demo) await runNextInfluencerSearch();   // demóban azonnal (nincs webes keresés); élesben a háttérfolyamat futtatja
  return r!.id;
}

/** Worker: a következő sorban álló keresés lefuttatása (csatornánként; egy csatorna hibája nem állítja meg a többit). */
export async function runNextInfluencerSearch(): Promise<string | null> {
  const s = await q1<SearchRow>(`UPDATE influencer_searches SET status = 'fut', started_at = now(), progress = '{}'
    WHERE id = (SELECT id FROM influencer_searches WHERE status = 'sorban' AND kind = 'kereses' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if (!s) return null;
  const progress: SearchRow['progress'] = { done: [], errors: {}, counts: {}, filtered: {}, known: {} };
  let searches = 0, usd = 0;
  for (const ch of s.channels) {
    progress.current = ch;
    await q(`UPDATE influencer_searches SET progress = $2 WHERE id = $1`, [s.id, JSON.stringify(progress)]);
    try {
      let rows: Draft[];
      let filtered = 0;
      const extra = new Map<string, { titleShare: number | null }>();
      // akit egy korábbi keresésben már megtaláltunk (ugyanerre a csatornára és célhardverre)
      const prev = await q<{ norm_key: string; name: string; first: string }>(`SELECT r.norm_key, min(r.name) AS name, min(r.created_at) AS first FROM influencer_results r
        JOIN influencer_searches x ON x.id = r.search_id WHERE r.channel = $1 AND x.hardware = $2 AND r.search_id <> $3 GROUP BY r.norm_key`, [ch, s.hardware, s.id]);
      const firstSeen = new Map<string, string>();
      for (const p of prev) { firstSeen.set(p.norm_key, p.first); firstSeen.set(normKey(ch, null, p.name), p.first); }
      if (s.demo) rows = demoRows(ch, s.hardware);
      else {
        // „csak újak” módban az ismerteket ki sem kérjük, hogy a helyükre újakat találjon
        const r = await researchChannel(ch, s.hardware, s.language, s.per_channel, s.refresh_known ? [] : [...new Set(prev.map((p) => p.name))]);
        searches += r.usage.searches; usd += r.usage.usd;
        const b = buildRows(ch, r.candidates, r.sources);
        rows = b.rows; filtered = b.filtered;
      }
      const knownAt = (row: { url: string | null; name: string }) => firstSeen.get(normKey(ch, row.url, row.name)) ?? firstSeen.get(normKey(ch, null, row.name)) ?? null;
      const before = rows.length;
      if (!s.refresh_known) rows = rows.filter((row) => !knownAt(row));
      progress.known![ch] = s.refresh_known ? rows.filter((row) => knownAt(row)).length : before - rows.length;
      rows = rows.slice(0, s.per_channel);
      for (const row of rows) extra.set(normKey(ch, row.url, row.name), await verifyOfficial(ch, s.hardware, row));
      const scores = scoreResults(rows.map((row) => ({
        key: normKey(ch, row.url, row.name), channel: ch, relevanceCount: row.relevance.length, titleShare: extra.get(normKey(ch, row.url, row.name))?.titleShare ?? null,
        followers: row.followers, avgViews: row.avg_views, lastActivity: row.last_activity ? new Date(row.last_activity) : null, language: row.language,
      }) satisfies ScoreInput), { language: s.language });
      for (const row of rows) {
        const key = normKey(ch, row.url, row.name);
        const sc = scores.find((x) => x.key === key)!;
        await q(`INSERT INTO influencer_results (search_id, channel, name, url, url_checked, norm_key, followers, followers_official, followers_source, followers_quote, followers_at,
            avg_views, median_views, sample_n, views_note, last_activity, relevance, contacts, sources, language, score, confidence, parts, why, known, first_seen_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) ON CONFLICT (search_id, channel, norm_key) DO NOTHING`,
        [s.id, ch, row.name.slice(0, 200), row.url, row.url_checked, key, row.followers, row.followers_official, row.followers_source, row.followers_quote, row.followers_at,
          row.avg_views, row.median_views, row.sample_n, row.views_note, row.last_activity, JSON.stringify(row.relevance), JSON.stringify(row.contacts), JSON.stringify(row.sources),
          row.language, sc.score, sc.confidence, JSON.stringify(sc.parts), sc.why, !!knownAt(row), knownAt(row)]);
      }
      progress.counts![ch] = rows.length; progress.filtered![ch] = filtered;
    } catch (e) {
      progress.errors![ch] = (e instanceof AIError ? e.message : (e as Error).message).slice(0, 300);
    }
    progress.done!.push(ch);
  }
  progress.current = null;
  const allFailed = s.channels.every((c) => progress.errors![c]);
  await q(`UPDATE influencer_searches SET status = $2, progress = $3, searches = $4, cost_usd = $5, finished_at = now(), error = $6 WHERE id = $1`,
    [s.id, allFailed ? 'hiba' : 'kesz', JSON.stringify(progress), searches, usd, allFailed ? Object.values(progress.errors!)[0] ?? 'Ismeretlen hiba' : null]);
  return s.id;
}

/** Beragadt futás (pl. újraindult a háttérfolyamat) → hiba, hogy újra lehessen indítani. */
export async function failStaleSearches(): Promise<number> {
  return (await q(`UPDATE influencer_searches SET status = 'hiba', error = 'A keresés megszakadt (időtúllépés) – indítsd újra.', finished_at = now()
    WHERE status = 'fut' AND started_at < now() - interval '45 minutes' RETURNING id`)).length;
}

type Draft = Omit<ResultRow, 'id' | 'search_id' | 'score' | 'confidence' | 'parts' | 'why' | 'known' | 'first_seen_at'>;
const dateOk = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(new Date(d).getTime()) && new Date(d) <= new Date(Date.now() + 86400_000) ? d : null);

/** A strukturált jelöltek ellenőrzése a forrásokhoz: forrás nélkül kimarad; szám / kontakt / link csak forrásban igazolva. */
export function buildRows(ch: Channel, candidates: Candidates, sources: Src[]): { rows: Draft[]; filtered: number } {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const seen = sources.flatMap((s) => [s.url, ...s.texts]);
  const rows: Draft[] = [];
  const keys = new Set<string>();
  let filtered = 0;
  for (const c of candidates) {
    const srcs = [...new Set(c.sourceIds)].map((id) => byId.get(id)).filter((x): x is Src => !!x);
    if (!srcs.length || !c.name.trim()) { filtered++; continue; }
    const pu = c.profileUrl.trim().replace(/\/+$/, '');
    let url: string | null = null, checked = false;
    if (pu && urlFitsChannel(ch, pu) && seen.some((t) => t.includes(pu))) { url = pu; checked = true; }
    else if (c.handle) url = profileFromHandle(ch, c.handle);
    const names = [c.name, c.handle.replace(/^@/, '')].filter((x) => x.trim().length >= 2).map((x) => x.toLowerCase());
    const fsrc = byId.get(c.followersSourceId);
    // a számot tartalmazó idézetnek a jelölt nevét / felhasználónevét is tartalmaznia kell (listás cikkben ne más számát vegyük át)
    const texts = (fsrc?.texts ?? []).filter((t) => names.some((n) => t.toLowerCase().includes(n)));
    const followers = fsrc ? verifiedCount(c.followers, c.followersQuote, texts) : null;
    const relevance = c.recent.map((x) => ({ x, s: byId.get(x.sourceId) })).filter((y) => y.s && y.x.title.trim())
      .map((y) => ({ title: y.x.title.slice(0, 200), url: y.s!.url, date: dateOk(y.x.date) ?? '' })).slice(0, 3);
    const actSrc = byId.get(c.lastActivitySourceId);
    const dates = [actSrc ? dateOk(c.lastActivity) : null, ...relevance.map((r) => r.date || null)].filter((d): d is string => !!d).sort();
    const contacts = c.contacts.map((k) => ({ k, s: byId.get(k.sourceId) }))
      .filter((y) => y.s && y.k.value.trim() && (y.k.kind !== 'email' || isEmail(y.k.value)) && contactSeen(y.k.value, [y.s.url, ...y.s.texts]))
      .map((y) => ({ kind: y.k.kind, value: y.k.value.trim().slice(0, 200), source: y.s!.url })).slice(0, 5);
    const key = normKey(ch, url, c.name);
    if (keys.has(key)) continue;
    keys.add(key);
    rows.push({ channel: ch, name: c.name.trim(), url, url_checked: checked, followers, followers_official: false, followers_source: followers !== null ? fsrc!.url : null,
      followers_quote: followers !== null ? c.followersQuote.slice(0, 200) : null, followers_at: followers !== null ? new Date().toISOString() : null,
      avg_views: null, median_views: null, sample_n: null, views_note: ch === 'sajto' ? 'olvasottság nem mérhető' : 'nem mért', last_activity: dates.pop() ?? null,
      relevance, contacts, sources: srcs.slice(0, 5).map((x) => ({ title: x.title, url: x.url })), language: c.language.slice(0, 10) });
  }
  return { rows, filtered };
}

/** Hivatalos ellenőrzés és mérés (ha van kulcs): YouTube – feliratkozók, 90 napos nézettség; Twitch – követők, VOD-nézettség. */
async function verifyOfficial(ch: Channel, hw: Hardware, row: Draft): Promise<{ titleShare: number | null }> {
  try {
    if (ch === 'youtube' && youtubeKey() && row.url) {
      const yt = await ytChannel(row.url);
      if (!yt) return { titleShare: null };
      row.url = row.url_checked ? row.url : `https://www.youtube.com/channel/${yt.id}`; row.url_checked = true;
      if (yt.subscribers !== null) Object.assign(row, { followers: yt.subscribers, followers_official: true, followers_source: `https://www.youtube.com/channel/${yt.id}`, followers_quote: 'YouTube API', followers_at: new Date().toISOString() });
      const mail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(yt.description)?.[0];
      if (mail && !row.contacts.some((c) => c.value.toLowerCase() === mail.toLowerCase())) row.contacts.push({ kind: 'email', value: mail, source: `https://www.youtube.com/channel/${yt.id} (csatornaleírás)` });
      if (yt.uploads) {
        const vids = await ytRecentVideos(yt.uploads);
        const stats = measure(vids.map((v) => ({ id: v.id, format: v.format, publishedAt: v.publishedAt, views: v.views, title: v.title })));
        const main = [...stats].sort((a, b) => b.sampleN - a.sampleN)[0];
        if (main?.sampleN) Object.assign(row, { avg_views: main.avg, median_views: main.median, sample_n: main.sampleN, views_note: `YouTube API, utolsó 90 nap, ${main.format === 'short' ? 'Shorts' : main.format === 'live' ? 'élő' : 'hosszú'} videók` });
        if (vids[0]) row.last_activity = vids.map((v) => v.publishedAt).sort((a, b) => b.getTime() - a.getTime())[0].toISOString().slice(0, 10);
        const recent = vids.filter((v) => Date.now() - v.publishedAt.getTime() <= 90 * 86400_000);
        return { titleShare: recent.length ? recent.filter((v) => HW_TERMS[hw].test(v.title)).length / recent.length : null };
      }
    }
    if (ch === 'twitch' && twitchConfigured() && row.url) {
      const t = await twitchChannel(row.url);
      if (!t) return { titleShare: null };
      row.url = t.url; row.url_checked = true;
      if (t.followers !== null) Object.assign(row, { followers: t.followers, followers_official: true, followers_source: t.url, followers_quote: 'Twitch API', followers_at: new Date().toISOString() });
      const recent = t.vods.filter((v) => Date.now() - v.createdAt.getTime() <= 90 * 86400_000 && Date.now() - v.createdAt.getTime() >= 7 * 86400_000);
      if (recent.length) Object.assign(row, { avg_views: Math.round(recent.reduce((a, v) => a + v.views, 0) / recent.length), median_views: Math.round(median(recent.map((v) => v.views))!), sample_n: recent.length, views_note: 'Twitch API, VOD-ok, utolsó 90 nap' });
      if (t.vods[0]) row.last_activity = t.vods.map((v) => v.createdAt).sort((a, b) => b.getTime() - a.getTime())[0].toISOString().slice(0, 10);
      return { titleShare: recent.length ? recent.filter((v) => HW_TERMS[hw].test(v.title)).length / recent.length : null };
    }
  } catch { /* az API hibája nem állítja meg a keresést: a forrásból ellenőrzött adatok maradnak */ }
  return { titleShare: null };
}

/** Demó (nincs AI-kulcs): jól láthatóan nem valódi mintaadat, csak a felület kipróbálásához. */
function demoRows(ch: Channel, hw: Hardware): Draft[] {
  return [1, 2, 3].map((i) => ({
    channel: ch, name: `DEMÓ ${CHANNEL_LABEL[ch]} ${hw.toUpperCase()} ${i}`, url: `https://example.com/demo-${ch}-${i}`, url_checked: false,
    followers: ch === 'sajto' ? null : [250_000, 40_000, 9_000][i - 1], followers_official: false, followers_source: ch === 'sajto' ? null : 'https://example.com/demo',
    followers_quote: ch === 'sajto' ? null : 'demó adat', followers_at: new Date().toISOString(), avg_views: ch === 'youtube' ? [60_000, 12_000, 4_000][i - 1] : null,
    median_views: ch === 'youtube' ? [45_000, 9_000, 3_500][i - 1] : null, sample_n: ch === 'youtube' ? 20 : null, views_note: ch === 'youtube' ? 'demó' : 'nem mért',
    last_activity: new Date(Date.now() - i * 9 * 86400_000).toISOString().slice(0, 10),
    relevance: [{ title: `Demó ${hw.toUpperCase()} tartalom ${i}`, url: 'https://example.com/demo', date: '' }].slice(0, i === 3 ? 0 : 1),
    contacts: i === 1 ? [{ kind: 'email', value: `demo${i}@example.com`, source: 'https://example.com/demo' }] : [], sources: [{ title: 'Demó forrás', url: 'https://example.com/demo' }], language: 'en',
  }));
}

export async function listSearches(limit = 20): Promise<SearchRow[]> {
  return q<SearchRow>(`SELECT s.*, (SELECT count(*)::int FROM influencer_results r WHERE r.search_id = s.id) AS results FROM influencer_searches s ORDER BY created_at DESC LIMIT $1`, [limit]);
}
export async function searchDetail(id: string, f: { channel?: string; sort?: string } = {}) {
  const s = await q1<SearchRow>(`SELECT * FROM influencer_searches WHERE id = $1`, [id]);
  if (!s) return null;
  const order = f.sort === 'kovetok' ? 'followers DESC NULLS LAST' : f.sort === 'nezettseg' ? 'avg_views DESC NULLS LAST' : 'score DESC NULLS LAST, followers DESC NULLS LAST';
  const rows = (await q<ResultRow>(`SELECT * FROM influencer_results WHERE search_id = $1 AND ($2::text IS NULL OR channel = $2) ORDER BY ${order}, name`, [id, f.channel && (CHANNELS as readonly string[]).includes(f.channel) ? f.channel : null]))
    .map((r) => ({ ...r, followers: r.followers === null ? null : Number(r.followers) }));
  const counts = await q<{ channel: Channel; n: number }>(`SELECT channel, count(*)::int AS n FROM influencer_results WHERE search_id = $1 GROUP BY channel`, [id]);
  return { search: s, rows, counts };
}

/** Excel-barát CSV (UTF-8 BOM, pontosvessző); a hiányzó érték üres cella, nem 0. */
export function resultsCsv(rows: ResultRow[]): string {
  const cell = (v: unknown) => { const t = v === null || v === undefined ? '' : String(v); return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const head = ['Rang', 'Új / ismert', 'Csatorna', 'Név', 'Link', 'Link ellenőrizve', 'Pontszám', 'Adatbiztonság', 'Miért', 'Követők', 'Követőszám hivatalos', 'Követőszám forrása', 'Idézet', 'Átlagos nézettség',
    'Medián nézettség', 'Minta', 'Nézettség megjegyzés', 'Utolsó aktivitás', 'Elérhetőség', 'Releváns tartalom', 'Források', 'Nyelv', 'YouTube-csatorna (kereszthivatkozás)', 'YouTube-feliratkozók (megerősített)'];
  const lines = rows.map((r, i) => [i + 1, r.known ? `már ismert (${String(r.first_seen_at ?? '').slice(0, 10)})` : 'új', CHANNEL_LABEL[r.channel] ?? r.channel, r.name, r.url, r.url_checked ? 'igen' : 'nem', r.score, r.confidence, r.why, r.followers, r.followers_official ? 'igen' : 'nem',
    r.followers_source, r.followers_quote, r.avg_views, r.median_views, r.sample_n, r.views_note, r.last_activity ? String(r.last_activity).slice(0, 10) : '',
    r.contacts.map((c) => `${c.kind}: ${c.value} (${c.source})`).join(' | '), r.relevance.map((x) => `${x.title} ${x.url}`).join(' | '), r.sources.map((x) => x.url).join(' | '), r.language,
    r.yt_link?.url ? `${r.yt_link.status === 'megerositett' ? 'megerősített' : 'nem megerősített'}: ${r.yt_link.url}` : r.yt_link ? 'nincs' : '', r.yt_link?.status === 'megerositett' ? r.yt_link.subscribers ?? '' : '']);
  return '﻿' + [head, ...lines].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
