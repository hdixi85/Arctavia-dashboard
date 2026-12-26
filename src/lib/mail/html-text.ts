/**
 * Csak HTML-ben érkezett levél → olvasható szöveg (2026-12-26, Body Mind Games képernyőkép: „Founder &amp; Lead Developer”, sortörések nélkül egybefolyva).
 * A sortörések és a bekezdések megmaradnak, a linkek címe a szöveg után < > között (mint a sima szöveges leveleknél – különben a videó / bolti link elveszne).
 */
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™', bull: '•', middot: '·' };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}
export function htmlToText(html: string): string {
  const t = html
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_a, h1?: string, h2?: string, inner?: string) => {
      const url = decodeEntities(h1 ?? h2 ?? '').trim(), text = (inner ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const bare = (x: string) => x.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase();
      return !/^https?:\/\/[^\s<>]+$/i.test(url) || url.length > 300 || bare(decodeEntities(text)) === bare(url) ? ` ${text} ` : ` ${text} &lt;${url.replace(/&/g, '&amp;')}&gt; `;
    })
    .replace(/<li\b[^>]*>/gi, '\n- ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(p|div|tr|table|ul|ol|h[1-6]|blockquote|section|article|header|footer)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(t).replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ ([,.;:!?])(?=\s|$)/g, '$1').trim();
}
