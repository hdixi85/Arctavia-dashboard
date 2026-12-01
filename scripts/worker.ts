import './env';
import { syncInbox } from '../src/lib/inbox';
import { fireDueReminders } from '../src/lib/reminders';
import { createFollowUps } from '../src/lib/followup';
import { dailySummary } from '../src/lib/summary';
import { autoCloseQuiet, retriageV2, retriageV3, retriageV4 } from '../src/lib/maintenance';
import { fillMissingTopics } from '../src/lib/topics';

/** Háttérfeldolgozó: szinkron + AI-triázs + tervezet + „Későbbre” ébresztés + utánkövetés; percenként emlékeztetők és napi összefoglaló. */
const minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 5);
async function tick() {
  try {
    const r = await syncInbox();
    console.log(new Date().toISOString(), 'szinkron:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'szinkron hiba:', (e as Error).message); }
  try {
    const n = await fillMissingTopics();
    if (n) console.log(new Date().toISOString(), 'témanév pótolva:', n);
  } catch (e) { console.error(new Date().toISOString(), 'témanév hiba:', (e as Error).message); }
  try {
    const n = await autoCloseQuiet();
    if (n) console.log(new Date().toISOString(), 'automatikusan lezárt csendes szál:', n);
  } catch (e) { console.error(new Date().toISOString(), 'lezárás hiba:', (e as Error).message); }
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
async function oneTime() {
  try {
    const r = await retriageV2();
    if (r) console.log(new Date().toISOString(), 'egyszeri újrasorolás kész:', JSON.stringify(r));
    const r3 = await retriageV3();
    if (r3) console.log(new Date().toISOString(), 'egyszeri javítás (v3) kész:', JSON.stringify(r3));
    const r4 = await retriageV4();
    if (r4) console.log(new Date().toISOString(), 'egyszeri újrasorolás (v4: téma, összefoglaló, linkek) kész:', JSON.stringify(r4));
  } catch (e) { console.error(new Date().toISOString(), 'újrasorolás hiba:', (e as Error).message); }
}
console.log(`Arctavia Desk worker – ${minutes} percenként szinkronizál, percenként kézbesíti az emlékeztetőket.`);
oneTime().then(tick);
reminders();
setInterval(tick, minutes * 60_000);
setInterval(reminders, 60_000);
