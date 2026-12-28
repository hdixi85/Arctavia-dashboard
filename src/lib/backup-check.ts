import type { Pool } from 'pg';
import { decrypt } from './secrets';

/**
 * Visszaállítási próba (Dani 2026-12-28, 3. tétel): a mentésből készült, KÜLÖN adatbázis összevetése az élessel.
 * Mindkét oldalon csak olvas; levéltartalmat, nevet, titkot nem ad vissza, csak táblaneveket, darabszámot és időpontot.
 */
export type BackupReport = {
  ok: boolean;
  /** gond, ami miatt a mentés nem használható */ errors: string[];
  /** nem feltétlenül hiba, de érdemes ránézni */ warnings: string[];
  tables: { name: string; live: number; restored: number | null }[];
  migrations: { live: number; restored: number; missing: string[] };
  /** a mentés állapotának ideje: a háttérfeladatok utolsó köre benne */ asOf: string | null;
  secrets: { tested: number; readable: number };
};

/** Ugyanaz az adatbázis-e (a próba soha nem mehet az élesre). */
export function sameDatabase(a: string, b: string): boolean {
  const id = (u: string) => { const x = new URL(u); return `${x.hostname.split('.')[0]}:${x.port || 5432}${x.pathname}`.toLowerCase(); };   // belső és külső cím: az első rész a gép azonosítója
  return id(a) === id(b);
}

async function counts(p: Pool): Promise<Map<string, number>> {
  const t = (await p.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows;
  const out = new Map<string, number>();
  for (const { name } of t) out.set(name, Number((await p.query<{ n: string }>(`SELECT count(*) AS n FROM "${name.replace(/"/g, '""')}"`)).rows[0].n));
  return out;
}

export async function compareBackup(live: Pool, restored: Pool): Promise<BackupReport> {
  const errors: string[] = [], warnings: string[] = [];
  const [l, r] = [await counts(live), await counts(restored)];
  const tables = [...l].map(([name, n]) => ({ name, live: n, restored: r.get(name) ?? null }));
  const migr = async (p: Pool, has: boolean) => (has ? (await p.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY 1')).rows.map((x) => x.version) : []);
  const ml = await migr(live, l.has('schema_migrations')), mr = await migr(restored, r.has('schema_migrations'));
  const missing = ml.filter((v) => !mr.includes(v));
  if (!mr.length) errors.push('A visszaállított adatbázis üres (nincs benne az app szerkezete).');
  const gone = tables.filter((t) => t.restored === null).map((t) => t.name);
  // ha a mentés óta új migráció futott, annak új táblái természetesen hiányoznak
  if (gone.length && mr.length) (missing.length ? warnings : errors).push(`Hiányzó tábla: ${gone.join(', ')}.`);
  if (missing.length && mr.length) warnings.push(`A mentés óta ${missing.length} adatbázis-frissítés futott az élesen (visszaállításkor az app magától pótolja).`);
  const empty = tables.filter((t) => t.live > 0 && t.restored === 0).map((t) => t.name);
  for (const must of ['users', 'mail_threads', 'mail_messages', 'games']) if (empty.includes(must)) errors.push(`A(z) ${must} tábla a mentésben üres.`);
  const rest = empty.filter((n) => !['users', 'mail_threads', 'mail_messages', 'games'].includes(n));
  if (rest.length) warnings.push(`Az élesben van adat, a mentésben még nincs: ${rest.join(', ')}.`);

  const asOf = r.has('worker_jobs') ? (await restored.query<{ t: Date | null }>('SELECT max(last_run_at) AS t FROM worker_jobs')).rows[0].t : null;

  // a titkosított beállítások (pl. Gmail-kapcsolat) a mostani SESSION_SECRET-tel olvashatók-e; az értéket nem adjuk vissza
  const boxes = r.has('app_settings') ? (await restored.query<{ key: string; box: string }>(`SELECT key, value->>'box' AS box FROM app_settings WHERE key LIKE 'secret.%' AND value->>'box' IS NOT NULL`)).rows : [];
  let readable = 0;
  for (const b of boxes) { try { decrypt(b.box, b.key.slice('secret.'.length)); readable++; } catch { /* más kulccsal titkosítva */ } }
  if (readable < boxes.length) errors.push(`${boxes.length - readable} titkosított beállítás nem olvasható: a SESSION_SECRET nem ugyanaz, mint amikor a mentés készült.`);
  return { ok: !errors.length, errors, warnings, tables, migrations: { live: ml.length, restored: mr.length, missing }, asOf: asOf ? new Date(asOf).toISOString() : null, secrets: { tested: boxes.length, readable } };
}
