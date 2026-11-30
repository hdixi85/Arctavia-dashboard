import './env';
import { closePool } from '../src/lib/db';
import { createFollowUps } from '../src/lib/followup';

/** Egyszeri futás: utánkövetés-tervezetek készítése (a worker ezt minden szinkronnál magától futtatja). Soha nem küld levelet. */
createFollowUps().then((r) => { console.log(`Utánkövetés-tervezet: ${r.created} készült.`); return closePool(); })
  .catch((e) => { console.error(e); process.exit(1); });
