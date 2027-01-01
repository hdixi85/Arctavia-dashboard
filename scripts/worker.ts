import './env';
import { fillMissingTrailers } from '../src/lib/featured';
import { fillGameTrailers } from '../src/lib/game-cards';
import { regenerateFallbackDrafts, syncInbox, workerHeartbeat } from '../src/lib/inbox';
import { fireDueReminders } from '../src/lib/reminders';
import { createFollowUps } from '../src/lib/followup';
import { dailySummary } from '../src/lib/summary';
import { closeTriedTasks } from '../src/lib/task-test';
import { reopenMissedOnce } from '../src/lib/missed-inbound';
import { promoteSuggestions } from '../src/lib/divisions';
import { eveningReportTick } from '../src/lib/evening-report';
import { uxTick } from '../src/lib/ux';
import { weeklyReportTick } from '../src/lib/weekly-report';
import { marketingTick, pilotTick, studioTick } from '../src/lib/marketing-plan';
import { rivalTick, videoTick } from '../src/lib/marketing-video';
import { publishTick } from '../src/lib/video-publish';
import { whyTick } from '../src/lib/video-results';
import { mediaTick } from '../src/lib/video-store';
import { creatorMonthlyTick } from '../src/lib/creator-monthly';
import { autoCloseQuiet, cleanSlateV1, retriageV2, retriageV3, retriageV4, retriageV5 } from '../src/lib/maintenance';
import { importState, importStep, startImport } from '../src/lib/history-import';
import { fillMissingTopics } from '../src/lib/topics';
import { failStale, runNextMarketJob } from '../src/lib/market';
import { trackPending, trackingBackfillV1 } from '../src/lib/tracking';
import { summarizePending } from '../src/lib/thread-summary';
import { fillMissingQuest, refillVideoLinks, storeCheckPending } from '../src/lib/storecheck';
import { checkVimeoLinks } from '../src/lib/vimeo';
import { scanSpam } from '../src/lib/spam';
import { evaluatePending } from '../src/lib/evaluation';
import { decksPending } from '../src/lib/decks';
import { digestAuto } from '../src/lib/digest';
import { linkThreadsPending, rebuildPending } from '../src/lib/games';
import { checkMetaPages, scoutSteamLists } from '../src/lib/games/scout';
import { checkPublishers, scoutAll } from '../src/lib/games/release-watch';
import { scanYoutubeProjects } from '../src/lib/project-leads';
import { refreshDueCompetitors } from '../src/lib/games/competitors';
import { recountDue, releaseSnapshotsDue } from '../src/lib/release-tracking';
import { rescoreDue } from '../src/lib/publisher-score';
import { checkStudioSizes } from '../src/lib/studio-size';
import { checkPublisherProfiles } from '../src/lib/publisher-info';
import { rescoreScoutDue, upgradeOldScoutScores } from '../src/lib/scout-vr';
import { executeDueProposals, refreshProposals } from '../src/lib/ps-proposal';
import { refreshOwnStoreData } from '../src/lib/ps-data';
import { requestWeeklyDue } from '../src/lib/games/review-analysis';
import { gameWatchTick } from '../src/lib/game-watch';
import { runQaReminders } from '../src/lib/qa';
import { autoAssignTick, scanQaSuggestions } from '../src/lib/qa-auto';
import { executeDueKeys, proposeKeys } from '../src/lib/qa-key-auto';
import { importKeysFromMail } from '../src/lib/qa-key-import';
import { closeQaFeedback, prepareQaFeedback } from '../src/lib/qa-feedback';
import { purgeOldSocial, socialSyncDue, syncYoutubeComments } from '../src/lib/social';
import { processOutbox } from '../src/lib/slack/outbox';
import { processInbox } from '../src/lib/slack/inbound';
import { remeasurePending } from '../src/lib/creators';
import { steamSyncDue, syncSteamSales, syncSteamWishlist, wishlistDue } from '../src/lib/steam-financial';
import { discoverDue, discoverYoutubeUploads, syncYoutubeStats, youtubeStatsDue } from '../src/lib/content';
import { syncAllPlatforms } from '../src/lib/content/platforms';
import { monthlyDue, requestReport } from '../src/lib/monthly-report';
import { q1 } from '../src/lib/db';
import { cleanupFreePartnerDomains, clearDetachedTopics, detachNonGameThreads, hideEmptiedGames, rescanCleanedProjects } from '../src/lib/project-links';
import { answeredReadTick, autoReadTick } from '../src/lib/auto-read';
import { autoSendTick } from '../src/lib/autonomy';
import { voiceSendTick } from '../src/lib/voice/actions';
import { leadChoiceTick } from '../src/lib/lead-choice';
import { recoverStuckJobs } from '../src/lib/send';
import { watchWeb } from '../src/lib/web-watch';
import { checkJobAlerts, jobError, resetRunningJobs, runJob } from '../src/lib/worker-jobs';
import { detectOutreachReplies, outreachSendTick, recoverStuckOutreach } from '../src/lib/outreach';
import { outreachAutoTick } from '../src/lib/outreach-auto';
import { detectDevOutreachEvents, devOutreachAutoTick, devOutreachSendTick, recoverStuckDevOutreach } from '../src/lib/dev-outreach';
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
    // olvasás: STOP workers alatt is fut (V1.8 20.: az olvasási modulok külön tovább működhetnek)
    await runJob('Gmail-levelek beolvasása', async () => {
      const r = await syncInbox();
      if (r.threads || r.newMessages || r.limited) console.log(new Date().toISOString(), 'szinkron:', JSON.stringify(r));
    }, { always: true });
    await runJob('Automatikus olvasottság', async () => {
      const n = await autoReadTick();   // a feldolgozott levelezés olvasott lesz (itt és a Gmailben) – levelet nem küld; alapból KI
      if (n) console.log(new Date().toISOString(), 'automatikusan olvasottra jelölve:', n);
    });
    await runJob('Megválaszolt levelezés olvasott', async () => {
      const n = await answeredReadTick();   // ha a legutolsó levél a miénk (Gmailből / csapattagtól is), a levelezés olvasott – Dani, 2026-12-14
      if (n) console.log(new Date().toISOString(), 'megválaszolt levelezés olvasottra jelölve:', n);
    });
  } finally { syncBusy = false; }
}
/** Ritkább feladatok (5 percenként): spam, témanév, lezárás, felderítés, utánkövetés. */
async function tick() {
  // Ingyenes levelező (gmail stb.) partner domainként rossz projekthez kötötte a leveleket: takarítás + gyanús szálak listája.
  // 5 percenként, mert a migrációt a web előtelepítése futtatja, és a worker hamarabb indulhat (2026-12-13: így bukott el induláskor).
  // Ha nincs mit takarítani, nem csinál semmit.
  try {
    const pd = await cleanupFreePartnerDomains();
    if (pd) console.log(new Date().toISOString(), 'javítás: ingyenes levelezőcím törölve a partner domainek közül:', JSON.stringify(pd));
    const rs = await rescanCleanedProjects();
    if (rs) console.log(new Date().toISOString(), 'javítás: újabb gyanús szál a takarított projekteknél:', rs);
    const tp = await clearDetachedTopics();
    if (tp) console.log(new Date().toISOString(), 'javítás: leválasztott szálak örökölt témája törölve:', tp);
    const ng = await detachNonGameThreads();
    if (ng) console.log(new Date().toISOString(), 'javítás: nem játékról szóló ajánlat leválasztva a játék-adatlapról:', ng);
    const hg = await hideEmptiedGames();
    if (hg) console.log(new Date().toISOString(), 'javítás: kiürült (rossz) játék-adatlap elrejtve:', hg);
  } catch (e) { jobError('partner domain javítás hiba', e); }
  try {
    const sp = await scanSpam();
    if (sp?.flagged) console.log(new Date().toISOString(), 'spam-ellenőrzés: lehet fontos', sp.flagged);
  } catch (e) { jobError('spam-ellenőrzés hiba', e); }
  try {
    const n = await fillMissingTopics();
    if (n) console.log(new Date().toISOString(), 'témanév pótolva:', n);
  } catch (e) { jobError('témanév hiba', e); }
  try {
    const n = await autoCloseQuiet();
    if (n) console.log(new Date().toISOString(), 'automatikusan lezárt csendes szál:', n);
  } catch (e) { jobError('lezárás hiba', e); }
  try {
    // Steam-felderítés naponta egyszer (a Steam terhelését kímélve)
    const last = await q1<{ due: boolean }>(`SELECT (last_run_at IS NULL OR last_run_at < now() - interval '20 hours') AND active AS due FROM scout_sources WHERE key = 'steam_lists'`);
    if (last?.due) console.log(new Date().toISOString(), 'Steam-felderítés:', JSON.stringify(await scoutSteamLists(15)));
  } catch (e) { jobError('felderítés hiba', e); }
  try {
    // Új vizsgált Quest-játékok (Dani 2026-12-17): naponta egyszer – Meta Quest „Coming soon” + SideQuest (a SideQuest adatszolgáltatásából, csak ha az admin bekapcsolta),
    // utána a Steam hamarosan megjelenő VR-játékai (csak ha Questen is megvannak)
    // + megjelent / Early Access VR-játékok (Dani 2026-12-20): Steam (Quest-változat nem kell) és Meta Quest (a SideQuest adatszolgáltatásából)
    const vr = await q1<{ due: boolean }>(`SELECT bool_or(active AND (last_run_at IS NULL OR last_run_at < now() - interval '20 hours')) AS due FROM scout_sources
      WHERE key IN ('steam_vr', 'sq_meta', 'sq_native', 'steam_released', 'quest_released', 'quest_new')`);
    if (vr?.due) console.log(new Date().toISOString(), 'VR-felderítés:', JSON.stringify(await scoutAll()));
  } catch (e) { jobError('VR-felderítés hiba', e); }
  try {
    // kiadó-ellenőrzés a figyelt (megjelent / Early Access) játékoknál: 5 percenként legfeljebb 5 játék, 30 naponta újra (a Steam nyilvános keresője)
    const r = await checkPublishers(5);
    if (r.checked || r.blocked) console.log(new Date().toISOString(), 'Kiadó-ellenőrzés:', JSON.stringify(r));
  } catch (e) { jobError('kiadó-ellenőrzés hiba', e); }
  try {
    // a talált játékok stúdiójának becsült mérete (Dani 2026-12-28): 5 percenként legfeljebb 2 stúdió, 30 naponta újra (vrdb.app + a Steam nyilvános keresője)
    const r = await checkStudioSizes(2);
    if (r.checked || r.failed || r.blocked) console.log(new Date().toISOString(), 'stúdióméret:', JSON.stringify(r));
  } catch (e) { jobError('stúdióméret hiba', e); }
  try {
    // a játékok kiadója (Dani 2027-01-01): 5 percenként legfeljebb 2 cég, 30 naponta újra (ugyanazok a források)
    const r = await checkPublisherProfiles(2);
    if (r.checked || r.failed || r.blocked) console.log(new Date().toISOString(), 'kiadói profil:', JSON.stringify(r));
  } catch (e) { jobError('kiadói profil hiba', e); }
  try {
    // Projektkereső (Dani 2026-12-17): YouTube-videók naponta egyszer (hivatalos API, csak ha az admin bekapcsolta; a napi keresési keretből legfeljebb 20)
    const r = await scanYoutubeProjects();
    if (r.ran) console.log(new Date().toISOString(), 'Projektkereső (YouTube):', r.note);
  } catch (e) { jobError('projektkereső hiba', e); }
  try {
    // A felderített Quest-játékok Meta-oldala (Dani 2026-12-17): csak ha az admin bekapcsolta; játékonként naponta egyszer, 5 percenként legfeljebb 20 oldal (3 mp szünettel)
    const r = await checkMetaPages(20);
    if (r.checked || r.blocked) console.log(new Date().toISOString(), 'Meta-oldalak:', r.note);
  } catch (e) { jobError('Meta-oldal ellenőrzés hiba', e); }
  try {
    // Versenytársak (7.1): naponta egy nyilvános bolti pillanatkép (5 percenként legfeljebb 8 játék, a forrásokat kímélve)
    const n = await refreshDueCompetitors(8);
    if (n) console.log(new Date().toISOString(), 'versenytárs-pillanatkép:', n);
  } catch (e) { jobError('versenytárs-pillanatkép hiba', e); }
  try {
    // Megjelenés utáni mérés (V1.8 7. és 15.): bolti pillanatkép a +7 / +30 / +90 / +365. nap körül (naponta egyszer, legfeljebb 6 játék / kör),
    // és a régebben megjelent saját Steam-játékoknál visszaszámolás a Steam értékelés-listájából (legfeljebb 1 játék / kör)
    const s = await releaseSnapshotsDue(6);
    const r = await recountDue(1);
    if (s || r) console.log(new Date().toISOString(), 'megjelenés utáni mérés:', JSON.stringify({ snapshots: s, recounted: r }));
  } catch (e) { jobError('megjelenés utáni mérés hiba', e); }
  try {
    // Publisher Score 2 (V1.8 9.): a saját játékok értékelésszáma hetente (a kalibrációhoz), és újraszámolás, ha változott a QA / pénzügy / beállítás / saját adat
    const own = await refreshOwnStoreData(3);
    const n = await rescoreDue(10) + await rescoreScoutDue(10);
    if (own || n) console.log(new Date().toISOString(), 'Publisher Score:', JSON.stringify({ ownStore: own, rescored: n }));
  } catch (e) { jobError('Publisher Score újraszámolás hiba', e); }
  try {
    // talált játékok régi pontjainak frissítése Claude nélkül (Dani 2026-12-28): körönként 3, a Steam terhelését kímélve
    const up = await upgradeOldScoutScores(3);
    if (up.upgraded || up.toClaude) console.log(new Date().toISOString(), 'talált játékok régi pontjai:', JSON.stringify(up));
  } catch (e) { jobError('régi pontok frissítése hiba', e); }
  try {
    // Végső kapu – 3. rész (Dani 2026-12-21): döntési javaslat (USD, 30 000 USD ±10%), értesítés; 24 óra után magától csak „Nem kell” / „További adat”,
    // és csak ha nincs „te döntesz” ok (Kell, prémium, határon, ismeretlen profit, szerződés / NDA / pénz). Levelet nem küld.
    const p = await refreshProposals(30);
    const x = await executeDueProposals(10);
    if (p.created || p.closed || p.profiled || x.done || x.dropped) console.log(new Date().toISOString(), 'döntési javaslat:', JSON.stringify({ ...p, ...x }));
  } catch (e) { jobError('döntési javaslat hiba', e); }
  try {
    // Kiemelt játékok a Ma oldalon: a régebben mentett bolti adatokból hiányzó trailer pótlása (legfeljebb 4 / 5 perc)
    const n = await fillMissingTrailers(4);
    if (n) console.log(new Date().toISOString(), 'kiemelt játék trailere pótolva:', n);
  } catch (e) { jobError('trailer-pótlás hiba', e); }
  try {
    // Levélben kapott Meta Quest- és Vimeo-linkek (Dani 2026-12-25): a hiányzó bolti adat / trailer az azonosítóból, a Vimeo-videó borítóképe és beágyazhatósága
    const l = await refillVideoLinks();
    const m = await fillMissingQuest(3), v = await checkVimeoLinks(4);
    if (l || m || v) console.log(new Date().toISOString(), 'levél-linkek pótolva:', JSON.stringify({ link: l, quest: m, vimeo: v }));
  } catch (e) { jobError('levél-link pótlás hiba', e); }
  try {
    // Játékok fül: a levelezés nélküli (pl. Steam-listáról felderített) játékok bolti trailere (legfeljebb 3 / kör, hetente újranézve)
    const n = await fillGameTrailers(3);
    if (n) console.log(new Date().toISOString(), 'játék-trailer:', n);
  } catch (e) { jobError('játék-trailer hiba', e); }
  try {
    // Játékfigyelő (Dani 2026-12-28): figyelt saját játékok felvétele, heti bolti adat, YouTube-említések (csak kulccsal); a webes keresést a chat végzi
    const w = await gameWatchTick();
    if (w.added || w.stores || w.videos) console.log(new Date().toISOString(), 'játékfigyelő:', JSON.stringify(w));
  } catch (e) { jobError('játékfigyelő hiba', e); }
  try {
    // Versenytársak szöveges elemzése (7.1): hetente egy minta-gyűjtés játékonként; az elemzést a chat végzi (az app nem hív AI-t)
    const n = await requestWeeklyDue(2);
    if (n) console.log(new Date().toISOString(), 'versenytárs-értékelésminta:', n);
  } catch (e) { jobError('versenytárs-értékelésminta hiba', e); }
  try {
    // QA: a fejlesztő levelében érkezett tesztkulcs a kulcstárba (migráció 109; Dani 2026-12-22: „1. Ok”) – a javaslat előtt, hogy az már tudjon róla
    const k = await importKeysFromMail();
    if (k.added || k.skipped || k.undone) console.log(new Date().toISOString(), 'kulcs levélből:', JSON.stringify(k));
  } catch (e) { jobError('kulcs levélből hiba', e); }
  try {
    // Játékteszt – QA 2. rész: „Tesztelésre javasolt” (build-link / kulcs / build-melléklet érkezett levélben), utána – ha az admin bekapcsolta – automatikus kiosztás
    const n = await scanQaSuggestions();
    const a = await autoAssignTick();
    if (n || a.assigned || a.escalated) console.log(new Date().toISOString(), 'QA-javaslat / automatikus kiosztás:', JSON.stringify({ suggested: n, ...a }));
  } catch (e) { jobError('QA-javaslat hiba', e); }
  try {
    // QA: automatikus tesztkulcs-kiadás 12 órás javaslattal (migráció 106; Dani: „ezeknel 12ora legyen”) – javaslat + értesítés, lejáratkor friss ellenőrzés után kiadás
    const p = await proposeKeys();
    const x = await executeDueKeys();
    if (p.proposed || x.released || x.stale || x.capped) console.log(new Date().toISOString(), 'kulcskiadás:', JSON.stringify({ ...p, ...x }));
  } catch (e) { jobError('kulcskiadás hiba', e); }
  try {
    // QA 2. rész: lezárult tesztkör → visszajelzés a fejlesztőnek (a chat írja; magától csak a bekapcsolt témában, tiltó ok nélkül), a kiment visszajelzés lezárása
    const c = await closeQaFeedback();
    const f = await prepareQaFeedback();
    if (c || f.prepared) console.log(new Date().toISOString(), 'QA-visszajelzés:', JSON.stringify({ closed: c, ...f }));
  } catch (e) { jobError('QA-visszajelzés hiba', e); }
  try {
    // Játékteszt (8.): határidő-emlékeztető a tesztelőnek, lejártnál eszkaláció a kiosztónak és az adminnak (8–20 óra között)
    const r = await runQaReminders();
    if (r.reminded || r.overdue) console.log(new Date().toISOString(), 'QA-emlékeztető:', JSON.stringify(r));
  } catch (e) { jobError('QA-emlékeztető hiba', e); }
  try {
    const m = await remeasurePending(5);
    if (m) console.log(new Date().toISOString(), 'creator-mérés (YouTube):', m);
  } catch (e) { jobError('creator-mérés hiba', e); }
  try {
    const n = await regenerateFallbackDrafts(5);
    if (n) console.log(new Date().toISOString(), 'tartalék-tervezet AI-ra cserélve:', n);
  } catch (e) { jobError('tartalék-tervezet hiba', e); }
  try {
    const s = await recoverStuckJobs();
    if (s.moved || s.reconciled || s.notStarted || s.resumed) console.log(new Date().toISOString(), 'beragadt küldés rendezve:', JSON.stringify(s));
  } catch (e) { jobError('beragadt küldés hiba', e); }
  try {
    const f = await createFollowUps();
    if (f.created) console.log(new Date().toISOString(), 'utánkövetés-tervezet:', f.created);
  } catch (e) { jobError('utánkövetés hiba', e); }
}
async function reminders() {
  // mindegyik rész külön fut: ha az egyik hibázik, a többi attól még megy (2026-12-28)
  const part = async (label: string, done: string, fn: () => Promise<unknown>) => {
    try { const n = await fn(); if (n) console.log(new Date().toISOString(), done, n); } catch (e) { jobError(label, e); }
  };
  await part('store-ellenőrzés hiba', 'store-ellenőrzés:', () => storeCheckPending(5));
  await part('levél-összefoglaló hiba', 'összefoglaló:', () => summarizePending(5));
  await part('pitch deck hiba', 'pitch deck feldolgozva:', () => decksPending(2));
  await part('játékadatbázis-hozzárendelés hiba', 'játékadatbázis: szál hozzárendelve:', () => linkThreadsPending(10));
  await part('játékadatlap-frissítés hiba', 'játékadatbázis: adatlap frissítve:', () => rebuildPending(5));
  await part('üzleti értékelés hiba', 'üzleti értékelés:', () => evaluatePending(3));
  // a vezetői összefoglalót 2026-12-16 óta az oldal számolja az adatbázisból (src/lib/exec-summary.ts) – AI-hívás nem kell hozzá
  try {
    const t = await trackPending(10);
    const n = t.filter((x) => x.fields?.length || x.created).length;
    if (n) console.log(new Date().toISOString(), 'projektkövetés:', JSON.stringify(t.filter((x) => x.projectId)));
  } catch (e) { jobError('projektkövetés hiba', e); }
  try {
    const r = await fireDueReminders();
    if (r.fired) console.log(new Date().toISOString(), 'emlékeztetők:', JSON.stringify(r));
  } catch (e) { jobError('emlékeztető hiba', e); }
  try {
    const d = await dailySummary();
    if (d.sent) console.log(new Date().toISOString(), 'napi összefoglaló:', d.body);
  } catch (e) { jobError('összefoglaló hiba', e); }
  try {
    // egyszer: az elmúlt 21 napban elsiklott (a levelünkkel egy időben írt) partnerlevelek vissza a válaszra várók közé (2026-12-28)
    const mi = await reopenMissedOnce();
    if (mi) console.log(new Date().toISOString(), 'elsiklott levél újranyitva:', mi);
  } catch (e) { jobError('elsiklott levelek hiba', e); }
  try {
    // Dani 2026-12-22: a megválaszolatlan levelekből jövő javaslat magától feladat lesz, és kiosztásra vár
    const pr = await promoteSuggestions();
    if (pr) console.log(new Date().toISOString(), 'kiosztásra váró új feladat:', pr);
    // a már kiadott teszt elvégzi a „Próbáld ki a játékot” feladatot (Dani 2026-12-28)
    const ct = await closeTriedTasks();
    if (ct) console.log(new Date().toISOString(), 'kiadott teszttel lezárt feladat:', ct);
  } catch (e) { jobError('feladat-javaslat hiba', e); }
  try {
    // használhatóság (Dani 2026-12-29): 90 napos törlés, hétfőn a múlt hét legrosszabb elakadásai
    const x = await uxTick();
    if (x.deleted || x.found !== null) console.log(new Date().toISOString(), 'használhatóság:', JSON.stringify(x));
  } catch (e) { jobError('használhatósági lista hiba', e); }
  try {
    const e = await eveningReportTick();
    if (e.sent) console.log(new Date().toISOString(), 'esti jelentés:', e.headline);
  } catch (e) { jobError('esti jelentés hiba', e); }
  try {
    // heti belső játékriport (V1.8 16. + 7.1; Dani 2026-12-18): hétfő 8:30 után egyszer az előző hétről (kimaradt hétfőt a hét későbbi napján pótolja)
    const w = await weeklyReportTick();
    if (w.sent) console.log(new Date().toISOString(), 'heti játékriport:', w.headline);
  } catch (e) { jobError('heti játékriport hiba', e); }
  try {
    const cm = await creatorMonthlyTick();
    if (cm.sent) console.log(new Date().toISOString(), 'havi creator-összefoglaló:', cm.headline);
  } catch (e) { jobError('havi creator-összefoglaló hiba', e); }
  try {
    // marketing (V1.8 12.; Dani 2026-12-22): heti csomag kérése, „Ki kell tenni” értesítés
    if (await pilotTick()) console.log(new Date().toISOString(), 'marketing: a pilot-játék profilja létrejött');
    const st = await studioTick();
    if (st) console.log(new Date().toISOString(), `marketing: ${st} saját játék a listában (egyik sem indult el)`);
    const mk = await marketingTick();
    if (mk.requested || mk.due || mk.missed || mk.reminded) console.log(new Date().toISOString(), 'marketing:', JSON.stringify(mk));
    const mv = await videoTick();
    if (mv.ideas || mv.purged) console.log(new Date().toISOString(), 'videók:', JSON.stringify(mv));
    // videótár (Dani 2026-12-29): versenytársak bolti videói átnézésre, félbemaradt feltöltések, törlés 90 nappal a kitétel után, „miért ment ennyire?”
    const rv = await rivalTick(), md = await mediaTick(), why = await whyTick();
    if (rv || md.finished || md.failed || md.deleted || why) console.log(new Date().toISOString(), 'videótár:', JSON.stringify({ rivals: rv, ...md, why }));
  } catch (e) { jobError('marketing hiba', e); }
  try {
    if (await digestAuto()) console.log(new Date().toISOString(), 'csapat-összefoglaló tervezet kész (jóváhagyásra vár, nem ment ki)');
  } catch (e) { jobError('csapat-összefoglaló hiba', e); }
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
  } catch (e) { jobError('újrasorolás hiba', e); }
}
let outreachBusy = false;
/** Creator- és fejlesztő-megkeresések: a TE indításodra sorba állított e-mailek egyesével, közös napi limittel és 2–4 perc szünettel; válasz- és visszapattanás-felismerés. */
async function outreach() {
  if (outreachBusy) return;
  outreachBusy = true;
  try {
    const st = await recoverStuckOutreach();   // QA 2026-12-19: megszakadt küldés → visszaellenőrzés (újra nem küld)
    if (st.moved || st.reconciled) console.log(new Date().toISOString(), 'creator-megkeresés: megszakadt küldés', st);
    const ca = await outreachAutoTick();       // 12 óra után magától (Dani 2026-12-30)
    if (ca.queued || ca.skipped) console.log(new Date().toISOString(), 'creator-megkeresés magától:', JSON.stringify(ca));
    const r = await outreachSendTick();
    if (r === 'kuldve' || r === 'hiba') console.log(new Date().toISOString(), 'creator-megkeresés:', r);
    const n = await detectOutreachReplies();
    if (n) console.log(new Date().toISOString(), 'creator-megkeresés: válasz érkezett:', n);
    // proaktív fejlesztő-megkeresés (2026-12-20): ugyanebben a sorban, a creator-küldés UTÁN – a közös napi limit és a két küldés közti szünet így nem csúszik el
    const ds = await recoverStuckDevOutreach();
    if (ds.moved || ds.reconciled) console.log(new Date().toISOString(), 'fejlesztő-megkeresés: megszakadt küldés', ds);
    // 12 órás automatikus küldés (migráció 107): a lejárt, érintetlen piszkozat sorba áll – a küldés ugyanaz, mint az „Elküldöm” után
    const da = await devOutreachAutoTick();
    if (da.queued || da.skipped || da.capped) console.log(new Date().toISOString(), 'fejlesztő-megkeresés magától:', JSON.stringify(da));
    const dr = await devOutreachSendTick();
    if (dr === 'kuldve' || dr === 'hiba') console.log(new Date().toISOString(), 'fejlesztő-megkeresés:', dr);
    const ev = await detectDevOutreachEvents();
    if (ev.linked || ev.replied || ev.bounced) console.log(new Date().toISOString(), 'megkeresés: szál / válasz / visszapattanás', JSON.stringify(ev));
  } catch (e) { jobError('creator-megkeresés hiba', e); }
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
  } catch (e) { jobError('influencer-keresés hiba', e); }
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
  } catch (e) { jobError('előzmény-import hiba', e); }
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
  } catch (e) { jobError('piacelemzés hiba', e); }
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
  } catch (e) { jobError('Slack hiba', e); }
  finally { slackBusy = false; }
}
let steamBusy = false;
let lastSocialPurge = 0;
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
  } catch (e) { jobError('Steam-eladások hiba', e); }
  try {
    // kiment tartalmak (14.1): saját YouTube-csatorna új feltöltései + napi nézettség (hivatalos API, kulccsal)
    if (await discoverDue()) console.log(new Date().toISOString(), 'YouTube-feltöltések:', JSON.stringify(await discoverYoutubeUploads()));
    if (await youtubeStatsDue()) console.log(new Date().toISOString(), 'YouTube-nézettség:', JSON.stringify(await syncYoutubeStats()));
    // Discord / X / Facebook / Instagram: csak ha a kulcs be van állítva; naponta egyszer posztonként
    const pl = await syncAllPlatforms();
    if (Object.keys(pl).length) console.log(new Date().toISOString(), 'posztszámok:', JSON.stringify(pl));
  } catch (e) { jobError('tartalom-mérés hiba', e); }
  try {
    // Social Inbox (14.3): a saját YouTube-csatorna kommentjei óránként (hivatalos API, kulccsal, csak olvasás) + a YouTube-szabályzat szerinti 30 napos törlés
    if (await socialSyncDue()) console.log(new Date().toISOString(), 'Social Inbox – YouTube-kommentek:', JSON.stringify(await syncYoutubeComments()));
    if (Date.now() - lastSocialPurge > 3_600_000) {
      lastSocialPurge = Date.now();
      const n = await purgeOldSocial();
      if (n) console.log(new Date().toISOString(), 'Social Inbox – 30 napnál régebbi YouTube-tétel törölve:', n);
    }
  } catch (e) { jobError('Social Inbox hiba', e); }
  try {
    // havi elemzés: minden hónap 2-án (ha hétvége, az utána következő hétfőn) az előző hónapra (a szöveget a chat írja a reggeli futásban)
    const m = await monthlyDue();
    if (m) console.log(new Date().toISOString(), 'havi elemzés kérve:', m, JSON.stringify(await requestReport(m, 'havi', null)));
  } catch (e) { jobError('havi elemzés hiba', e); }
}
console.log(`Arctavia Desk worker – ${minutes} percenként szinkronizál, percenként kézbesíti az emlékeztetőket.`);
// 2026-12-17 (kódátnézés): ha egy kör tovább tart, mint az ismétlési idő, a következő nem indul el mellette
// (pl. az önálló küldés két párhuzamos köre ugyanazt a napi limitet látta volna).
const busy = new Set<string>();
const every = (name: string, fn: () => Promise<unknown>) => () => {
  if (busy.has(name)) return;
  busy.add(name);
  void runJob(name, fn).finally(() => busy.delete(name));
};
const jobTick = every('Ritkább feladatok (5 percenként)', tick);
const jobReminders = every('Emlékeztetők, feldolgozás, napi összefoglaló', reminders);
const jobHistory = every('Előzmény-import', historyImport);
// az előző folyamat félbemaradt köre ne látsszon „elakadtnak” (4. csomag), utána indul minden
void resetRunningJobs().then(() => runJob('Egyszeri karbantartás', oneTime)).then(syncTick).then(jobTick);
jobReminders();
setInterval(syncTick, minutes * 60_000);
// életjel percenként, a szinkron ütemétől függetlenül: 5 perces szinkronnál az 5 perces határ rendszeresen téves riasztást adott (Dani 2026-12-29)
setInterval(() => { void workerHeartbeat().catch(() => {}); }, 60_000);
setInterval(jobTick, 5 * 60_000);
// elakadt / ismétlődően hibázó háttérfeladat → értesítés az adminoknak, egyszer gondonként (4. csomag, Dani 2026-12-20)
setInterval(every('Háttérfeladat-figyelés', async () => {
  const r = await checkJobAlerts();
  if (r.notified || r.cleared) console.log(new Date().toISOString(), 'háttérfeladat-figyelés:', JSON.stringify(r));
}), 5 * 60_000);
// az oldal figyelése a másik gépről: két hibás ellenőrzés után az adminok értesítést kapnak (Dani 2026-12-28)
setInterval(every('Weboldal figyelése', async () => {
  const r = await watchWeb();
  if (r !== 'rendben' && r !== 'nincs_cim') console.log(new Date().toISOString(), 'weboldal figyelése:', r);
}), 5 * 60_000);
setInterval(jobReminders, 60_000);
setInterval(every('Creator-megkeresések küldési sora', outreach), 30_000);
setInterval(every('Creator-keresés és -felderítés', influencers), 20_000);
setInterval(every('Piacelemzés', market), 20_000);
setInterval(jobHistory, 60_000);
setInterval(every('Slack-sor', slack), 15_000);
setInterval(every('Steam, kívánságlista, tartalom-számok', steam), 60_000);
// 5.3 önálló válaszolás: csak az admin által bekapcsolt kategóriákban (alapból egyik sem); próbaüzemben nem küld; napi limit, vészleállítás
setInterval(every('Önálló válaszolás (5.3)', async () => {
  const r = await autoSendTick();
  if (r.sent || r.dry || r.rejected) console.log(new Date().toISOString(), 'önálló válaszolás:', JSON.stringify(r));
}), 60_000);
// hangasszisztens: a szóban jóváhagyott levelek 10 perc várakozás után a szokásos jóváhagyás + küldés útvonalon (Dani 2026-12-20)
setInterval(every('Hangasszisztens: jóváhagyott levelek', async () => {
  const r = await voiceSendTick();
  if (r.sent || r.failed) console.log(new Date().toISOString(), 'hangasszisztens küldés:', JSON.stringify(r));
}), 30_000);
// kiemelt lehetőség balra húzva: az elutasító levél 10 perc visszavonható várakozás után (Dani 2026-12-25)
setInterval(every('Kiemelt lehetőségek: elutasító levelek', async () => {
  const r = await leadChoiceTick();
  if (r.ready || r.sent || r.failed) console.log(new Date().toISOString(), 'kiemelt lehetőség, elutasítás:', JSON.stringify(r));
}), 30_000);
// jóváhagyott videók kitétele a saját YouTube-csatornára (Dani 2026-12-29); minden módban csak admin által jóváhagyott videó
setInterval(every('Videók kitétele', async () => {
  const r = await publishTick();
  if (r.queued || r.linked || (r.upload !== 'nincs' && r.upload !== 'var')) console.log(new Date().toISOString(), 'videó kitétele:', JSON.stringify(r));
}), 60_000);
setTimeout(jobHistory, 15_000);
