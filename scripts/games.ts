import './env';
import { closePool } from '../src/lib/db';
import { linkThreadsPending, rebuildPending } from '../src/lib/games';

/** Egyszeri futás: a levélszálak hozzárendelése játékadatlapokhoz és az adatlapok frissítése (a worker ezt percenként teszi). Levelet nem küld. */
(async () => {
  let linked = 0, rebuilt = 0;
  for (let i = 0; i < 50; i++) { const n = await linkThreadsPending(20); linked += n; if (!n) break; }
  for (let i = 0; i < 50; i++) { const n = await rebuildPending(20); rebuilt += n; if (!n) break; }
  console.log(`Játékadatbázis: ${linked} szál hozzárendelve, ${rebuilt} adatlap frissítve.`);
  await closePool();
})().catch((e) => { console.error(e); process.exit(1); });
