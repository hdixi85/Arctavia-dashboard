import { pool, type Tx } from './db';

export async function audit(
  entry: { userId?: string | null; action: string; entityType: string; entityId?: string | null; details?: Record<string, unknown> },
  client?: Tx,
): Promise<void> {
  const sql = 'INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)';
  const params = [entry.userId ?? null, entry.action, entry.entityType, entry.entityId ?? null, JSON.stringify(entry.details ?? {})];
  if (client) await client.query(sql, params);
  else await pool().query(sql, params);
}
