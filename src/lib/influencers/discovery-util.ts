/**
 * Mély creator-felderítés – tiszta függvények (nincs I/O, kliensből is importálható).
 * A kulcsszavak és Twitch-kategóriák csak SZERKESZTHETŐ alapértékek (a felületen átírhatók); a Twitch-kategóriák létezését
 * a Twitch API ellenőrzi (Get Games, pontos név) – amelyik nincs, az kimarad, és a futás jelzi.
 */
import type { Hardware } from './util';

/** Cél-darabszám csatornánként (Dani döntése, CLAUDE.md 4. pont): VR 100 / PS VR2 50 / PC 100. */
export const DISCOVERY_TARGET: Record<Hardware, number> = { vr: 100, psvr: 50, pc: 100 };

export const DEFAULT_QUERIES: Record<Hardware, string[]> = {
  vr: ['Meta Quest 3 gameplay', 'new VR games', 'VR game review', 'VR shooter gameplay', 'PCVR gameplay', 'SteamVR new games'],
  psvr: ['PSVR2 gameplay', 'PS VR2 review', 'PSVR2 new games', 'PlayStation VR2 games'],
  pc: ['indie game review', 'new Steam games', 'PC indie gameplay', 'Steam Next Fest demo', 'hidden gem indie games'],
};
/** Twitch: célhardverhez kötött játékkategóriák (a kategória tagsága számít releváns tartalomnak). PC-hez nincs alapérték: túl tág. */
export const DEFAULT_TWITCH_GAMES: Record<Hardware, string[]> = {
  vr: ['Beat Saber', 'Gorilla Tag', 'Half-Life: Alyx', 'Blade & Sorcery', 'Pavlov', 'Hot Dogs, Horseshoes & Hand Grenades'],
  psvr: ['Horizon Call of the Mountain'],
  pc: [],
};

/** Soronként (vagy vesszővel – kategórianévben lehet vessző, ezért csak sortörés) tagolt lista tisztítása. */
export function cleanList(text: string, max: number, maxLen = 80): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** A YouTube-kvóta napja: csendes-óceáni idő szerint (a kvóta PT éjfélkor áll vissza – determine_quota_cost). */
export function pacificDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export type XChannel = 'tiktok' | 'instagram' | 'x';
const RESERVED: Record<XChannel, string[]> = {
  tiktok: ['discover', 'tag', 'music', 'search', 'explore', 'foryou', 'live'],
  instagram: ['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'tv'],
  x: ['home', 'search', 'explore', 'i', 'intent', 'share', 'hashtag', 'settings'],
};
/** Felhasználónév a profil-linkből (TikTok: /@név, Instagram: /név, X: /név). Nem profil-link → null. */
export function profileHandle(ch: XChannel, url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|mobile)\./, '').toLowerCase();
  const seg = u.pathname.split('/').filter(Boolean)[0] ?? '';
  if (ch === 'tiktok') return host === 'tiktok.com' && /^@[\w.]{2,24}$/.test(seg) ? seg.slice(1).toLowerCase() : null;
  if (ch === 'instagram') return host === 'instagram.com' && /^[\w.]{1,30}$/.test(seg) && !RESERVED.instagram.includes(seg.toLowerCase()) ? seg.toLowerCase() : null;
  return (host === 'x.com' || host === 'twitter.com') && /^\w{1,15}$/.test(seg) && !RESERVED.x.includes(seg.toLowerCase()) ? seg.toLowerCase() : null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Megerősítés: a YouTube-csatorna leírása a profil linkjére hivatkozik (pl. „tiktok.com/@nev”). Csak a link számít –
 * az azonos név vagy egy puszta „@nev” nem bizonyítja, hogy ugyanaz a személy. Visszaadja a megtalált részletet (bizonyíték), vagy null.
 */
export function linksToProfile(ch: XChannel, handle: string, text: string): string | null {
  const h = esc(handle);
  const re = ch === 'tiktok' ? new RegExp(`tiktok\\.com/@${h}(?![\\w]|\\.[\\w])`, 'i')
    : ch === 'instagram' ? new RegExp(`instagram\\.com/${h}(?![\\w]|\\.[\\w])`, 'i')
      : new RegExp(`(?:^|[^\\w])(?:x|twitter)\\.com/${h}(?!\\w)`, 'i');
  const m = re.exec(text);
  return m ? m[0].replace(/^[^\w]/, '') : null;
}

/** YouTube-csatornalinkek (/@név vagy /channel/UC…) szövegekből – a videólinkek nem számítanak csatornának. */
export function ytChannelUrlsIn(texts: string[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    for (const m of t.matchAll(/(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(@[\w.-]{2,60}|channel\/UC[\w-]{20,})/gi)) {
      const u = `https://www.youtube.com/${m[1]}`;
      if (!out.some((x) => x.toLowerCase() === u.toLowerCase())) out.push(u);
    }
  }
  return out;
}
