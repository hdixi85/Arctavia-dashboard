import { Pool, type PoolClient, type QueryResultRow, types } from 'pg';

// DATE oszlop szövegként (YYYY-MM-DD), ne alakuljon időzónás időponttá
types.setTypeParser(1082, (v: string) => v);

// Egy pool folyamatonként (Next dev módban a modul újratöltődhet, ezért globálisan tartjuk).
const g = globalThis as unknown as { __arctaviaPool?: Pool };

function connectionString(): string {
  const url = process.env.NODE_ENV === 'test' ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
  if (!url) throw new Error('Hiányzik a DATABASE_URL (teszteknél TEST_DATABASE_URL) környezeti változó.');
  return url;
}

export function pool(): Pool {
  if (!g.__arctaviaPool) g.__arctaviaPool = new Pool({ connectionString: connectionString(), max: 10 });
  return g.__arctaviaPool;
}

export async function q<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool().query<T>(sql, params as never[]);
  return r.rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(sql, params);
  return rows[0] ?? null;
}

export type Tx = PoolClient;

export async function tx<T>(fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export async function closePool(): Promise<void> {
  if (g.__arctaviaPool) { await g.__arctaviaPool.end(); g.__arctaviaPool = undefined; }
}
