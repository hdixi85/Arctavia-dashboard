import './env';
import { syncInbox } from '../src/lib/inbox';

/** Háttérfeldolgozó: rendszeres szinkron + rangsor + tervezet + „Későbbre” ébresztés. */
const minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 5);
async function tick() {
  try {
    const r = await syncInbox();
    console.log(new Date().toISOString(), 'szinkron:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'szinkron hiba:', (e as Error).message); }
}
console.log(`Arctavia Desk worker – ${minutes} percenként szinkronizál.`);
tick();
setInterval(tick, minutes * 60_000);
