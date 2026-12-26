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
  return detectKeysWithContext(text, opts).map(({ code, platform }) => ({ code, platform }));
}

/** Ugyanez a kulcs szűk szövegkörnyezetével (két sor előtte, a sora, egy sor utána) – a kulcstárba emeléshez (qa-key-import.ts). */
export function detectKeysWithContext(text: string, opts: { quoted?: boolean } = {}): (GameKey & { context: string })[] {
  const lines = text.split(/\r?\n/);
  const out: (GameKey & { context: string })[] = [];
  const seen = new Set<string>();
  const whole = text.toLowerCase();
  // kulcslista: a csak kulcsot tartalmazó sor az előző (elfogadott) kulcssor folytatása – a „Keys:” szó már messzebb van (2026-12-22: ezek nem lettek kitakarva)
  let prev: { line: number; ctx: string } | null = null;
  lines.forEach((line, i) => {
    if (!opts.quoted && /^\s*>/.test(line)) return;                                   // idézett (korábbi) sor – a saját válaszainkat ne vegyük újra
    for (const m of line.matchAll(CODE)) {
      const code = m[0];
      if (!/[A-Z]/.test(code) || !/\d/.test(code) || seen.has(code)) continue;
      const own = lines.slice(Math.max(0, i - 2), i + 1).join(' ');
      const listed = prev && i - prev.line <= 2 && !/[\p{L}\p{N}]{2,}/u.test(line.replace(CODE, ' ')) ? prev.ctx : null;
      const ctx = listed ? `${listed} ${own}` : own;
      const ok = KEYWORD.test(ctx) || (STEAM_FMT.test(code) && whole.includes('steam'));
      if (!ok) continue;
      seen.add(code);
      prev = { line: i, ctx: listed ?? own };
      // platform: előbb ugyanabból a sorból, ha ott nem egyértelmű, a megelőző két sorból
      const plat = (s: string): GameKey['platform'] | null => { const st = /steam/i.test(s), qu = /\b(quest|oculus|meta)\b/i.test(s); return st && !qu ? 'Steam' : qu && !st ? 'Quest' : null; };
      out.push({ code, context: lines.slice(Math.max(0, i - 2), i + 2).join('\n'), platform: plat(line) ?? plat(ctx) ?? (STEAM_FMT.test(code) && whole.includes('steam') && !/\b(quest|oculus|meta)\b/i.test(ctx) ? 'Steam' : 'ismeretlen') });
      if (out.length >= 500) return;   // 2026-12-22: 20 volt – egy sorban sok kulcsnál a 20. utániak nem lettek kitakarva
    }
  });
  for (const k of labelledCodes(opts.quoted ? text : text.replace(/^\s*>.*$/gm, ''))) if (!seen.has(k.code)) { seen.add(k.code); out.push(k); }
  return out;
}

/**
 * Névvel megadott promó- / beváltókód bármilyen formában (Dani 2026-12-26, Body Mind Games: „Meta Store promo code *PITCH-A1B2C3* to try Groovy Labs” –
 * „kaptunk promo kodot de megis quest buildet kerunk”). Itt a kód alakja nem elég: közvetlenül előtte kell állnia, hogy mi az, és a mondatnak játék kipróbálásáról kell szólnia
 * (webshop-kedvezmény, belépési / ellenőrző kód nem játék-kulcs). A kódban kell betű és szám is.
 */
const LABELLED = /\b(?:promo(?:tion(?:al)?)?|redeem|redemption|voucher|activation|download|review|press|meta(?: quest| store)?|quest|oculus|steam|store|game|beta|playtest|promóciós|beváltó|aktiváló|promó)[ -]?(?:codes?|keys?|kód\p{L}*|kulcs\p{L}*)(?:\s+(?:is|here|for (?:meta )?quest|for steam))?[\s:=*_"'„”“‘’`()\[\]–—-]{1,12}([A-Z0-9][A-Z0-9-]{3,28}[A-Z0-9])(?![\p{L}\p{N}-])/gu;
const GAME_CTX = /\b(?:meta|quest|oculus|steam|store|play|try|test|demo|build|headset|game|install|kipróbál\w*|játék\w*)\b/i;
const NOT_KEY = /\d ?% ?off|\b(?:discount|coupon|checkout|sale|verification|verify|login|sign[ -]?in|kedvezmény\w*|belépés\w*)\b/i;
function labelledCodes(text: string): (GameKey & { context: string })[] {
  const out: (GameKey & { context: string })[] = [];
  // a címke kis- és nagybetűvel is állhat, a kód csak nagybetűs lehet – ezért a címkét kisbetűsítve keressük
  const src = text.replace(/\b(?:Promo\w*|PROMO\w*|Redeem|REDEEM|Redemption|Voucher|VOUCHER|Activation|Download|Review|Press|Meta|META|Quest|QUEST|Oculus|OCULUS|Steam|STEAM|Store|STORE|Game|GAME|Beta|BETA|Playtest|Promóciós|Beváltó|Aktiváló|Promó|Codes?|CODES?|Keys?|KEYS?|Kód|Kulcs)\b/g, (w) => w.toLowerCase());
  for (const m of src.matchAll(LABELLED)) {
    const code = m[1], end = m.index + m[0].length;
    if (!/[A-Z]/.test(code) || !/\d/.test(code) || out.length >= 500) continue;
    const context = text.slice(Math.max(0, m.index - 120), end + 120), near = text.slice(Math.max(0, m.index - 60), end + 80).replace(/\s+/g, ' ');
    if (!GAME_CTX.test(near) || NOT_KEY.test(near)) continue;
    const st = /steam/i.test(near), qu = /\b(?:quest|oculus|meta)\b/i.test(near);
    out.push({ code, context, platform: st && !qu ? 'Steam' : qu && !st ? 'Quest' : 'ismeretlen' });
  }
  return out;
}

/** A kulcsok kitakarása (nem admin felhasználónak, továbbított levélben, és az AI-nak küldött szövegben). */
export function maskKeys(text: string): string {
  const codes = detectKeys(text.replace(/^\s*>+\s?/gm, ''), { quoted: true }).map((k) => k.code);
  let out = text;
  for (const c of codes) out = out.split(c).join('[kulcs – csak adminnak látható]');
  return out;
}
