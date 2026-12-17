import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { DEFAULT_PROJ, PROJ_KEYS, type ProjKey, type ProjSettings } from './project-score';

/** A Projekt-pont beállítása (súlyok + ajánlott küszöb) az adatbázisban; a számítás és a kliensen is használt állandók a project-score.ts-ben (adatbázis nélkül). */
const KEY = 'project_score.settings';

export async function getProjSettings(): Promise<ProjSettings> {
  const r = await q1<{ value: Partial<ProjSettings> }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]);
  const w = r?.value?.weights ?? {};
  const weights = Object.fromEntries(PROJ_KEYS.map((k) => {
    const v = (w as Record<string, unknown>)[k];
    return [k, typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_PROJ.weights[k]];
  })) as Record<ProjKey, number>;
  const rec = r?.value?.recommend;
  return { weights, recommend: typeof rec === 'number' && Number.isFinite(rec) ? rec : DEFAULT_PROJ.recommend };
}
export const ProjSettingsIn = z.object({
  weights: z.object(Object.fromEntries(PROJ_KEYS.map((k) => [k, z.number().int().min(0).max(100)])) as Record<ProjKey, z.ZodNumber>),
  recommend: z.number().int().min(0).max(100),
}).refine((s) => PROJ_KEYS.reduce((a, k) => a + s.weights[k], 0) === 100, { message: 'A súlyok összege pontosan 100 legyen.' });
export async function saveProjSettings(s: z.infer<typeof ProjSettingsIn>, userId: string) {
  const before = await getProjSettings();
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [KEY, JSON.stringify(s), userId]);
  await audit({ userId, action: 'project_score_settings', entityType: 'settings', entityId: null, details: { before, after: s } });
}

