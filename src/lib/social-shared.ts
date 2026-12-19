/**
 * Social Inbox (V1.8 14.3) – kliensen is használható állandók és tiszta függvények (nincs adatbázis-import).
 * Az app semmilyen platformra nem küld: minden válasz KÉZI átadással megy ki (másolás → a platformon elküldöd → „Elküldtem kézzel”).
 */
import { placeholders } from './placeholders';
export const PLATFORMS = ['youtube', 'instagram', 'facebook', 'tiktok', 'reddit', 'discord'] as const;
export type SocialPlatform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<SocialPlatform, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', reddit: 'Reddit', discord: 'Discord' };

export const KINDS = ['komment', 'uzenet', 'emlites'] as const;
export type SocialKind = (typeof KINDS)[number];
export const KIND_LABEL: Record<SocialKind, string> = { komment: 'Komment', uzenet: 'Privát üzenet', emlites: 'Említés' };

export const STATUSES = ['uj', 'valaszra_var', 'elkuldve_kezzel', 'nem_kell', 'feladat'] as const;
export type SocialStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<SocialStatus, string> = { uj: 'Új', valaszra_var: 'Válaszra vár', elkuldve_kezzel: 'Elküldve kézzel', nem_kell: 'Nem kell válasz', feladat: 'Feladat lett' };

export const PRIORITIES = ['surgos', 'magas', 'normal', 'alacsony', 'nincs'] as const;
export type SocialPriority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<SocialPriority, string> = { surgos: 'Sürgős', magas: 'Magas', normal: 'Normál', alacsony: 'Alacsony', nincs: 'Nincs válasz' };

export const CAPS = ['read_comments', 'reply_comments', 'read_dm', 'send_dm', 'read_mentions', 'publish'] as const;
export type Cap = (typeof CAPS)[number];
export const CAP_LABEL: Record<Cap, string> = { read_comments: 'Kommentek olvasása', reply_comments: 'Válasz kommentre', read_dm: 'Privát üzenetek olvasása', send_dm: 'Privát üzenet küldése', read_mentions: 'Említések', publish: 'Posztolás' };
export type CapState = 'api' | 'kezi' | 'nincs';
export const CAP_STATE_LABEL: Record<CapState, string> = { api: 'automatikus (hivatalos API)', kezi: 'kézi', nincs: 'nincs engedély' };

/** Mi kellene a platformhoz (a leírás 14.3 táblázata szerint) – amíg nincs meg, csak kézi felvétel és kézi átadás van. */
export const PLATFORM_NEEDS: Record<SocialPlatform, string> = {
  youtube: 'Kommentek olvasása: YOUTUBE_API_KEY + a csatorna azonosítója (UC…). Válaszküldéshez Google-bejelentkezés (OAuth) kellene – ez nincs megépítve, ezért a válasz kézzel megy.',
  instagram: 'Meta-app (Instagram API + Messaging API, app review) kellene – amíg nincs, kézi felvétel és kézi válasz.',
  facebook: 'Meta-app (Graph API + Messenger, oldal-token) kellene – amíg nincs, kézi felvétel és kézi válasz.',
  tiktok: 'TikTok API for Business hozzáférés kellene – amíg nincs, kézi felvétel és kézi válasz.',
  reddit: 'Kereskedelmi használathoz előzetes Reddit-jóváhagyás kellene – amíg nincs, kézi felvétel és kézi válasz.',
  discord: 'Hivatalos Discord bot kellene (a szerverre telepítve) – amíg nincs, kézi felvétel és kézi válasz.',
};

/**
 * Képesség-mátrix: mit tud MOST az app az adott fiókkal. Szándékosan nem kapcsolható kézzel „automatikusra”:
 * csak az számít automatikusnak, amit a kód ténylegesen meg is csinál (jelenleg: YouTube-kommentek olvasása kulccsal).
 */
export function capabilities(platform: SocialPlatform, o: { hasYoutubeKey: boolean; externalId: string | null }): Record<Cap, CapState> {
  const readApi = platform === 'youtube' && o.hasYoutubeKey && !!o.externalId;
  return {
    read_comments: readApi ? 'api' : 'kezi',
    reply_comments: 'kezi',
    read_dm: platform === 'youtube' ? 'nincs' : 'kezi',      // a YouTube-on nincs általános privát üzenet (14.3)
    send_dm: platform === 'youtube' ? 'nincs' : 'kezi',
    read_mentions: 'kezi',
    publish: 'nincs',                                          // publikálás soha nem automatikus, és nincs is megépítve
  };
}

/** YouTube-csatorna azonosító: „UC” + 22 karakter. */
export const YT_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

/** A válaszjavaslat ellenőrzése (a Claude-é és a kézzel átírté is): tiltott ígéretek, kitöltendő rész. Üres tömb = rendben. */
export const MAX_REPLY = 1500;
const MONEY = /(\$|€|£|(?<!\p{L})(usd|eur|huf|ft|forint)(?!\p{L})|(?<!\p{L})(price|ár|díj|fee)(?!\p{L})[^.\n]{0,30}\d)/iu;
const REFUND = /(?<!\p{L})(refund\w*|money back|visszatérít\w*|visszafizet\w*|pénzvisszafizet\w*)(?!\p{L})/iu;
const DISCOUNT = /(?<!\p{L})(discount\w*|coupon\w*|promo code|kupon\w*|kedvezmény\w*|leárazás\w*)(?!\p{L})/iu;
const PRODUCT_KEY = /\b[A-Z0-9]{4,5}(-[A-Z0-9]{4,5}){2,}\b/;
const DATE = /(\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b|(?<!\p{L})(jan(uary)?|feb(ruary)?|march|april|may|june|july|aug(ust)?|sep(tember)?|oct(ober)?|nov(ember)?|dec(ember)?|január|február|március|április|május|június|július|augusztus|szeptember|október|november|december)(?!\p{L})\s*\d{1,2}\b|(?<!\p{L})(next|this) (week|month|patch|update)(?!\p{L})|(?<!\p{L})(jövő|ezen a) (héten|hónapban)(?!\p{L}))/iu;
export function replyProblems(text: string): string[] {
  const t = text.trim();
  const out: string[] = [];
  if (!t) return ['üres válasz'];
  if (t.length > MAX_REPLY) out.push(`túl hosszú (max. ${MAX_REPLY} karakter)`);
  if (placeholders(t).length) out.push('kitöltendő rész van benne');
  if (MONEY.test(t)) out.push('ár / pénzösszeg');
  if (REFUND.test(t)) out.push('pénzvisszatérítés');
  if (DISCOUNT.test(t)) out.push('kedvezmény / kupon');
  if (PRODUCT_KEY.test(t)) out.push('kulcs / kód');
  if (DATE.test(t)) out.push('dátum vagy határidő ígérete');
  return out;
}
