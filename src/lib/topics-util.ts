/** Témanév és linkek – determinisztikus segédfüggvények (nincs AI, nincs I/O). */

/** Tárgyból becsült témanév, ha az AI nem adott: „X – valami” → X; „valami: X (…)” → X. */
export function topicFromSubject(subject: string, fallback = ''): string {
  let s = subject.replace(/^((re|fw|fwd|vá|tov)\s*:\s*)+/i, '').trim();
  if (/\s[–—-]\s/.test(s)) s = s.split(/\s[–—-]\s/)[0];
  else if (s.includes(':')) s = s.slice(s.lastIndexOf(':') + 1);
  s = s.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  return (s || fallback).slice(0, 60);
}

/** Csoportkulcs: kapcsolt projekt, különben a téma neve (kisbetűs). */
export function topicKey(projectId: string | null, topic: string | null, subject: string): string {
  if (projectId) return 'p:' + projectId;
  const t = (topic || topicFromSubject(subject)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return 't:' + (t || 'egyeb');
}

const LABELS: [RegExp, string][] = [
  [/store\.steampowered\.com|steamcommunity\.com/i, 'Steam'], [/(meta|oculus)\.com\/(experiences|quest)/i, 'Quest store'],
  [/store\.playstation\.com|playstation\.com\/[a-z-]+\/games/i, 'PlayStation'], [/xbox\.com\/[a-z-]+\/games\/store/i, 'Xbox'], [/nintendo\.com\/[a-z-]+\/store/i, 'Nintendo'],
  [/apps\.apple\.com/i, 'App Store'], [/play\.google\.com\/store/i, 'Google Play'], [/store\.epicgames\.com/i, 'Epic'],
  [/itch\.io/i, 'itch.io'], [/youtube\.com|youtu\.be|vimeo\.com/i, 'Videó'], [/twitch\.tv/i, 'Twitch'],
  [/drive\.google\.com|docs\.google\.com/i, 'Google Drive'], [/dropbox\.com/i, 'Dropbox'], [/wetransfer\.com/i, 'WeTransfer'],
  [/(pitch|deck|presentation|\.pdf)/i, 'Deck'], [/(build|\.apk|\.zip|testflight|download)/i, 'Build'],
  [/discord\.(gg|com)/i, 'Discord'], [/twitter\.com|x\.com/i, 'X'], [/linkedin\.com/i, 'LinkedIn'],
];
const KEEP = /^(Videó|Steam|Quest store)$/;
/** URL-ek kigyűjtése a levélszövegből; leiratkozó és követő linkek nélkül, legfeljebb 6 – ha több van, a videó és a bolti oldal előnyt kap (Dani 2026-12-25). */
export function extractLinks(text: string): { label: string; url: string }[] {
  const out: { label: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    if (/unsubscribe|leiratkoz|list-manage|mailchi\.mp|click\.|track|utm_|\/o\.\w+\?/i.test(url)) continue;
    const key = url.replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; }
    out.push({ label: LABELS.find(([re]) => re.test(url))?.[1] ?? host, url });
    if (out.length >= 40) break;
  }
  if (out.length <= 6) return out;
  const keep = new Set([...out.filter((l) => KEEP.test(l.label)), ...out.filter((l) => !KEEP.test(l.label))].slice(0, 6));
  return out.filter((l) => keep.has(l));
}
