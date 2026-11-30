import { describe, expect, it } from 'vitest';
import { computeFinance, rankProjects, type FinanceDefaults, type FinanceInputs } from '@/lib/finance';
import { addBudapest, budapestParts, nextOccurrence } from '@/lib/tz';

// Pénzügyi beállítás a felhasználó adataiból: 2 500 000 Ft / (4 fő × 168 óra) = 3 720,24 Ft/óra; platformdíj 30%.
const DEF: FinanceDefaults = { hourlyCostHuf: 2_500_000 / (4 * 168), platformFeePct: 30, targetMarginPct: null, companyMinFeeHuf: null };
const base = (o: Partial<FinanceInputs> = {}): FinanceInputs => ({
  model: 'premium', currency: 'HUF', scenarios: { pesszimista: { units: 1000, avgPrice: 5000 }, alap: { units: 2000, avgPrice: 5000 }, optimista: { units: 4000, avgPrice: 5000 } },
  vatPct: 0, refundPct: 0, otherDeductionPct: 0, dealStructure: 'fix_plus_pct', guaranteedFeeHuf: 1_000_000, commissionPct: 10,
  plannedHours: 100, externalCostHuf: 0, reserveHuf: 0, targetMarginPct: 20, ...o,
});

describe('pénzügyi motor', () => {
  it('óraköltség és minimum ügynöki díj képlete', () => {
    const r = computeFinance(base(), DEF, 'eros');
    expect(Math.round(DEF.hourlyCostHuf!)).toBe(3720);
    const cost = 100 * DEF.hourlyCostHuf!;
    expect(r.minFee.baseCostHuf).toBeCloseTo(cost, 6);
    expect(r.minFee.minFeeHuf).toBeCloseTo(cost / 0.8, 6);            // költség / (1 − 20%)
    expect(r.minFee.recommendedBasis).toBe('szamitott');
  });
  it('platformdíj a beállításból, nettó alap és jutalék (fix + %)', () => {
    const r = computeFinance(base({ platformFeePct: null }), DEF, 'eros');
    const a = r.scenarios.alap!;
    expect(a.grossConsumerHuf).toBe(10_000_000);
    expect(a.netBaseHuf).toBeCloseTo(7_000_000, 6);                   // 30% platformdíj
    expect(a.arctaviaTotalHuf).toBeCloseTo(1_000_000 + 700_000, 6);
    expect(r.assumptions.join(' ')).toContain('Platformdíj a beállításból: 30%');
  });
  it('ÁFA, visszatérítés, egyéb levonás a nettó alapban', () => {
    const a = computeFinance(base({ vatPct: 27, refundPct: 10, otherDeductionPct: 5 }), DEF, 'eros').scenarios.alap!;
    expect(a.netBaseHuf).toBeCloseTo(10_000_000 * 0.9 / 1.27 * 0.7 * 0.95, 4);
  });
  it('garantált minimum beszámítással: a nagyobbik számít, nem összeg', () => {
    const r = computeFinance(base({ dealStructure: 'min_guarantee_recoup', guaranteedFeeHuf: 1_000_000, commissionPct: 10 }), DEF, 'eros');
    expect(r.scenarios.pesszimista!.arctaviaTotalHuf).toBe(1_000_000);           // 5 M × 0,7 × 10% = 350 000 < 1 M
    expect(r.scenarios.optimista!.arctaviaTotalHuf).toBeCloseTo(1_400_000, 6);   // 20 M bruttó × 0,7 × 10% = 1,4 M > 1 M
  });
  it('a nem garantált részesedés nem fedezheti a garantált minimumot → kockázatos', () => {
    const r = computeFinance(base({ guaranteedFeeHuf: 0, commissionPct: 50 }), DEF, 'eros');
    expect(r.scenarios.alap!.marginHuf).toBeGreaterThan(0);
    expect(r.risk.level).toBe('kockazatos');
    expect(r.risk.reasons[0]).toContain('minimum ügynöki díj');
  });
  it('hiányzó célfedezet → Adat hiányzik, nincs kitalált minimum', () => {
    const r = computeFinance(base({ targetMarginPct: null, guaranteedFeeHuf: 5_000_000 }), DEF, 'eros');
    expect(r.minFee.minFeeHuf).toBeNull();
    expect(r.missing).toContain('Célfedezet (%)');
    expect(r.risk.level).toBe('adat_hianyzik');
  });
  it('100%-os célfedezet és negatív érték hibát ad', () => {
    expect(computeFinance(base({ targetMarginPct: 100 }), DEF, 'eros').errors.length).toBeGreaterThan(0);
    expect(computeFinance(base({ plannedHours: -1 }), DEF, 'eros').errors.length).toBeGreaterThan(0);
  });
  it('devizás játéknál árfolyam és dátum kell', () => {
    const r = computeFinance(base({ currency: 'EUR', fxRateToHuf: null }), DEF, 'eros');
    expect(r.missing).toEqual(expect.arrayContaining(['Árfolyam (EUR → HUF)', 'Az árfolyam dátuma']));
    expect(r.scenarios.alap).toBeNull();
  });
  it('F2P bevétel: MAU × fizetői arány × havi költés × 12', () => {
    const r = computeFinance(base({ model: 'f2p', scenarios: { pesszimista: {}, alap: { mau: 10_000, payerPct: 2, spendPerPayerMonthly: 1000 }, optimista: {} } }), DEF, 'eros');
    expect(r.scenarios.alap!.grossConsumerHuf).toBe(10_000 * 0.02 * 1000 * 12);
  });
  it('céges minimum felülírja a számítottat, ha magasabb', () => {
    const r = computeFinance(base({ companyMinFeeHuf: 5_000_000, guaranteedFeeHuf: 5_000_000 }), DEF, 'eros');
    expect(r.minFee.recommendedHuf).toBe(5_000_000);
    expect(r.minFee.recommendedBasis).toBe('ceges_minimum');
  });
  it('gyenge piaci bizonyíték kockázati ok', () => {
    expect(computeFinance(base({ guaranteedFeeHuf: 5_000_000 }), DEF, 'gyenge').risk.reasons).toContain('Gyenge a piaci bizonyíték.');
  });
  it('rangsor: súlyok, döntés, fő ok', () => {
    const good = computeFinance(base({ guaranteedFeeHuf: 5_000_000 }), DEF, 'eros');
    const risky = computeFinance(base({ guaranteedFeeHuf: 0, commissionPct: 5 }), DEF, 'nincs');
    const [a, b] = rankProjects([{ id: 'a', finance: good, hours: 100, strategicFit: 5, dealProbability: 80 }, { id: 'b', finance: risky, hours: 100, strategicFit: 2, dealProbability: 20 }]);
    expect(a.score).toBeGreaterThan(b.score);
    expect(a.decision).toBe('Tárgyaljuk');
    expect(b.decision).toBe('Tegyük félre');
    expect(a.mainReason).toMatch(/^Legerősebb:/);
    const onlyFit = rankProjects([{ id: 'a', finance: good, hours: 100, strategicFit: 5, dealProbability: 80 }], { fedezet: 0, kockazat: 0, illeszkedes: 100, kapacitas: 0, esely: 0 });
    expect(onlyFit[0].score).toBe(100);
  });
});

describe('budapesti ismétlődés', () => {
  it('munkanaponta átugorja a hétvégét, és nem lő be többször kimaradt alkalmat', () => {
    const fri = new Date('2026-12-04T08:00:00Z');                        // péntek 9:00 Budapest
    const next = nextOccurrence(fri, 'munkanaponta', fri)!;
    expect(budapestParts(next).wd).toBe(1);                             // hétfő
    const late = nextOccurrence(fri, 'naponta', new Date('2026-12-10T12:00:00Z'))!;
    expect(late.toISOString()).toBe('2026-12-11T08:00:00.000Z');
  });
  it('napi emlékeztető a téli/nyári időszámítás váltásakor is 9:00 marad', () => {
    const d = new Date('2027-03-27T08:00:00Z');                         // szombat 9:00 CET
    const n = addBudapest(d, { days: 1 });                              // vasárnap 9:00 CEST
    expect(budapestParts(n).h).toBe(9);
    expect(n.toISOString()).toBe('2027-03-28T07:00:00.000Z');
  });
});
