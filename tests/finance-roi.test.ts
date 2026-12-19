import { describe, expect, it } from 'vitest';
import { computeFinance, sensitivity, type FinanceInputs } from '@/lib/finance';

/**
 * V1.8 10.: ROI, profit / emberóra és érzékenység. A leírás példájára épít (N = 100 000, C = 10 000, s = 30%, H = 5 000):
 * recouppal profit 22 000, közvetlen költség 15 000 → ROI = 22 000 / 15 000; recoup nélkül 15 000 / 15 000 = 100%.
 */
const def = { hourlyCostHuf: null, platformFeePct: 0, targetMarginPct: null, companyMinFeeHuf: null };
const spec = (o: Partial<FinanceInputs>): FinanceInputs => ({
  model: 'premium', currency: 'HUF', vatPct: 0, platformFeePct: 0, refundPct: 0, plannedHours: 1, hourlyCostHuf: 5000, commissionPct: 30,
  dealStructure: 'fix_plus_pct', scenarios: { pesszimista: {}, alap: { units: 1, avgPrice: 100_000 }, optimista: {} }, ...o,
});

describe('ROI és profit / emberóra', () => {
  it('a leírás példája: recouppal ROI = 22 000 / 15 000, recoup nélkül 100%', () => {
    const rec = computeFinance(spec({ marketingHuf: 10_000, marketingRecoupable: true }), def).scenarios.alap!;
    expect(rec.roiPct).toBeCloseTo(22_000 / 15_000);
    const no = computeFinance(spec({ marketingHuf: 10_000 }), def).scenarios.alap!;
    expect(no.roiPct).toBeCloseTo(1);
  });
  it('profit / emberóra = fedezet / tervezett órák', () => {
    const a = computeFinance(spec({ plannedHours: 10, hourlyCostHuf: 500 }), def).scenarios.alap!;
    // bevétel 30 000, költség 10 × 500 = 5 000 → fedezet 25 000 → 2 500 / óra
    expect(a.marginHuf).toBeCloseTo(25_000);
    expect(a.profitPerHourHuf).toBeCloseTo(2_500);
    expect(a.roiPct).toBeCloseTo(5);
  });
  it('0 óra és 0 költség mellett nincs ROI és óránkénti profit (nem osztunk nullával)', () => {
    const a = computeFinance(spec({ plannedHours: 0 }), def).scenarios.alap!;
    expect(a.roiPct).toBeNull();
    expect(a.profitPerHourHuf).toBeNull();
  });
  it('hiányzó óraszámnál nincs ROI (a költség nem ismert)', () => {
    const a = computeFinance(spec({ plannedHours: null }), def).scenarios.alap!;
    expect(a.roiPct).toBeNull();
    expect(a.profitPerHourHuf).toBeNull();
  });
  it('finanszírozásnál a ROI nevezője a költség + az előleg', () => {
    const a = computeFinance(spec({ dealStructure: 'funded_recoup', advanceHuf: 20_000, commissionPct: 30 }), def).scenarios.alap!;
    expect(a.directCostHuf).toBeCloseTo(25_000);
    expect(a.roiPct).toBeCloseTo(a.marginHuf / 25_000);
  });
});

describe('érzékenység (alap forgatókönyv, ±20%)', () => {
  it('eladás és ár ±20%: lineáris jutaléknál a fedezet ±6 000; költség +20%: −1 000', () => {
    const rows = sensitivity(spec({}), def);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    // alap: 30 000 − 5 000 = 25 000
    expect(by.vol_down.marginHuf).toBeCloseTo(19_000);
    expect(by.vol_up.marginHuf).toBeCloseTo(31_000);
    expect(by.price_down.deltaHuf).toBeCloseTo(-6_000);
    expect(by.price_up.deltaHuf).toBeCloseTo(6_000);
    expect(by.cost_up.marginHuf).toBeCloseTo(24_000);
    expect(rows).toHaveLength(5);
  });
  it('elsőként megtérülő marketingnél nem lineáris: −20% eladás → a marketing továbbra is megtérül, a maradékból 30%', () => {
    const by = Object.fromEntries(sensitivity(spec({ marketingHuf: 10_000, marketingRecoupable: true }), def).map((r) => [r.key, r]));
    // N = 80 000 → 10 000 + 30% × 70 000 = 31 000; költség 15 000 → 16 000
    expect(by.vol_down.marginHuf).toBeCloseTo(16_000);
    expect(by.vol_down.deltaHuf).toBeCloseTo(-6_000);
  });
  it('ha az alap forgatókönyv nem számolható, nincs érzékenység', () => {
    expect(sensitivity(spec({ scenarios: { pesszimista: {}, alap: {}, optimista: {} } }), def)).toEqual([]);
  });
  it('F2P: aktív játékos és költés / fizető változik', () => {
    const rows = sensitivity(spec({ model: 'f2p', scenarios: { pesszimista: {}, alap: { mau: 1000, payerPct: 10, spendPerPayerMonthly: 10 }, optimista: {} } }), def);
    expect(rows.map((r) => r.label)).toContain('Aktív játékos −20%');
    // bruttó 1000 × 10% × 10 × 12 = 12 000 → 30% = 3 600; −20% → 2 880 → eltérés −720
    expect(rows.find((r) => r.key === 'vol_down')!.deltaHuf).toBeCloseTo(-720);
  });
});
