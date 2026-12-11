/**
 * YouTube Data API v3 (hivatalos, csak olvasás, API-kulccsal): csatorna, feliratkozószám, feltöltések, videónézettség.
 * Kvóta (developers.google.com/youtube/v3/determine_quota_cost, ellenőrizve 2026-12-11): channels / playlistItems / videos 1 egység a napi
 * 10 000-ből; a search.list külön keret: alapból napi 100 hívás. Visszaáll: csendes-óceáni (PT) éjfélkor. Kulcs nélkül nem fut (kézi / CSV marad).
 * Forrás: developers.google.com/youtube/v3/docs
 */
type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
export function setYoutubeFetchForTests(f: Fetch | null) { fetchImpl = f; }
const API = 'https://www.googleapis.com/youtube/v3';
export const youtubeKey = () => process.env.YOUTUBE_API_KEY ?? '';

export async function ytGet<T>(path: string): Promise<T> { return get<T>(path); }
async function get<T>(path: string): Promise<T> {
  const key = youtubeKey();
  if (!key) throw new Error('Nincs beállítva a YOUTUBE_API_KEY.');
  const r = await (fetchImpl ?? fetch)(`${API}${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`YouTube API hiba ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

/** ISO 8601 időtartam (PT1H2M3S) másodpercben. */
export function isoSeconds(d: string): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d ?? '');
  return m ? (Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)) : 0;
}

export type YtChannel = { id: string; title: string; handle: string; url: string; subscribers: number | null; country: string; description: string; uploads: string | null };
type ChannelsResp = { items?: { id: string; snippet: { title: string; customUrl?: string; country?: string; description?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] };

/** Csatorna URL-ből vagy @handle-ből. */
export async function ytChannel(urlOrHandle: string): Promise<YtChannel | null> {
  const s = urlOrHandle.trim();
  const id = /youtube\.com\/channel\/(UC[\w-]{20,})/i.exec(s)?.[1] ?? (/^UC[\w-]{20,}$/.test(s) ? s : null);
  const handle = /youtube\.com\/(@[\w.-]+)/i.exec(s)?.[1] ?? (/^@[\w.-]+$/.test(s) ? s : null);
  if (!id && !handle) return null;
  const r = await get<ChannelsResp>(`/channels?part=snippet,statistics,contentDetails&${id ? `id=${id}` : `forHandle=${encodeURIComponent(handle!)}`}`);
  const c = r.items?.[0];
  if (!c) return null;
  return { id: c.id, title: c.snippet.title, handle: c.snippet.customUrl ?? handle ?? '', url: `https://www.youtube.com/channel/${c.id}`,
    subscribers: c.statistics?.hiddenSubscriberCount || c.statistics?.subscriberCount === undefined ? null : Number(c.statistics.subscriberCount),
    country: c.snippet.country ?? '', description: (c.snippet.description ?? '').slice(0, 1000), uploads: c.contentDetails?.relatedPlaylists?.uploads ?? null };
}

/** A legutóbbi (max. 50) feltöltés nézettséggel. Formátum: ≤ 3 perc = rövid (valószínű Shorts), élő/VOD külön. */
export async function ytRecentVideos(uploads: string): Promise<{ id: string; title: string; url: string; format: 'short' | 'long' | 'live'; publishedAt: Date; views: number | null }[]> {
  const pl = await get<{ items?: { contentDetails: { videoId: string } }[] }>(`/playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(uploads)}`);
  const ids = (pl.items ?? []).map((i) => i.contentDetails.videoId);
  if (!ids.length) return [];
  const v = await get<{ items?: { id: string; snippet: { title: string; publishedAt: string; liveBroadcastContent?: string }; statistics?: { viewCount?: string }; contentDetails?: { duration?: string }; liveStreamingDetails?: object }[] }>(
    `/videos?part=snippet,statistics,contentDetails,liveStreamingDetails&id=${ids.join(',')}`);
  return (v.items ?? []).map((x) => ({
    id: x.id, title: x.snippet.title, url: `https://www.youtube.com/watch?v=${x.id}`, publishedAt: new Date(x.snippet.publishedAt),
    format: x.liveStreamingDetails ? 'live' as const : isoSeconds(x.contentDetails?.duration ?? '') <= 180 ? 'short' as const : 'long' as const,
    views: x.statistics?.viewCount === undefined ? null : Number(x.statistics.viewCount),
  }));
}

/** Csatornakeresés kulcsszóra (a napi 100 keresés keretéből 1). */
export async function ytSearchChannels(query: string): Promise<{ id: string; title: string; description: string }[]> {
  const r = await get<{ items?: { id: { channelId: string }; snippet: { title: string; description: string } }[] }>(`/search?part=snippet&type=channel&maxResults=10&q=${encodeURIComponent(query)}`);
  return (r.items ?? []).map((i) => ({ id: i.id.channelId, title: i.snippet.title, description: i.snippet.description }));
}
