import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { commitImport, createPreview } from '@/lib/own-data';
import { parseTable } from '@/lib/own-data/parse';
import { isDateFormat, serialToDate, XlsxError, xlsxToTsv } from '@/lib/own-data/xlsx';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Excel (.xlsx) import (leírás 15.): új csomag nélkül, a Node beépített zlib-jével. Ami nem olvasható biztosan, az hiba (nem találgatunk).
 * A minta (tests/fixtures/sales-sample.xlsx) kitalált tesztadat, openpyxl-lel készült (Excel-kompatibilis: megosztott szövegek, stílusok, 2 munkalap).
 */
const sample = () => readFileSync('tests/fixtures/sales-sample.xlsx');

/** Kézzel összerakott .xlsx (ZIP, deflate) – a ritkább esetekhez. */
function makeXlsx(files: Record<string, string>, opts: { encrypt?: string; stored?: boolean; fakeSize?: number } = {}): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const data = opts.stored ? raw : deflateRawSync(raw);
    const n = Buffer.from(name, 'utf8');
    const flags = opts.encrypt === name ? 1 : 0, method = opts.stored ? 0 : 8;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(opts.fakeSize ?? raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, data); centrals.push(ch, n);
    off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(Object.keys(files).length, 8); eo.writeUInt16LE(Object.keys(files).length, 10);
  eo.writeUInt32LE(cd.length, 12); eo.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eo]);
}
const WB = (extra = '') => `<?xml version="1.0"?><workbook xmlns:r="r"><workbookPr${extra}/><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const RELS = `<Relationships><Relationship Id="rId1" Type="ws" Target="/xl/worksheets/sheet1.xml"/></Relationships>`;
const STYLES = `<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;Ft&quot;#,##0"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/><xf numFmtId="164"/></cellXfs></styleSheet>`;
const sheet = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;

describe('xlsx → TSV', () => {
  it('valódi minta: 2 munkalap, dátum-formátum, százalék, kihagyott sor és oszlop, pontos szövegek', () => {
    const x = xlsxToTsv(sample(), 1);
    expect(x.sheets).toEqual(['Összesítő', 'Havi adat']);
    expect(x.sheet).toBe('Havi adat');
    expect(x.tsv.split('\n')).toEqual([
      'Month\tGame\tUnits\tNet revenue\tRating\tNote',
      '2026-01-01\tKitalált Játék VR\t120\t1234.56\t85\tteszt; pontosvessző, vessző',
      '2026-02-01\tKitalált Játék VR\t95\t987.5\t90\tkét szó',                 // a cellán belüli tabulátor szóköz lesz
      '2026-03\tKitalált Játék VR\t\t10.1\t\tÜnnepi akció & „idézőjel”',
      '\tritka sor',
    ]);
    expect(x.warnings).toEqual(['A munkafüzetben 2 munkalap van; most ez: „Havi adat”.']);
    // a CSV-olvasó ugyanazokat az oszlopokat látja
    const t = parseTable(x.tsv);
    expect(t.headers).toEqual(['Month', 'Game', 'Units', 'Net revenue', 'Rating', 'Note']);
    expect(t.rows[0]).toEqual(['2026-01-01', 'Kitalált Játék VR', '120', '1234.56', '85', 'teszt; pontosvessző, vessző']);
    expect(xlsxToTsv(sample()).sheet).toBe('Összesítő');   // alapból az első lap
  });

  it('cellatípusok: inline szöveg, képlet eredménye, logikai, hiba, rich text, dátum 1904, saját pénz-formátum, idézőjel', () => {
    const rows = `<row r="1"><c r="A1" t="inlineStr"><is><t>Fej "1"</t></is></c><c r="C1" t="s"><v>0</v></c></row>
      <row r="2"><c r="A2" s="1"><v>1</v></c><c r="B2" t="str"><f>A1</f><v>kész</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="e"><v>#N/A</v></c><c r="E2" s="2"><v>0.125</v></c><c r="F2" s="3"><v>1500</v></c><c r="G2"><v>12.300000000000001</v></c><c r="H2"/></row>`;
    const sst = `<sst><si><r><t>gaz</t></r><r><t xml:space="preserve">dag </t></r><rPh><t>X</t></rPh></si></sst>`;
    const x = xlsxToTsv(makeXlsx({ 'xl/workbook.xml': WB(' date1904="1"'), 'xl/_rels/workbook.xml.rels': RELS, 'xl/styles.xml': STYLES, 'xl/sharedStrings.xml': sst, 'xl/worksheets/sheet1.xml': sheet(rows) }));
    expect(x.sheet).toBe('A & B');
    expect(x.tsv.split('\n')).toEqual(['"Fej ""1"""\t\tgazdag', '1904-01-02\tkész\tTRUE\t\t12.5\t1500\t12.3']);
    expect(x.warnings).toEqual(['1 cellában Excel-hiba volt (pl. #N/A) – ezek üresen kerültek át.']);
    expect(parseTable(x.tsv).headers[0]).toBe('Fej "1"');
  });

  it('tömörítetlen ZIP is olvasható; hibák: nem ZIP, régi .xls, jelszavas, hiányzó munkalap, rossz lapszám', () => {
    const files = { 'xl/workbook.xml': WB(), 'xl/_rels/workbook.xml.rels': RELS, 'xl/worksheets/sheet1.xml': sheet('<row r="1"><c r="A1"><v>7</v></c></row>') };
    expect(xlsxToTsv(makeXlsx(files, { stored: true })).tsv).toBe('7');
    expect(() => xlsxToTsv(Buffer.from('Month,Units\n2026-01,5'))).toThrow(/nem ZIP/);
    expect(() => xlsxToTsv(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...Array(40).fill(0)]))).toThrow(/\.xls/);
    expect(() => xlsxToTsv(makeXlsx(files, { encrypt: 'xl/worksheets/sheet1.xml' }))).toThrow(/jelszóval/);
    expect(() => xlsxToTsv(makeXlsx({ 'xl/workbook.xml': WB(), 'xl/_rels/workbook.xml.rels': RELS }))).toThrow(/munkalap nem olvasható/);
    expect(() => xlsxToTsv(makeXlsx(files), 3)).toThrow(XlsxError);
    expect(() => xlsxToTsv(makeXlsx({ 'docProps/app.xml': '<x/>' }))).toThrow(/nem Excel/);
  });

  it('ZIP-bomba ellen: a túl nagy kibontott munkalap hiba – akkor is, ha a fájl hamis méretet ír magáról', () => {
    const big = sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>${'a'.repeat(31_000_000)}</t></is></c></row>`);
    const files = { 'xl/workbook.xml': WB(), 'xl/_rels/workbook.xml.rels': RELS, 'xl/worksheets/sheet1.xml': big };
    expect(() => xlsxToTsv(makeXlsx(files))).toThrow(/egy munkalap legfeljebb 30 MB/);                  // a tartalomjegyzék szerinti méret
    expect(() => xlsxToTsv(makeXlsx(files, { fakeSize: 100 }))).toThrow(/sérült vagy kibontva túl nagy/);   // hazudik a méretről → a kibontás áll meg
  });

  it('dátum-formátum felismerése és sorszám → dátum', () => {
    expect(isDateFormat('yyyy-mm')).toBe(true);
    expect(isDateFormat('[$-409]mmm\\-yy;@')).toBe(true);
    expect(isDateFormat('d-mmm')).toBe(true);   // év nélkül is dátum
    expect(isDateFormat('dddd')).toBe(true);    // csak a nap neve
    expect(isDateFormat('"Ft"#,##0')).toBe(false);
    expect(isDateFormat('0.00 "days"')).toBe(false);
    expect(isDateFormat('mm:ss')).toBe(false);
    expect(isDateFormat('General')).toBe(false);
    expect(serialToDate(46023, false)).toBe('2026-01-01');
    expect(serialToDate(0, false)).toBeNull();
  });
});

describe('adatbázis: Excelből ugyanaz a feldolgozás, mint CSV-ből', () => {
  let admin = '';
  beforeAll(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
    await createGame({ name: 'Kitalált Játék VR', origin: 'kezi' });
  });
  afterAll(async () => { await closePool(); });

  it('előnézet → betöltés: a hónap, darab, nettó a cellákból; ugyanaz a fájl kétszer nem', async () => {
    const x = xlsxToTsv(sample(), 1);
    const a = await createPreview({ fileName: 'minta.xlsx – Havi adat', text: x.tsv, platform: 'meta', currency: 'USD' }, admin);
    expect(a.mapping).toMatchObject({ month: 'Month', game: 'Game', units: 'Units', net: 'Net revenue', rating: 'Rating', note: 'Note' });
    expect(a.decimal).toBe('.');
    const ok = a.rows.filter((r) => r.status === 'uj');
    // üres cella: nincs érték (nem 0)
    expect(ok.map((r) => [r.month, r.values.units ?? null, r.values.net ?? null])).toEqual([['2026-01-01', 120, 1234.56], ['2026-02-01', 95, 987.5], ['2026-03-01', null, 10.1]]);
    await commitImport(a.importId, { approveOverwrite: false }, admin);
    const r = await q1<{ units: number; net: string; rating: string }>(`SELECT units, net::text, rating::text FROM sales_monthly WHERE month = '2026-01-01' AND superseded_at IS NULL`);
    expect(r).toEqual({ units: 120, net: '1234.56', rating: '85' });
    await expect(createPreview({ fileName: 'újra.xlsx', text: x.tsv, platform: 'meta', currency: 'USD' }, admin)).rejects.toThrow(/már betöltötted/);
  });
});
