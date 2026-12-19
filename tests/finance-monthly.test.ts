import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q } from '@/lib/db';
import { computeFinance, computeMonthly, waterfall, type FinanceInputs } from '@/lib/finance';
import { addMonths, curveFromSeries, ownLaunchCurve } from '@/lib/launch-curve';
import { addDays } from '@/lib/steam-financial';
import { addLink, createGame } from '@/lib/games';
import { gameFinanceProps } from '@/lib/games/finance';
import { budapestDay } from '@/lib/time';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * V1.8 10.: 12 havi bontás + recoup-vízesés. A leírás két példája (illusztráció): N = 100 000 nettó, C = 10 000 megtérülő marketing,
 * s = 30%, H = 5 000 belső költség → recouppal 37 000 bevétel / 22 000 profit, recoup nélkül 30 000 / 15 000.
 */
const def = { hourlyCostHuf: null, platformFeePct: 0, targetMarginPct: null, companyMinFeeHuf: null };
const spec = (o: Partial<FinanceInputs>): FinanceInputs => ({
  model: 'premium', currency: 'HUF', vatPct: 0, platformFeePct: 0, refundPct: 0, plannedHours: 1, hourlyCostHuf: 5000, commissionPct: 30,
  dealStructure: 'fix_plus_pct', scenarios: { pesszimista: {}, alap: { units: 1, avgPrice: 100_000 }, optimista: {} }, ...o,
});
const flat = Array(12).fill(1 / 12);

describe('a leírás példái (unit)', () => {
  it('recouppal: R = min(N, C) = 10 000; bevétel R + s × (N − R) = 37 000; profit 37 000 − C − H = 22 000', () => {
    const r = computeFinance(spec({ dealStructure: 'funded_recoup', advanceHuf: 10_000, recoupSharePct: 100 }), def);
    expect(r.scenarios.alap!.recoupHuf).toBe(10_000);
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBeCloseTo(37_000);
    expect(r.scenarios.alap!.marginHuf).toBeCloseTo(22_000);
    const w = waterfall([100_000], { structure: 'funded_recoup', advanceHuf: 10_000, recoupSharePct: 100, commissionPct: 30, guaranteedHuf: 0 }, 5000);
    expect(w.totalHuf).toBeCloseTo(37_000);
    expect(w.rows.at(-1)!.cumulativeHuf).toBeCloseTo(22_000);
  });
  it('recoup nélkül: bevétel s × N = 30 000; profit 30 000 − C − H = 15 000', () => {
    const r = computeFinance(spec({ externalCostHuf: 10_000 }), def);
    expect(r.scenarios.alap!.arctaviaTotalHuf).toBeCloseTo(30_000);
    expect(r.scenarios.alap!.marginHuf).toBeCloseTo(15_000);
    const w = waterfall([100_000], { structure: 'fix_plus_pct', advanceHuf: 0, recoupSharePct: 100, commissionPct: 30, guaranteedHuf: 0 }, 15_000);
    expect(w.rows.at(-1)!.cumulativeHuf).toBeCloseTo(15_000);
  });
});

describe('havi vízesés', () => {
  const funded = { structure: 'funded_recoup' as const, advanceHuf: 10_000, recoupSharePct: 100, commissionPct: 30, guaranteedHuf: 0 };
  it('a meg nem térült rész továbbgörög (carry-forward), a hónapok összege = az egyben számolt érték', () => {
    const w = waterfall([4000, 4000, 4000, 88_000], funded, 5000);
    expect(w.rows.map((r) => Math.round(r.recoupHuf))).toEqual([0, 4000, 4000, 2000, 0]);
    expect(w.rows.map((r) => Math.round(r.recoupLeftHuf))).toEqual([10_000, 6000, 2000, 0, 0]);
    expect(w.rows[3].arctaviaHuf).toBeCloseTo(2000 + 2000 * 0.3);           // a 3. hónapban térül meg, a maradékból már részesedés
    expect(w.totalHuf).toBeCloseTo(37_000);
    expect(w.breakEvenMonth).toBe(4);
    expect(w.rows[0]).toMatchObject({ month: 0, costHuf: 15_000, cumulativeHuf: -15_000 });
  });
  it('recoup-arány < 100%: csak a nettó része megy a megtérülésre, a többiből részesedés', () => {
    const w = waterfall([10_000], { ...funded, recoupSharePct: 50 }, 0);
    expect(w.rows[1].recoupHuf).toBe(5000);
    expect(w.rows[1].arctaviaHuf).toBeCloseTo(5000 + 0 * 0.3);              // a 10 000 mind „elfogyott” a megtérüléshez (5000 / 0,5)
    expect(w.rows[1].recoupLeftHuf).toBe(5000);
    expect(w.warnings.some((x) => /nem térült meg/.test(x))).toBe(true);
  });
  it('nulla bevétel: semmi nem térül meg, figyelmeztet; nincs megtérülési hónap', () => {
    const w = waterfall(Array(12).fill(0), funded, 5000);
    expect(w.totalHuf).toBe(0);
    expect(w.breakEvenMonth).toBeNull();
    expect(w.rows.at(-1)!.recoupLeftHuf).toBe(10_000);
    expect(w.warnings.join(' ')).toMatch(/nem térült meg/);
  });
  it('negatív havi nettó (visszatérítés / chargeback): nincs rejtett feltételezés – 0, nem csökkenti a megtérülést, és kiírja', () => {
    const w = waterfall([6000, -3000, 6000], funded, 0);
    expect(w.rows[2]).toMatchObject({ month: 2, netBaseHuf: 0, arctaviaHuf: 0, recoupHuf: 0 });
    expect(w.rows[2].recoupLeftHuf).toBe(4000);
    expect(w.warnings.join(' ')).toMatch(/2\. hónap: negatív nettó bevétel.*szerződésfüggő/);
  });
  it('garantált minimum: a halmozott részesedés beszámít, csak a minimum feletti rész jön', () => {
    const w = waterfall([10_000, 10_000, 10_000], { structure: 'min_guarantee_recoup', advanceHuf: 0, recoupSharePct: 100, commissionPct: 30, guaranteedHuf: 5000 }, 0);
    expect(w.rows.map((r) => Math.round(r.arctaviaHuf))).toEqual([5000, 0, 1000, 3000]);   // 3000, 6000, 9000 halmozott vs. 5000 minimum
    expect(w.totalHuf).toBe(9000);
  });
  it('fix + %: a fix díj indulásra, a % havonta', () => {
    const w = waterfall([10_000, 20_000], { structure: 'fix_plus_pct', advanceHuf: 0, recoupSharePct: 100, commissionPct: 10, guaranteedHuf: 1000 }, 4000);
    expect(w.rows.map((r) => r.arctaviaHuf)).toEqual([1000, 1000, 2000]);
    expect(w.rows.map((r) => r.cumulativeHuf)).toEqual([-3000, -2000, 0]);
    expect(w.breakEvenMonth).toBe(2);
  });
});

describe('computeMonthly', () => {
  const inp = spec({ dealStructure: 'funded_recoup', advanceHuf: 10_000, scenarios: { pesszimista: { units: 1, avgPrice: 50_000 }, alap: { units: 1, avgPrice: 100_000 }, optimista: {} } });
  it('a 12 havi összeg minden forgatókönyvben egyezik az egyben számolt Arctavia-bevétellel', () => {
    const res = computeFinance(inp, def);
    const curve = [0.4, 0.15, 0.1, 0.07, 0.05, 0.05, 0.04, 0.04, 0.03, 0.03, 0.02, 0.02];
    const m = computeMonthly(inp, res, curve);
    expect(m.status).toBe('ok');
    for (const n of ['pesszimista', 'alap'] as const) {
      expect(m.scenarios[n]!.totalHuf).toBeCloseTo(res.scenarios[n]!.arctaviaTotalHuf);
      expect(m.scenarios[n]!.rows.at(-1)!.cumulativeHuf).toBeCloseTo(res.scenarios[n]!.marginHuf);
      expect(m.scenarios[n]!.rows).toHaveLength(13);
    }
    expect(m.scenarios.optimista).toBeNull();
    expect(m.scenarios.alap!.rows[1].netBaseHuf).toBeCloseTo(40_000);
  });
  it('prémium görbe nélkül nem bont (nem találgat); hibás görbe sem számít görbének', () => {
    const res = computeFinance(inp, def);
    expect(computeMonthly(inp, res, null).status).toBe('nincs_gorbe');
    expect(computeMonthly(inp, res, [0.5, 0.5]).status).toBe('nincs_gorbe');
    expect(computeMonthly(inp, res, Array(12).fill(0.1)).status).toBe('nincs_gorbe');    // összege nem 1
  });
  it('F2P: egyenletes bontás, és ezt ki is mondja; hiányzó alap forgatókönyvnél „adat hiányzik”', () => {
    const f = spec({ model: 'f2p', scenarios: { pesszimista: {}, alap: { mau: 1000, payerPct: 5, spendPerPayerMonthly: 10 }, optimista: {} } });
    const m = computeMonthly(f, computeFinance(f, def), null);
    expect(m.status).toBe('ok');
    expect(m.note).toMatch(/egyenletesen/);
    expect(m.scenarios.alap!.rows[5].netBaseHuf).toBeCloseTo(500);
    const empty = spec({ scenarios: { pesszimista: {}, alap: {}, optimista: {} } });
    expect(computeMonthly(empty, computeFinance(empty, def), flat).status).toBe('adat_hianyzik');
  });
});

describe('saját megjelenési görbe', () => {
  it('curveFromSeries: játékonkénti arányok átlaga; negatív hónap 0, üres játék kimarad, nem 12 hónapos sem számít', () => {
    const a = [60, 20, 10, 10, 0, 0, 0, 0, 0, 0, 0, 0];             // 100
    const b = [-5, 10, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0];               // −5 → 0 → 20
    const c = curveFromSeries([a, b, Array(12).fill(0), [1, 2, 3]])!;
    expect(c).toHaveLength(12);
    expect(c[0]).toBeCloseTo((0.6 + 0) / 2);
    expect(c[1]).toBeCloseTo((0.2 + 0.5) / 2);
    expect(c.reduce((x, y) => x + y, 0)).toBeCloseTo(1);
    expect(curveFromSeries([])).toBeNull();
    expect(curveFromSeries([Array(12).fill(0)])).toBeNull();
  });
  it('addMonths: hónap végén a rövidebb hónap utolsó napja', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addMonths('2025-11-15', 2)).toBe('2026-01-15');
  });

  describe('adatbázis', () => {
    beforeEach(async () => {
      await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
      await migrate(false);
      await seed(false);
    });
    afterAll(async () => { await closePool(); });
    const steamDay = async (d: string, units: number, appid = 4444) => {
      await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'done') ON CONFLICT DO NOTHING`, [d]);
      await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, gross_units_sold, net_units_sold, net_sales_usd) VALUES ($1, $2, $3, $4::int, $4::int, $4::numeric)`, [d, `k${appid}${d}`, appid, units]);
    };

    it('Steam: csak a lezárt 12 hónapú játék számít; az arány a megjelenéstől számított hónapokból jön; csak admin kapja', async () => {
      const today = budapestDay(new Date());
      const rel = addMonths(today, -14);
      const g = await createGame({ name: 'Own Rocket VR', origin: 'kezi' });
      await addLink(g, 'https://store.steampowered.com/app/4444/Own_Rocket_VR/', { sourceType: 'kezi' });
      await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [g, rel]);
      await steamDay(rel, 300);                        // 1. hónap
      await steamDay(addDays(addMonths(rel, 1), 3), 100); // 2. hónap
      await steamDay(addDays(addMonths(rel, 11), 1), 100); // 12. hónap
      await steamDay(addDays(addMonths(rel, 12), 1), 999); // 13. hónap – nem számít
      // friss játék: a 12. hónapja még nem zárult le → kimarad
      await steamDay(addMonths(today, -3), 50, 7777);
      await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', now(), now(), true)`);
      const c = (await ownLaunchCurve())!;
      expect(c.games).toEqual([{ name: 'Own Rocket VR', source: 'steam' }]);
      expect(c.shares[0]).toBeCloseTo(0.6);
      expect(c.shares[1]).toBeCloseTo(0.2);
      expect(c.shares[11]).toBeCloseTo(0.2);
      // a görbe bizalmas: a nem admin nem kapja meg
      const pg = await createGame({ name: 'Pitched', origin: 'kezi' });
      expect((await gameFinanceProps(pg, 'premium', false)).curve).toBe('rejtett');
      expect(((await gameFinanceProps(pg, 'premium', true)).curve as { shares: number[] }).shares[0]).toBeCloseTo(0.6);
    });
    it('lefedetlen időszak (a letöltés nem ért a 12. hónap végéig) → nincs görbe', async () => {
      const rel = addMonths(budapestDay(new Date()), -14);
      await steamDay(rel, 300);
      await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'pending')`, [addDays(rel, 40)]);
      await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', now(), now(), true)`);
      expect(await ownLaunchCurve()).toBeNull();
    });
    it('havi import: 12 egymást követő lezárt hónap kell, hiányzó hónapot nem pótol', async () => {
      const g = await createGame({ name: 'Imported Quest Game', origin: 'kezi' });
      const first = addMonths(budapestDay(new Date()).slice(0, 7) + '-01', -14);
      const ins = (i: number, units: number) => q(`INSERT INTO sales_monthly (game_id, platform, month, units) VALUES ($1, 'meta', $2, $3)`, [g, addMonths(first, i), units]);
      for (let i = 0; i < 12; i++) await ins(i, i === 0 ? 50 : 5);
      const c = (await ownLaunchCurve())!;
      expect(c.games).toEqual([{ name: 'Imported Quest Game (Meta)', source: 'import' }]);
      expect(c.shares[0]).toBeCloseTo(50 / 105);
      // egy második, teljes játék mellett a hiányos kimarad (a névsorból is)
      const g2 = await createGame({ name: 'Second Game', origin: 'kezi' });
      for (let i = 0; i < 12; i++) await q(`INSERT INTO sales_monthly (game_id, platform, month, units) VALUES ($1, 'steam', $2, $3)`, [g2, addMonths(first, i), i === 0 ? 10 : 10]);
      await q(`DELETE FROM sales_monthly WHERE game_id = $1 AND month = $2`, [g, addMonths(first, 6)]);
      const c2 = (await ownLaunchCurve())!;
      expect(c2.games).toEqual([{ name: 'Second Game (Steam)', source: 'import' }]);
      expect(c2.shares[0]).toBeCloseTo(1 / 12);
      await q(`DELETE FROM sales_monthly WHERE game_id = $1`, [g2]);
      expect(await ownLaunchCurve()).toBeNull();
    });
  });
});
