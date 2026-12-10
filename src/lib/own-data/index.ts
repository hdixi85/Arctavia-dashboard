import { createHash } from 'node:crypto';
import { audit } from '../audit';
import { q, q1, tx } from '../db';
import { normName } from '../games/util';
import { detectDecimal, type Field, FIELD_LABEL, FIELDS, guessMapping, INTEGER, MONEY, normHead, NUMERIC, parseMonth, parseNumber, parseTable, TOTAL_ROW } from './parse';

/**
 * Saját havi platformadat (leírás 15.) – BIZALMAS, csak admin. Folyamat: feltöltés → előnézet (leképezés, hibák,
 * felülírások) → betöltés. A nyers fájl változatlanul tárolódik; a havi adat verziózott; ugyanarra a hónapra érkező
 * másik fájl (pl. kívánságlista) KIEGÉSZÍT, eltérő meglévő értéket csak jóváhagyással ír felül. Nincs devizaváltás,
 * nincs napi adat kitalálása havi adatból, hiányzó mező null.
 */

export const MAX_BYTES = 2_000_000;
type Values = Partial<Record<Field, number | string | null>>;
export type RowStatus = 'uj' | 'kiegeszit' | 'felulir' | 'azonos' | 'hiba' | 'osszesito';
export type RowResult = { line: number; status: RowStatus; gameId: string | null; gameName: string | null; month: string | null; values: Values; errors: string[]; warnings: string[]; changes: string[] };
export type Analysis = {
  importId: string; fileName: string; platform: 'steam' | 'meta'; status: string; headers: string[]; mapping: Partial<Record<Field, string>>; decimal: ',' | '.';
  currency: string | null; gameId: string | null; counts: Record<RowStatus, number>; rows: RowResult[]; fileWarnings: string[]; truncated: boolean;
};
type ImportRow = { id: string; file_name: string; checksum: string; raw_text: string; platform: 'steam' | 'meta'; default_game: string | null; mapping: Partial<Record<Field, string>>;
  decimal_sep: ',' | '.'; currency: string | null; status: string };
type Active = { id: string; game_id: string; month: string; currency: string | null } & Record<string, unknown>;

const COLS: Field[] = FIELDS.filter((f) => f !== 'game' && f !== 'month');

async function resolveGames(cells: string[], platform: 'steam' | 'meta'): Promise<Map<string, { id: string; name: string } | null>> {
  const out = new Map<string, { id: string; name: string } | null>();
  for (const c of [...new Set(cells.map((x) => x.trim()).filter(Boolean))]) {
    let g: { id: string; name: string } | null = null;
    if (/^\d{3,20}$/.test(c)) {
      g = await q1<{ id: string; name: string }>(`SELECT g.id, g.name FROM game_links l JOIN games g ON g.id = l.game_id WHERE l.kind = $1 AND l.external_id = $2 AND g.merged_into IS NULL AND g.deleted_at IS NULL LIMIT 1`,
        [platform === 'steam' ? 'steam' : 'quest', c]);
    }
    if (!g) {
      const n = normName(c);
      const hits = await q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE (norm_name = $1 OR $2 = ANY(aliases)) AND merged_into IS NULL AND deleted_at IS NULL LIMIT 2`, [n, c]);
      g = hits.length === 1 ? hits[0] : null;   // több azonos nevű játéknál nem találgatunk
    }
    out.set(c, g);
  }
  return out;
}

async function analyze(imp: ImportRow): Promise<Analysis> {
  const t = parseTable(imp.raw_text);
  const col = (f: Field) => (imp.mapping[f] ? t.headers.indexOf(imp.mapping[f]!) : -1);
  const idx = Object.fromEntries(FIELDS.map((f) => [f, col(f)])) as Record<Field, number>;
  const fileWarnings: string[] = [];
  if (idx.month < 0) fileWarnings.push('Válaszd ki, melyik oszlop a hónap.');
  if (idx.game < 0 && !imp.default_game) fileWarnings.push('Válaszd ki a játékot (vagy a játék oszlopát).');
  if (!COLS.some((f) => f !== 'currency' && f !== 'note' && idx[f] >= 0)) fileWarnings.push('Legalább egy adatoszlopot rendelj hozzá (pl. eladott darab, bevétel, kívánságlista).');
  if (t.truncated) fileWarnings.push('A fájl 5000 sornál hosszabb; csak az első 5000 sort dolgoztam fel.');
  const games = idx.game >= 0 ? await resolveGames(t.rows.map((r) => r[idx.game] ?? ''), imp.platform) : new Map();
  const defGame = imp.default_game ? await q1<{ id: string; name: string }>(`SELECT id, name FROM games WHERE id = $1`, [imp.default_game]) : null;
  const ids = new Set<string>([...games.values()].filter(Boolean).map((g) => g!.id));
  if (defGame) ids.add(defGame.id);
  const active = ids.size ? await q<Active>(`SELECT * FROM sales_monthly WHERE game_id = ANY($1) AND platform = $2 AND superseded_at IS NULL`, [[...ids], imp.platform]) : [];

  const rows: RowResult[] = [];
  const seen = new Map<string, RowResult>();
  const totals: RowResult[] = [];
  t.rows.forEach((cells, i) => {
    const r: RowResult = { line: i + 2, status: 'uj', gameId: null, gameName: null, month: null, values: {}, errors: [], warnings: [], changes: [] };
    const cell = (f: Field) => (idx[f] >= 0 ? (cells[idx[f]] ?? '').trim() : '');
    if ((idx.game >= 0 && TOTAL_ROW.test(normHead(cell('game')))) || (idx.month >= 0 && TOTAL_ROW.test(normHead(cell('month'))))) {
      r.status = 'osszesito';
      for (const f of ['units', 'gross', 'net'] as Field[]) if (idx[f] >= 0) r.values[f] = parseNumber(cell(f), imp.decimal_sep);
      totals.push(r); rows.push(r); return;
    }
    if (cells.every((c) => !c.trim())) return;
    // játék
    if (idx.game >= 0 && cell('game')) {
      const g = games.get(cell('game'));
      if (g) { r.gameId = g.id; r.gameName = g.name; } else r.errors.push(`Ismeretlen vagy nem egyértelmű játék: „${cell('game').slice(0, 60)}” – vedd fel a Játékok között, vagy válassz egy játékot a fájlhoz.`);
    } else if (defGame) { r.gameId = defGame.id; r.gameName = defGame.name; }
    else r.errors.push('Nincs megadva a játék.');
    // hónap
    if (idx.month >= 0) { r.month = parseMonth(cell('month')); if (!r.month) r.errors.push(`Nem értelmezhető hónap: „${cell('month').slice(0, 30)}” (pl. 2024-03 vagy 2024. március).`); }
    // értékek
    for (const f of COLS) {
      if (idx[f] < 0) continue;
      const raw = cell(f);
      if (f === 'currency') { const c = raw.toUpperCase(); if (c) { if (/^[A-Z]{3}$/.test(c)) r.values.currency = c; else r.errors.push(`Érvénytelen deviza: „${raw.slice(0, 10)}” (háromjegyű kód kell, pl. USD).`); } continue; }
      if (f === 'note') { if (raw) r.values.note = raw.slice(0, 300); continue; }
      const v = parseNumber(raw, imp.decimal_sep);
      if (v === null) continue;
      if (Number.isNaN(v)) { r.errors.push(`${FIELD_LABEL[f]}: nem szám („${raw.slice(0, 20)}”, tizedesjel: „${imp.decimal_sep}”).`); continue; }
      if (v < 0) { r.errors.push(`${FIELD_LABEL[f]}: negatív érték (${raw}). A visszatérítést pozitív számként, a saját oszlopában add meg.`); continue; }
      if (INTEGER.has(f) && !Number.isInteger(v)) { r.errors.push(`${FIELD_LABEL[f]}: egész szám kell (${raw}).`); continue; }
      if (f === 'rating' && v > 100) { r.errors.push(`${FIELD_LABEL.rating}: túl nagy érték (${raw}).`); continue; }
      r.values[f] = v;
    }
    if (!r.values.currency && imp.currency) r.values.currency = imp.currency;
    if ([...MONEY].some((f) => typeof r.values[f] === 'number') && !r.values.currency) r.errors.push('Pénzösszeg deviza nélkül: adj meg deviza-oszlopot vagy a fájl devizáját.');
    if (typeof r.values.net === 'number' && typeof r.values.gross === 'number' && r.values.net > r.values.gross) r.warnings.push('A nettó nagyobb, mint a bruttó – ellenőrizd az oszlopokat.');
    if (!COLS.some((f) => f !== 'currency' && f !== 'note' && r.values[f] !== undefined)) r.warnings.push('Üres adatsor.');
    // duplikátum a fájlon belül
    if (r.gameId && r.month) {
      const k = `${r.gameId}|${r.month}`;
      const prev = seen.get(k);
      if (prev) {
        const msg = `Ugyanaz a játék és hónap többször szerepel (${prev.line}. és ${r.line}. sor) – napi adat helyett havi összesítést tölts fel, vagy javítsd a fájlt.`;
        r.errors.push(msg);
        if (!prev.errors.includes(msg)) prev.errors.push(msg);
      } else seen.set(k, r);
    }
    rows.push(r);
  });
  // meglévő adathoz képest
  for (const r of rows) {
    if (r.status === 'osszesito') continue;
    if (r.errors.length) { r.status = 'hiba'; continue; }
    const old = active.find((a) => a.game_id === r.gameId && a.month === r.month);
    if (!old) { r.status = 'uj'; continue; }
    const money = [...MONEY].some((f) => typeof r.values[f] === 'number');
    if (money && old.currency && r.values.currency && old.currency !== r.values.currency) { r.errors.push(`Eltérő deviza ugyanarra a hónapra (meglévő: ${old.currency}) – nincs automatikus átváltás.`); r.status = 'hiba'; continue; }
    let fill = false;
    for (const f of COLS) {
      const nv = r.values[f];
      if (nv === undefined || nv === null) continue;
      const ov = old[f] === null || old[f] === undefined ? null : NUMERIC.has(f) ? Number(old[f]) : String(old[f]);
      if (ov === null) fill = true;
      else if (ov !== nv) r.changes.push(`${FIELD_LABEL[f]}: ${ov} → ${nv}`);
    }
    r.status = r.changes.length ? 'felulir' : fill ? 'kiegeszit' : 'azonos';
  }
  // egyeztetés az összesítő sorral
  for (const tr of totals) {
    for (const f of ['units', 'gross', 'net'] as Field[]) {
      const tv = tr.values[f];
      if (typeof tv !== 'number' || Number.isNaN(tv)) continue;
      const sum = rows.filter((r) => r.status !== 'osszesito' && r.status !== 'hiba' && typeof r.values[f] === 'number').reduce((a, r) => a + (r.values[f] as number), 0);
      if (Math.abs(sum - tv) > 0.01 * Math.max(1, Math.abs(tv)) && Math.abs(sum - tv) >= 1) tr.warnings.push(`Egyeztetés: az összesítő sor „${FIELD_LABEL[f]}” értéke ${tv}, a betölthető sorok összege ${Math.round(sum * 100) / 100}.`);
      else tr.warnings.push(`Egyeztetés rendben (${FIELD_LABEL[f]}).`);
    }
  }
  const counts = { uj: 0, kiegeszit: 0, felulir: 0, azonos: 0, hiba: 0, osszesito: 0 } as Record<RowStatus, number>;
  for (const r of rows) counts[r.status]++;
  return { importId: imp.id, fileName: imp.file_name, platform: imp.platform, status: imp.status, headers: t.headers, mapping: imp.mapping, decimal: imp.decimal_sep,
    currency: imp.currency, gameId: imp.default_game, counts, rows, fileWarnings, truncated: t.truncated };
}

const getImport = (id: string) => q1<ImportRow>(`SELECT * FROM sales_imports WHERE id = $1`, [id]);

export async function createPreview(a: { fileName: string; text: string; platform: 'steam' | 'meta'; gameId?: string | null; currency?: string | null }, userId: string): Promise<Analysis> {
  if (!a.text.trim()) throw new Error('Üres a fájl.');
  if (Buffer.byteLength(a.text) > MAX_BYTES) throw new Error('A fájl túl nagy (legfeljebb 2 MB). Bontsd több részre.');
  const checksum = createHash('sha256').update(a.text).digest('hex');
  const done = await q1<{ loaded_at: Date }>(`SELECT loaded_at FROM sales_imports WHERE checksum = $1 AND status = 'betoltve'`, [checksum]);
  if (done) throw new Error(`Ezt a fájlt már betöltötted (${new Date(done.loaded_at).toISOString().slice(0, 10)}). Ugyanazt kétszer nem töltöm be.`);
  const t = parseTable(a.text);
  if (!t.headers.length || !t.rows.length) throw new Error('Nem találtam fejlécet és adatsort a fájlban (CSV kell: vesszővel, pontosvesszővel vagy tabulátorral elválasztva).');
  const mapping = guessMapping(t.headers);
  const numericCells = t.rows.slice(0, 200).flatMap((r) => r.filter((_, i) => i !== t.headers.indexOf(mapping.month ?? '') && i !== t.headers.indexOf(mapping.game ?? '')));
  const cur = a.currency && /^[A-Za-z]{3}$/.test(a.currency) ? a.currency.toUpperCase() : null;
  const r = await q1<{ id: string }>(`INSERT INTO sales_imports (file_name, checksum, raw_text, platform, default_game, mapping, decimal_sep, currency, uploaded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [a.fileName.slice(0, 200), checksum, a.text, a.platform, a.gameId ?? null, JSON.stringify(mapping), detectDecimal(numericCells), cur, userId]);
  await audit({ userId, action: 'sales_import_uploaded', entityType: 'sales_import', entityId: r!.id, details: { fileName: a.fileName, platform: a.platform } });
  return analyze((await getImport(r!.id))!);
}

/** Leképezés / tizedesjel / deviza / alapjáték módosítása – a nyers fájl nem változik. */
export async function updatePreview(id: string, a: { mapping?: Partial<Record<Field, string>>; decimal?: ',' | '.'; currency?: string | null; gameId?: string | null; platform?: 'steam' | 'meta' }): Promise<Analysis> {
  const imp = await getImport(id);
  if (!imp) throw new Error('Nincs ilyen import.');
  if (imp.status !== 'elonezet') throw new Error('Ez az import már lezárult.');
  const t = parseTable(imp.raw_text);
  const mapping = a.mapping ? Object.fromEntries(Object.entries(a.mapping).filter(([f, h]) => (FIELDS as readonly string[]).includes(f) && h && t.headers.includes(h))) : imp.mapping;
  const cur = a.currency === undefined ? imp.currency : a.currency && /^[A-Za-z]{3}$/.test(a.currency) ? a.currency.toUpperCase() : null;
  await q(`UPDATE sales_imports SET mapping = $2, decimal_sep = $3, currency = $4, default_game = $5, platform = $6 WHERE id = $1`,
    [id, JSON.stringify(mapping), a.decimal ?? imp.decimal_sep, cur, a.gameId === undefined ? imp.default_game : a.gameId, a.platform ?? imp.platform]);
  return analyze((await getImport(id))!);
}

export async function previewOf(id: string): Promise<Analysis | null> {
  const imp = await getImport(id);
  return imp ? analyze(imp) : null;
}

/**
 * Betöltés: az új és a kiegészítő sorok bekerülnek; eltérő meglévő értéket csak `approveOverwrite` mellett írunk felül
 * (új verzió, a régi megmarad). A hibás sorok kimaradnak és a jelentésben szerepelnek.
 */
export async function commitImport(id: string, opts: { approveOverwrite: boolean }, userId: string) {
  const imp = await getImport(id);
  if (!imp) throw new Error('Nincs ilyen import.');
  if (imp.status !== 'elonezet') throw new Error('Ez az import már lezárult.');
  const an = await analyze(imp);
  if (an.fileWarnings.some((w) => /Válaszd ki|Legalább egy/.test(w))) throw new Error(an.fileWarnings[0]);
  let loaded = 0, skipped = 0;
  await tx(async (c) => {
    const again = await c.query(`SELECT 1 FROM sales_imports WHERE checksum = $1 AND status = 'betoltve'`, [imp.checksum]);
    if (again.rowCount) throw new Error('Ezt a fájlt közben már betöltötték.');
    for (const r of an.rows) {
      if (r.status === 'hiba' || r.status === 'osszesito' || r.status === 'azonos') { if (r.status === 'azonos') skipped++; continue; }
      if (r.status === 'felulir' && !opts.approveOverwrite) { skipped++; continue; }
      const old = (await c.query<Active & { version: number }>(`SELECT * FROM sales_monthly WHERE game_id = $1 AND platform = $2 AND month = $3 AND superseded_at IS NULL FOR UPDATE`, [r.gameId, imp.platform, r.month])).rows[0];
      const merged: Record<string, unknown> = {};
      for (const f of COLS) merged[f] = r.values[f] !== undefined && r.values[f] !== null ? r.values[f] : old ? old[f] ?? null : null;
      if (old) await c.query(`UPDATE sales_monthly SET superseded_at = now() WHERE id = $1`, [old.id]);
      await c.query(`INSERT INTO sales_monthly (game_id, platform, month, version, ${COLS.join(', ')}, import_id, source_row)
        VALUES ($1, $2, $3, $4, ${COLS.map((_, i) => `$${i + 5}`).join(', ')}, $${COLS.length + 5}, $${COLS.length + 6})`,
      [r.gameId, imp.platform, r.month, (old?.version ?? 0) + 1, ...COLS.map((f) => merged[f]), id, r.line]);
      loaded++;
    }
    await c.query(`UPDATE sales_imports SET status = 'betoltve', loaded_at = now(), rows_total = $2, rows_loaded = $3, rows_error = $4, rows_skipped = $5, report = $6 WHERE id = $1`,
      [id, an.rows.filter((r) => r.status !== 'osszesito').length, loaded, an.counts.hiba, skipped,
        JSON.stringify({ errors: an.rows.filter((r) => r.errors.length).map((r) => ({ line: r.line, errors: r.errors })).slice(0, 500),
          totals: an.rows.filter((r) => r.status === 'osszesito').map((r) => ({ line: r.line, warnings: r.warnings })), overwriteApproved: opts.approveOverwrite })]);
  });
  await audit({ userId, action: 'sales_import_loaded', entityType: 'sales_import', entityId: id, details: { loaded, skipped, errors: an.counts.hiba, overwrite: opts.approveOverwrite } });
  return { loaded, skipped, errors: an.counts.hiba };
}

export async function discardImport(id: string, userId: string) {
  await q(`UPDATE sales_imports SET status = 'elvetve' WHERE id = $1 AND status = 'elonezet'`, [id]);
  await audit({ userId, action: 'sales_import_discarded', entityType: 'sales_import', entityId: id });
}

/** Kézi korrekció indoklással: új verzió, a régi érték megmarad. */
export async function correctMonth(rowId: string, field: Field, raw: string, reason: string, userId: string) {
  if (!COLS.includes(field) || field === 'note') throw new Error('Ez a mező nem javítható így.');
  if (reason.trim().length < 5) throw new Error('Írd le röviden, miért javítod (legalább 5 karakter).');
  let value: number | string | null = null;
  if (field === 'currency') { const c = raw.trim().toUpperCase(); if (c && !/^[A-Z]{3}$/.test(c)) throw new Error('Háromjegyű devizakód kell.'); value = c || null; }
  else {
    const v = parseNumber(raw, raw.includes(',') && !raw.includes('.') ? ',' : '.');
    if (v !== null && (Number.isNaN(v) || v < 0 || (INTEGER.has(field) && !Number.isInteger(v)))) throw new Error('Érvénytelen szám (nem negatív kell; darabszámnál egész).');
    value = v;
  }
  await tx(async (c) => {
    const old = (await c.query<Record<string, unknown> & { id: string; game_id: string; platform: string; month: string; version: number }>(
      `SELECT * FROM sales_monthly WHERE id = $1 AND superseded_at IS NULL FOR UPDATE`, [rowId])).rows[0];
    if (!old) throw new Error('Ez a sor már nem aktuális (közben módosult).');
    await c.query(`UPDATE sales_monthly SET superseded_at = now() WHERE id = $1`, [rowId]);
    const vals = COLS.map((f) => (f === field ? value : old[f] ?? null));
    await c.query(`INSERT INTO sales_monthly (game_id, platform, month, version, ${COLS.join(', ')}, import_id, source_row, corrected_by, correction_reason)
      VALUES ($1, $2, $3, $4, ${COLS.map((_, i) => `$${i + 5}`).join(', ')}, $${COLS.length + 5}, $${COLS.length + 6}, $${COLS.length + 7}, $${COLS.length + 8})`,
    [old.game_id, old.platform, old.month, old.version + 1, ...vals, old.import_id ?? null, old.source_row ?? null, userId, `${field}: ${reason.trim().slice(0, 300)}`]);
  });
  await audit({ userId, action: 'sales_corrected', entityType: 'sales_monthly', entityId: rowId, details: { field } });
}

export type MonthRow = { id: string; platform: string; month: string; version: number; currency: string | null; units: number | null; gross: string | null; net: string | null;
  refund_units: number | null; wishlist_adds: number | null; wishlist_purchases: number | null; wishlist_balance: number | null; file_name: string | null; correction_reason: string | null };
/** A játék havi adatai (aktuális verzió) – csak adminnak. */
export async function monthlyForGame(gameId: string): Promise<MonthRow[]> {
  return q<MonthRow>(`SELECT s.id, s.platform, s.month::text AS month, s.version, s.currency, s.units, s.gross, s.net, s.refund_units, s.wishlist_adds, s.wishlist_purchases, s.wishlist_balance,
      i.file_name, s.correction_reason FROM sales_monthly s LEFT JOIN sales_imports i ON i.id = s.import_id
     WHERE s.game_id = $1 AND s.superseded_at IS NULL ORDER BY s.month DESC, s.platform LIMIT 120`, [gameId]);
}

export async function listImports() {
  return q<{ id: string; file_name: string; platform: string; status: string; rows_total: number; rows_loaded: number; rows_error: number; rows_skipped: number; uploaded_at: Date; loaded_at: Date | null }>(
    `SELECT id, file_name, platform, status, rows_total, rows_loaded, rows_error, rows_skipped, uploaded_at, loaded_at FROM sales_imports WHERE status <> 'elvetve' ORDER BY uploaded_at DESC LIMIT 30`);
}
