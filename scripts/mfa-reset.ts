import './env';
import { closePool } from '../src/lib/db';
import { emergencyResetMfa } from '../src/lib/mfa';

/**
 * Vészhelyzeti visszaállítás, ha senki nem tud belépni (pl. az egyetlen admin elvesztette a telefonját ÉS a tartalékkódjait):
 *   npm run user:mfa-reset -- --email nev@arctavia.games
 * Kikapcsolja a felhasználó kétlépcsős belépését, és minden eszközről kilépteti. Utána jelszóval belép, és újra beállíthatja.
 * (Renderen: a web szolgáltatás Shell fülén futtatható.)
 */
const arg = (k: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : undefined; };
(async () => {
  const email = arg('email') ?? '';
  if (!email.includes('@')) { console.error('Használat: npm run user:mfa-reset -- --email nev@arctavia.games'); process.exit(1); }
  console.log(await emergencyResetMfa(email) ? `Kétlépcsős belépés visszaállítva: ${email}` : `Nincs ilyen felhasználó: ${email}`);
  await closePool();
})().catch((e) => { console.error(e); process.exit(1); });
