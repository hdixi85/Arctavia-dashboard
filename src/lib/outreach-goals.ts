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
/** Creator-megkeresés, amellyel embernek van teendője (Megkeresések → „Rád vár” szűrő és a Ma oldal „Még rád vár” sora ugyanebből számol). */
export const TODO_STATUS = ['piszkozat', 'jovahagyva', 'kezi_atvetel', 'sikertelen', 'ellenorizendo'];
/** Ennyi óra után megy ki magától a creator-megkeresés, és naponta alapból ennyi (Dani 2026-12-30). */
export const OUTREACH_AUTO_HOURS = 12, OUTREACH_AUTO_MAX = 10;
export const GoalEnum = z.enum(GOALS);

/** Utánkövetés: csak válasz nélküli, elküldött megkeresés után, játékonként egy (V1.8 5.: „max. 2” – Dani döntése 2026-12-19: creatornál egy, a 12. napon). */
export const MAX_FOLLOWUPS = 1;

/** Utánkövetés napjai az első elküldött megkeresés után. V1.8 5.: „5 és 12 nap, max. 2” – Dani döntése (2026-12-19, tudatos eltérés): creatornál egy utánkövetés, a 12. napon. */
export const FOLLOWUP_DAYS = [12] as const;
