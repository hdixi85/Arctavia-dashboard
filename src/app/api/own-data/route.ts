import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { commitImport, correctMonth, createPreview, discardImport, listImports, MAX_BYTES, previewOf, updatePreview } from '@/lib/own-data';
import { FIELDS } from '@/lib/own-data/parse';
import { MAX_XLSX_BYTES, XlsxError, xlsxToTsv } from '@/lib/own-data/xlsx';

const id = z.string().regex(/^[0-9a-f-]{36}$/i);
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('feltoltes'), fileName: z.string().min(1).max(200), text: z.string().max(MAX_BYTES), platform: z.enum(['steam', 'meta']), gameId: id.nullable().optional(), currency: z.string().max(3).nullable().optional() }),
  // Excel (.xlsx): base64-ben; a szerver TSV-vé alakítja, utána ugyanaz a feldolgozás, mint a CSV-nél
  z.object({ action: z.literal('feltoltes_xlsx'), fileName: z.string().min(1).max(200), data: z.string().max(Math.ceil(MAX_XLSX_BYTES / 3) * 4 + 8), sheet: z.number().int().min(0).max(200).default(0),
    platform: z.enum(['steam', 'meta']), gameId: id.nullable().optional(), currency: z.string().max(3).nullable().optional() }),
  z.object({ action: z.literal('beallitas'), importId: id, mapping: z.record(z.enum(FIELDS), z.string().max(200)).optional(), decimal: z.enum([',', '.']).optional(),
    currency: z.string().max(3).nullable().optional(), gameId: id.nullable().optional(), platform: z.enum(['steam', 'meta']).optional() }),
  z.object({ action: z.literal('betoltes'), importId: id, approveOverwrite: z.boolean().default(false) }),
  z.object({ action: z.literal('elvetes'), importId: id }),
  z.object({ action: z.literal('javitas'), rowId: id, field: z.enum(FIELDS), value: z.string().max(40), reason: z.string().max(300) }),
]);

/** Saját havi platformadat (leírás 15.) – BIZALMAS, csak admin. */
export const GET = route(async (req) => {
  const imp = new URL(req.url).searchParams.get('import');
  if (imp) { if (badId(imp)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 }); const a = await previewOf(imp); return a ? Response.json(a) : Response.json({ error: 'Nincs ilyen import.' }, { status: 404 }); }
  return Response.json({ imports: await listImports() });
}, { admin: true });

export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const a = b.data;
  try {
    if (a.action === 'feltoltes') return Response.json({ ok: true, analysis: await createPreview({ fileName: a.fileName, text: a.text, platform: a.platform, gameId: a.gameId, currency: a.currency }, u.id) });
    if (a.action === 'feltoltes_xlsx') {
      const x = xlsxToTsv(Buffer.from(a.data, 'base64'), a.sheet);
      if (!x.tsv.trim()) return Response.json({ error: `A(z) „${x.sheet}” munkalap üres.`, xlsx: { sheets: x.sheets, sheet: x.sheet, warnings: x.warnings } }, { status: 400 });
      const xlsx = { sheets: x.sheets, sheet: x.sheet, warnings: x.warnings };
      try {
        const analysis = await createPreview({ fileName: `${a.fileName} – ${x.sheet}`, text: x.tsv, platform: a.platform, gameId: a.gameId, currency: a.currency }, u.id);
        return Response.json({ ok: true, analysis, xlsx });
      } catch (e) {
        // a munkalap-választó akkor is kell, ha ez a lap nem használható (pl. az első lap csak megjegyzés)
        if (e instanceof Error && !(e as { code?: string }).code) {
          // a CSV-re szabott üzenet helyett: melyik munkalapon nincs adat, és hogy lehet másikat választani
          const msg = /fejlécet és adatsort/.test(e.message) ? `A(z) „${x.sheet}” munkalapon nem találtam fejlécet és adatsort.${x.sheets.length > 1 ? ' Válassz másik munkalapot.' : ''}` : e.message.slice(0, 300);
          return Response.json({ error: msg, xlsx }, { status: 400 });
        }
        throw e;
      }
    }
    if (a.action === 'beallitas') return Response.json({ ok: true, analysis: await updatePreview(a.importId, a) });
    if (a.action === 'betoltes') return Response.json({ ok: true, ...(await commitImport(a.importId, { approveOverwrite: a.approveOverwrite }, u.id)) });
    if (a.action === 'elvetes') { await discardImport(a.importId, u.id); return Response.json({ ok: true }); }
    await correctMonth(a.rowId, a.field, a.value, a.reason, u.id);
    return Response.json({ ok: true });
  } catch (e) {
    if ((e as { code?: string })?.code) throw e;
    if (e instanceof XlsxError) return Response.json({ error: e.message }, { status: 400 });
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 300) : 'Nem sikerült.' }, { status: 400 });
  }
}, { admin: true });
