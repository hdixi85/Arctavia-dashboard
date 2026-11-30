import './env';
import { syncInbox } from '../src/lib/inbox';
import { fireDueReminders } from '../src/lib/reminders';
import { createFollowUps } from '../src/lib/followup';
import { dailySummary } from '../src/lib/summary';

/** Háttérfeldolgozó: szinkron + AI-triázs + tervezet + „Későbbre” ébresztés + utánkövetés; percenként emlékeztetők és napi összefoglaló. */
const minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 5);
async function tick() {
  try {
    const r = await syncInbox();
    console.log(new Date().toISOString(), 'szinkron:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'szinkron hiba:', (e as Error).message); }
  try {
    const f = await createFollowUps();
    if (f.created) console.log(new Date().toISOString(), 'utánkövetés-tervezet:', f.created);
  } catch (e) { console.error(new Date().toISOString(), 'utánkövetés hiba:', (e as Error).message); }
}
async function reminders() {
  try {
    const r = await fireDueReminders();
    if (r.fired) console.log(new Date().toISOString(), 'emlékeztetők:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'emlékeztető hiba:', (e as Error).message); }
  try {
    const d = await dailySummary();
    if (d.sent) console.log(new Date().toISOString(), 'napi összefoglaló:', d.body);
  } catch (e) { console.error(new Date().toISOString(), 'összefoglaló hiba:', (e as Error).message); }
}
console.log(`Arctavia Desk worker – ${minutes} percenként szinkronizál, percenként kézbesíti az emlékeztetőket.`);
tick();
reminders();
setInterval(tick, minutes * 60_000);
setInterval(reminders, 60_000);
