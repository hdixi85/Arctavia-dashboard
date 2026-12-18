import { audit } from '../audit';
import { q, q1, tx } from '../db';
import { ConflictError } from '../errors';
import { isValidEmail } from '../email';
import { addContact, addCreator } from '../creators';
import { measure, median } from '../creators/util';
import { twitchChannel, twitchConfigured } from '../creators/twitch';
import { youtubeKey, ytChannel, ytRecentVideos } from '../creators/youtube';
import type { ResultRow } from './index';
import { CHANNELS, normKey, profileFromHandle, scoreResults, urlFitsChannel, verifiedCount, type Channel, type Hardware } from './util';

/**
 * Influencer-adatbázis: minden keresés és betöltés találatai egy listában (csatorna + profil szerint egyszer, piac-címkékkel),
 * ingyenes frissítéssel: YouTube / Twitch – hivatalos API (kulccsal), sajtó / podcast / hírlevél – hírfolyam (RSS / Atom), AI nélkül.
 * TikTok / Instagram / X ingyenesen nem frissíthető (nincs hivatalos adat-API) – ezek a chatben gyűjtve, betöltéssel frissülnek.
 */
export type DbRow = ResultRow & { norm_key: string; feed_url: string | null; hardware: Hardware[]; topics: string; tags: string[]; prev_followers: number | null; refreshed_at: string | null; refresh_note: string;
  refresh_requested_at: string | null; creator_id: string | null; search_label: string };

// ---------------------------------------------------------------------------------------------
// Betöltés (a chatben gyűjtött, forrással ellenőrzött JSON)
type ImportFile = { lekeres?: string; forrasok: Record<string, { cim: string; url: string }>; sorok: {
  nev: string; handle?: string; url?: string; tipus?: string; kovetok?: number | null; szoveg?: string; forras?: string; alt?: string; atlag_nezettseg?: number | null; median_nezettseg?: number | null;
  minta?: number | null; nezettseg_forras?: string; nezettseg_megj?: string; utolso_aktivitas?: string; friss?: { cim: string; datum?: string; forras?: string }[]; nyelv?: string; temak?: string;
  email?: string; email_forras?: string; kapcsolat_oldal?: string; maszk?: string; rel?: string[]; loves?: boolean }[] };

/** Csak forrással igazolt sor kerül be; a link a csatorna domainjén kell legyen, különben a felhasználónévből képezve („nem ellenőrzött”). */
export async function importFile(input: { hardware: Hardware; channel: Channel; label: string; data: ImportFile }, userId: string) {
  const { hardware, channel: ch, data } = input;
  if (!CHANNELS.includes(ch)) throw new ConflictError('BAD_CHANNEL', 'Ismeretlen csatorna.');
  if (!data?.sorok?.length || typeof data.forrasok !== 'object') throw new ConflictError('BAD_FILE', 'A fájl nem a várt formátumú (forrasok + sorok).');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(data.lekeres ?? '') ? data.lekeres! : new Date().toISOString().slice(0, 10);
  const src = (k: string | undefined, handle?: string) => (!k ? null : k === 'tiktok' && handle ? { cim: 'TikTok-profil (keresőmotoros kivonat)', url: `https://www.tiktok.com/@${handle.replace(/^@/, '')}` } : data.forrasok[k] ?? null);
  const drafts: Parameters<typeof insertRow>[1][] = [];
  let skipped = 0;
  for (const r of data.sorok) {
    const rel = [...new Set(r.rel ?? [])].map((k) => src(k, r.handle)).filter((x): x is { cim: string; url: string } => !!x?.url);
    if (!r.nev?.trim() || !rel.length) { skipped++; continue; }
    const fitting = r.url && urlFitsChannel(ch, r.url) ? r.url : null;
    const url = fitting ?? (r.handle ? profileFromHandle(ch, r.handle) : null) ?? (ch === 'sajto' || ch === 'egyeb' ? r.url ?? null : null);
    const fs = src(r.forras, r.handle);
    const vs = src(r.nezettseg_forras, r.handle);
    const es = src(r.email_forras, r.handle);
    // követőszám csak forrással, és ha a szó szerinti idézetből (szoveg) ugyanez a szám olvasható ki (±2%) – különben „nincs adat”
    const followers = r.kovetok != null && fs ? verifiedCount(r.kovetok, r.szoveg ?? '', [r.szoveg ?? '']) : null;
    const contacts = [
      ...(r.email && isValidEmail(r.email) && es ? [{ kind: 'email', value: r.email, source: es.url }] : []),
      ...(r.kapcsolat_oldal ? [{ kind: 'contact_page', value: r.kapcsolat_oldal, source: r.kapcsolat_oldal }] : []),
      ...(!r.email && r.maszk ? [{ kind: 'reszleges', value: r.maszk, source: fs?.url ?? rel[0].url }] : []),
    ];
    const relevance = (r.friss ?? []).map((x) => ({ title: x.cim, url: src(x.forras)?.url ?? rel[0].url, date: /^\d{4}-\d{2}-\d{2}$/.test(x.datum ?? '') ? x.datum! : '' })).slice(0, 3);
    drafts.push({
      channel: ch, name: r.nev.trim().slice(0, 200), url, url_checked: !!fitting, followers, followers_official: false,
      followers_source: followers != null && fs ? fs.url : null, followers_quote: followers != null ? (r.szoveg ?? '').slice(0, 200) : null, followers_at: followers != null ? day : null,
      avg_views: r.atlag_nezettseg ?? null, median_views: r.median_nezettseg ?? null, sample_n: r.minta ?? null,
      views_note: r.atlag_nezettseg != null ? `${r.nezettseg_megj ?? ''}${vs ? ` (forrás: ${vs.cim})` : ''}`.slice(0, 400) : ch === 'sajto' ? 'olvasottság nem mérhető' : (r.nezettseg_megj || 'nem mért').slice(0, 300),
      last_activity: /^\d{4}-\d{2}-\d{2}$/.test(r.utolso_aktivitas ?? '') ? r.utolso_aktivitas! : null, relevance, contacts,
      sources: rel.map((x) => ({ title: x.cim, url: x.url })).slice(0, 6), language: (r.nyelv ?? '').slice(0, 10),
      topics: [r.tipus, r.temak, r.alt ? `Más forrás: ${r.alt}` : ''].filter(Boolean).join(' · ').slice(0, 600), tags: r.loves ? ['loves'] : [],
    });
  }
  if (!drafts.length) throw new ConflictError('EMPTY', 'Egyetlen forrással igazolt sor sem volt a fájlban.');
  const scores = scoreResults(drafts.map((d) => ({ key: normKey(ch, d.url, d.name), channel: ch, relevanceCount: Math.max(d.relevance.length, d.sources.length), titleShare: null,
    followers: d.followers, avgViews: d.avg_views, lastActivity: d.last_activity ? new Date(d.last_activity) : null, language: d.language })), { language: 'en' });
  const id = await tx(async (c) => {
    const s = await c.query<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, language, per_channel, status, kind, label, demo, created_by, started_at, finished_at, progress)
      VALUES ($1,$2,'en',$3,'kesz','import',$4,false,$5,now(),now(),$6) RETURNING id`, [hardware, [ch], Math.min(500, drafts.length), input.label.slice(0, 120), userId,
      JSON.stringify({ done: [ch], counts: { [ch]: drafts.length }, filtered: { [ch]: skipped } })]);
    return s.rows[0].id;
  });
  for (const d of drafts) {
    const sc = scores.find((x) => x.key === normKey(ch, d.url, d.name))!;
    await insertRow(id, d, sc);
  }
  await audit({ userId, action: 'influencer_import', entityType: 'influencer_search', entityId: id, details: { channel: ch, hardware, rows: drafts.length, skipped } });
  return { id, rows: drafts.length, skipped };
}

export async function insertRow(searchId: string, d: Omit<ResultRow, 'id' | 'search_id' | 'score' | 'confidence' | 'parts' | 'why' | 'known' | 'first_seen_at'> & { topics: string; tags: string[] },
  sc: { score: number | null; confidence: string; parts: unknown; why: string }) {
  const known = await q1<{ first: string }>(`SELECT min(created_at) AS first FROM influencer_results WHERE channel = $1 AND norm_key = $2 AND search_id <> $3 HAVING count(*) > 0`,
    [d.channel, normKey(d.channel, d.url, d.name), searchId]);
  await q(`INSERT INTO influencer_results (search_id, channel, name, url, url_checked, norm_key, followers, followers_official, followers_source, followers_quote, followers_at,
      avg_views, median_views, sample_n, views_note, last_activity, relevance, contacts, sources, language, score, confidence, parts, why, known, first_seen_at, topics, tags)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) ON CONFLICT (search_id, channel, norm_key) DO NOTHING`,
  [searchId, d.channel, d.name, d.url, d.url_checked, normKey(d.channel, d.url, d.name), d.followers, d.followers_official, d.followers_source, d.followers_quote, d.followers_at,
    d.avg_views, d.median_views, d.sample_n, d.views_note, d.last_activity, JSON.stringify(d.relevance), JSON.stringify(d.contacts), JSON.stringify(d.sources), d.language,
    sc.score, sc.confidence, JSON.stringify(sc.parts), sc.why, !!known, known?.first ?? null, d.topics, d.tags]);
}

// ---------------------------------------------------------------------------------------------
// Közös adatbázis-nézet: csatorna + profil szerint a legfrissebb sor, piac-címkék az összes keresésből
const LATEST = `SELECT DISTINCT ON (r.channel, r.norm_key) r.*, s.label AS search_label,
    coalesce(nullif(r.contacts, '[]'::jsonb), (SELECT r3.contacts FROM influencer_results r3 JOIN influencer_searches s3 ON s3.id = r3.search_id
      WHERE r3.channel = r.channel AND r3.norm_key = r.norm_key AND r3.contacts <> '[]'::jsonb AND NOT s3.demo ORDER BY r3.created_at DESC LIMIT 1), '[]'::jsonb) AS contacts_all,
    (SELECT array_agg(DISTINCT s2.hardware) FROM influencer_results r2 JOIN influencer_searches s2 ON s2.id = r2.search_id WHERE r2.channel = r.channel AND r2.norm_key = r.norm_key AND NOT s2.demo) AS hardware
  FROM influencer_results r JOIN influencer_searches s ON s.id = r.search_id WHERE NOT s.demo
  ORDER BY r.channel, r.norm_key, r.created_at DESC`;

export async function listDatabase(f: { channel?: string; hardware?: string; sort?: string; q?: string } = {}) {
  const order = f.sort === 'kovetok' ? 'followers DESC NULLS LAST' : f.sort === 'nezettseg' ? 'avg_views DESC NULLS LAST' : f.sort === 'valtozas' ? '(followers - prev_followers) DESC NULLS LAST' : 'score DESC NULLS LAST, followers DESC NULLS LAST';
  const rows = await q<DbRow>(`SELECT * FROM (${LATEST}) x WHERE ($1::text IS NULL OR channel = $1) AND ($2::text IS NULL OR $2 = ANY(hardware))
      AND ($3::text IS NULL OR lower(name || ' ' || topics || ' ' || coalesce(url, '')) LIKE '%' || lower($3) || '%') ORDER BY ${order}, name LIMIT 1000`,
  [f.channel && (CHANNELS as readonly string[]).includes(f.channel) ? f.channel : null, f.hardware && ['vr', 'psvr', 'pc'].includes(f.hardware) ? f.hardware : null, f.q?.trim() || null]);
  const counts = await q<{ channel: Channel; n: number }>(`SELECT channel, count(*)::int AS n FROM (${LATEST}) x GROUP BY channel`);
  const refresh = await q1<{ pending: number; last: string | null }>(`SELECT count(*) FILTER (WHERE refresh_requested_at IS NOT NULL)::int AS pending, max(refreshed_at) AS last FROM influencer_results`);
  return { rows: rows.map((r) => ({ ...r, contacts: (r as DbRow & { contacts_all?: DbRow['contacts'] }).contacts_all ?? r.contacts, followers: r.followers === null ? null : Number(r.followers), prev_followers: r.prev_followers === null ? null : Number(r.prev_followers) })), counts, refresh };
}

// ---------------------------------------------------------------------------------------------
// Ingyenes frissítés (háttérben, adagokban)
export async function requestRefresh(userId: string): Promise<number> {
  const r = await q(`UPDATE influencer_results SET refresh_requested_at = now() WHERE id IN (SELECT id FROM (${LATEST}) x) AND refresh_requested_at IS NULL RETURNING id`);
  await audit({ userId, action: 'influencer_refresh_requested', entityType: 'influencer_search', details: { rows: r.length } });
  return r.length;
}

/** Hírfolyam-link a weboldal fejlécéből (<link rel="alternate" type="application/rss+xml|atom+xml">). */
export function findFeedUrl(html: string, base: string): string | null {
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel=["']?alternate/i.test(tag) || !/type=["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
    if (href) { try { return new URL(href, base).toString(); } catch { /* következő */ } }
  }
  return null;
}
/** A hírfolyam legfrissebb eleme (RSS pubDate / Atom updated|published). */
export function latestFeedItem(xml: string): { title: string; date: string; url: string } | null {
  const items = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
  const parsed = items.map((it) => {
    const raw = /<(pubDate|updated|published|dc:date)>([^<]+)</i.exec(it)?.[2]?.trim() ?? '';
    const d = new Date(raw);
    const title = (/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i.exec(it)?.[1] ?? '').trim();
    const url = /<link[^>]*href=["']([^"']+)["']/i.exec(it)?.[1] ?? /<link>([^<]+)<\/link>/i.exec(it)?.[1] ?? '';
    return Number.isNaN(d.getTime()) ? null : { title: title.replace(/<[^>]+>/g, '').slice(0, 200), date: d.toISOString().slice(0, 10), url: url.trim() };
  }).filter((x): x is { title: string; date: string; url: string } => !!x).sort((a, b) => b.date.localeCompare(a.date));
  return parsed[0] ?? null;
}
type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
export function setFeedFetchForTests(f: Fetch | null) { fetchImpl = f; }
async function getText(url: string): Promise<string | null> {
  try {
    const r = await (fetchImpl ?? fetch)(url, { headers: { 'user-agent': 'ArctaviaDesk/1.0 (+feed check)' }, signal: AbortSignal.timeout(12_000) });
    if (!r.ok) return null;
    return (await r.text()).slice(0, 1_500_000);
  } catch { return null; }
}

/** Worker: legfeljebb `limit` sor frissítése. YouTube / Twitch: hivatalos API (kulccsal); sajtó / egyéb: hírfolyam; a többi: megjegyzés. */
export async function refreshPending(limit = 15): Promise<number> {
  const rows = await q<DbRow>(`SELECT * FROM influencer_results WHERE refresh_requested_at IS NOT NULL ORDER BY refresh_requested_at, id LIMIT $1`, [limit]);
  for (const r of rows) {
    let note = '';
    const set: Record<string, unknown> = {};
    try {
      if (r.channel === 'youtube') {
        if (!youtubeKey()) note = 'YouTube-kulcs nélkül nem frissíthető';
        else {
          const yt = r.url ? await ytChannel(r.url) : null;
          if (!yt) note = 'a csatorna nem azonosítható a linkből';
          else {
            if (yt.subscribers !== null) Object.assign(set, { prev_followers: r.followers, followers: yt.subscribers, followers_official: true, followers_source: `https://www.youtube.com/channel/${yt.id}`, followers_quote: 'YouTube API', followers_at: new Date().toISOString() });
            if (yt.uploads) {
              const vids = await ytRecentVideos(yt.uploads);
              const main = [...measure(vids.map((v) => ({ id: v.id, format: v.format, publishedAt: v.publishedAt, views: v.views, title: v.title })))].sort((a, b) => b.sampleN - a.sampleN)[0];
              if (main?.sampleN) Object.assign(set, { avg_views: main.avg, median_views: main.median, sample_n: main.sampleN, views_note: 'YouTube API, utolsó 90 nap' });
              if (vids[0]) set.last_activity = vids.map((v) => v.publishedAt).sort((a, b) => b.getTime() - a.getTime())[0].toISOString().slice(0, 10);
            }
            note = 'YouTube API';
          }
        }
      } else if (r.channel === 'twitch') {
        if (!twitchConfigured()) note = 'Twitch-kulcs nélkül nem frissíthető';
        else {
          const t = r.url ? await twitchChannel(r.url) : null;
          if (!t) note = 'a csatorna nem azonosítható a linkből';
          else {
            if (t.followers !== null) Object.assign(set, { prev_followers: r.followers, followers: t.followers, followers_official: true, followers_source: t.url, followers_quote: 'Twitch API', followers_at: new Date().toISOString() });
            const recent = t.vods.filter((v) => Date.now() - v.createdAt.getTime() <= 90 * 86400_000 && Date.now() - v.createdAt.getTime() >= 7 * 86400_000);
            if (recent.length) Object.assign(set, { avg_views: Math.round(recent.reduce((a, v) => a + v.views, 0) / recent.length), median_views: Math.round(median(recent.map((v) => v.views))!), sample_n: recent.length, views_note: 'Twitch API, VOD-ok, utolsó 90 nap' });
            if (t.vods[0]) set.last_activity = t.vods[0].createdAt.toISOString().slice(0, 10);
            note = 'Twitch API';
          }
        }
      } else if (r.channel === 'sajto' || r.channel === 'egyeb') {
        let feed = r.feed_url;
        if (!feed && r.url) { const html = await getText(r.url); feed = html ? findFeedUrl(html, r.url) : null; }
        const xml = feed ? await getText(feed) : null;
        const item = xml ? latestFeedItem(xml) : null;
        if (item) { Object.assign(set, { feed_url: feed, last_activity: item.date }); note = `hírfolyam: legutóbbi „${item.title.slice(0, 80)}”`; }
        else note = 'nincs elérhető hírfolyam';
      } else note = 'TikTok / Instagram / X ingyenesen nem frissíthető – frissítés a chatben gyűjtve, betöltéssel';
    } catch (e) { note = `hiba: ${(e as Error).message.slice(0, 120)}`; }
    const cols = Object.keys(set);
    await q(`UPDATE influencer_results SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}${cols.length ? ', ' : ''}refresh_requested_at = NULL, refreshed_at = now(), refresh_note = $2 WHERE id = $1`,
      [r.id, note, ...cols.map((c) => set[c])]);
  }
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
/** Felvétel a Creator-listába (nyilvános üzleti e-mail csak forrással). Már felvettet nem vesz fel újra. */
export async function addToCreators(resultId: string, userId: string): Promise<{ creatorId: string; existed: boolean }> {
  const r = await q1<DbRow>(`SELECT * FROM influencer_results WHERE id = $1`, [resultId]);
  if (!r) throw new ConflictError('NOT_FOUND', 'Nincs ilyen találat.');
  if (r.creator_id) return { creatorId: r.creator_id, existed: true };
  if (!r.url) throw new ConflictError('NO_URL', 'Ehhez a találathoz nincs profil-link – kézzel vehető fel.');
  // a kapcsolatok a profil bármely korábbi sorából jöhetnek (pl. a VR-es betöltésben volt e-mail, a PS VR2-esben nem)
  const all = (await q<{ contacts: DbRow['contacts'] }>(`SELECT contacts FROM influencer_results WHERE channel = $1 AND norm_key = $2 ORDER BY created_at DESC`, [r.channel, r.norm_key])).flatMap((x) => x.contacts);
  r.contacts = all.filter((c, i) => all.findIndex((y) => y.kind === c.kind && y.value.toLowerCase() === c.value.toLowerCase()) === i);
  const email = r.contacts.find((c) => c.kind === 'email' && isValidEmail(c.value));
  const x = await addCreator({ url: r.url, name: r.name, followers: r.followers, languages: r.language ? [r.language] : [], focus: [...r.tags, ...(r.topics ? r.topics.toLowerCase().match(/\b(vr|quest|psvr ?2?|pcvr|pc|shooter|vrchat)\b/g) ?? [] : [])].slice(0, 8),
    businessEmail: email?.value, emailSource: email?.source.split(' ')[0], origin: 'kezi' }, userId);
  for (const c of r.contacts) if (['x', 'instagram', 'discord'].includes(c.kind)) await addContact(x.id, { kind: c.kind, value: c.value, source: c.source }, userId).catch(() => {});
  await q(`UPDATE influencer_results SET creator_id = $1 WHERE channel = $2 AND norm_key = $3`, [x.id, r.channel, r.norm_key]);
  return { creatorId: x.id, existed: x.existed };
}
