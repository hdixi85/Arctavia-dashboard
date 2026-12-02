import { describe, expect, it } from 'vitest';
import { computeFinance, type FinanceInputs } from '@/lib/finance';

const def = { hourlyCostHuf: 10_000, platformFeePct: 30, targetMarginPct: null, companyMinFeeHuf: null };
const base = (o: Partial<FinanceInputs>): FinanceInputs => ({
  model: 'premium', currency: 'HUF', dealStructure: 'fix_plus_pct', plannedHours: 100, refundPct: 0, vatPct: 0,
  scenarios: { pesszimista: { units: 2000, avgPrice: 4000 }, alap: { units: 10_000, avgPrice: 4000 }, optimista: {} }, ...o,
});

describe('üzleti kalkulátor – finanszírozott kiadás, recoup, nullszalda', () => {
  it('recoup-sorrend: előbb az előleg térül meg, utána a részesedés; a játék bevétele és az Arctavia eredménye külön', () => {
    const r = computeFinance(base({ dealStructure: 'funded_recoup', advanceHuf: 10_000_000, recoupSharePct: 100, commissionPct: 30 }), def, 'kozepes');
    const a = r.scenarios.alap!;
    expect(a.grossConsumerHuf).toBe(40_000_000);
    expect(a.netBaseHuf).toBeCloseTo(28_000_000);
    expect(a.recoupHuf).toBeCloseTo(10_000_000);
    expect(a.recouped).toBe(true);
    expect(a.variableHuf).toBeCloseTo(5_400_000);                 // 30% × (28M − 10M)
    expect(a.arctaviaTotalHuf).toBeCloseTo(15_400_000);
    expect(a.directCostHuf).toBeCloseTo(11_000_000);              // 1M munka + 10M finanszírozás
    expect(a.marginHuf).toBeCloseTo(4_400_000);
    expect(a.developerNetHuf).toBeCloseTo(22_600_000);
    expect(r.breakEvenUnits).toBe(4762);
    const p = r.scenarios.pesszimista!;
    expect(p.recouped).toBe(false);
    expect(p.marginHuf).toBeCloseTo(-5_400_000);
    expect(r.scenarios.optimista).toBeNull();                       // nincs adat → nincs kitalált sáv
  });
  it('a nem megtérülő alap forgatókönyv kockázat', () => {
    const r = computeFinance(base({ dealStructure: 'funded_recoup', advanceHuf: 50_000_000, commissionPct: 30 }), def, 'kozepes');
    expect(r.scenarios.alap!.recouped).toBe(false);
    expect(r.risk.reasons.join(' ')).toMatch(/nem térül meg/);
    expect(r.assumptions.join(' ')).toMatch(/100%/);
  });
  it('nincs kétszeres elszámolás: a garantált minimum beszámít a revshare-be', () => {
    const r = computeFinance(base({ dealStructure: 'min_guarantee_recoup', guaranteedFeeHuf: 3_000_000, commissionPct: 10 }), def, 'kozepes');
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBeCloseTo(3_000_000);   // max(3M, 2,8M), nem 5,8M
  });
  it('fix díjas launch-pilot', () => {
    const r = computeFinance(base({ dealStructure: 'fix_plus_pct', guaranteedFeeHuf: 3_000_000 }), def, 'kozepes');
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBe(3_000_000);
    expect(r.scenarios.alap!.marginHuf).toBe(2_000_000);
  });
  it('finanszírozásnál hiányzó előleg / részesedés → adat hiányzik; F2P csak megadott aktivitásból', () => {
    const r = computeFinance(base({ dealStructure: 'funded_recoup' }), def, 'kozepes');
    expect(r.missing).toEqual(expect.arrayContaining(['Finanszírozás / előleg összege', 'Arctavia részesedése a megtérülés után (%)']));
    const f = computeFinance(base({ model: 'f2p', guaranteedFeeHuf: 1, scenarios: { pesszimista: {}, alap: { mau: 10_000, payerPct: 2, spendPerPayerMonthly: 1000 }, optimista: {} } }), def, 'kozepes');
    expect(f.scenarios.alap!.grossConsumerHuf).toBe(2_400_000);
    expect(f.scenarios.pesszimista).toBeNull();
  });
});
