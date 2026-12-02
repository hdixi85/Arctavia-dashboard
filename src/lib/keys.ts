/**
 * Steam / Quest kulcsok felismerése a levelekben (determinisztikus, nincs AI). Csak belső használatra: az appban és a
 * csapat-összefoglalóban jelenik meg, partnernek soha nem megy ki. Hamis találat ellen: kell betű ÉS szám a kódban,
 * és vagy kulcs-szó (key / kulcs / code / kód / redeem) a környezetben, vagy a klasszikus Steam-formátum + „steam” szó.
 */
export type GameKey = { platform: 'Steam' | 'Quest' | 'ismeretlen'; code: string };

const CODE = /\b[A-Z0-9]{4,6}(?:-[A-Z0-9]{4,6}){2,5}\b/g;
const STEAM_FMT = /^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}(?:-[A-Z0-9]{5}-[A-Z0-9]{5})?$/;
const KEYWORD = /\b(keys?|kulcs\w*|codes?|kód\w*|redeem\w*|beváltó\w*)\b/i;

export function detectKeys(text: string, opts: { quoted?: boolean } = {}): GameKey[] {
  const lines = text.split(/\r?\n/);
  const out: GameKey[] = [];
  const seen = new Set<string>();
  const whole = text.toLowerCase();
  lines.forEach((line, i) => {
    if (!opts.quoted && /^\s*>/.test(line)) return;                                   // idézett (korábbi) sor – a saját válaszainkat ne vegyük újra
    for (const m of line.matchAll(CODE)) {
      const code = m[0];
      if (!/[A-Z]/.test(code) || !/\d/.test(code) || seen.has(code)) continue;
      const ctx = lines.slice(Math.max(0, i - 2), i + 1).join(' ');
      const ok = KEYWORD.test(ctx) || (STEAM_FMT.test(code) && whole.includes('steam'));
      if (!ok) continue;
      seen.add(code);
      // platform: előbb ugyanabból a sorból, ha ott nem egyértelmű, a megelőző két sorból
      const plat = (s: string): GameKey['platform'] | null => { const st = /steam/i.test(s), qu = /\b(quest|oculus|meta)\b/i.test(s); return st && !qu ? 'Steam' : qu && !st ? 'Quest' : null; };
      out.push({ code, platform: plat(line) ?? plat(ctx) ?? (STEAM_FMT.test(code) && whole.includes('steam') && !/\b(quest|oculus|meta)\b/i.test(ctx) ? 'Steam' : 'ismeretlen') });
      if (out.length >= 20) return;
    }
  });
  return out;
}

/** A kulcsok kitakarása (nem admin felhasználónak, továbbított levélben, és az AI-nak küldött szövegben). */
export function maskKeys(text: string): string {
  const codes = detectKeys(text.replace(/^\s*>+\s?/gm, ''), { quoted: true }).map((k) => k.code);
  let out = text;
  for (const c of codes) out = out.split(c).join('[kulcs – csak adminnak látható]');
  return out;
}
