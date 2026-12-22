import { z } from 'zod';
import { q, q1 } from './db';
import { audit } from './audit';

/**
 * USD a publishing-döntés alapdevizája (V1.8 10.; Dani 2026-12-21: „USD legyen az alapdeviza”, „a mostanit vegyük alapul, aztán ha változtatni kell, szólok”).
 * Az árfolyam egy fix, admin által átírható érték (előzménnyel) – az app nem tölti le magától. Kezdőérték: EKB referencia-árfolyam 2026-12-21 (migráció 105).
 * A belső pénzügyi számítás forintban fut; a döntési számok USD-ben: HUF ÷ (1 USD = rate HUF). A javaslat és a döntés elmenti a használt árfolyamot és dátumát.
 */
export type Fx = { rate: number; date: string; source: string };
/** Ha valamiért nincs sor (pl. üres tesztadatbázis): a migráció kezdőértéke. */
export const FX_FALLBACK: Fx = { rate: 341.272, date: '2026-12-21', source: 'EKB referencia-árfolyam 2026-12-21 (EUR/HUF 365,40 ÷ EUR/USD 1,0707)' };

export async function currentFx(): Promise<Fx> {
  const r = await q1<{ rate: string; d: string; source: string }>(
    `SELECT rate, to_char(rate_date, 'YYYY-MM-DD') AS d, source FROM fx_rates WHERE base = 'USD' AND quote = 'HUF' ORDER BY created_at DESC, id DESC LIMIT 1`);
  return r ? { rate: Number(r.rate), date: r.d, source: r.source } : FX_FALLBACK;
}
export async function fxHistory(limit = 10) {
  return q<{ rate: string; d: string; source: string; created_at: string; by_name: string | null }>(
    `SELECT f.rate, to_char(f.rate_date, 'YYYY-MM-DD') AS d, f.source, f.created_at, u.name AS by_name FROM fx_rates f LEFT JOIN users u ON u.id = f.created_by
      WHERE f.base = 'USD' AND f.quote = 'HUF' ORDER BY f.created_at DESC, f.id DESC LIMIT $1`, [limit]);
}

/** Forintból USD (kerekítés nélkül); null marad null. */
export const hufToUsd = (huf: number | null | undefined, fx: Pick<Fx, 'rate'>): number | null =>
  huf === null || huf === undefined || !Number.isFinite(huf) || !(fx.rate > 0) ? null : huf / fx.rate;

export const FxIn = z.object({
  rate: z.number().gt(50).lt(2000),                       // ésszerű USD/HUF tartomány – elírás ellen
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.string().trim().min(3).max(200),
});
export async function setFx(v: z.infer<typeof FxIn>, userId: string) {
  const before = await currentFx();
  await q(`INSERT INTO fx_rates (rate, rate_date, source, created_by) VALUES ($1, $2, $3, $4)`, [v.rate, v.date, v.source, userId]);
  await audit({ userId, action: 'fx_rate_set', entityType: 'settings', entityId: null, details: { before, after: v } });
}

export const fmtUsd = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : `${Math.round(x).toLocaleString('hu-HU')} USD`);
