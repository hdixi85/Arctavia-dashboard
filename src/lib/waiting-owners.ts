import { cache } from 'react';
import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { assignees } from './tasks';
import { type TopicOwners, WAITING_TOPICS, type WaitingTopic } from './waiting-topics';

const KEY = 'waiting.owners';
export const OwnersIn = z.object({ owners: z.partialRecord(z.enum(WAITING_TOPICS), z.string().uuid().nullable()) });

/** A témák gazdái. Csak aktív Admin / Csapattag számít: ha valakit eltávolítanak vagy szerepet vált, a témája magától visszakerül az adminhoz. */
export const waitingOwners = cache(waitingOwnersRaw);
async function waitingOwnersRaw(): Promise<TopicOwners> {
  const saved = (await q1<{ value: Partial<Record<WaitingTopic, string>> }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]))?.value;
  if (!saved || !Object.keys(saved).length) return {};
  const people = new Map((await assignees()).map((p) => [p.id, p]));
  const out: TopicOwners = {};
  for (const t of WAITING_TOPICS) { const p = saved[t] ? people.get(saved[t]!) : undefined; if (p) out[t] = { id: p.id, name: p.name }; }
  return out;
}

/** Csak admin hívja (a végpont ellenőrzi). null = vissza az adminhoz; ami nincs a kérésben, az nem változik. */
export async function setWaitingOwners(input: z.infer<typeof OwnersIn>['owners'], userId: string): Promise<void> {
  const people = new Set((await assignees()).map((p) => p.id));
  for (const id of Object.values(input)) if (id && !people.has(id)) throw new ConflictError('BAD_OWNER', 'A témát csak aktív Admin vagy Csapattag kaphatja.');
  const cur = (await q1<{ value: Record<string, string> }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]))?.value ?? {};
  const next = Object.fromEntries(Object.entries({ ...cur, ...input }).filter(([, v]) => !!v));
  await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [KEY, JSON.stringify(next), userId]);
  await audit({ userId, action: 'waiting_owners', entityType: 'setting', entityId: null, details: { from: cur, to: next } });
}
