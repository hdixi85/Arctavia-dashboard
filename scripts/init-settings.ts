import './env';
import { closePool, q1 } from '../src/lib/db';
import { setFinanceSetting } from '../src/lib/settings';

/** Éles kezdőbeállítások (egyszer, csak ha még nincsenek): a felhasználótól kapott pénzügyi alapértékek. Demóadatot nem tölt. */
(async () => {
  if (await q1("SELECT 1 FROM app_settings WHERE key LIKE 'finance.%' LIMIT 1")) { console.log('A pénzügyi beállítások már léteznek – nem módosítottam.'); return closePool(); }
  await setFinanceSetting('teamMonthlyCostHuf', 2_500_000, null);   // marketing divízió havi díja (felhasználói adat)
  await setFinanceSetting('teamSize', 4, null);                     // 4 fő (felhasználói adat)
  await setFinanceSetting('hoursPerPersonMonth', 168, null);        // FELTÉTELEZÉS: 21 munkanap × 8 óra
  await setFinanceSetting('platformFeePct', 30, null);              // minden platformon 30% (felhasználói adat)
  console.log('Pénzügyi kezdőbeállítások mentve (célfedezet és céges minimumdíj üresen marad).');
  await closePool();
})().catch((e) => { console.error(e); process.exit(1); });
