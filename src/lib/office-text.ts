import { entryText, readZip, unescape } from './own-data/xlsx';

/**
 * Word (.docx) és PowerPoint (.pptx) melléklet szövege (Dani 2026-12-19: „ha doksit kapunk, azt is érdemes elolvasni / értelmezni”).
 * Új csomag nélkül: mindkettő ZIP + XML (ugyanaz a ZIP-olvasó, mint az Excel-importnál: jelszavas / ZIP64 / túl nagy → hiba, nem találgatunk).
 * Csak a látható szöveg (bekezdésenként / diánként); kép, makró, beágyazott fájl nem.
 */
const paragraphs = (xml: string, para: string, text: string) =>
  [...xml.matchAll(new RegExp(`<${para}\\b[\\s\\S]*?</${para}>`, 'g'))]
    .map((m) => [...m[0].matchAll(new RegExp(`<${text}(?:\\s[^>]*)?>([\\s\\S]*?)</${text}>`, 'g'))].map((t) => unescape(t[1])).join(''))
    .map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);

export function docxText(buf: Buffer): string {
  const zip = readZip(buf);
  const xml = entryText(buf, zip, 'word/document.xml');
  if (xml === null) throw new Error('Nem Word-dokumentum (hiányzik a word/document.xml).');
  return paragraphs(xml, 'w:p', 'w:t').join('\n');
}

export function pptxText(buf: Buffer): { text: string; pages: number } {
  const zip = readZip(buf);
  const slides = [...zip.keys()].map((k) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(k)).filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (!slides.length) throw new Error('Nem PowerPoint-bemutató (nincs benne dia).');
  const parts = slides.map((m, i) => `[${i + 1}. dia]\n${paragraphs(entryText(buf, zip, m[0]) ?? '', 'a:p', 'a:t').join('\n')}`);
  return { text: parts.join('\n\n'), pages: slides.length };
}
