import './env';
import { closePool, pool } from '../src/lib/db';
import { migrate } from './migrate';
import { seed } from './seed';

/** Demó-adatbázis teljes újraépítése: minden tábla törlése, migráció, demóadat. */
async function main() {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  await seed();
  await closePool();
}
main().catch((e) => { console.error(e); process.exit(1); });
