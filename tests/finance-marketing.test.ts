import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q1 } from '@/lib/db';
import { computeFinance, computeMonthly, waterfall, type FinanceInputs } from '@/lib/finance';
import { createGame } from '@/lib/games';
import { gameFinanceProps, saveGameFinance, withMarketing } from '@/lib/games/finance';
import { addEntry, gameMarketingTotal, updateEntry, type EntryInput } from '@/lib/marketing-budget';
import { financeFor } from '@/lib/publisher-score';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * V1.8 10.: a marketingköltés a kalkulátorba (közvetlen költség), és ha a szerződés szerint elsőként megtérül, a leírás vízesés-példája:
 * N = 100 000 nettó, C = 10 000 marketing, s = 30%, H = 5 000 belső költség → recouppal 37 000 bevétel / 22 000 profit; recoup nélkül 30 000 / 15 000.
 */
const def = { hourlyCostHuf: null, platformFeePct: 0, targetMarginPct: null, companyMinFeeHuf: null };
const spec = (o: Partial<FinanceInputs>): FinanceInputs => ({
  model: 'premium', currency: 'HUF', vatPct: 0, platformFeePct: 0, refundPct: 0, plannedHours: 1, hourlyCostHuf: 5000, commissionPct: 30,
  dealStructure: 'fix_plus_pct', scenarios: { pesszimista: {}, alap: { units: 1, avgPrice: 100_000 }, optimista: {} }, ...o,
});

describe('marketing a számításban (a leírás példája)', () => {
  it('elsőként megtérülő marketing: R = min(N, C) = 10 000; bevétel R + s × (N − R) = 37 000; profit 37 000 − C − H = 22 000', () => {
    const r = computeFinance(spec({ marketingHuf: 10_000, marketingRecoupable: true }), def);
    const a = r.scenarios.alap!;
    expect(a.marketingRecoupHuf).toBe(10_000);
    expect(a.arctaviaTotalHuf).toBeCloseTo(37_000);
    expect(a.directCostHuf).toBeCloseTo(15_000);
    expect(a.marginHuf).toBeCloseTo(22_000);
    expect(a.developerNetHuf).toBeCloseTo(63_000);
  });
  it('megtérülés nélkül: bevétel s × N = 30 000; profit 30 000 − C − H = 15 000 (ugyanaz, mint külső költségként)', () => {
    const r = computeFinance(spec({ marketingHuf: 10_000 }), def);
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBeCloseTo(30_000);
    expect(r.scenarios.alap!.marginHuf).toBeCloseTo(15_000);
    expect(r.scenarios.alap!.marketingRecoupHuf).toBe(0);
    const ext = computeFinance(spec({ externalCostHuf: 10_000 }), def);
    expect(r.scenarios.alap!.marginHuf).toBeCloseTo(ext.scenarios.alap!.marginHuf);
    expect(r.assumptions.some((x) => x.includes('marketingbüdzsé naplójából'))).toBe(true);
  });
  it('a minimum díj és a képlet költsége a marketinggel együtt számol', () => {
    const r = computeFinance(spec({ marketingHuf: 10_000, targetMarginPct: 50 }), def);
    expect(r.minFee.baseCostHuf).toBeCloseTo(15_000);
    expect(r.minFee.minFeeHuf).toBeCloseTo(30_000);
  });
  it('kisebb bevétel, mint a marketing: csak N térül meg, a változó rész 0; nulla bevételnél semmi', () => {
    const r = computeFinance(spec({ marketingHuf: 10_000, marketingRecoupable: true, scenarios: { pesszimista: { units: 1, avgPrice: 0 }, alap: { units: 1, avgPrice: 6_000 }, optimista: {} } }), def);
    expect(r.scenarios.alap!.marketingRecoupHuf).toBe(6_000);
    expect(r.scenarios.alap!.variableHuf).toBe(0);
    expect(r.scenarios.pesszimista!.marketingRecoupHuf).toBe(0);
    expect(r.scenarios.pesszimista!.arctaviaTotalHuf).toBe(0);
  });
  it('negatív marketingösszeg hiba; a kapcsoló marketing nélkül nem csinál semmit', () => {
    expect(computeFinance(spec({ marketingHuf: -1 }), def).errors.join(' ')).toContain('marketingköltés');
    const r = computeFinance(spec({ marketingRecoupable: true }), def);
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBeCloseTo(30_000);
    expect(r.assumptions.some((x) => x.includes('elsőként megtérül'))).toBe(false);
  });
  it('finanszírozott kiadásnál: a marketing az előleg előtt térül meg, a sorrendet kiírja', () => {
    const r = computeFinance(spec({ dealStructure: 'funded_recoup', advanceHuf: 20_000, recoupSharePct: 100, marketingHuf: 10_000, marketingRecoupable: true }), def);
    const a = r.scenarios.alap!;
    // N = 100 000: 10 000 marketing, 20 000 előleg, a maradék 70 000 30%-a = 21 000 → 51 000
    expect(a.marketingRecoupHuf).toBe(10_000);
    expect(a.recoupHuf).toBe(20_000);
    expect(a.arctaviaTotalHuf).toBeCloseTo(51_000);
    expect(a.marginHuf).toBeCloseTo(51_000 - 5_000 - 10_000 - 20_000);
    expect(r.assumptions.some((x) => x.includes('az előleg előtt'))).toBe(true);
  });
  it('garantált minimum: a megtérülés után a maradék alapból jön a részesedés, a minimum ehhez mérődik', () => {
    const r = computeFinance(spec({ dealStructure: 'min_guarantee_recoup', guaranteedFeeHuf: 25_000, marketingHuf: 10_000, marketingRecoupable: true }), def);
    // 30% × 90 000 = 27 000 > 25 000 → 27 000 + 10 000
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBeCloseTo(37_000);
  });
});

describe('nullszalda megtérülő marketinggel', () => {
  // darabonként nettó 1 000 Ft, 30%; költség H = 5 000 + C = 10 000
  const inp = (rec: boolean) => spec({ marketingHuf: 10_000, marketingRecoupable: rec, scenarios: { pesszimista: {}, alap: { units: 100, avgPrice: 1_000 }, optimista: {} } });
  it('megtérülés nélkül: 15 000 / 300 = 50 példány', () => {
    expect(computeFinance(inp(false), def).breakEvenUnits).toBe(50);
  });
  it('elsőként megtérül: 10 példány fedezi a marketinget, utána 5 000 / 300 → 17 → összesen 27', () => {
    expect(computeFinance(inp(true), def).breakEvenUnits).toBe(27);
  });
});

describe('havi bontás', () => {
  const curve = [0.4, 0.15, 0.1, 0.07, 0.05, 0.05, 0.04, 0.04, 0.03, 0.03, 0.02, 0.02];
  it('a megtérülő marketing hónapról hónapra fogy (carry-forward), és a havi összeg = az egyben számolt', () => {
    const i = spec({ marketingHuf: 50_000, marketingRecoupable: true, scenarios: { pesszimista: {}, alap: { units: 1, avgPrice: 100_000 }, optimista: {} } });
    const res = computeFinance(i, def);
    const m = computeMonthly(i, res, curve);
    const rows = m.scenarios.alap!.rows;
    expect(rows[0].mktLeftHuf).toBe(50_000);
    expect(rows[1].mktRecoupHuf).toBeCloseTo(40_000);   // 1. hónap: 40 000 nettó, mind a marketingre
    expect(rows[1].arctaviaHuf).toBeCloseTo(40_000);
    expect(rows[2].mktRecoupHuf).toBeCloseTo(10_000);   // 2. hónap: 15 000-ből 10 000 marketing, 5 000-ből 30%
    expect(rows[2].arctaviaHuf).toBeCloseTo(10_000 + 1_500);
    expect(rows[2].mktLeftHuf).toBeCloseTo(0);
    expect(m.scenarios.alap!.totalHuf).toBeCloseTo(res.scenarios.alap!.arctaviaTotalHuf);
    expect(rows.at(-1)!.cumulativeHuf).toBeCloseTo(res.scenarios.alap!.marginHuf);
    expect(rows[0].costHuf).toBeCloseTo(55_000);          // H + marketing az indulásnál
    expect(m.warnings.join(' ')).toContain('marketingköltéssel együtt');
  });
  it('ha 12 hónap alatt sem térül meg, kiírja a hátralékot', () => {
    const w = waterfall([1_000, 1_000], { structure: 'fix_plus_pct', advanceHuf: 0, recoupSharePct: 100, commissionPct: 30, guaranteedHuf: 0, marketingRecoupHuf: 5_000 }, 0);
    expect(w.rows.at(-1)!.mktLeftHuf).toBe(3_000);
    expect(w.warnings.join(' ')).toContain('marketingköltés nem térült meg');
  });
  it('negatív havi nettó nem csökkenti a marketing hátralékát', () => {
    const w = waterfall([-500, 1_000], { structure: 'fix_plus_pct', advanceHuf: 0, recoupSharePct: 100, commissionPct: 30, guaranteedHuf: 0, marketingRecoupHuf: 5_000 }, 0);
    expect(w.rows[1].mktRecoupHuf).toBe(0);
    expect(w.rows[1].mktLeftHuf).toBe(5_000);
    expect(w.rows[2].mktLeftHuf).toBe(4_000);
  });
});

describe('adatbázis: a marketing a naplóból jön', () => {
  let game = '', other = '';
  let admin = { id: '', role: 'admin' };
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    game = await createGame({ name: 'Rocket VR', origin: 'kezi' });
    other = await createGame({ name: 'Other VR', origin: 'kezi' });
  });
  afterAll(async () => { await closePool(); });
  const entry = (amount: number, o: Partial<EntryInput> = {}): EntryInput => ({ month: '2027-01', status: 'tervezett', platform: 'YouTube', amount, currency: 'HUF', approveOverBudget: true, approvalReason: 'teszt: keret nélkül', ...o });

  it('összeg: minden hónap, tervezett + lekötött + elköltött − visszatérítés; a visszavont és más játék tétele nem számít', async () => {
    await addEntry(game, entry(100_000), admin);
    await addEntry(game, entry(50_000, { month: '2027-02', status: 'elkoltott' }), admin);
    await addEntry(game, entry(20_000, { status: 'visszaterites' }), admin);
    const cancelled = await addEntry(game, entry(999_000), admin);
    await updateEntry(game, cancelled.id, { action: 'cancel' }, admin);
    await addEntry(other, entry(7_000), admin);
    const t = await gameMarketingTotal(game);
    expect(t.usedHuf).toBe(130_000);
    expect(t.by).toEqual({ tervezett: 100_000, lekotott: 0, elkoltott: 50_000, visszaterites: 20_000 });
  });
  it('a mentett kalkuláció és a Publisher Score pénzügye a mostani naplót használja, nem a kliens / régi értéket', async () => {
    const inputs = spec({ marketingHuf: 1, scenarios: { pesszimista: { units: 1, avgPrice: 50_000 }, alap: { units: 1, avgPrice: 100_000 }, optimista: { units: 1, avgPrice: 150_000 } } });
    const fixed = await withMarketing(game, inputs);
    expect(fixed.marketingHuf).toBe(0);                    // nincs tétel → 0, a kliens 1-e nem számít
    await saveGameFinance(game, fixed, admin.id, null);
    const before = await financeFor(game);
    await addEntry(game, entry(10_000), admin);
    const after = await financeFor(game);
    expect(before!.alap - after!.alap).toBeCloseTo(10_000);   // a fedezet pont a marketinggel csökken
    const props = await gameFinanceProps(game, 'premium', true);
    expect(props.marketing.usedHuf).toBe(10_000);
  });
});
