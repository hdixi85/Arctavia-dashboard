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

/**
 * Megszakadt vagy befagyott adatbázis-kapcsolat (Dani 2026-12-28: „van egy háttérfolyamat gond”).
 *  - `error` figyelő nélkül egy megszakadt (akár tétlen) kapcsolat az EGÉSZ folyamatot leállította (web és worker);
 *  - időkorlát nélkül egy befagyott kapcsolaton a lekérdezés örökre várt: a háttérfeladat „elakadt”, és újraindításig nem indult el többé.
 * Időkorláttal a kör hibával véget ér, a rossz kapcsolat kikerül, a következő kör új kapcsolattal indul.
 */
export const QUERY_TIMEOUT_MS = 5 * 60_000;
export const CONNECT_TIMEOUT_MS = 60_000;
const WEB_MIN = 3;
export function makePool(url: string, opts: { queryMs?: number; connectMs?: number } = {}): Pool {
  const p = new Pool({ connectionString: url, max: 10, keepAlive: true, keepAliveInitialDelayMillis: 10_000, query_timeout: opts.queryMs ?? QUERY_TIMEOUT_MS, connectionTimeoutMillis: opts.connectMs ?? CONNECT_TIMEOUT_MS,
    // a webalkalmazásnál pár kapcsolat nyitva marad: szünet után az első koppintásnak ne kelljen újat nyitnia (a scriptek viszont ki tudjanak lépni)
    min: process.env.NEXT_RUNTIME === 'nodejs' ? WEB_MIN : 0,
    // JIT ki (Dani 2027-01-01, lassú betöltés): a sok alkérdéses lekérdezések előfordítása tovább tartott, mint a futásuk. Ha nem sikerül, minden megy tovább.
    onConnect: (c) => c.query('SET jit = off').then(() => undefined, () => undefined) });
  const log = (e: Error) => console.error(new Date().toISOString(), 'adatbázis-kapcsolat megszakadt (új kapcsolat nyílik):', e.message);
  p.on('error', log);
  p.on('connect', (c) => { c.on('error', () => undefined); });   // a kiadott (éppen használt) kapcsolatra a pool figyelője nem vonatkozik
  return p;
}

export function pool(): Pool {
  if (!g.__arctaviaPool) g.__arctaviaPool = makePool(connectionString());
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
  let broken = false;
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    // időtúllépésnél a ROLLBACK is csak várna: a kapcsolatot eldobjuk, a nyitott tranzakciót a szerver a bontáskor visszavonja
    if ((e as Error)?.message === 'Query read timeout') broken = true;
    else await c.query('ROLLBACK').catch(() => { broken = true; });
    throw e;
  } finally {
    c.release(broken);
  }
}

export async function closePool(): Promise<void> {
  if (g.__arctaviaPool) { await g.__arctaviaPool.end(); g.__arctaviaPool = undefined; }
}
