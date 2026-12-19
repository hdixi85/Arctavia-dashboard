import { inflateRawSync } from 'node:zlib';

/**
 * Excel (.xlsx) → tabulátorral elválasztott szöveg (leírás 15.; Dani 2026-12-18: esti csomag 4. része).
 * Új csomag nélkül: az .xlsx egy ZIP-fájl XML-ekkel – a ZIP-et a Node beépített zlib-je bontja ki, az XML-ből csak a cellaértékeket olvassuk.
 * Utána ugyanaz a feldolgozás fut, mint a CSV-nél (leképezés, ellenőrzés, előnézet, jóváhagyás) – az eredeti fájl helyett a belőle készült szöveg marad meg.
 * Szabályok:
 *  - amit nem tudunk biztosan olvasni (jelszavas, ZIP64, sérült, túl nagy), az HIBA, nem találgatunk;
 *  - dátum-formátumú szám → ÉÉÉÉ-HH-NN; százalék-formátumú szám → a látható érték (0,85 → 85); egyéb szám → ahogy az Excel tárolja (pont tizedesjel);
 *  - képlet: a fájlba mentett utolsó eredmény (az Excel ezt menti); hibás cella (#N/A stb.) → üres, és figyelmeztetés;
 *  - ZIP-bomba ellen: legfeljebb 2000 bejegyzés, egy XML legfeljebb 30 MB kibontva.
 */
export const MAX_XLSX_BYTES = 5_000_000;
const MAX_ENTRIES = 2000;
const MAX_ENTRY_BYTES = 30_000_000;

export class XlsxError extends Error { constructor(message: string) { super(message); this.name = 'XlsxError'; } }

type Entry = { name: string; method: number; flags: number; compSize: number; size: number; offset: number };

export function readZip(buf: Buffer): Map<string, Entry> {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new XlsxError('Ez nem .xlsx fájl (nem ZIP-formátumú). A régi .xls formátumot nem tudom olvasni – mentsd .xlsx-ként vagy CSV-ként.');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new XlsxError('A fájl sérült (nem találom a ZIP tartalomjegyzékét).');
  const count = buf.readUInt16LE(eocd + 10), cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new XlsxError('Túl nagy / ZIP64-es fájl – ezt nem tudom olvasni. Bontsd kisebbre, vagy mentsd CSV-ként.');
  if (count > MAX_ENTRIES) throw new XlsxError('A fájlban túl sok rész van.');
  const out = new Map<string, Entry>();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new XlsxError('A fájl sérült (hibás ZIP tartalomjegyzék).');
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.set(name, { name, flags: buf.readUInt16LE(p + 8), method: buf.readUInt16LE(p + 10), compSize: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24), offset: buf.readUInt32LE(p + 42) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export function entryText(buf: Buffer, zip: Map<string, Entry>, name: string): string | null {
  const e = zip.get(name);
  if (!e) return null;
  if (e.flags & 1) throw new XlsxError('A fájl jelszóval védett – mentsd el jelszó nélkül.');
  if (e.size > MAX_ENTRY_BYTES) throw new XlsxError('A fájl kibontva túl nagy (egy munkalap legfeljebb 30 MB).');
  const lh = e.offset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) throw new XlsxError('A fájl sérült (hibás ZIP-bejegyzés).');
  const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
  const data = buf.subarray(start, start + e.compSize);
  if (data.length !== e.compSize) throw new XlsxError('A fájl sérült (csonka).');
  let raw: Buffer;
  if (e.method === 0) raw = data;
  else if (e.method === 8) {
    try { raw = inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }); } catch { throw new XlsxError('A fájl sérült vagy kibontva túl nagy.'); }
  } else throw new XlsxError('Ismeretlen tömörítés a fájlban – mentsd újra Excelben .xlsx-ként.');
  return raw.toString('utf8');
}

export const unescape = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
  const k = e.toLowerCase();
  if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
  const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? unescape(m[1]) : null; };
/** A <t> elemek szövege (a kiejtési segéd <rPh> nélkül). */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => unescape(m[1] ?? '')).join('');

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const PCT_IDS = new Set([9, 10]);
/** Dátum-e a formátumkód: van benne év / nap / hónap jelölő (idézőjeles szöveg és [..] blokk nélkül). */
export function isDateFormat(code: string): boolean {
  const c = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '').toLowerCase();
  return /[yd]/.test(c) || /(^|[^a-z])m{1,4}([^a-z]|$)/.test(c) && !/[hs]/.test(c);
}

/** Excel-sorszám → ÉÉÉÉ-HH-NN (1900-as rendszer: 1899-12-30-tól; 1904-es: 1904-01-01-től). */
export function serialToDate(serial: number, date1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(base + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}
const plain = (n: number) => { const r = Number(n.toPrecision(15)); return Math.abs(r) >= 1e21 ? String(r) : r.toString().includes('e') ? r.toFixed(20).replace(/0+$/, '').replace(/\.$/, '') : String(r); };

const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

export type XlsxResult = { tsv: string; sheets: string[]; sheet: string; rows: number; warnings: string[] };

/** Egy munkalap (alapból az első) → TSV. A munkalapok neve a választóhoz. */
export function xlsxToTsv(buf: Buffer, sheetIndex = 0): XlsxResult {
  if (buf.length > MAX_XLSX_BYTES) throw new XlsxError('A fájl túl nagy (legfeljebb 5 MB).');
  const zip = readZip(buf);
  const wb = entryText(buf, zip, 'xl/workbook.xml');
  if (!wb) throw new XlsxError('Ez nem Excel-munkafüzet (nincs benne xl/workbook.xml).');
  const date1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(wb);
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: attr(m[0], 'name') ?? 'munkalap', rid: attr(m[0], 'r:id') }));
  if (!sheets.length) throw new XlsxError('A munkafüzetben nincs munkalap.');
  if (sheetIndex < 0 || sheetIndex >= sheets.length) throw new XlsxError('Nincs ilyen munkalap.');
  const rels = entryText(buf, zip, 'xl/_rels/workbook.xml.rels') ?? '';
  const relTarget = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', attr(m[0], 'Target') ?? '']));
  const target = relTarget.get(sheets[sheetIndex].rid ?? '') ?? '';
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const sheetXml = target ? entryText(buf, zip, path) : null;
  if (!sheetXml) throw new XlsxError('A munkalap nem olvasható (hiányzik a fájlból).');

  const sst = entryText(buf, zip, 'xl/sharedStrings.xml');
  const strings = sst ? [...sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)].map((m) => textOf(m[1] ?? '')) : [];
  const styles = entryText(buf, zip, 'xl/styles.xml') ?? '';
  const custom = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode') ?? '']));
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  const kinds = [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    const code = custom.get(id);
    if (code !== undefined) return code.includes('%') ? 'pct' : isDateFormat(code) ? 'date' : 'num';
    return DATE_IDS.has(id) ? 'date' : PCT_IDS.has(id) ? 'pct' : 'num';
  });

  const warnings: string[] = [];
  let errCells = 0;
  const table: string[][] = [];
  for (const rm of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
    const rAttr = rm[1] ?? rm[3] ?? '';
    const rowNo = Number(/\sr="(\d+)"/.exec(rAttr)?.[1] ?? table.length + 1);
    const cells: string[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = ` ${cm[1]}`, inner = cm[2] ?? '';
      const ref = attr(a, 'r');
      const ci = ref ? colIndex(ref) : next;
      next = ci + 1;
      const t = attr(a, 't') ?? 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val = '';
      if (t === 's') val = v !== undefined ? strings[Number(v)] ?? '' : '';
      else if (t === 'inlineStr') val = textOf(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '');
      else if (t === 'str') val = v !== undefined ? unescape(v) : '';
      else if (t === 'b') val = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (t === 'e') { val = ''; if (v !== undefined) errCells++; }
      else if (v !== undefined) {
        const n = Number(v);
        const kind = kinds[Number(attr(a, 's') ?? 0)] ?? 'num';
        if (!Number.isFinite(n)) val = unescape(v);
        else if (kind === 'date') val = serialToDate(n, date1904) ?? plain(n);
        else if (kind === 'pct') val = plain(n * 100);
        else val = plain(n);
      }
      while (cells.length < ci) cells.push('');
      cells[ci] = val.replace(/[\t\r\n]+/g, ' ').trim();
    }
    while (cells.length && cells[cells.length - 1] === '') cells.pop();   // a sor végi üres cellák nem kellenek
    while (table.length < rowNo - 1) table.push([]);
    table[rowNo - 1] = cells;
  }
  while (table.length && table[table.length - 1].every((c) => c === '')) table.pop();
  const lines = table.filter((r) => r.some((c) => c !== ''));
  if (errCells) warnings.push(`${errCells} cellában Excel-hiba volt (pl. #N/A) – ezek üresen kerültek át.`);
  if (sheets.length > 1) warnings.push(`A munkafüzetben ${sheets.length} munkalap van; most ez: „${sheets[sheetIndex].name}”.`);
  // idézőjeles cella: a CSV-olvasó szabálya szerint idézőjelek közé, a belső idézőjel duplázva
  const q = (c: string) => (c.includes('"') ? `"${c.replace(/"/g, '""')}"` : c);
  return { tsv: lines.map((r) => r.map(q).join('\t')).join('\n'), sheets: sheets.map((s) => s.name), sheet: sheets[sheetIndex].name, rows: lines.length, warnings };
}
