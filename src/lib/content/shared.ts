/** Kliensen is használható konstansok és típusok (adatbázis nélkül) – a posztnaplóhoz (leírás 14.1). */
export const PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook', 'reddit', 'x', 'discord', 'egyeb'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', reddit: 'Reddit', x: 'X', discord: 'Discord', egyeb: 'Egyéb',
};
/** Melyik platformnál van már automatikus letöltés, és mi kell a többihez (a hivatalos leírások alapján, 2026-12-11). */
export const PLATFORM_AUTO: Record<Platform, { auto: boolean; need: string }> = {
  youtube: { auto: true, need: 'Google API-kulcs (YOUTUBE_API_KEY a Renderben): nézés, lájk, komment.' },
  tiktok: { auto: false, need: 'TikTok for Business fiók + jelentkezés az Accounts API-ra (2–3 munkanap bírálat), majd egyszeri belépés.' },
  instagram: { auto: false, need: 'Üzleti/creator Instagram a Facebook-oldalhoz kötve + céges Meta-app és nem lejáró kulcs.' },
  facebook: { auto: false, need: 'Céges Meta-app és nem lejáró oldal-kulcs (ugyanaz, mint az Instagramnál).' },
  reddit: { auto: false, need: 'A Reddit 2026-10-31 óta nem ad új API-hozzáférést; a számok kézzel vagy a Reddit Pro exportjából vihetők fel.' },
  x: { auto: false, need: 'Fizetős X fejlesztői fiók (saját poszt olvasása 0,001 $ / poszt).' },
  discord: { auto: false, need: 'Saját bot a saját szerveren (reakciók, válaszok; nézettséget nem ad).' },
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

