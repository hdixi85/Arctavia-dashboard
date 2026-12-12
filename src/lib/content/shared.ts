/** Kliensen is használható konstansok és típusok (adatbázis nélkül) – a posztnaplóhoz (leírás 14.1). */
export const PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook', 'reddit', 'x', 'discord', 'egyeb'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', reddit: 'Reddit', x: 'X', discord: 'Discord', egyeb: 'Egyéb',
};
/** Melyik platformnál van már automatikus letöltés, és mi kell a többihez (a hivatalos leírások alapján, 2026-12-11). */
export const PLATFORM_AUTO: Record<Platform, { auto: boolean; need: string }> = {
  youtube: { auto: true, need: 'Google API-kulcs (YOUTUBE_API_KEY a Renderben, web + worker): nézés, lájk, komment.' },
  tiktok: { auto: false, need: 'TikTok for Business fiók + jelentkezés az Accounts API-ra (2–3 munkanap bírálat), majd egyszeri belépés. A letöltés még nincs megírva.' },
  instagram: { auto: true, need: 'Üzleti Instagram a Facebook-oldalhoz kötve + céges Meta-app kulcsa (META_ACCESS_TOKEN, META_PAGE_ID): nézés, elérés, lájk, komment, megosztás, mentés.' },
  facebook: { auto: true, need: 'Céges Meta-app kulcsa (META_ACCESS_TOKEN, META_PAGE_ID): nézés, egyedi nézők, reakció, komment, megosztás.' },
  reddit: { auto: false, need: 'A Reddit 2026-10-31 óta nem ad új API-hozzáférést; a számok kézzel vagy a Reddit Pro exportjából vihetők fel.' },
  x: { auto: true, need: 'Fizetős X fejlesztői fiók (X_BEARER_TOKEN): 0,005 $ / poszt / lekérés; naponta legfeljebb 50 poszt, csak 90 napnál fiatalabb.' },
  discord: { auto: true, need: 'Saját bot a saját szerveren (DISCORD_BOT_TOKEN): reakciók, a szál válaszai; nézettséget a Discord nem ad.' },
  egyeb: { auto: false, need: 'Kézi számbevitel.' },
};
export const METRICS = ['views', 'likes', 'comments', 'shares', 'saves', 'reach'] as const;
export type Metric = (typeof METRICS)[number];
export const METRIC_LABEL: Record<Metric, string> = { views: 'Nézés', likes: 'Lájk', comments: 'Komment', shares: 'Megosztás', saves: 'Mentés', reach: 'Elérés' };
/** Platformonként más a szám jelentése: a Facebook és a Discord reakciót ad (nem csak lájkot), a Discordnál a komment a szál válaszainak száma, az X-nél a megosztás az újraposztolás. */
const METRIC_LABEL_BY_PLATFORM: Partial<Record<Platform, Partial<Record<Metric, string>>>> = {
  facebook: { likes: 'Reakció' },
  discord: { likes: 'Reakció', comments: 'Válasz (szálban)' },
  x: { shares: 'Újraposztolás', saves: 'Könyvjelző' },
};
export const metricLabel = (p: Platform, k: Metric) => METRIC_LABEL_BY_PLATFORM[p]?.[k] ?? METRIC_LABEL[k];
export const MILESTONES = [1, 3, 7, 14, 30] as const;

export type Snapshot = { measured_at: string; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; reach: number | null; source: string };
export type PostRow = { id: string; platform: Platform; url: string; external_id: string | null; game_id: string | null; game_name: string | null; title: string | null; format: string | null;
  published_at: string | null; published_source: string | null; source: string; created_at: string; last_fetch_at: string | null; last_fetch_error: string | null;
  latest: Snapshot | null; milestones: { day: number; snap: Snapshot | null }[] };


const TRACKING = /^(utm_|fbclid$|gclid$|si$|igsh$|igshid$|feature$|share_id$|ref$|ref_src$|s$|t$|context$|_r$|is_from_webapp$|sender_device$|_t$)/i;

/** Link → platform, poszt-azonosító, normalizált link. Csak http(s). Ismeretlen oldal: „egyeb”. */
export function parsePostUrl(input: string): { platform: Platform; externalId: string | null; url: string } | { error: string } {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return { error: 'Ez nem érvényes link.' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'Csak http(s) link adható meg.' };
  u.protocol = 'https:';
  u.hash = '';
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, '');
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  const path = u.pathname.replace(/\/+$/, '');
  const clean = () => `https://${host}${path}${u.searchParams.toString() ? `?${u.searchParams}` : ''}`;
  let m: RegExpExecArray | null;
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'music.youtube.com') {
    const id = host === 'youtu.be' ? path.slice(1) : u.searchParams.get('v') ?? (/^\/(?:shorts|live|embed)\/([\w-]{11})$/.exec(path)?.[1] ?? null);
    if (id && /^[\w-]{11}$/.test(id)) return { platform: 'youtube', externalId: id, url: `https://www.youtube.com/watch?v=${id}` };
    return { platform: 'youtube', externalId: null, url: clean() };
  }
  if (host.endsWith('tiktok.com')) {
    m = /\/(?:video|photo)\/(\d{8,25})$/.exec(path);
    return { platform: 'tiktok', externalId: m?.[1] ?? null, url: m ? `https://www.tiktok.com${path}` : clean() };
  }
  if (host === 'instagram.com') {
    m = /^\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]{5,40})$/.exec(path);
    return { platform: 'instagram', externalId: m?.[1] ?? null, url: m ? `https://www.instagram.com/p/${m[1]}/` : clean() };
  }
  if (host === 'facebook.com' || host === 'fb.watch' || host === 'fb.com') {
    m = /\/(?:posts|videos|reel|permalink)\/([\w.-]+)$/.exec(path);
    const story = u.searchParams.get('story_fbid') ?? u.searchParams.get('fbid') ?? u.searchParams.get('v');
    return { platform: 'facebook', externalId: m?.[1] ?? story ?? null, url: clean() };
  }
  if (host === 'reddit.com' || host === 'old.reddit.com' || host === 'redd.it' || host.endsWith('.reddit.com')) {
    m = host === 'redd.it' ? /^\/(\w{5,10})$/.exec(path) : /\/comments\/(\w{5,10})(?:\/|$)/.exec(path);
    return { platform: 'reddit', externalId: m?.[1] ?? null, url: m ? `https://www.reddit.com/comments/${m[1]}` : clean() };
  }
  if (host === 'x.com' || host === 'twitter.com') {
    m = /^\/(\w{1,30})\/status\/(\d{5,25})/.exec(path);
    return { platform: 'x', externalId: m?.[2] ?? null, url: m ? `https://x.com/${m[1]}/status/${m[2]}` : clean() };
  }
  if (host === 'discord.com' || host === 'discordapp.com') {
    m = /^\/channels\/(\d+)\/(\d+)\/(\d+)$/.exec(path);
    return { platform: 'discord', externalId: m?.[3] ?? null, url: m ? `https://discord.com${path}` : clean() };
  }
  return { platform: 'egyeb', externalId: null, url: clean() };
}

export class ContentError extends Error {}
