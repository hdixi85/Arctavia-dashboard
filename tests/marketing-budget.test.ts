import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { addEntry, budgetView, levelOf, setBudget, setPortfolioCap, updateEntry, usage } from '@/lib/marketing-budget';
import { apiDenied } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Marketingbüdzsé (V1.8 10., Dani 2026-12-18: „B”): játékonként havi keret + nem kötelező portfólió-plafon; 80% figyelmeztetés;
 * túlkeret csak admin jóváhagyásával; csak napló (fizetés nincs).
 */
describe('tiszta függvények', () => {
  it('felhasználás: tervezett + lekötött + elköltött − visszatérítés; visszavont / jóváhagyásra váró / elutasított nem számít', () => {
    const u = usage([
      { status: 'tervezett', amount_huf: 100, approval: 'nem', cancelled_at: null },
      { status: 'lekotott', amount_huf: '200', approval: 'jovahagyva', cancelled_at: null },
      { status: 'elkoltott', amount_huf: 300, approval: 'nem', cancelled_at: null },
      { status: 'visszaterites', amount_huf: 50, approval: 'nem', cancelled_at: null },
      { status: 'elkoltott', amount_huf: 999, approval: 'nem', cancelled_at: new Date() },
      { status: 'elkoltott', amount_huf: 999, approval: 'var', cancelled_at: null },
      { status: 'elkoltott', amount_huf: 999, approval: 'elutasitva', cancelled_at: null },
    ]);
    expect(u.used).toBe(550);
    expect(u.by).toEqual({ tervezett: 100, lekotott: 200, elkoltott: 300, visszaterites: 50 });
  });
  it('szint: 80%-tól figyelmeztetés, felette túllépve; keret nélkül a költés túllépés', () => {
    expect(levelOf(79, 100)).toBe('rendben');
    expect(levelOf(80, 100)).toBe('figyelmeztetes');
    expect(levelOf(100, 100)).toBe('figyelmeztetes');
    expect(levelOf(101, 100)).toBe('tullepve');
    expect(levelOf(0, null)).toBe('nincs_keret');
    expect(levelOf(1, null)).toBe('tullepve');
    expect(levelOf(1, 0)).toBe('tullepve');
  });
});

describe('adatbázis', () => {
  let game = '', other = '';
  let admin = { id: '', role: 'admin' }, team = { id: '', role: 'csapattag' };
  const M = '2027-01';
  const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { code?: string; message: string }; } };
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    team = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'csapattag' LIMIT 1`))!.id, role: 'csapattag' };
    game = await createGame({ name: 'Rocket VR', origin: 'kezi' });
    other = await createGame({ name: 'Other VR', origin: 'kezi' });
  });
  afterAll(async () => { await closePool(); });
  const entry = (amount: number, o: Record<string, unknown> = {}) => ({ month: M, status: 'tervezett' as const, platform: 'YouTube', amount, currency: 'HUF', ...o });

  it('keretet csak admin állít; negatív nem lehet', async () => {
    expect((await err(setBudget(game, M, 100_000, '', team)))?.code).toBe('FORBIDDEN');
    expect((await err(setBudget(game, M, -1, '', admin)))?.code).toBe('INVALID');
    await setBudget(game, M, 100_000, 'januári launch', admin);
    const v = await budgetView(game, M);
    expect(v.budgetHuf).toBe(100_000);
    expect(v.month).toBe('2027-01-01');
  });

  it('kereten belül rendben; 80%-tól figyelmeztet; túllépésnél admin jóváhagyás nélkül megáll, indoklással bekerül', async () => {
    await setBudget(game, M, 100_000, '', admin);
    const a = await addEntry(game, entry(50_000), team);
    expect(a).toMatchObject({ approval: 'nem', warnings: [] });
    const b = await addEntry(game, entry(35_000, { status: 'lekotott' }), team);
    expect(b.warnings.join(' ')).toMatch(/85%-a felhasználva/);
    const stop = await err(addEntry(game, entry(20_000), admin));
    expect(stop?.code).toBe('OVER_BUDGET');
    expect(stop?.message).toMatch(/5000 Ft-tal túllépné/);
    expect((await err(addEntry(game, entry(20_000, { approveOverBudget: true, approvalReason: 'x' }), admin)))?.code).toBe('REASON');
    const ok = await addEntry(game, entry(20_000, { approveOverBudget: true, approvalReason: 'Launch-hét, Dani döntése' }), admin);
    expect(ok.approval).toBe('jovahagyva');
    expect(ok.warnings.join(' ')).toMatch(/keretét \(100\s000 Ft\) 5000 Ft-tal túllépi\./);
    const v = await budgetView(game, M);
    expect(v.used).toBe(105_000);
    expect(v.level).toBe('tullepve');
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'marketing_entry_over_budget_approved'`)).toBeTruthy();
  });

  it('csapattag túlkerete: „jóváhagyásra vár”, nem számít bele; csak admin dönt, indoklással', async () => {
    await setBudget(game, M, 10_000, '', admin);
    const r = await addEntry(game, entry(15_000, { approveOverBudget: true, approvalReason: 'próbálkozás' }), team);   // a csapattag jóváhagyás-kérése hatástalan
    expect(r.approval).toBe('var');
    let v = await budgetView(game, M);
    expect(v.used).toBe(0);
    expect(v.pending).toBe(1);
    expect((await err(updateEntry(game, r.id, { action: 'approve', reason: 'ok rendben' }, team)))?.code).toBe('FORBIDDEN');
    expect((await err(updateEntry(game, r.id, { action: 'approve', reason: '' }, admin)))?.code).toBe('REASON');
    const ap = await updateEntry(game, r.id, { action: 'approve', reason: 'Megéri, Dani' }, admin);
    expect(ap.warnings.join(' ')).toMatch(/túlkeretként/);
    v = await budgetView(game, M);
    expect(v.used).toBe(15_000);
    expect(v.pending).toBe(0);
    // elutasítás
    const r2 = await addEntry(game, entry(5000), team);
    expect(r2.approval).toBe('var');
    await updateEntry(game, r2.id, { action: 'reject', reason: 'Most nem fér bele' }, admin);
    expect((await budgetView(game, M)).used).toBe(15_000);
    expect((await err(updateEntry(game, r2.id, { action: 'approve', reason: 'mégis jó' }, admin)))?.code).toBe('INVALID');
  });

  it('keret nélküli hónap = 0 Ft keret: minden költés túlkeret', async () => {
    const e = await err(addEntry(game, entry(1000), admin));
    expect(e?.code).toBe('OVER_BUDGET');
    expect(e?.message).toMatch(/nincs beállítva keret/);
    expect((await addEntry(game, entry(1000), team)).approval).toBe('var');
  });

  it('portfólió-plafon: az összes játék együtt; a játék kerete alatt is megállít', async () => {
    await setBudget(game, M, 100_000, '', admin);
    await setBudget(other, M, 100_000, '', admin);
    await setPortfolioCap(120_000, admin.id);
    await addEntry(other, entry(90_000), team);
    const w = await addEntry(game, entry(10_000), team);
    expect(w.warnings.join(' ')).toMatch(/összes játék havi plafonjának 83%-a/);
    const stop = await err(addEntry(game, entry(25_000), admin));
    expect(stop?.message).toMatch(/plafonját \(120\s000 Ft\) 5000 Ft-tal túllépné/);
    const v = await budgetView(game, M);
    expect(v.portfolio).toMatchObject({ capHuf: 120_000, used: 100_000, level: 'figyelmeztetes' });
    // a csapattag plafon feletti tétele vár; az admin jóváhagyásakor a plafon túllépését is jelzi (a játék kerete alatt is)
    const pend = await addEntry(game, entry(25_000), team);
    expect(pend.approval).toBe('var');
    const apw = await updateEntry(game, pend.id, { action: 'approve', reason: 'Plafon fölött is kell' }, admin);
    expect(apw.warnings.join(' ')).toMatch(/plafonját \(120\s000 Ft\) 5000 Ft-tal túllépi/);
    await updateEntry(game, pend.id, { action: 'cancel' }, admin);
    await setPortfolioCap(null, admin.id);
    expect((await budgetView(game, M)).portfolio.capHuf).toBeNull();
    expect((await addEntry(game, entry(25_000), team)).approval).toBe('nem');
  });

  it('visszatérítés csökkenti a felhasználást, sosem akad meg; állapotváltás és visszavonás', async () => {
    await setBudget(game, M, 10_000, '', admin);
    const a = await addEntry(game, entry(8000), team);
    await addEntry(game, entry(3000, { status: 'visszaterites' }), team);
    expect((await budgetView(game, M)).used).toBe(5000);
    await updateEntry(game, a.id, { action: 'status', status: 'elkoltott' }, team);
    expect((await err(updateEntry(game, a.id, { action: 'status', status: 'visszaterites' }, team)))?.code).toBe('INVALID');
    let v = await budgetView(game, M);
    expect(v.by.elkoltott).toBe(8000);
    expect(v.byPlatform).toEqual([{ platform: 'YouTube', huf: 5000 }]);
    await updateEntry(game, a.id, { action: 'cancel' }, team);
    v = await budgetView(game, M);
    expect(v.used).toBe(-3000);
    expect((await err(updateEntry(game, a.id, { action: 'cancel' }, team)))?.code).toBe('CANCELLED');
  });

  it('deviza: árfolyam + dátum kötelező, Ft-ra váltva számol; az eredeti összeg megmarad', async () => {
    await setBudget(game, M, 100_000, '', admin);
    expect((await err(addEntry(game, entry(100, { currency: 'EUR' }), team)))?.message).toMatch(/árfolyamot/);
    expect((await err(addEntry(game, entry(100, { currency: 'EUR', fxRateToHuf: 400 }), team)))?.message).toMatch(/dátumát/);
    await addEntry(game, entry(100, { currency: 'eur', fxRateToHuf: 400.5, fxDate: '2027-01-05' }), team);
    const e = (await budgetView(game, M)).entries[0];
    expect(e).toMatchObject({ currency: 'EUR', amount: '100', amount_huf: '40050', fx_date: '2027-01-05' });
  });

  it('párhuzamos rögzítés sem lépheti át a keretet (havi zár)', async () => {
    await setBudget(game, M, 10_000, '', admin);
    const rs = await Promise.all([addEntry(game, entry(6000), team), addEntry(game, entry(6000), team), addEntry(game, entry(6000), team)]);
    expect(rs.filter((r) => r.approval === 'nem')).toHaveLength(1);
    expect(rs.filter((r) => r.approval === 'var')).toHaveLength(2);
    expect((await budgetView(game, M)).used).toBe(6000);
  });

  it('jogosultság: Közreműködő és Olvasó nem éri el (olvasni sem); a keret és a plafon admin-végpont', async () => {
    const p = `/api/games/${game}/marketing`;
    for (const role of ['kozremukodo', 'olvaso']) {
      const u = { role, tabs: ['jatekok'] } as never;
      expect(apiDenied(u, 'GET', p)).toMatch(/Adminnak és Csapattagnak/);
      expect(apiDenied(u, 'POST', `${p}/entries/${game}`)).not.toBeNull();
    }
    expect(apiDenied({ role: 'csapattag', tabs: [] } as never, 'POST', p)).toBeNull();
    expect(apiDenied({ role: 'csapattag', tabs: [] } as never, 'PUT', '/api/settings/marketing-cap')).toMatch(/admin/);
    expect((await err(addEntry(game, entry(1), { id: team.id, role: 'kozremukodo' })))?.code).toBe('FORBIDDEN');
    // csak napló: semmilyen levél, kifizetés, külső hívás nem keletkezik
    await setBudget(game, M, 10_000, '', admin);
    await addEntry(game, entry(1000), team);
    expect(Number((await q1<{ n: string }>(`SELECT count(*) AS n FROM send_jobs`))?.n ?? 0)).toBe(0);
    expect(await q(`SELECT 1 FROM marketing_entries WHERE game_id = $1`, [game])).toHaveLength(1);
  });
});
