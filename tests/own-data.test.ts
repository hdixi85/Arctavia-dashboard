import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { commitImport, correctMonth, createPreview, monthlyForGame, updatePreview } from '@/lib/own-data';
import { detectDecimal, guessMapping, parseMonth, parseNumber, parseTable } from '@/lib/own-data/parse';
import { apiArea, apiDenied } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 15. – saját havi Steam/Meta adat: nyers fájl változatlanul, validálás, egyeztetés, verziózott felülírás jóváhagyással. */
let userId = '';
let game = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  game = await createGame({ name: 'Frost Arena', origin: 'kezi' });
  await addLink(game, 'https://store.steampowered.com/app/123456/', { sourceType: 'kezi' });
});
afterAll(closePool);

const active = (month: string) => q1<Record<string, unknown>>(`SELECT * FROM sales_monthly WHERE game_id = $1 AND month = $2 AND superseded_at IS NULL`, [game, month]);

describe('feldolgozás', () => {
  it('hónap: csak egyértelmű formátum', () => {
    expect(parseMonth('2024-03')).toBe('2024-03-01');
    expect(parseMonth('2024-03-15')).toBe('2024-03-01');
    expect(parseMonth('2024. 03.')).toBe('2024-03-01');
    expect(parseMonth('03/2024')).toBe('2024-03-01');
    expect(parseMonth('Mar 2024')).toBe('2024-03-01');
    expect(parseMonth('March 2024')).toBe('2024-03-01');
    expect(parseMonth('2024. március')).toBe('2024-03-01');
    expect(parseMonth('2024-13')).toBeNull();
    expect(parseMonth('tavaly')).toBeNull();
    expect(parseMonth('')).toBeNull();
  });
  it('szám a megadott tizedesjellel; értelmezhetetlen → NaN (nem találgat); üres → null', () => {
    expect(parseNumber('1.234,56', ',')).toBe(1234.56);
    expect(parseNumber('1 234,5', ',')).toBe(1234.5);
    expect(parseNumber('1,234.56', '.')).toBe(1234.56);
    expect(parseNumber('$1,200', '.')).toBe(1200);
    expect(parseNumber('1,5', '.')).toBeNaN();
    expect(parseNumber('abc', '.')).toBeNaN();
    expect(parseNumber('', '.')).toBeNull();
    expect(parseNumber('-12', '.')).toBe(-12);
    expect(detectDecimal(['1,50', '2,25', '3'])).toBe(',');
    expect(detectDecimal(['1.50', '7'])).toBe('.');
  });
  it('táblázat: elválasztó felismerése, idézőjel, BOM; fejléc-tipp', () => {
    const t = parseTable('﻿Month;Game;"Net Revenue (USD)"\n2024-01;"A; B";10\n');
    expect(t.headers).toEqual(['Month', 'Game', 'Net Revenue (USD)']);
    expect(t.rows).toEqual([['2024-01', 'A; B', '10']]);
    expect(parseTable('a\tb\n1\t2').rows).toEqual([['1', '2']]);
    expect(guessMapping(['Hónap', 'Játék', 'Deviza', 'Eladott darab', 'Bruttó bevétel', 'Nettó bevétel', 'Wishlist adds', 'Refunds'])).toEqual({
      month: 'Hónap', game: 'Játék', currency: 'Deviza', units: 'Eladott darab', gross: 'Bruttó bevétel', net: 'Nettó bevétel', wishlist_adds: 'Wishlist adds', refund_units: 'Refunds' });
  });
});

describe('import (15.)', () => {
  const sales = [
    'Hónap;Játék;Deviza;Eladott darab;Bruttó bevétel;Nettó bevétel',
    '2024-01;Frost Arena;USD;100;1.000,50;700,00',
    '2024-02;123456;USD;80;800;560',
    '2024. március;Frost Arena;USD;-5;10;5',
    '2024-04;Ismeretlen Játék;USD;1;1;1',
    'Összesen;;USD;180;1800,5;1260',
  ].join('\n');

  it('előnézet: leképezés, tizedesjel, hibás sorok okkal, egyeztetés az összesítő sorral; betöltés csak a jó sorokkal', async () => {
    const a = await createPreview({ fileName: 'steam-2024.csv', text: sales, platform: 'steam' }, userId);
    expect(a.mapping).toMatchObject({ month: 'Hónap', game: 'Játék', currency: 'Deviza', units: 'Eladott darab', gross: 'Bruttó bevétel', net: 'Nettó bevétel' });
    expect(a.decimal).toBe(',');
    expect(a.counts).toMatchObject({ uj: 2, hiba: 2, osszesito: 1 });
    const byLine = (l: number) => a.rows.find((r) => r.line === l)!;
    expect(byLine(2).values).toMatchObject({ units: 100, gross: 1000.5, net: 700, currency: 'USD' });
    expect(byLine(3).gameName).toBe('Frost Arena');                                   // Steam-azonosítóval is
    expect(byLine(4).errors.join()).toMatch(/negatív/);
    expect(byLine(5).errors.join()).toMatch(/Ismeretlen/);
    expect(byLine(6).warnings.join(' ')).toMatch(/Egyeztetés rendben \(Eladott darab\)/);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM sales_monthly`))!.n).toBe(0);   // előnézet nem tölt be
    const r = await commitImport(a.importId, { approveOverwrite: false }, userId);
    expect(r).toEqual({ loaded: 2, skipped: 0, errors: 2 });
    expect(await active('2024-01-01')).toMatchObject({ units: 100, gross: '1000.5', net: '700', currency: 'USD', version: 1, source_row: 2 });
    const imp = await q1<{ raw_text: string; status: string; rows_error: number }>(`SELECT raw_text, status, rows_error FROM sales_imports WHERE id = $1`, [a.importId]);
    expect(imp).toEqual({ raw_text: sales, status: 'betoltve', rows_error: 2 });       // a nyers fájl változatlan
    await expect(createPreview({ fileName: 'ujra.csv', text: sales, platform: 'steam' }, userId)).rejects.toThrow(/már betöltötted/);
  });

  it('egyeztetési eltérést jelez; deviza nélküli pénzösszeg és fájlon belüli duplikátum hiba', async () => {
    const a = await createPreview({ fileName: 'x.csv', platform: 'steam', text: 'Month,Game,Units,Net\n2024-01,Frost Arena,10,5\n2024-01,Frost Arena,3,1\n2024-02,Frost Arena,4,\nTotal,,99,' }, userId);
    expect(a.rows[0].errors.join()).toMatch(/többször szerepel/);
    expect(a.rows[1].errors.join()).toMatch(/többször szerepel/);
    expect(a.rows[0].errors.join()).toMatch(/deviza nélkül/);
    expect(a.rows[2].status).toBe('uj');                                               // csak darabszám: deviza nem kell
    expect(a.rows[3].warnings.join()).toMatch(/Egyeztetés: .*99, a betölthető sorok összege 4/);
  });

  it('másik fájl ugyanarra a hónapra kiegészít; eltérő érték felülírása csak jóváhagyással, a régi verzió megmarad', async () => {
    await commitImport((await createPreview({ fileName: 's.csv', text: sales, platform: 'steam' }, userId)).importId, { approveOverwrite: false }, userId);
    const w = await createPreview({ fileName: 'wishlist.csv', platform: 'steam', text: 'Month,Game,Wishlist adds,Wishlist purchases\n2024-01,Frost Arena,50,5' }, userId);
    expect(w.rows[0].status).toBe('kiegeszit');
    await commitImport(w.importId, { approveOverwrite: false }, userId);
    expect(await active('2024-01-01')).toMatchObject({ units: 100, wishlist_adds: 50, wishlist_purchases: 5, version: 2 });
    // eltérő darabszám
    const fix = 'Month,Game,Currency,Units\n2024-01,Frost Arena,USD,120';
    const o1 = await createPreview({ fileName: 'fix.csv', platform: 'steam', text: fix }, userId);
    expect(o1.rows[0]).toMatchObject({ status: 'felulir', changes: ['Eladott darab: 100 → 120'] });
    expect(await commitImport(o1.importId, { approveOverwrite: false }, userId)).toMatchObject({ loaded: 0, skipped: 1 });
    expect((await active('2024-01-01'))!.units).toBe(100);
    const o2 = await createPreview({ fileName: 'fix2.csv', platform: 'steam', text: fix + '\n' }, userId);
    await commitImport(o2.importId, { approveOverwrite: true }, userId);
    expect(await active('2024-01-01')).toMatchObject({ units: 120, wishlist_adds: 50, version: 3 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM sales_monthly WHERE game_id = $1 AND month = '2024-01-01'`, [game]))!.n).toBe(3);
    // azonos adat: kimarad, nem lesz új verzió
    const same = await createPreview({ fileName: 'same.csv', platform: 'steam', text: fix + '\n\n' }, userId);
    expect(same.rows[0].status).toBe('azonos');
    // eltérő deviza ugyanarra a hónapra: hiba, nincs átváltás
    const eur = await createPreview({ fileName: 'eur.csv', platform: 'steam', text: 'Month,Game,Currency,Net\n2024-01,Frost Arena,EUR,10' }, userId);
    expect(eur.rows[0].errors.join()).toMatch(/Eltérő deviza/);
  });

  it('játék-oszlop nélkül a kiválasztott játékra; leképezés és deviza utólag állítható; a Meta külön platform', async () => {
    const a = await createPreview({ fileName: 'meta.csv', platform: 'meta', text: 'Period,Sold,Revenue\n2025-05,12,99.5' }, userId);
    expect(a.fileWarnings.join()).toMatch(/játékot/);
    const b = await updatePreview(a.importId, { gameId: game, mapping: { month: 'Period', units: 'Sold', net: 'Revenue' }, currency: 'usd' });
    expect(b.rows[0]).toMatchObject({ status: 'uj', gameName: 'Frost Arena', values: { units: 12, net: 99.5, currency: 'USD' } });
    await commitImport(a.importId, { approveOverwrite: false }, userId);
    expect((await monthlyForGame(game)).map((m) => [m.platform, m.month])).toEqual([['meta', '2025-05-01']]);
  });

  it('azonos nevű játékok közül nem találgat', async () => {
    await createGame({ name: 'Frost Arena', origin: 'pitch' });
    const a = await createPreview({ fileName: 'n.csv', platform: 'steam', text: 'Month,Game,Units\n2024-01,Frost Arena,10\n2024-02,123456,4' }, userId);
    expect(a.rows[0].errors.join()).toMatch(/nem egyértelmű/);
    expect(a.rows[1]).toMatchObject({ status: 'uj', gameId: game });                 // a Steam-azonosító egyértelmű
  });

  it('kézi korrekció csak indoklással, új verzióként', async () => {
    await commitImport((await createPreview({ fileName: 's.csv', text: sales, platform: 'steam' }, userId)).importId, { approveOverwrite: false }, userId);
    const row = (await active('2024-02-01'))!;
    await expect(correctMonth(row.id as string, 'units', '81', 'x', userId)).rejects.toThrow(/miért/);
    await expect(correctMonth(row.id as string, 'units', '-1', 'Steam-riport javítás', userId)).rejects.toThrow(/Érvénytelen/);
    await correctMonth(row.id as string, 'units', '81', 'Steam-riport javítás', userId);
    expect(await active('2024-02-01')).toMatchObject({ units: 81, version: 2, correction_reason: 'units: Steam-riport javítás', gross: '800' });
    await expect(correctMonth(row.id as string, 'units', '82', 'még egyszer a régire', userId)).rejects.toThrow(/nem aktuális/);
  });

  it('bizalmas: az API csak adminnak', () => {
    expect(apiArea('/api/own-data')).toBe('admin');
    expect(apiDenied({ role: 'csapattag' } as never, 'GET', '/api/own-data')).toMatch(/admin/);
    expect(apiDenied({ role: 'admin' } as never, 'GET', '/api/own-data')).toBeNull();
  });
});
