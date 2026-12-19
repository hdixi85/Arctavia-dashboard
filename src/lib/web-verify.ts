import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { quoteFound } from './tracking';

/**
 * Forrás-ellenőrzés a chat webes állításaihoz (felderített játék: stúdió, fejlesztő, kapcsolat – Dani 2026-12-17: „nézz utána a stúdiónak a neten”).
 * A chat megad egy linket és egy szó szerinti idézetet; az app EGYSZER lekéri az oldalt, és csak akkor fogadja el az állítást, ha az idézet ott tényleg szerepel.
 * Védelem: csak https, csak nyilvános cím (belső / magánhálózati IP-re nem megy), legfeljebb 3 átirányítás, 8 mp, 1,5 MB, csak szöveges oldal.
 * Azokat az oldalakat nem kérjük le, amelyek feltételei tiltják a gépi lekérést (Meta / Facebook / Instagram, LinkedIn, X, TikTok, Reddit, SteamDB, SideQuest) –
 * az onnan idézett állítás nem ellenőrizhető, ezért nem kerül be.
 */
export const BLOCKED_HOSTS = ['facebook.com', 'fb.com', 'meta.com', 'oculus.com', 'instagram.com', 'linkedin.com', 'x.com', 'twitter.com', 'tiktok.com', 'reddit.com',
  'steamdb.info', 'sidequestvr.com', 'threads.net'];
const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 8000;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
let fetchImpl: Fetcher | null = null;
let lookupImpl: ((host: string) => Promise<string[]>) | null = null;
/** Teszthez: hálózat nélkül. */
export function setWebVerifyForTests(f: Fetcher | null, l: ((host: string) => Promise<string[]>) | null = null) { fetchImpl = f; lookupImpl = l; }

export function blockedHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return BLOCKED_HOSTS.some((b) => h === b || h.endsWith('.' + b));
}

/** Magánhálózati / helyi / fenntartott IP-cím (IPv4 és IPv6). */
export function privateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

/** Lekérhető-e a cím: https, nem IP-literál, nem tiltott oldal, és a név nyilvános címre mutat. */
export async function safeUrl(raw: string): Promise<URL | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) || !host.includes('.') || /\.(local|internal|localhost|lan|home|corp)$/i.test(host) || blockedHost(host)) return null;
  try {
    const ips = lookupImpl ? await lookupImpl(host) : (await lookup(host, { all: true })).map((x) => x.address);
    if (!ips.length || ips.some(privateIp)) return null;
  } catch { return null; }
  return u;
}

/** HTML → sima szöveg (szkript / stílus nélkül, a gyakori entitásokkal). */
export function htmlText(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d))).replace(/\s+/g, ' ').trim();
}

const cache = new Map<string, { text: string | null; at: number }>();
/** Az oldal szövege (vagy null: nem lekérhető / hiba). Egy kérésen belül ugyanazt a címet csak egyszer kéri le. */
export async function pageText(raw: string): Promise<string | null> {
  const hit = cache.get(raw);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.text;
  let url = await safeUrl(raw);
  let text: string | null = null;
  for (let hop = 0; url && hop < 4; hop++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await (fetchImpl ?? fetch)(url.toString(), { redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': 'ArctaviaDesk/1.0 (source check)', Accept: 'text/html,text/plain' } });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get('location');
        url = loc ? await safeUrl(new URL(loc, url).toString()) : null;
        continue;
      }
      const ct = r.headers.get('content-type') ?? '';
      if (!r.ok || !/text\/(html|plain)|application\/xhtml/i.test(ct)) break;
      const reader = r.body?.getReader();
      if (!reader) break;
      const chunks: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > MAX_BYTES) { await reader.cancel(); break; }
        chunks.push(value);
      }
      const raw2 = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
      text = /html/i.test(ct) ? htmlText(raw2) : raw2.replace(/\s+/g, ' ');
      break;
    } catch { break; } finally { clearTimeout(timer); }
  }
  // QA 2026-12-19: a web-folyamat élete alatt ne nőjön korlát nélkül – a lejártak törlődnek, legfeljebb 500 cím
  if (cache.size >= 500) { const lim = Date.now() - 10 * 60_000; for (const [k, v] of cache) if (v.at < lim) cache.delete(k); }
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  cache.set(raw, { text, at: Date.now() });
  return text;
}

/** Az idézet szó szerint szerepel-e a megadott oldalon. */
export async function quoteAtUrl(url: string, quote: string): Promise<boolean> {
  const q = quote.trim();
  if (q.length < 8) return false;
  const t = await pageText(url);
  return !!t && quoteFound(q, [t]);
}
export function clearWebVerifyCache() { cache.clear(); }
