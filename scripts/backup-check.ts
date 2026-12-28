import './env';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';
import { compareBackup, sameDatabase } from '../src/lib/backup-check';

/**
 * Visszaállítási próba ellenőrzése – csak olvas, az éles adatbázishoz nem nyúl. Leírás: docs/TESZTEK-FIGYELES-MENTES.md
 *   npm run backup:check      (a Renderen: arctavia-desk → Shell; a címet kérésre kell beilleszteni, nem látszik a képernyőn)
 */
const ask = (text: string) => new Promise<string>((resolve) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  process.stdout.write(text);
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => undefined;   // jelszót is tartalmaz – ne íródjon ki
  rl.question('', (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
});
const readOnly = (url: string) => new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 20_000, options: '-c default_transaction_read_only=on',
  ...(/\.render\.com/.test(url) ? { ssl: { rejectUnauthorized: true } } : {}) });

async function main() {
  const liveUrl = process.env.DATABASE_URL;
  if (!liveUrl) throw new Error('Hiányzik a DATABASE_URL.');
  const url = process.env.RESTORED_DATABASE_URL || await ask('Illeszd be a VISSZAÁLLÍTOTT adatbázis „Internal Database URL” címét, és nyomj Entert: ');
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('Ez nem adatbázis-cím (postgresql://… kezdetű kell).');
  if (sameDatabase(liveUrl, url)) throw new Error('Ez az ÉLES adatbázis címe. A visszaállított (új nevű) adatbázisét kell megadni.');
  const live = readOnly(liveUrl), restored = readOnly(url);
  try {
    const r = await compareBackup(live, restored);
    const diff = r.tables.filter((t) => t.live !== t.restored);
    console.log(`Táblák: ${r.tables.length}, ebből eltérő darabszámú: ${diff.length} (a mentés óta érkezett adat miatt ez rendben lehet)`);
    for (const t of diff) console.log(`  ${t.name}: éles ${t.live}, mentés ${t.restored ?? 'nincs'}`);
    console.log(`Adatbázis-frissítések: éles ${r.migrations.live}, mentés ${r.migrations.restored}`);
    console.log(`A mentés állapota eddig tart: ${r.asOf ? new Date(r.asOf).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' }) : 'nem ismert'}`);
    console.log(`Titkosított beállítások olvashatók: ${r.secrets.readable} / ${r.secrets.tested}`);
    for (const w of r.warnings) console.log(`⚠ ${w}`);
    for (const e of r.errors) console.log(`✘ ${e}`);
    console.log(r.ok ? '✔ A mentés használható.' : '✘ A mentés így NEM használható.');
    if (!r.ok) process.exitCode = 1;
  } finally { await live.end(); await restored.end(); }
}
main().catch((e) => { console.error('Hiba:', (e as Error).message.replace(/postgres(ql)?:\/\/\S+/g, '***')); process.exit(1); });
