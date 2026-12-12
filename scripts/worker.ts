import './env';
import { regenerateFallbackDrafts, syncInbox, workerHeartbeat } from '../src/lib/inbox';
import { fireDueReminders } from '../src/lib/reminders';
import { createFollowUps } from '../src/lib/followup';
import { dailySummary } from '../src/lib/summary';
import { autoCloseQuiet, cleanSlateV1, retriageV2, retriageV3, retriageV4, retriageV5 } from '../src/lib/maintenance';
import { importState, importStep, startImport } from '../src/lib/history-import';
import { fillMissingTopics } from '../src/lib/topics';
import { failStale, runNextMarketJob } from '../src/lib/market';
import { trackPending, trackingBackfillV1 } from '../src/lib/tracking';
import { summarizePending } from '../src/lib/thread-summary';
import { storeCheckPending } from '../src/lib/storecheck';
import { scanSpam } from '../src/lib/spam';
import { refreshSummary } from '../src/lib/overview';
import { evaluatePending } from '../src/lib/evaluation';
import { decksPending } from '../src/lib/decks';
import { digestAuto } from '../src/lib/digest';
import { linkThreadsPending, rebuildPending } from '../src/lib/games';
import { scoutSteamLists } from '../src/lib/games/scout';
import { refreshDueCompetitors } from '../src/lib/games/competitors';
import { requestWeeklyDue } from '../src/lib/games/review-analysis';
import { runQaReminders } from '../src/lib/qa';
import { processOutbox } from '../src/lib/slack/outbox';
import { processInbox } from '../src/lib/slack/inbound';
import { remeasurePending } from '../src/lib/creators';
import { steamSyncDue, syncSteamSales, syncSteamWishlist, wishlistDue } from '../src/lib/steam-financial';
import { discoverDue, discoverYoutubeUploads, syncYoutubeStats, youtubeStatsDue } from '../src/lib/content';
import { syncAllPlatforms } from '../src/lib/content/platforms';
import { monthlyDue, requestReport } from '../src/lib/monthly-report';
import { q1 } from '../src/lib/db';
import { autoReadTick } from '../src/lib/auto-read';
import { detectOutreachReplies, outreachSendTick } from '../src/lib/outreach';
import { failStaleSearches, runNextInfluencerSearch } from '../src/lib/influencers';
import { refreshPending } from '../src/lib/influencers/database';
import { runCrossrefStep, runDiscoveryStep } from '../src/lib/influencers/discovery';

/** Háttérfeldolgozó: szinkron + AI-triázs + tervezet + „Későbbre” ébresztés + utánkövetés; percenként emlékeztetők és napi összefoglaló. */
const minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 1);       // a Gmail-szinkron percenként (History API – olcsó)
let syncBusy = false;
async function syncTick() {
  await workerHeartbeat().catch(() => {});
  if (syncBusy) return;
  syncBusy = true;
  try {
    const r = await syncInbox();
    if (r.threads || r.newMessages || r.limited) console.log(new Date().toISOString(), 'szinkron:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'szinkron hiba:', (e as Error).message); }
  try {
    const n = await autoReadTick();   // a feldolgozott levelezés olvasott lesz (itt és a Gmailben) – levelet nem küld
    if (n) console.log(new Date().toISOString(), 'automatikusan olvasottra jelölve:', n);
  } catch (e) { console.error(new Date().toISOString(), 'olvasottra jelölés hiba:', (e as Error).message); }
  finally { syncBusy = false; }
}
/** Ritkább feladatok (5 percenként): spam, témanév, lezárás, felderítés, utánkövetés. */
async function tick() {
  try {
    const sp = await scanSpam();
    if (sp?.flagged) console.log(new Date().toISOString(), 'spam-ellenőrzés: lehet fontos', sp.flagged);
  } catch (e) { console.error(new Date().toISOString(), 'spam-ellenőrzés hiba:', (e as Error).message); }
  try {
    const n = await fillMissingTopics();
    if (n) console.log(new Date().toISOString(), 'témanév pótolva:', n);
  } catch (e) { console.error(new Date().toISOString(), 'témanév hiba:', (e as Error).message); }
  try {
    const n = await autoCloseQuiet();
    if (n) console.log(new Date().toISOString(), 'automatikusan lezárt csendes szál:', n);
  } catch (e) { console.error(new Date().toISOString(), 'lezárás hiba:', (e as Error).message); }
  try {
    // Steam-felderítés naponta egyszer (a Steam terhelését kímélve)
    const last = await q1<{ due: boolean }>(`SELECT (last_run_at IS NULL OR last_run_at < now() - interval '20 hours') AND active AS due FROM scout_sources WHERE key = 'steam_lists'`);
    if (last?.due) console.log(new Date().toISOString(), 'Steam-felderítés:', JSON.stringify(await scoutSteamLists(15)));
  } catch (e) { console.error(new Date().toISOString(), 'felderítés hiba:', (e as Error).message); }
  try {
    // Versenytársak (7.1): naponta egy nyilvános bolti pillanatkép (5 percenként legfeljebb 8 játék, a forrásokat kímélve)
    const n = await refreshDueCompetitors(8);
    if (n) console.log(new Date().toISOString(), 'versenytárs-pillanatkép:', n);
  } catch (e) { console.error(new Date().toISOString(), 'versenytárs-pillanatkép hiba:', (e as Error).message); }
  try {
    // Versenytársak szöveges elemzése (7.1): hetente egy minta-gyűjtés játékonként; az elemzést a chat végzi (az app nem hív AI-t)
    const n = await requestWeeklyDue(2);
    if (n) console.log(new Date().toISOString(), 'versenytárs-értékelésminta:', n);
  } catch (e) { console.error(new Date().toISOString(), 'versenytárs-értékelésminta hiba:', (e as Error).message); }
  try {
    // Játékteszt (8.): határidő-emlékeztető a tesztelőnek, lejártnál eszkaláció a kiosztónak és az adminnak (8–20 óra között)
    const r = await runQaReminders();
    if (r.reminded || r.overdue) console.log(new Date().toISOString(), 'QA-emlékeztető:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'QA-emlékeztető hiba:', (e as Error).message); }
  try {
    const m = await remeasurePending(5);
    if (m) console.log(new Date().toISOString(), 'creator-mérés (YouTube):', m);
  } catch (e) { console.error(new Date().toISOString(), 'creator-mérés hiba:', (e as Error).message); }
  try {
    const n = await regenerateFallbackDrafts(5);
    if (n) console.log(new Date().toISOString(), 'tartalék-tervezet AI-ra cserélve:', n);
  } catch (e) { console.error(new Date().toISOString(), 'tartalék-tervezet hiba:', (e as Error).message); }
  try {
    const f = await createFollowUps();
    if (f.created) console.log(new Date().toISOString(), 'utánkövetés-tervezet:', f.created);
  } catch (e) { console.error(new Date().toISOString(), 'utánkövetés hiba:', (e as Error).message); }
}
async function reminders() {
  try {
    const s = await storeCheckPending(5);
    if (s) console.log(new Date().toISOString(), 'store-ellenőrzés:', s);
    const n = await summarizePending(5);
    if (n) console.log(new Date().toISOString(), 'összefoglaló:', n);
    const dk = await decksPending(2);
    if (dk) console.log(new Date().toISOString(), 'pitch deck feldolgozva:', dk);
    const gl = await linkThreadsPending(10);
    if (gl) console.log(new Date().toISOString(), 'játékadatbázis: szál hozzárendelve:', gl);
    const gr = await rebuildPending(5);
    if (gr) console.log(new Date().toISOString(), 'játékadatbázis: adatlap frissítve:', gr);
    const ev = await evaluatePending(3);
    if (ev) console.log(new Date().toISOString(), 'üzleti értékelés:', ev);
    if (await refreshSummary()) console.log(new Date().toISOString(), 'vezetői összefoglaló frissítve');
  } catch (e) { console.error(new Date().toISOString(), 'összefoglaló/store hiba:', (e as Error).message); }
  try {
    const t = await trackPending(10);
    const n = t.filter((x) => x.fields?.length || x.created).length;
    if (n) console.log(new Date().toISOString(), 'projektkövetés:', JSON.stringify(t.filter((x) => x.projectId)));
  } catch (e) { console.error(new Date().toISOString(), 'projektkövetés hiba:', (e as Error).message); }
  try {
    const r = await fireDueReminders();
    if (r.fired) console.log(new Date().toISOString(), 'emlékeztetők:', JSON.stringify(r));
  } catch (e) { console.error(new Date().toISOString(), 'emlékeztető hiba:', (e as Error).message); }
  try {
    const d = await dailySummary();
    if (d.sent) console.log(new Date().toISOString(), 'napi összefoglaló:', d.body);
  } catch (e) { console.error(new Date().toISOString(), 'összefoglaló hiba:', (e as Error).message); }
  try {
    if (await digestAuto()) console.log(new Date().toISOString(), 'csapat-összefoglaló tervezet kész (jóváhagyásra vár, nem ment ki)');
  } catch (e) { console.error(new Date().toISOString(), 'csapat-összefoglaló hiba:', (e as Error).message); }
}
async function oneTime() {
  try {
    const r = await retriageV2();
    if (r) console.log(new Date().toISOString(), 'egyszeri újrasorolás kész:', JSON.stringify(r));
    const r3 = await retriageV3();
    if (r3) console.log(new Date().toISOString(), 'egyszeri javítás (v3) kész:', JSON.stringify(r3));
    const r4 = await retriageV4();
    if (r4) console.log(new Date().toISOString(), 'egyszeri újrasorolás (v4: téma, összefoglaló, linkek) kész:', JSON.stringify(r4));
    const r5 = await retriageV5();
    if (r5) console.log(new Date().toISOString(), 'egyszeri újrasorolás (v5: nem igényel választ) kész:', JSON.stringify(r5));
    const b = await trackingBackfillV1();
    if (b) console.log(new Date().toISOString(), 'egyszeri projektkövetés a meglévő projektekre:', JSON.stringify(b));
  } catch (e) { console.error(new Date().toISOString(), 'újrasorolás hiba:', (e as Error).message); }
}
let outreachBusy = false;
/** Creator-megkeresések: a TE indításodra sorba állított e-mailek egyesével, napi limittel és 2–4 perc szünettel; válaszfelismerés. */
async function outreach() {
  if (outreachBusy) return;
  outreachBusy = true;
  try {
    const r = await outreachSendTick();
    if (r === 'kuldve' || r === 'hiba') console.log(new Date().toISOString(), 'creator-megkeresés:', r);
    const n = await detectOutreachReplies();
    if (n) console.log(new Date().toISOString(), 'creator-megkeresés: válasz érkezett:', n);
  } catch (e) { console.error(new Date().toISOString(), 'creator-megkeresés hiba:', (e as Error).message); }
  finally { outreachBusy = false; }
}

let infBusy = false;
/** Influencer-kereső: a sorban álló keresés (webes kutatás csatornánként, néhány perc). */
async function influencers() {
  if (infBusy) return;
  infBusy = true;
  try {
    await failStaleSearches();
    const id = await runNextInfluencerSearch();
    if (id) console.log(new Date().toISOString(), 'influencer-keresés kész:', id);
    const n = await refreshPending(15);
    if (n) console.log(new Date().toISOString(), 'influencer-adatbázis frissítve:', n);
    // mély felderítés (hivatalos API): lépésenként, legfeljebb 3 lépés / kör; YouTube-kereszthivatkozás adagokban
    for (let i = 0; i < 3 && await runDiscoveryStep(); i++) { /* a lépés maga ment */ }
    const x = await runCrossrefStep();
    if (x) console.log(new Date().toISOString(), 'YouTube-kereszthivatkozás ellenőrizve:', x);
  } catch (e) { console.error(new Date().toISOString(), 'influencer-keresés hiba:', (e as Error).message); }
  finally { infBusy = false; }
}

let importBusy = false;
/** Teljes előzmény-import: egyszer magától elindul, percenként egy adag; a „tiszta lap” a határidő után egyszer lefut. */
async function historyImport() {
  if (importBusy) return;
  importBusy = true;
  try {
    if (!(await importState())) { await startImport(null); console.log(new Date().toISOString(), 'előzmény-import elindult'); }
    const r = await importStep(25);
    if (r && (r.listed || r.processed || r.failed)) console.log(new Date().toISOString(), 'előzmény-import:', JSON.stringify(r));
    const c = await cleanSlateV1();
    if (c) console.log(new Date().toISOString(), 'tiszta lap:', JSON.stringify(c));
  } catch (e) { console.error(new Date().toISOString(), 'előzmény-import hiba:', (e as Error).message); }
  finally { importBusy = false; }
}
let marketBusy = false;
/** Piacelemzés: a felületen indított elemzéseket egyenként futtatja (egy elemzés 1–3 perc). */
async function market() {
  if (marketBusy) return;
  marketBusy = true;
  try {
    await failStale();
    for (let id = await runNextMarketJob(); id; id = await runNextMarketJob()) console.log(new Date().toISOString(), 'piacelemzés lefutott:', id);
  } catch (e) { console.error(new Date().toISOString(), 'piacelemzés hiba:', (e as Error).message); }
  finally { marketBusy = false; }
}
let slackBusy = false;
/** Slack QA (8.2): kimenő sor (próbaüzemben csak „mit küldött volna”, STOP alatt semmi) és a bejövő események feldolgozása. */
async function slack() {
  if (slackBusy) return;
  slackBusy = true;
  try {
    const o = await processOutbox(10);
    if (o.sent || o.dryRun || o.failed) console.log(new Date().toISOString(), 'Slack kimenő:', JSON.stringify(o));
    const n = await processInbox(20);
    if (n) console.log(new Date().toISOString(), 'Slack bejövő feldolgozva:', n);
  } catch (e) { console.error(new Date().toISOString(), 'Slack hiba:', (e as Error).message); }
  finally { slackBusy = false; }
}
let steamBusy = false;
/** Saját Steam-eladások és kívánságlista (15.1): naponta + Admin „Letöltés most” kérésre; csak az új/változott napokat tölti le. Levelet nem küld, nem publikál. */
async function steam() {
  if (steamBusy) return;
  steamBusy = true;
  try { await steamParts(); } finally { steamBusy = false; }
}
async function steamParts() {
  try {
    if (await steamSyncDue()) {
      const r = await syncSteamSales();
      console.log(new Date().toISOString(), 'Steam-eladások:', JSON.stringify(r));
    }
    if (await wishlistDue()) {
      const w = await syncSteamWishlist();
      console.log(new Date().toISOString(), 'Steam-kívánságlista:', JSON.stringify(w));
    }
  } catch (e) { console.error(new Date().toISOString(), 'Steam-eladások hiba:', (e as Error).message.slice(0, 200)); }
  try {
    // kiment tartalmak (14.1): saját YouTube-csatorna új feltöltései + napi nézettség (hivatalos API, kulccsal)
    if (await discoverDue()) console.log(new Date().toISOString(), 'YouTube-feltöltések:', JSON.stringify(await discoverYoutubeUploads()));
    if (await youtubeStatsDue()) console.log(new Date().toISOString(), 'YouTube-nézettség:', JSON.stringify(await syncYoutubeStats()));
    // Discord / X / Facebook / Instagram: csak ha a kulcs be van állítva; naponta egyszer posztonként
    const pl = await syncAllPlatforms();
    if (Object.keys(pl).length) console.log(new Date().toISOString(), 'posztszámok:', JSON.stringify(pl));
  } catch (e) { console.error(new Date().toISOString(), 'tartalom-mérés hiba:', (e as Error).message.slice(0, 200)); }
  try {
    // havi elemzés: minden hónap 2-án (ha hétvége, az utána következő hétfőn) az előző hónapra (a szöveget a chat írja a reggeli futásban)
    const m = await monthlyDue();
    if (m) console.log(new Date().toISOString(), 'havi elemzés kérve:', m, JSON.stringify(await requestReport(m, 'havi', null)));
  } catch (e) { console.error(new Date().toISOString(), 'havi elemzés hiba:', (e as Error).message.slice(0, 200)); }
}
console.log(`Arctavia Desk worker – ${minutes} percenként szinkronizál, percenként kézbesíti az emlékeztetőket.`);
oneTime().then(syncTick).then(tick);
reminders();
setInterval(syncTick, minutes * 60_000);
setInterval(tick, 5 * 60_000);
setInterval(reminders, 60_000);
setInterval(outreach, 30_000);
setInterval(influencers, 20_000);
setInterval(market, 20_000);
setInterval(historyImport, 60_000);
setInterval(slack, 15_000);
setInterval(steam, 60_000);
setTimeout(historyImport, 15_000);
