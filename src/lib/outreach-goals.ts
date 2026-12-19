import { z } from 'zod';

/**
 * Creator-megkeresés céljai – egy helyen (kliensről is importálható: nincs adatbázis-függőség).
 * V1.8 11. sablonkönyvtár: első kapcsolat, launch preview, embargó, review key, fizetett együttműködés, utánkövetés, frissítés / DLC, köszönet
 * (+ a korábbi „Launch coverage”).
 */
export const GOALS = ['bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett', 'embargo', 'utankovetes', 'frissites', 'koszonet'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABEL: Record<Goal, string> = {
  bemutatkozas: 'Bemutatkozás', tesztkulcs: 'Tesztkulcs', preview: 'Preview', launch: 'Launch coverage', fizetett: 'Fizetett együttműködés',
  embargo: 'Embargós anyag', utankovetes: 'Utánkövetés', frissites: 'Frissítés / DLC', koszonet: 'Köszönet',
};
export const GoalEnum = z.enum(GOALS);

/** Utánkövetés: csak válasz nélküli, elküldött megkeresés után, játékonként legfeljebb 2 (V1.8 5.: „max. 2, ha nincs válasz, utána pause”). */
export const MAX_FOLLOWUPS = 2;
