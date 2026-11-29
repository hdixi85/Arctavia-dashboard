import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { closePool, pool } from '../src/lib/db';
import './env';

/** Verziózott migrációk: db/migrations/NNN_nev.sql, egyszer futnak, tranzakcióban. */
export async function migrate(log = true): Promise<string[]> {
  const p = pool();
  await p.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await p.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
  const dir = path.join(__dirname, '..', 'db', 'migrations');
  const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const c = await p.connect();
    try {
      await c.query('BEGIN');
      await c.query(readFileSync(path.join(dir, f), 'utf8'));
      await c.query('INSERT INTO schema_migrations (version) VALUES ($1)', [f]);
      await c.query('COMMIT');
      applied.push(f);
      if (log) console.log('✔ migráció lefutott:', f);
    } catch (e) {
      await c.query('ROLLBACK');
      throw new Error(`Migráció hiba (${f}): ${(e as Error).message}`);
    } finally { c.release(); }
  }
  if (log && !applied.length) console.log('Az adatbázis naprakész.');
  return applied;
}

if (require.main === module) migrate().then(closePool).catch((e) => { console.error(e.message); process.exit(1); });
