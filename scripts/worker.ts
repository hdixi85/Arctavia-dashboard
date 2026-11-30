import './env';
import { syncInbox } from '../src/lib/inbox';
import { fireDueReminders } from '../src/lib/reminders';

/** Háttérfeldolgozó: rendszeres szinkron + rangsor + tervezet + „Későbbre” ébresztés. */
const minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 5);
async function tick() {
  try {
    const r = await syncInbox();
    console.log(new Date().toISOString(), 'szinkron:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'szinkron hiba:', (e as Error).message); }
}
async function reminders() {
  try {
    const r = await fireDueReminders();
    if (r.fired) console.log(new Date().toISOString(), 'emlékeztetők:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'emlékeztető hiba:', (e as Error).message); }
}
console.log(`Arctavia Desk worker – ${minutes} percenként szinkronizál, percenként kézbesíti az emlékeztetőket.`);
tick();
reminders();
setInterval(tick, minutes * 60_000);
setInterval(reminders, 60_000);
