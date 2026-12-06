import './env';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../src/lib/auth';
import { closePool, q } from '../src/lib/db';
import { isValidEmail, normEmail } from '../src/lib/email';

/**
 * Éles felhasználó létrehozása (demóadat nélkül):
 *   npm run user:create -- --email nev@arctavia.games --name "Név" [--role csapattag|admin|kozremukodo]
 * Az ideiglenes jelszót egyszer kiírja; belépés után a Beállításokban kell megváltoztatni.
 * Létező címnél nem ír felül semmit.
 */
const arg = (k: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : undefined; };
(async () => {
  const email = normEmail(arg('email') ?? '');
  const name = (arg('name') ?? '').trim();
  const role = arg('role') ?? 'csapattag';
  if (!isValidEmail(email) || !name || !['csapattag', 'admin', 'kozremukodo'].includes(role)) {
    console.error('Használat: npm run user:create -- --email nev@arctavia.games --name "Név" [--role csapattag|admin|kozremukodo]');
    process.exit(1);
  }
  const pw = randomBytes(9).toString('base64url');
  const r = await q(`INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id`, [email, name, await hashPassword(pw), role]);
  if (!r.length) console.log(`Már létezik: ${email} – nem módosítottam.`);
  else console.log(`Létrehozva: ${name} <${email}> (${role}).\nIdeiglenes jelszó: ${pw}\nBelépés után a Beállításokban változtassa meg.`);
  await closePool();
})().catch((e) => { console.error(e); process.exit(1); });
