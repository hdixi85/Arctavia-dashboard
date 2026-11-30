import './env';
import { closePool } from '../src/lib/db';
import { fireDueReminders } from '../src/lib/reminders';

/** Egyszeri futás: esedékes emlékeztetők kiküldése. Cron/ütemező is hívhatja percenként, ha nincs állandó worker. */
fireDueReminders().then((r) => { console.log(`Emlékeztetők: ${r.fired} lefutott, ${r.pushed} push elküldve.`); return closePool(); })
  .catch((e) => { console.error(e); process.exit(1); });
