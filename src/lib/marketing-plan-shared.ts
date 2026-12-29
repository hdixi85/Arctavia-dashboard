/**
 * Marketing + publikálás (V1.8 12., 12.1; Dani 2026-12-22) – tiszta szabályok, kliensen és szerveren is használható.
 * A heti csomagot ember hagyja jóvá, és a posztot ember teszi ki. Kivétel: az admin vagy a felelős marketinges által jóváhagyott YouTube-videó, ahol bekapcsolták (`video-publish.ts`).
 */
import { incompleteParts } from './placeholders';

export const CHANNELS = ['youtube', 'instagram', 'tiktok', 'reddit', 'facebook', 'x', 'discord'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', reddit: 'Reddit', facebook: 'Facebook', x: 'X', discord: 'Discord' };
/** Csatornánkénti szöveghatár (a teljes, kimásolt poszt hossza) és hogy kell-e cím / videó / kép. */
export const CHANNEL_RULES: Record<Channel, { max: number; titleMax: number | null; asset: 'video' | 'barmi' | null; clickable: boolean }> = {
  youtube: { max: 5000, titleMax: 100, asset: 'video', clickable: true },
  instagram: { max: 2200, titleMax: null, asset: 'barmi', clickable: false },
  tiktok: { max: 2200, titleMax: null, asset: 'video', clickable: false },
  reddit: { max: 5000, titleMax: 300, asset: null, clickable: true },
  facebook: { max: 5000, titleMax: null, asset: null, clickable: true },
  x: { max: 280, titleMax: null, asset: null, clickable: true },
  discord: { max: 2000, titleMax: null, asset: null, clickable: true },
};
export const MAX_HASHTAGS = 5;

export const GOALS = ['wishlist', 'eladas', 'visszatero', 'figyelem'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABEL: Record<Goal, string> = { wishlist: 'Kívánságlistára tétel', eladas: 'Eladás', visszatero: 'Visszatérő játékosok', figyelem: 'Figyelem egy frissítésre' };
export const EVENT_KINDS = ['megjelenes', 'demo', 'frissites', 'akcio', 'esemeny', 'egyeb'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const EVENT_LABEL: Record<EventKind, string> = { megjelenes: 'Megjelenés', demo: 'Demó', frissites: 'Frissítés', akcio: 'Akció', esemeny: 'Esemény', egyeb: 'Egyéb' };
export const PROFILE_STATUS_LABEL = { uj: 'Beállítás alatt', aktiv: 'Aktív', szunetel: 'Szünetel' } as const;
export type ProfileStatus = keyof typeof PROFILE_STATUS_LABEL;
export const PACKAGE_STATUS_LABEL = { claude_irja: 'A Claude írja', jovahagyasra_var: 'Jóváhagyásra vár', jovahagyva: 'Jóváhagyva', elutasitva: 'Elutasítva' } as const;
export type PackageStatus = keyof typeof PACKAGE_STATUS_LABEL;
export const ITEM_STATUS_LABEL = { tervezet: 'Jóváhagyásra vár', javitasra: 'A Claude javítja', kizarva: 'Kihagyva', jovahagyva: 'Jóváhagyva', kiteve: 'Kitéve', elmaradt: 'Elmaradt' } as const;
export type ItemStatus = keyof typeof ITEM_STATUS_LABEL;

export type Claim = { text: string; source: string; ok: boolean };
export type ItemText = { channel: Channel; place: string; language: string; hook: string; title: string; body: string; cta: string; hashtags: string[]; link: string };

/** „#VR”, „vr shooter” → „vr”, „vrshooter”: betű, szám és aláhúzás marad. */
export const cleanHashtag = (s: string) => s.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 40);

/** A bolti link forrás-jelöléssel (Steam UTM Analytics); más oldal linkje változatlan. */
export function trackedLink(url: string, channel: Channel, campaign: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  if (u.hostname === 'store.steampowered.com') {
    u.searchParams.set('utm_source', channel);
    u.searchParams.set('utm_medium', 'social');
    u.searchParams.set('utm_campaign', campaign);
  }
  return u.toString();
}

/** A platformra bemásolható teljes szöveg (a cím külön mező, ahol a platform külön kéri). Ahol a link nem kattintható, a link nem kerül a szövegbe. */
export function composePost(i: ItemText): string {
  const tags = i.hashtags.map(cleanHashtag).filter(Boolean).map((t) => `#${t}`).join(' ');
  return [i.body.trim(), i.cta.trim(), CHANNEL_RULES[i.channel].clickable ? i.link.trim() : '', tags].filter(Boolean).join('\n\n');
}

// ---------------------------------------------------------------------------------------------
// Tényellenőrzés: szám és dátum csak jóváhagyott forrásból
// ---------------------------------------------------------------------------------------------
const NUM = /\d+(?:[.,:\u00a0]\d+)*/g;
const digits = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
const isYear = (d: string) => /^20[2-4]\d$/.test(d);
const QUARTER = /(?<![\p{L}\d])(?:Q[1-4]|[1-4]\.?\s?negyedév)(?![\p{L}\d])/giu;
const MONTH = /(?<!\p{L})(january|february|april|june|july|august|september|october|november|december|jan|feb|aug|sept?|oct|nov|dec|január|február|március|április|május|június|július|augusztus|szeptember|október)(?!\p{L})/giu;
const MONTH_CASED = /(?<!\p{L})(?:March|(?:on|in|this|next|until|by|from|late|early)\s+May|May\s+\d{1,2})(?!\p{L})/gu;     // „may” / „march” igeként nem hónap
const numbersOf = (s: string) => {
  const out = new Set<string>();
  for (const m of s.matchAll(NUM)) { out.add(digits(m[0])); for (const p of m[0].split(/[.,:\u00a0]/)) out.add(digits(p)); }
  return out;
};
/**
 * Olyan számok / dátumok a posztban, amelyeknek nincs forrása.
 *  - `confirmed`: ember által elfogadott állítások és nyilvánosnak jelölt naptári események (innen dátum is jöhet);
 *  - `store`: a bolti oldal szövege – szám jöhet innen, de évszám / negyedév / hónap NEM (a bolti dátum elavult vagy ellentmondó lehet).
 */
export function unsourced(text: string, confirmed: string[], store: string[]): string[] {
  const conf = confirmed.join('\n'), known = numbersOf(conf), shop = numbersOf(store.join('\n'));
  const out: string[] = [];
  for (const m of text.replace(QUARTER, ' ').matchAll(NUM)) {   // a negyedévet lent, egyben nézzük
    const d = digits(m[0]);
    if (known.has(d) || (shop.has(d) && !isYear(d))) continue;
    out.push(m[0]);
  }
  const lower = conf.toLowerCase();
  for (const re of [QUARTER, MONTH, MONTH_CASED]) for (const m of text.matchAll(re)) if (!lower.includes(m[0].toLowerCase())) out.push(m[0]);
  return [...new Set(out)];
}

/** Ígéret-szavak: a posztban nem lehet, mert az app nem tudja ellenőrizni (ár / akció csak elfogadott állításból). */
const PROMISE = /(?<!\p{L})(guarantee[ds]?|pre-?order|refund\w*|giveaway|free keys?|discount\w*|on sale|% off|előrendel\w*|nyereményjáték\w*|garantál\w*|kedvezmény\w*|leárazás\w*|akciós)(?!\p{L})/giu;

export type CheckCtx = {
  confirmed: string[]; store: string[]; avoidTerms: string[]; channels: string[]; languages: string[];
  embargoUntil: string | Date | null; rightsOk: boolean; profileStatus: ProfileStatus;
  weekStart: Date; weekEnd: Date; now: Date;
};
export type CheckItem = ItemText & { scheduledAt: Date; asset: { kind: 'video' | 'kep'; rightsOk: boolean; archived: boolean } | null };
/** kod: „anyag” = csak ember tudja megoldani (hiányzó anyag / jog) – ezért a Claude csomagját nem dobjuk vissza. */
export type Problem = { code: 'szoveg' | 'teny' | 'embargo' | 'jog' | 'anyag' | 'ido' | 'profil'; text: string };

/** Nyilvánosan megjelenő szöveg tényei: forrás nélküli szám / dátum, ígéret, tiltott téma. */
export function claimProblems(all: string, c: Pick<CheckCtx, 'confirmed' | 'store' | 'avoidTerms'>): Problem[] {
  const p: Problem[] = [];
  const un = unsourced(all, c.confirmed, c.store);
  if (un.length) p.push({ code: 'teny', text: `nincs elfogadott forrása: ${un.slice(0, 5).map((x) => `„${x}”`).join(', ')}` });
  const lowConf = c.confirmed.join('\n').toLowerCase();
  const pr = [...new Set([...all.matchAll(PROMISE)].map((m) => m[0].toLowerCase()))].filter((x) => !lowConf.includes(x));
  if (pr.length) p.push({ code: 'teny', text: `ígéret vagy ajánlat elfogadott állítás nélkül: ${pr.slice(0, 3).map((x) => `„${x}”`).join(', ')}` });
  const low = all.toLowerCase();
  const bad = c.avoidTerms.filter((t) => t.trim() && low.includes(t.trim().toLowerCase()));
  if (bad.length) p.push({ code: 'embargo', text: `tiltott téma: ${bad.slice(0, 3).map((x) => `„${x}”`).join(', ')}` });
  return p;
}

export function itemProblems(i: CheckItem, c: CheckCtx): Problem[] {
  const r = CHANNEL_RULES[i.channel];
  const p: Problem[] = [];
  const add = (code: Problem['code'], text: string) => { p.push({ code, text }); };
  const all = [i.hook, i.title, i.body, i.cta, i.hashtags.join(' ')].join('\n');
  if (!i.body.trim()) add('szoveg', 'nincs posztszöveg');
  else if (incompleteParts(all).length) add('szoveg', 'kitöltendő rész van benne');
  if (r.titleMax !== null && !i.title.trim()) add('szoveg', 'hiányzik a cím');
  if (r.titleMax !== null && i.title.trim().length > r.titleMax) add('szoveg', `túl hosszú cím (max. ${r.titleMax} karakter)`);
  const full = composePost(i);
  if (full.length > r.max) add('szoveg', `túl hosszú szöveg (${full.length} / ${r.max} karakter)`);
  if (i.hashtags.length > MAX_HASHTAGS) add('szoveg', `túl sok hashtag (max. ${MAX_HASHTAGS})`);
  if (i.channel === 'reddit' && !/^r\/\w{2,30}$/.test(i.place)) add('szoveg', 'Redditnél add meg a közösséget (r/név)');
  if (/https?:\/\//i.test(all)) add('szoveg', 'a link külön mezőbe való, a szövegben ne legyen');
  if (i.link && !/^https:\/\//.test(i.link)) add('szoveg', 'a link csak https lehet');
  if (!c.channels.includes(i.channel)) add('profil', `a(z) ${CHANNEL_LABEL[i.channel]} nincs a profil csatornái között`);
  if (!c.languages.includes(i.language)) add('profil', `a(z) „${i.language}” nyelv nincs a profilban`);
  p.push(...claimProblems(all, c));
  if (c.embargoUntil && i.scheduledAt < new Date(c.embargoUntil)) add('embargo', 'az embargó lejárta előttre van időzítve');
  if (!c.rightsOk) add('jog', 'a játék publikálási joga nincs rögzítve');
  if (c.profileStatus !== 'aktiv') add('profil', 'a játék marketingprofilja nem aktív');
  if (r.asset && !i.asset) add('anyag', r.asset === 'video' ? 'nincs hozzá videó' : 'nincs hozzá kép vagy videó');
  if (i.asset) {
    if (r.asset === 'video' && i.asset.kind !== 'video') add('anyag', 'ide videó kell, nem kép');
    if (i.asset.archived) add('anyag', 'az anyagot közben levették');
    if (!i.asset.rightsOk) add('anyag', 'az anyag felhasználási joga nincs jóváhagyva');
  }
  if (i.scheduledAt < c.weekStart || i.scheduledAt >= c.weekEnd) add('ido', 'az időpont nem erre a hétre esik');
  if (i.scheduledAt <= c.now) add('ido', 'az időpont már elmúlt');
  return p;
}

/** Csomagszintű szabályok (nincs spam): heti darabszám, csatornánként naponta egy, ismételt szöveg. `day` = budapesti nap. */
export function packageProblems(items: { id?: string; channel: Channel; place: string; day: string; body: string }[], postsPerWeek: number, earlier: { channel: string; body: string }[] = []): string[] {
  const out: string[] = [];
  if (items.length > postsPerWeek) out.push(`${items.length} poszt van, a profil szerint hetente legfeljebb ${postsPerWeek}`);
  const slot = new Map<string, number>();
  for (const i of items) { const k = `${CHANNEL_LABEL[i.channel]}${i.channel === 'reddit' ? ` ${i.place}` : ''}, ${i.day}`; slot.set(k, (slot.get(k) ?? 0) + 1); }
  for (const [k, n] of slot) if (n > 1) out.push(`${k}: ${n} poszt egy napon (legfeljebb 1)`);
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const old = new Set(earlier.map((e) => `${e.channel}|${n(e.body)}`));
  const seen = new Set<string>();
  for (const i of items) {
    const k = `${i.channel}|${n(i.body)}`;
    if (n(i.body) && seen.has(k)) out.push(`ugyanaz a szöveg kétszer: ${CHANNEL_LABEL[i.channel]}`);
    seen.add(k);
    if (n(i.body) && old.has(k)) out.push(`ez a szöveg a megelőző hetekben már volt: ${CHANNEL_LABEL[i.channel]}, ${i.day}`);
  }
  return [...new Set(out)];
}

/** Mi hiányzik még az aktiváláshoz. */
export function activationMissing(p: { audience: string; tone: string; usp: string; channels: string[]; languages: string[]; claims: Claim[]; rights_ok: boolean }): string[] {
  return [!p.rights_ok && 'publikálási jog rögzítése (admin)', !p.audience.trim() && 'célközönség', !p.tone.trim() && 'hangnem', !p.usp.trim() && 'miért egyedi a játék',
    !p.channels.length && 'legalább egy csatorna', !p.languages.length && 'legalább egy nyelv', !p.claims.some((c) => c.ok) && 'legalább egy elfogadott állítás'].filter((x): x is string => !!x);
}
