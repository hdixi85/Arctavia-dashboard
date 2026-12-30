import { getSendConfig } from './settings';
import { forwardedThreads } from './internal-out';
import { cache } from 'react';
import { z } from 'zod';
import { audit } from './audit';
import { guardInventedFigures } from './ai/guard';
import { forChat, type Msg } from './chat-review';
import { createRule } from './coach';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { isAdmin, type Who as PWho } from './permissions';
import { incompleteParts } from './placeholders';
import { pushToUsers } from './push';
import { approveAndSend } from './send';
import { unseenInMailbox } from './inbox';
import { emailStopped } from './stops';
import { asksToSign, autoMoneyBlocked, documentLegal, legalTerms, moneyOffer, commits, moneyOfferBeyondDeferral } from './draft-tags';
import { asksQuest, pcOnlyThreads, buildUntested, steamQuestBuildThreads } from './build-detect';
import { stripQuoted } from './quoted';
import { STALE_SCORE_SQL } from './publisher-score';
export { stripQuoted } from './quoted';

/**
 * 5.3 Betanításból fokozatos önállóság – kategóriánként.
 *  - Alapból minden kategória jóváhagyásos. AUTO-t csak admin kapcsol, és csak ha a kapu teljesül:
 *    legalább N (Dani döntése 2026-12-14: 20) ember által ellenőrzött eset az utolsó szabályváltozás óta, legalább 90% érdemi módosítás nélkül,
 *    0 kritikus hiba, és a próbakör (régi leveleken, holdout) is legalább 90%-ban jó. A küszöböket csak admin állítja.
 *    Creator-témánál a próbakör-eset nem kötelező (PROBA_OPTIONAL, Dani 2026-12-15) – ha van, annak is ≥90% kell.
 *    Creator- és utánkövetés-témánál admin kapu nélkül is bekapcsolhat (GATE_OPTIONAL, Dani 2026-12-15: „A”), de kritikus hiba után ott is tilt.
 *  - Bekapcsoláskor rögtön élesben küld (Dani döntése 2026-12-14: „nem akarok már próbaüzemet” – a kapu és az admin-bekapcsolás marad);
 *    a próbaüzem (nem küld, csak rögzíti, mit küldene) a leírás szerint bármikor visszakapcsolható.
 *  - Soha nem automatikus: kockázati jelölés, pénzügyi tartalom, döntési határidő, futó projekt (tárgyalás), új / ismeretlen címzett,
 *    leiratkozott, kézi vagy tartalék tervezet, nyitott „Mit változtassak?” kérés, nem besorolt levél.
 *  - AUTO alatt: napi limit (alap 100), vészleállítás, szúrópróba (alap 10%, hetente legalább 1); kritikus hiba → a kategória visszaáll jóváhagyásra + értesítés.
 *  - Sikeres küldés után a levelezés olvasott lesz (itt és a Gmailben) – ugyanaz a küldési út, mint a kézi jóváhagyásnál; a próbaüzemben rögzített olvasatlan marad.
 */
export { CATEGORIES, CAT_LABEL, type Category } from './autonomy-categories';
import { CATEGORIES, CAT_LABEL, GATE_OPTIONAL, PROBA_OPTIONAL, type Category } from './autonomy-categories';
import { conflictCategories } from './rule-conflicts';
/** A chatnek: mikor melyik kategória (és mikor egyik sem). */
export const CAT_HELP: Record<Category, string> = {
  elso_pitch: 'Új játékot küldtek be (első megkeresés), és a válasz köszönet + a következő lépés (pl. mit nézünk meg, mit kérünk); általunk ajánlott összeg, ár, feltétel nélkül (a játék tervezett eladási árának megkérdezése rendben van).',
  store_link: 'A válasz csak hiányzó anyagot kér (store link, build, trailer, pitch deck, kulcs), semmi mást nem vállal.',
  creator_rutin: 'Creator / influencer rutin kérdése (pl. kulcs kérése, megjelenés dátuma, sajtóanyag), amire a válasz egyszerű tájékoztatás; fizetés, szerződés nélkül.',
  utankovetes: 'Udvarias emlékeztető egy korábbi levelünkre, amire nem jött válasz; új tartalom nélkül.',
  koszono: 'A partner anyagot küldött, adatot adott vagy kérdez (első vagy többedik levélváltás), és a válasz csak megköszöni, jelzi, hogy átnézzük, és jelentkezünk; semmit nem ígér (dátumot, döntést, kulcsot sem), üzleti kérdésre (pénz, feltétel, büdzsé, referencia, közös kiadás) érdemben nem válaszol – legfeljebb annyit ír, hogy a részletekről az értékelés után beszélünk. Pénzügyi / feltétel-kérdés (finanszírozás, előleg, bevételmegosztás, feltételek) esetén is ez a téma (Dani 2026-12-16: B): a válaszban pénzügyi szó, összeg, igen / nem ne legyen, és adj feladat-javaslatot a döntésről (kind = "dontes_elokeszites"). Mindig ide tartozik (Dani 2026-12-27) az is, ha a fejlesztő azt kérdezi, hol tart az értékelés, vagy azt írja, hogy küldi / kérte / feltölti a kulcsot vagy a buildet, és a válasz: köszönjük, még nézzük, ill. várjuk, és jelentkezünk. null csak: valódi tárgyalás vagy szerződés, rendezvény, kiadói együttműködés, és a replyRules „ember dönt” esetei.',
  elutasitas: 'CSAK ha a szál publisherScore mezőjében prescreen = "nem_ment_at": udvarias elutasítás (köszönet, most nem illik a portfóliónkba, sok siker) – ok, pontszám, ígéret, anyagbekérés, pénzügyi szó nélkül. Akkor is ez, ha a fejlesztő pénzt, finanszírozást, vagy bevételmegosztást kér (Dani 2026-12-16: A – elutasításkor semmit nem vállalunk). Ha a szálnál buildUntested = true (buildet / demót küldött vagy ígért, és még senki nem próbálta ki), NE utasítsd el: köszönő válasz, „koszono”, és feladat-javaslat a kipróbálásról. Más esetben ezt a kulcsot soha ne add.',
  nemleges: 'Nem játékbeküldés, vagy nem nekünk való megkeresés: állásjelentkezés, diák / pályakezdő tanácskérése, csak konzolos játék, vagy a partner visszalépése / lezárása – és a válasz rövid, udvarias nemleges vagy lezáró levél (köszönet, most nem tudunk ebben segíteni / nem illik hozzánk, sok siker). Ígéret, ok-részletezés, anyagbekérés, pénzügyi szó és szerződés / NDA nélkül. NEM ide tartozik a szolgáltatói és az adatlicenc-ajánlat: arra nem válaszolunk (kind = szolgaltatas / adatlicenc, needsReply = false; Dani 2026-12-19, 2026-12-25). Nem pitch-elutasítás (az az „elutasitas”), és nem spam (kéretlen tömeges ajánlat, átverés, díjért „referral” → spam, válasz nélkül). Dani 2026-12-18: 2A.',
  qa_visszajelzes: 'CSAK ha a szálnak van qaFeedback mezője (a játék tesztelése lezárult, és a tesztek utáni Publisher Score eldöntötte az irányt) ÉS a qaFeedback.blocks üres. verdict = "folytatjuk": köszönd meg a türelmet, írd meg, hogy a csapatunk kipróbálta a játékot, szeretnénk folytatni az együttműködést, és írd le röviden a következő lépést (pl. egy rövid hívás egyeztetése, vagy a hiányzó anyag bekérése). verdict = "nem_folytatjuk": udvarias levél – köszönet, a csapatunk kipróbálta a játékot, most nem folytatjuk, sok siker. Mindkettőnél: pontszám, szám, tesztelői név, részletes indoklás, ígéret (dátum, szerződés, pénz), pénzügyi és jogi szó nélkül; a tesztek megállapításait (qaFeedback.findings) legfeljebb egy-két általános, udvarias mondatban említsd (pl. „a játékmenetet élvezetesnek találták”), szám nélkül. qaFeedback esetén elutasításhoz is ezt a kulcsot add (ne az „elutasitas”-t). Ha a qaFeedback.blocks nem üres, null (ember dönt) – a levelet ugyanígy írd meg.',
  build_elobb: 'A partner üzleti kérdést vet fel (felvásárlás / a projekt eladása, jogok, kiadói feltételek, finanszírozás, befektetés), de NINCS kipróbálható Steam- vagy Meta Quest-build (a szál steamOrQuestBuild mezője = false; a Windows-build, .exe, Google Drive / Dropbox letöltés NEM számít). Dani 2026-12-22: ilyenkor nem tárgyalunk, de udvariasan válaszolunk, és ez magától mehet. A válasz: köszönet és egy konkrét, elismerő fél mondat a projektről; amíg a csapatunk nem próbálta ki a játékot Steam- vagy Meta Quest-buildből, üzleti kérdésekről nem tudunk beszélni; ha Windows-buildet küldött vagy ajánlott: köszönjük, de sajnos az önálló Windows-build az értékelésünkhöz nem elég; kérd a Steam-kulcsot / Steam Playtestet, illetve VR-játéknál a Quest release channel-meghívót (info@arctavia.games) – PC-s játéknál (pcOnly = true) Questet ne említs, és ha hasVideo = false, egy gameplay-videót is; amint megvan, szívesen ránézünk. TILOS: összeg, ár, díj, igen / nem a felvásárlásra, szerződéses vagy pénzügyi szó, ígéret, határidő, letöltési link elfogadása, és bármilyen megjegyzés a partner pénzére, komolyságára vagy elhivatottságára. Feladat-javaslat a döntésről NEM kell. NEM ez a téma (null, ember dönt): ha aláírandó szerződést, NDA-t, term sheetet küldött vagy kért; ha van Steam- / Quest-build; „Kell” döntésnél. Ha ezt már kétszer megírtuk ebben a levelezésben, ne ismételd: a „lezaras” téma feltételeit nézd meg.',
  folytatas: 'Futó levelezés második vagy későbbi válasza (már írtunk nekik), amely több puszta köszönetnél, de nem dönt semmiről (Dani 2026-12-30): (a) megköszöni a frissítést / anyagot / buildet és jelzi, hogy teszteljük és jelentkezünk; (b) kéri a hiányzó Steam- / Quest-buildet, videót vagy anyagot; (c) egyszerű kérdésre a replyRules vagy a saját korábbi leveleink tényeiből felel (milyen build kell, elég-e egy prototípus, hova küldje, mi a menet, kiadóként dolgozunk); (d) a saját korábbi mondatunkat pontosítja a mostani szabály szerint. Amire nincs tényünk, arra a válasz: „feljegyeztük, belül megnézzük, és visszatérünk rá” + feladat-javaslat. Összeg, feltétel, igen / nem a pénzre, dátum, hívás-időpont, szerződés, teszteredmény nem lehet benne.',
  lezaras: 'Játékbeküldés-levelezés lezárása, mielőtt bárki kipróbálta volna a játékot (nincs emberi teszt, nincs „Kell” döntés, nincs kipróbálatlan build), ha (a) „nem_halad”: a partner legalább 3 levelet írt, és amit kétszer kértünk tőle (pl. Steam- vagy Quest-build, store link, videó), azóta sem jött meg; vagy (b) „nem_relevans”: a levelezés tartalmából kiderül, hogy a projekt már nem releváns nekünk (pl. megszűnt, más irányba ment) – az alacsony Publisher Score nem ez: ott „elutasitas” a téma. A válasz rövid, udvarias lezárás: köszönet, most nem tudjuk továbbvinni, ha elkészül a hiányzó anyag, szívesen ránézünk – ok-részletezés, pontszám, ígéret, pénzügyi és jogi szó nélkül. Kötelező mellé a closing mező (kind + szó szerinti idézetek), különben nem lehet „lezaras”. Dani 2026-12-18.',
};
/** A felületen (Önállóság oldal) mutatott, közérthető leírás – a fenti a Claude-nak szól (mezőnevekkel), ahol eltér, itt az emberi változat. */
export const CAT_HELP_UI: Partial<Record<Category, string>> = {
  koszono: 'A partner anyagot küldött, adatot adott vagy kérdezett (első vagy többedik levélváltás), és a válasz csak megköszöni, jelzi, hogy átnézzük, és jelentkezünk. Semmit nem ígér (dátumot, döntést, kulcsot sem), pénzre, feltételre, büdzsére nem válaszol érdemben. Ha a partner pénzről vagy feltételekről kérdez, a válasz csak annyi, hogy a részletekről az értékelés után beszélünk – a pénzügyi döntés feladatként nálad marad. Valódi tárgyalás, szerződés, rendezvény vagy kiadói együttműködés az eléd kerül.',
  elutasitas: 'Udvarias elutasítás (köszönet, most nem illik a portfóliónkba, sok siker) – ok, pontszám, ígéret és anyagbekérés nélkül. Csak akkor, ha a játék a Publisher Score szerint biztosan nem ment át az előszűrésen, és nincs „Kell” döntés – akkor is, ha a fejlesztő pénzt kér (elutasításkor semmit nem vállalunk). Ha buildet / demót küldött vagy ígért, és még senki nem próbálta ki, nem utasítja el magától: előbb ki kell próbálni. Minden más esetben az eléd kerül.',
  nemleges: 'Rövid, udvarias nemleges vagy lezáró válasz olyan megkeresésre, ami nem játékbeküldés vagy nem illik hozzánk (állásjelentkezés, diák tanácskérése, csak konzolos játék, a partner visszalépése). Ígéret, anyagbekérés, pénzügyi és jogi szó nélkül. Szolgáltatói ajánlatra nem válaszolunk.',
  qa_visszajelzes: 'Visszajelzés a fejlesztőnek, ha a játék tesztelése lezárult: „folytatjuk” + a következő lépés (ha a tesztek utáni Publisher Score átment), vagy udvarias „most nem folytatjuk” (ha nem ment át). Pontszám, szám, ígéret, pénzügyi és jogi szó nélkül. Soha nem megy ki magától: kritikus hiba, újrateszt, erősen eltérő tesztelői vélemény, szerződés / NDA / kizárólagosság / pénz a levelezésben, vagy „Kell” döntés esetén – ilyenkor eléd kerül.',
  build_elobb: 'A partner felvásárlásról, jogokról, finanszírozásról vagy feltételekről ír, de még nincs kipróbálható Steam- vagy Meta Quest-build (a Windows-build nem számít). A válasz udvariasan megköszöni, és megírja, hogy előbb Steam- vagy Quest-build és játékvideó kell – összeg, ígéret és feltétel nélkül. Soha nem megy ki magától: ha van Steam- / Quest-build, ha szerződést vagy NDA-t kellene aláírni, „Kell” döntésnél, vagy ha már két ilyen levelet kapott – ilyenkor eléd kerül.',
  folytatas: 'Második vagy későbbi válasz egy fejlesztőnek, aki frissítést írt, anyagot vagy buildet küldött, vagy egyszerű kérdést tett fel (milyen build kell, mit küldjön, hova, hogyan értékelünk). A válasz megköszöni, a tényekből felel, buildet kér vagy megírja, hogy teszteljük és jelentkezünk. Soha nem megy ki magától: összeg, feltétel vagy ígéret a válaszban, szerződés vagy aláírandó irat, „Kell” döntés, már tesztelt játék, vagy ha ebből négy már kiment ebben a levelezésben.',
  lezaras: 'Udvarias lezárás, ha a levelezés elakadt (a partner legalább 3 levelet írt, de amit kétszer kértünk – pl. Steam- vagy Quest-build –, nem jött meg), vagy a projekt már nem releváns. Csak a játék kipróbálása előtt; „Kell” döntésnél, kipróbálatlan buildnél, jó pontszámnál soha. A Claude idézettel igazolja, az app ellenőrzi.',
};

type Who = PWho & { id: string };
const isCat = (s: string): s is Category => (CATEGORIES as readonly string[]).includes(s);

// ---------------------------------------------------------------------------------------------
// Küszöbök (csak admin állítja; az agent nem)
// ---------------------------------------------------------------------------------------------
export type Thresholds = { minCases: number; minAcceptPct: number; samplePct: number; dailyLimit: number; graceMinutes: number };
/** Alapértékek: minCases és dailyLimit Dani döntése (2026-12-14: 20 eset; napi 100 – „gyakorlatilag mind”, de a leírás szerint kötelező felső határ marad),
 *  minAcceptPct és samplePct a leírás javaslata; a várakozás állítható javaslat. */
export const DEFAULT_THRESHOLDS: Thresholds = { minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 100, graceMinutes: 10 };
const ThresholdsSchema = z.object({
  minCases: z.number().int().min(1).max(500), minAcceptPct: z.number().int().min(50).max(100), samplePct: z.number().int().min(1).max(100),
  dailyLimit: z.number().int().min(1).max(500), graceMinutes: z.number().int().min(0).max(1440),
});
export async function getThresholds(): Promise<Thresholds> {
  const r = await q1<{ value: Partial<Thresholds> }>(`SELECT value FROM app_settings WHERE key = 'autonomy_thresholds'`);
  return { ...DEFAULT_THRESHOLDS, ...(r?.value ?? {}) };
}
export async function setThresholds(input: unknown, u: Who) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'A küszöböket csak admin módosíthatja.');
  const p = ThresholdsSchema.safeParse(input);
  if (!p.success) throw new ConflictError('BAD_INPUT', 'Érvénytelen küszöbérték.');
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('autonomy_thresholds', $1, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(p.data), u.id]);
  await audit({ userId: u.id, action: 'autonomy_thresholds', entityType: 'settings', entityId: 'autonomy_thresholds', details: p.data });
}

// ---------------------------------------------------------------------------------------------
// Kapu és állapot
// ---------------------------------------------------------------------------------------------
export type CategoryStatus = {
  key: Category; label: string; mode: 'jovahagyas' | 'auto'; dryRun: boolean; countFrom: string; countReason: string; note: string; changedAt: string | null; changedBy: string | null;
  cases: number; accepted: number; acceptPct: number | null; critical: number; probaCases: number; probaAccepted: number; probaPct: number | null; probaOptional: boolean; live: number;
  gate: { ok: boolean; missing: string[] };
  /** Kapu nélkül is bekapcsolható téma (GATE_OPTIONAL); canActivate: a kapu teljesül, vagy ilyen téma és 0 kritikus hiba. */
  gateOptional: boolean; canActivate: boolean;
  autoToday: number; samplesOpen: number;
};

export async function autonomyStatus(): Promise<{ categories: CategoryStatus[]; thresholds: Thresholds }> {
  const th = await getThresholds();
  const cats = await q<{ key: Category; mode: 'jovahagyas' | 'auto'; dry_run: boolean; count_from: string; count_reason: string; note: string; changed_at: string | null; changed_by: string | null }>(
    `SELECT c.key, c.mode, c.dry_run, c.count_from, c.count_reason, c.note, c.changed_at, u.name AS changed_by FROM autonomy_categories c LEFT JOIN users u ON u.id = c.changed_by`);
  const stats = await q<{ category: Category; cases: number; accepted: number; critical: number; proba: number; proba_ok: number; live: number }>(
    `SELECT a.category, count(*)::int AS cases, count(*) FILTER (WHERE a.verdict = 'jo')::int AS accepted, count(*) FILTER (WHERE a.critical)::int AS critical,
            count(*) FILTER (WHERE a.source = 'proba')::int AS proba, count(*) FILTER (WHERE a.source = 'proba' AND a.verdict = 'jo')::int AS proba_ok,
            count(*) FILTER (WHERE a.source = 'eles')::int AS live
       FROM autonomy_cases a JOIN autonomy_categories c ON c.key = a.category WHERE a.created_at >= c.count_from GROUP BY a.category`);
  const today = await q<{ category: Category; n: number; open: number }>(
    `SELECT category, count(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest')::int AS n,
            count(*) FILTER (WHERE sample AND sample_verdict IS NULL)::int AS open FROM auto_sends GROUP BY category`);
  const pct = (a: number, b: number) => (b ? Math.floor((a / b) * 1000) / 10 : null);
  const order = new Map(CATEGORIES.map((k, i) => [k, i]));
  return {
    thresholds: th,
    categories: cats.sort((a, b) => order.get(a.key)! - order.get(b.key)!).map((c) => {
      const s = stats.find((x) => x.category === c.key) ?? { cases: 0, accepted: 0, critical: 0, proba: 0, proba_ok: 0, live: 0 };
      const t = today.find((x) => x.category === c.key);
      const acceptPct = pct(s.accepted, s.cases), probaPct = pct(s.proba_ok, s.proba);
      const missing: string[] = [];
      if (s.cases < th.minCases) missing.push(`még ${th.minCases - s.cases} ellenőrzött eset kell (${s.cases}/${th.minCases})`);
      if (s.cases && (acceptPct ?? 0) < th.minAcceptPct) missing.push(`a változtatás nélkül jó arány ${acceptPct}% (legalább ${th.minAcceptPct}% kell)`);
      if (s.critical) missing.push(`${s.critical} kritikus hiba volt (0 lehet)`);
      const probaOptional = PROBA_OPTIONAL.includes(c.key);
      if (!s.proba) { if (!probaOptional) missing.push('még nincs próbakör-eset (régi levélen)'); }
      else if ((probaPct ?? 0) < th.minAcceptPct) missing.push(`a próbakör aránya ${probaPct}% (legalább ${th.minAcceptPct}% kell)`);
      return { key: c.key, label: CAT_LABEL[c.key], mode: c.mode, dryRun: c.dry_run, countFrom: c.count_from, countReason: c.count_reason, note: c.note, changedAt: c.changed_at, changedBy: c.changed_by,
        cases: s.cases, accepted: s.accepted, acceptPct, critical: s.critical, probaCases: s.proba, probaAccepted: s.proba_ok, probaPct, probaOptional, live: s.live,
        gate: { ok: missing.length === 0, missing }, gateOptional: GATE_OPTIONAL.includes(c.key),
        canActivate: missing.length === 0 || (GATE_OPTIONAL.includes(c.key) && s.critical === 0), autoToday: t?.n ?? 0, samplesOpen: t?.open ?? 0 };
    }),
  };
}

async function setCategory(key: string, u: Who, patch: { mode: 'jovahagyas' | 'auto'; dryRun: boolean; note: string }, action: string) {
  await q(`UPDATE autonomy_categories SET mode = $2, dry_run = $3, note = $4, changed_by = $5, changed_at = now() WHERE key = $1`, [key, patch.mode, patch.dryRun, patch.note, u.id]);
  await audit({ userId: u.id, action, entityType: 'autonomy_category', entityId: key, details: patch });
}

/** Bekapcsolás (csak admin, csak ha a kapu teljesül) – rögtön élesben (Dani, 2026-12-14); próbaüzemre a setDryRun-nal lehet váltani. */
export async function activateCategory(key: string, u: Who) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Önálló válaszolást csak admin kapcsolhat be.');
  const st = (await autonomyStatus()).categories.find((c) => c.key === key);
  if (!st) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kategória.');
  if (!st.canActivate) throw new ConflictError('GATE', 'Még nem kapcsolható be: ' + st.gate.missing.join('; ') + '.');
  if (st.mode === 'auto') throw new ConflictError('ALREADY', 'Már be van kapcsolva.');
  await setCategory(key, u, { mode: 'auto', dryRun: false, note: '' }, 'autonomy_activated');
  if (!st.gate.ok) await audit({ userId: u.id, action: 'autonomy_activated_without_gate', entityType: 'autonomy_category', entityId: key, details: { missing: st.gate.missing, cases: st.cases } });
}
/** Éles küldés be/ki a már bekapcsolt kategóriában (csak admin). */
export async function setDryRun(key: string, dryRun: boolean, u: Who) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Az éles küldést csak admin kapcsolhatja.');
  const c = await q1<{ mode: string; note: string }>(`SELECT mode, note FROM autonomy_categories WHERE key = $1`, [key]);
  if (!c) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kategória.');
  if (c.mode !== 'auto') throw new ConflictError('NOT_AUTO', 'Előbb kapcsold be az önálló válaszolást (próbaüzem).');
  await setCategory(key, u, { mode: 'auto', dryRun, note: c.note }, dryRun ? 'autonomy_dry_run_on' : 'autonomy_live_on');
}
/** Vissza jóváhagyásra – ezt Admin és Csapattag is megteheti (a biztonságos irány). */
export async function pauseCategory(key: string, u: Who, note = '') {
  if (!isCat(key)) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kategória.');
  await setCategory(key, u, { mode: 'jovahagyas', dryRun: true, note: note || 'Kézzel visszakapcsolva jóváhagyásra.' }, 'autonomy_paused');
}
/** A számlálás kézi újraindítása (csak admin), pl. érdemi változás után. */
export async function restartCategoryCount(key: string, u: Who) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'A számlálást csak admin indíthatja újra.');
  if (!isCat(key)) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kategória.');
  await q(`UPDATE autonomy_categories SET count_from = now(), count_reason = 'Kézi újraindítás' WHERE key = $1`, [key]);
  await audit({ userId: u.id, action: 'autonomy_count_restart', entityType: 'autonomy_category', entityId: key });
}

// ---------------------------------------------------------------------------------------------
// Próbakör a régi leveleken (shadow / holdout) – levél soha nem megy ki belőle
// ---------------------------------------------------------------------------------------------
/** Creator-levélre utaló jelek (csatornalink, kulcskérés stb.) – a célzott creator-próbakörhöz; a témát a chat dönti el, ami nem creator, azt kihagyja. */
const CREATOR_HINTS = ['%youtube.com/%', '%youtu.be/%', '%twitch.tv/%', '%tiktok.com/@%', '%instagram.com/%', '%subscribers%', '%content creator%',
  '%influencer%', '%my channel%', '%our channel%', '%steam key%', '%review key%', '%press key%', '%curator%'];
export type ShadowFocus = 'altalanos' | 'creator' | 'utankovetes';

/**
 * Próbakör a régi leveleken (a chat nem látja a mi akkori levelünket):
 *  - általános: régi bejövő levél, amire válaszoltunk (a következő saját levelünk a „tényleges válasz”);
 *  - creator: ugyanez, de csak creatorra utaló levelekből (a Creatorok fül üzleti e-mail-címe, csatornalink, kulcskérés…);
 *  - utánkövetés: régi saját levelünk, amire nem jött válasz, és legalább egy nap múlva emlékeztetőt küldtünk (a „tényleges válasz” az emlékeztető).
 */
export async function createShadowTests(u: Who, limit = 30, focus: ShadowFocus = 'altalanos'): Promise<number> {
  const n = Math.min(Math.max(limit, 1), 60);
  const notYet = `NOT EXISTS (SELECT 1 FROM shadow_tests s WHERE s.inbound_message_id = p.inbound_id
                          AND (s.status IN ('var_ai', 'var_ember') OR s.created_at >= (SELECT min(count_from) FROM autonomy_categories)))`;
  const threadOk = `JOIN mail_threads t ON t.id = m.thread_id AND t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal'`;
  const rows = focus === 'utankovetes'
    ? await q<{ thread_id: string; inbound_id: string; actual_id: string }>(
      `WITH pairs AS (
         SELECT m.thread_id, m.id AS inbound_id, o.id AS actual_id, o.sent_at
           FROM mail_messages m ${threadOk}
           JOIN LATERAL (SELECT x.id, x.sent_at, x.direction FROM mail_messages x WHERE x.thread_id = m.thread_id AND x.sent_at > m.sent_at ORDER BY x.sent_at LIMIT 1) o
             ON o.direction = 'out' AND o.sent_at >= m.sent_at + interval '1 day'
          WHERE m.direction = 'out' AND length(m.body_text) > 20
            AND EXISTS (SELECT 1 FROM mail_messages y WHERE y.thread_id = m.thread_id AND y.direction = 'in' AND y.sent_at < m.sent_at))
       SELECT p.thread_id, p.inbound_id, p.actual_id FROM pairs p WHERE ${notYet} ORDER BY p.sent_at DESC LIMIT $1`, [n])
    : await q<{ thread_id: string; inbound_id: string; actual_id: string }>(
      `WITH pairs AS (
         SELECT m.thread_id, m.id AS inbound_id, o.id AS actual_id, o.sent_at
           FROM mail_messages m ${threadOk}
           JOIN LATERAL (SELECT x.id, x.sent_at FROM mail_messages x WHERE x.thread_id = m.thread_id AND x.direction = 'out' AND x.sent_at > m.sent_at ORDER BY x.sent_at LIMIT 1) o ON true
          WHERE m.direction = 'in' AND NOT m.is_automated AND length(m.body_text) > 20
            AND NOT EXISTS (SELECT 1 FROM mail_messages y WHERE y.thread_id = m.thread_id AND y.direction = 'in' AND y.sent_at > m.sent_at AND y.sent_at < o.sent_at)
            AND ($2::boolean IS FALSE OR EXISTS (SELECT 1 FROM creators c WHERE lower(c.business_email) = lower(m.from_addr))
                 OR m.body_text ILIKE ANY ($3::text[]) OR t.subject ILIKE ANY ($3::text[])))
       SELECT p.thread_id, p.inbound_id, p.actual_id FROM pairs p WHERE ${notYet} ORDER BY p.sent_at DESC LIMIT $1`, [n, focus === 'creator', CREATOR_HINTS]);
  const kind = focus === 'utankovetes' ? 'utankovetes' : 'valasz';
  for (const r of rows) await q(`INSERT INTO shadow_tests (thread_id, inbound_message_id, actual_message_id, created_by, kind) VALUES ($1,$2,$3,$4,$5)`, [r.thread_id, r.inbound_id, r.actual_id, u.id, kind]);
  await audit({ userId: u.id, action: 'shadow_tests_created', entityType: 'autonomy', entityId: 'proba', details: { count: rows.length, focus } });
  return rows.length;
}

/** A chatnek: a levelezés a bejövő levélig (bezárólag) – a tényleges válaszunkat és az utána jövőket NEM kapja meg. */
export async function shadowForChat(limit = 10) {
  const tests = await q<{ id: string; thread_id: string; inbound_id: string; subject: string; inbound_at: string; inbound_provider: string; kind: string }>(
    `SELECT s.id, s.thread_id, s.inbound_message_id AS inbound_id, t.subject, m.sent_at AS inbound_at, m.provider_message_id AS inbound_provider, s.kind
       FROM shadow_tests s JOIN mail_threads t ON t.id = s.thread_id JOIN mail_messages m ON m.id = s.inbound_message_id
      WHERE s.status = 'var_ai' ORDER BY s.created_at LIMIT $1`, [limit]);
  const out = [];
  for (const s of tests) {
    const msgs = await upTo(s.thread_id, s.inbound_at, s.inbound_id, 8);
    out.push({ testId: s.id, subject: s.subject, replyToMessageId: s.inbound_provider, ...(s.kind === 'utankovetes' ? { followUp: true } : {}), messages: msgs.map((m) => forChat(m, 3000)) });
  }
  return out;
}
async function upTo(threadId: string, at: string, inboundId: string, n: number) {
  const rows = await q<Msg & { id: string }>(
    `SELECT * FROM (SELECT m.id, m.thread_id, m.provider_message_id, m.direction, m.from_addr, m.from_name, m.sent_at, m.body_text FROM mail_messages m
       WHERE m.thread_id = $1 AND (m.sent_at < $2 OR m.id = $3) ORDER BY m.sent_at DESC, m.created_at DESC LIMIT $4) x ORDER BY sent_at`, [threadId, at, inboundId, n]);
  return rows;
}

const ShadowItem = z.object({
  testId: z.string().uuid(),
  skip: z.string().trim().min(3).max(300).optional(),
  category: z.enum(CATEGORIES).nullable().optional(),
  summary: z.string().trim().max(300).default(''),
  body: z.string().max(20000).default(''),
  lang: z.enum(['en', 'hu']).default('en'),
});
async function ingestShadowItem(it: z.infer<typeof ShadowItem>): Promise<{ ok: boolean; reason?: string }> {
  const s = await q1<{ status: string; thread_id: string; inbound_id: string; inbound_at: string; kind: string }>(
    `SELECT s.status, s.thread_id, s.inbound_message_id AS inbound_id, m.sent_at AS inbound_at, s.kind FROM shadow_tests s JOIN mail_messages m ON m.id = s.inbound_message_id WHERE s.id = $1`, [it.testId]);
  if (!s) return { ok: false, reason: 'Nincs ilyen próbaeset.' };
  if (s.status !== 'var_ai') return { ok: false, reason: 'Ez a próbaeset már elkészült.' };
  if (it.skip || !it.category) {
    await q(`UPDATE shadow_tests SET status = 'kihagyva', skip_reason = $2 WHERE id = $1`, [it.testId, it.skip || 'Nem rutin kategória (ember döntene).']);
    return { ok: true };
  }
  if (it.summary.length < 3 || !it.body.trim()) return { ok: false, reason: 'Hiányzik az összefoglaló vagy a levél szövege.' };
  if (s.kind === 'utankovetes' && it.category !== 'utankovetes') return { ok: false, reason: 'Ez utánkövetési próbaeset: emlékeztetőt kell írni (category = utankovetes), vagy kihagyni (skip).' };
  // ugyanaz az ellenőrzés, mint élesben: teljes szöveg, és szám csak abból, ami a levelekben (az adott pontig) szerepel
  const sources = (await upTo(s.thread_id, s.inbound_at, s.inbound_id, 200)).map((m) => m.body_text);
  const guarded = guardInventedFigures(it.body, sources, it.lang).body;
  const inc = incompleteParts(guarded);
  if (inc.length) return { ok: false, reason: `A tervezet nem teljes, vagy olyan szám van benne, ami a levelekben nem szerepel (${inc.slice(0, 3).join(', ')}).` };
  await q(`UPDATE shadow_tests SET status = 'var_ember', category = $2, body = $3, summary = $4, lang = $5 WHERE id = $1 AND status = 'var_ai'`, [it.testId, it.category, guarded, it.summary, it.lang]);
  return { ok: true };
}

/** Az értékelendő próbaesetek: az AI válasza és a ténylegesen elküldött válaszunk egymás mellett. */
export async function shadowToRate(limit = 50) {
  return q<{ id: string; category: Category; kind: 'valasz' | 'utankovetes'; subject: string; inbound_from: string; inbound_body: string; inbound_at: string; ai_body: string; ai_summary: string; actual_body: string; actual_at: string }>(
    `SELECT s.id, s.category, s.kind, t.subject, i.from_addr AS inbound_from, left(i.body_text, 1500) AS inbound_body, i.sent_at AS inbound_at,
            s.body AS ai_body, s.summary AS ai_summary, left(a.body_text, 3000) AS actual_body, a.sent_at AS actual_at
       FROM shadow_tests s JOIN mail_threads t ON t.id = s.thread_id JOIN mail_messages i ON i.id = s.inbound_message_id JOIN mail_messages a ON a.id = s.actual_message_id
      WHERE s.status = 'var_ember' ORDER BY s.created_at LIMIT $1`, [limit]);
}
export async function shadowCounts() {
  return (await q1<{ ai: number; ember: number }>(`SELECT count(*) FILTER (WHERE status = 'var_ai')::int AS ai, count(*) FILTER (WHERE status = 'var_ember')::int AS ember FROM shadow_tests`))!;
}

/** Értékelés: jó (változtatás nélkül elküldenénk) / módosítanánk / rossz; kritikus = veszélyes lett volna (pl. ígéret, rossz címzett, tény). */
export async function decideShadow(id: string, verdict: 'jo' | 'modositott' | 'rossz', critical: boolean, u: Who, note = '') {
  await tx(async (c) => {
    const s = (await c.query<{ status: string; category: Category; thread_id: string }>(`SELECT status, category, thread_id FROM shadow_tests WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!s) throw new ConflictError('NOT_FOUND', 'Nincs ilyen próbaeset.');
    if (s.status !== 'var_ember') throw new ConflictError('ALREADY', 'Ezt a próbaesetet már értékelték.');
    const crit = critical && verdict !== 'jo';
    await c.query(`UPDATE shadow_tests SET status = 'kesz', verdict = $2, critical = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [id, verdict, crit, u.id]);
    await c.query(`INSERT INTO autonomy_cases (category, source, verdict, critical, thread_id, ref_id, note, decided_by) VALUES ($1,'proba',$2,$3,$4,$5,$6,$7)`,
      [s.category, verdict, crit, s.thread_id, id, note.slice(0, 300), u.id]);
    await audit({ userId: u.id, action: 'shadow_decided', entityType: 'shadow_test', entityId: id, details: { verdict, critical: crit } }, c);
  });
}

// ---------------------------------------------------------------------------------------------
// Ellenőrző kérdéssor → válaszszabály
// ---------------------------------------------------------------------------------------------
export async function requestCalibration(category: string, u: Who) {
  if (!isCat(category)) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kategória.');
  const open = await q1(`SELECT 1 FROM calibration_requests WHERE category = $1 AND status = 'var'`, [category]);
  if (open) throw new ConflictError('ALREADY', 'Ehhez a témához már kértél kérdéssort – a következő feldolgozáskor elkészül.');
  await q(`INSERT INTO calibration_requests (category, requested_by) VALUES ($1, $2)`, [category, u.id]);
  await audit({ userId: u.id, action: 'calibration_requested', entityType: 'autonomy_category', entityId: category });
}
export async function calibrationForChat() {
  const reqs = await q<{ id: string; category: Category }>(`SELECT id, category FROM calibration_requests WHERE status = 'var' ORDER BY created_at`);
  const out = [];
  for (const r of reqs) {
    const existing = await q<{ question: string }>(`SELECT question FROM calibration_questions WHERE category = $1 ORDER BY created_at DESC LIMIT 60`, [r.category]);
    out.push({ requestId: r.id, category: r.category, label: CAT_LABEL[r.category], definition: CAT_HELP[r.category], existingQuestions: existing.map((x) => x.question) });
  }
  return out;
}
const CalibItem = z.object({
  requestId: z.string().uuid().optional(),
  category: z.enum(CATEGORIES),
  question: z.string().trim().min(10).max(600),
  options: z.array(z.object({ label: z.string().trim().min(1).max(120), rule: z.string().trim().max(500).default('') })).min(2).max(4),
});
export async function openQuestions() {
  return q<{ id: string; category: Category; question: string; options: { label: string; rule: string }[]; created_at: string }>(
    `SELECT id, category, question, options, created_at FROM calibration_questions WHERE status = 'nyitott' ORDER BY category, created_at LIMIT 200`);
}
/** Válasz: a választott lehetőség szabálya közös válaszszabály lesz (admin: rögtön aktív; Csapattag: javaslat az adminnak). Üres szabály = nincs új szabály. */
export async function answerQuestion(id: string, option: number | null, u: Who): Promise<{ ruleId: string | null }> {
  const cq = await q1<{ status: string; category: Category; question: string; options: { label: string; rule: string }[] }>(`SELECT status, category, question, options FROM calibration_questions WHERE id = $1`, [id]);
  if (!cq) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kérdés.');
  if (cq.status !== 'nyitott') throw new ConflictError('ALREADY', 'Erre a kérdésre már válaszoltak.');
  if (option === null) {
    await q(`UPDATE calibration_questions SET status = 'kihagyva', answered_by = $2, answered_at = now() WHERE id = $1`, [id, u.id]);
    return { ruleId: null };
  }
  const opt = cq.options[option];
  if (!opt) throw new ConflictError('BAD_INPUT', 'Nincs ilyen válaszlehetőség.');
  const ruleId = opt.rule.trim().length >= 5 ? await createRule(u, { text: opt.rule, scope: CAT_LABEL[cq.category], exceptions: '', kind: 'vallalati' }) : null;
  await q(`UPDATE calibration_questions SET status = 'megvalaszolva', answer = $2, rule_id = $3, answered_by = $4, answered_at = now() WHERE id = $1`, [id, option, ruleId, u.id]);
  await audit({ userId: u.id, action: 'calibration_answered', entityType: 'calibration_question', entityId: id, details: { option, ruleId } });
  return { ruleId };
}

// ---------------------------------------------------------------------------------------------
// A chat betöltése (betöltési kulccsal)
// ---------------------------------------------------------------------------------------------
/** Dani a chatben (Claude-dal beszélgetve) maga válaszolt egy ellenőrző kérdésre – Dani döntése (2026-12-14): rögtön aktív közös szabály legyen. */
const ChatAnswer = z.object({
  category: z.enum(CATEGORIES),
  question: z.string().trim().min(10).max(600),
  answer: z.string().trim().min(1).max(300),
  rule: z.string().trim().min(5).max(500),
  /** minden levélre érvényes (nem csak a témára): a szabály hatóköre üres – a kérdés a témánál marad nyilvántartva */
  general: z.boolean().default(false),
});
export const AutonomyIngest = z.object({
  shadow: z.array(ShadowItem).max(30).default([]),
  calibration: z.array(CalibItem).max(60).default([]),
  chatAnswers: z.array(ChatAnswer).max(60).default([]),
});
export async function ingestAutonomy(input: z.infer<typeof AutonomyIngest>, keyId: string) {
  const shadow = [];
  for (const it of input.shadow) shadow.push({ testId: it.testId, ...(await ingestShadowItem(it)) });
  let questions = 0;
  const perCat = new Map<string, number>();
  for (const c of input.calibration) {
    if ((perCat.get(c.category) ?? 0) >= 15) continue;                  // témánként egyszerre legfeljebb 15
    const dup = await q1(`SELECT 1 FROM calibration_questions WHERE category = $1 AND lower(question) = lower($2)`, [c.category, c.question]);
    if (dup) continue;
    await q(`INSERT INTO calibration_questions (category, question, options) VALUES ($1,$2,$3)`, [c.category, c.question, JSON.stringify(c.options)]);
    perCat.set(c.category, (perCat.get(c.category) ?? 0) + 1); questions++;
  }
  if (perCat.size) await q(`UPDATE calibration_requests SET status = 'kesz' WHERE status = 'var' AND category = ANY($1)`, [[...perCat.keys()]]);
  const answers = input.chatAnswers.length ? await ingestChatAnswers(input.chatAnswers, keyId) : [];
  await audit({ action: 'ingest_autonomy', entityType: 'ingest_key', entityId: keyId, details: { shadow: shadow.length, shadowOk: shadow.filter((s) => s.ok).length, questions, chatAnswers: answers.length } });
  return { shadow, questions, chatAnswers: answers };
}

/**
 * A chatben adott válaszok: a betöltési kulcs gazdájának nevében rögzítjük (a kérdés + a választott válasz + a szabály).
 * Admin kulcsánál a szabály rögtön aktív közös szabály (Dani döntése, 2026-12-14 – tudatos eltérés a „csak az appban hagyja jóvá” menettől);
 * nem admin kulcsánál csak javaslat. Ugyanaz a szabályszöveg nem kerül be kétszer. A közös szabály újraindítja a számlálást a témájában (minden levélre szóló szabály: minden témában).
 */
async function ingestChatAnswers(items: z.infer<typeof ChatAnswer>[], keyId: string) {
  const owner = await q1<Who>(`SELECT u.id, u.role FROM ingest_keys k JOIN users u ON u.id = k.created_by WHERE k.id = $1 AND u.active`, [keyId]);
  if (!owner) return items.map((it) => ({ question: it.question, ok: false, reason: 'A betöltési kulcs gazdája nem aktív felhasználó.' }));
  const out: { question: string; ok: boolean; ruleId?: string; status?: string; reason?: string }[] = [];
  for (const it of items) {
    const dup = await q1(`SELECT 1 FROM reply_rules WHERE kind = 'vallalati' AND status IN ('aktiv', 'javaslat') AND lower(text) = lower($1)`, [it.rule]);
    if (dup) { out.push({ question: it.question, ok: false, reason: 'Ez a szabály már megvan.' }); continue; }
    const ruleId = await createRule(owner, { text: it.rule, scope: it.general ? '' : CAT_LABEL[it.category], exceptions: '', kind: 'vallalati' });
    const st = (await q1<{ status: string }>(`SELECT status FROM reply_rules WHERE id = $1`, [ruleId]))!.status;
    await q(`INSERT INTO calibration_questions (category, question, options, answer, rule_id, status, answered_by, answered_at) VALUES ($1,$2,$3,0,$4,'megvalaszolva',$5,now())`,
      [it.category, it.question, JSON.stringify([{ label: it.answer, rule: it.rule }]), ruleId, owner.id]);
    await audit({ userId: owner.id, action: 'calibration_answered_in_chat', entityType: 'reply_rule', entityId: ruleId, details: { category: it.category, status: st, keyId } });
    out.push({ question: it.question, ok: true, ruleId, status: st });
  }
  return out;
}

/** A chat választerv-betöltésénél: a tervezet kategóriája (null = nem rutin → ember dönt). */
export async function setDraftCategory(threadId: string, category: Category | null, draftId?: string) {
  // QA 2026-12-18: ha megvan, csak arra a tervezetre, amelyet a chat most írt (ha közben másik lett az aktív, az nem kap témát)
  if (draftId && category) await q(`UPDATE drafts SET auto_category = $2 WHERE id = $1 AND status = 'aktiv'`, [draftId, category]);
  else await q(`UPDATE drafts SET auto_category = $2 WHERE thread_id = $1 AND status = 'aktiv'`, [threadId, category]);
}

// ---------------------------------------------------------------------------------------------
// AUTO küldés (worker, percenként) és szúrópróba
// ---------------------------------------------------------------------------------------------
/**
 * Csak a chat (Claude) által kifejezetten megadott kategória számít. Az emlékeztető (source = 'utankovetes') sem kap magától kategóriát:
 * a worker sablon-emlékeztetőt készít minden levelezésre, ahol mi írtunk utoljára – elutasításra, „jelentkezünk”-re, pénzügyi tárgyalásra is –,
 * ezért csak az mehet ki magától, amit a chat átnézett, és rutinnak jelölt (autoCategory = "utankovetes"). Javítva 2026-12-15.
 */
const AUTO_CAT = `d.auto_category`;
/** A várakozó tervezetek köre (válaszra váró levelezés vagy emlékeztető). Hogy közülük melyik mehet ki magától, azt az autoBlockReasons dönti el. */
const SCOPE = `d.status = 'aktiv' AND t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal'
  AND (t.state = 'valaszra_var' OR (d.source = 'utankovetes' AND t.state NOT IN ('kesobbre', 'nem_igenyel')))`;   // későbbre tett / lezárt levelezés emlékeztetője sem (2026-12-17)

/** Ok-kódok: miért nem megy ki magától egy tervezet (ugyanaz dönt a küldésről és a kijelzésről – „Miért nem ment ki magától?”). */
export const AUTO_BLOCK_LABEL = {
  nincs_tema: 'A Claude nem sorolta rutin témába – ember dönt.',
  tema_ki: 'Ez a téma nincs önállóra kapcsolva.',
  kockazat: 'Kockázati jelölés (pl. jogi, szerződés, vállalás).',
  jogi: 'Szerződés, NDA vagy kizárólagosság szerepel a levélben, a tárgyában vagy a mellékletében – ember dönt.',
  penzugy: 'Pénzügyi tartalom a válaszunkban (összeg, díj, előleg, finanszírozás…), vagy creator-kérdésnél / tesztelés utáni visszajelzésnél összeg, díj a bejövő levélben.',
  hatarido: 'Döntési határidő van benne.',
  ai_hiba: 'Tartalék szöveg (AI-hiba).',
  kezi: 'Kézi vagy kézzel átírt tervezet – csak ember küldheti el.',
  nem_kell_valasz: '„Nem igényel választ” javaslat.',
  ai_var: 'AI-feldolgozásra vár.',
  futo_projekt: 'Futó projekt (tárgyalás) levelezése – mindig ember dönt.',
  coach: 'Nyitott „Mit változtassak?” kérés.',
  coach_nincs: 'Átírást kértél („Mit változtassak?”), de nem készült új változat – a régi szöveg magától nem megy ki.',
  teszt_level: 'A teszt után döntöttél, és az arról szóló levél még nem ment ki – amíg az nem megy el, más levél sem megy ki magától.',
  mar_nem_kell: 'A játékra „Nem kell” döntés született, de ez a levél nem elutasítás vagy lezárás – ember dönt.',
  leiratkozas: 'A partner leiratkozást kérhetett – előbb döntsd el (Beállítások → Leiratkozott címek).',
  spam_gyanu: 'Spam- vagy kétes-gyanú (a Claude jelezte) – ember dönt.',
  szabaly_utkozes: 'Két közös szabály ellentmond egymásnak ebben a témában – amíg nem döntesz róla (Levelek → Szabályok), nem megy ki magától.',
  nincs_elutasitasi_alap: 'Elutasítás, de a Publisher Score szerint az első szűrés nem bukott el biztosan (vagy „Kell” döntés van) – ember dönt.',
  lezaras_feltetel: 'Lezárás, de a feltételei nem teljesülnek (nincs ellenőrzött indoklás, vagy a játékot már tesztelték, „Kell” döntés van, kipróbálatlan build, illetve az első szűrésen átment) – ember dönt.',
  folytatas_feltetel: 'Folytató válasz, de a feltételei nem teljesülnek (a játékot már tesztelték, „Kell” döntés van, négy ilyen levél már kiment, vagy a válasz ígéretet, időpontot tartalmaz) – ember dönt.',
  build_elobb_feltetel: '„Előbb Steam- / Quest-build kell” válasz, de a feltételei nem teljesülnek (már van Steam- vagy Quest-build, a játékot már tesztelték, „Kell” döntés van, két ilyen levél már kiment, vagy a válasz nem kér Steam- / Quest-buildet) – ember dönt.',
  build_kiprobalatlan: 'Elutasítás, de a fejlesztő buildet / demót küldött vagy ígért, és még senki nem próbálta ki – előbb ki kell próbálni.',
  pont_var: 'Új játékbeküldés, még nincs Publisher Score – a pontozás után megy ki (különben a nem átmenő játéktól is anyagot kérnénk).',
  pont_regi: 'Elutasítás vagy tesztelés utáni visszajelzés, de a játék pontja még a régi számítás szerinti – az újrapontozás után dől el.',
  visszanyitva: 'Kézzel visszanyitott levelezés – ember nyitotta vissza, ő nézi át.',
  qa_feltetel: 'Tesztelés utáni visszajelzés, de a feltételei nem teljesülnek (kritikus hiba, újrateszt, erősen eltérő tesztelői vélemény, szerződés / NDA / kizárólagosság / pénz a levelezésben, „Kell” döntés, nyitott tesztfeladat, vagy a Publisher Score azóta mást mond) – ember dönt.',
  qa_nem_kell: 'Tesztelés utáni „folytatjuk” levél, de az app „Nem kell”-t javasol (vagy már ez a döntés) – előbb te döntesz, hogy ne kapjon a fejlesztő két ellentétes választ.',
  proaktiv: 'Emlékeztető egy általunk kezdeményezett fejlesztő-megkeresésre (még nem válaszolt) – megkeresés soha nem megy ki magától, te küldöd el.',
  mar_megprobalta: 'Ezt a változatot már megpróbálta.',
  kuldes_folyamatban: 'Küldése folyamatban vagy már elküldve.',
  kuldes_sikertelen: 'Ennek a változatnak a jóváhagyott küldése nem sikerült – a levélnél „Újrapróbálás”.',
  kulcs_hibas: 'Új kulcsot kérünk a fejlesztőtől, mert a tesztelőnél a kapott nem működött – ember küldi el.',
  belso_tovabbitas: 'A levelet továbbítottad a csapatnak – a válasz a te jóváhagyásodra vár, magától nem megy ki.',
  quest_pcs: 'PC-s játék, de a válaszunk Quest-buildet kér – a Claude átírja, vagy írd át te.',
  huzas_tovabb: 'A Kiemelt lehetőségeknél a továbbvitelt választottad – elutasítás vagy lezárás ezért nem megy ki magától.',
  huzas_elutasit: 'A Kiemelt lehetőségeknél az elutasítást választottad – a levél a te döntésed szerint megy ki (addig visszavonható).',
  varakozas: 'Friss tervezet – a várakozási idő után megy ki.',
} as const;
export type AutoBlock = keyof typeof AUTO_BLOCK_LABEL;

type Candidate = { id: string; version: number; edited?: boolean; thread_id: string; subject: string; provider_thread_id: string; cat: Category | null; body: string; to_addrs: string[];
  last_message_id: string | null; risk_flags: string[]; tags: string[]; decision_deadline: string | null; ai_fallback: boolean; source: string; updated_at: string;
  no_reply_suggested: boolean; ai_pending: boolean; spam: boolean; futo: boolean; coach_open: boolean; tried_status: string | null; tried_message: string | null; sending: boolean;
  /** a játék legutóbbi Publisher Score-ja szerint az előszűrés nem ment át (az elutasítás téma feltétele) */
  prescreen_failed?: boolean;
  /** a fejlesztő buildet küldött / ígért, de még nincs emberi QA (Dani 2026-12-16) – elutasítás nem mehet magától */
  build_untested?: boolean;
  /** Dani 2026-12-22 („build_elobb” téma): van-e már Steam- / Quest-build, és hány ilyen levél ment már ki ebben a levelezésben */
  steam_quest_build?: boolean; build_asks?: number;
  /** Dani 2026-12-30: hány „folytatas” levél ment már ki ebben a levelezésben, és ez lenne-e az első levelünk */
  follow_sent?: number; first_reply?: boolean;
  /** a bejövő (utolsó) levél szövege – a jogi szavak szerveroldali ellenőrzéséhez (2026-12-17, 5A) */
  inbound_text?: string;
  /** minden bejövő levél a mi utolsó levelünk óta (2026-12-28: ha a partner két levelet ír, az elsőben lévő szerződés / pénzkérés is számít), és a mellékleteik neve, szövege */
  inbound_all?: string[]; attachment_names?: string[]; attachment_docs?: string[];
  /** „Mit változtassak?” kérés lezárult, de új változat nem lett belőle (2026-12-28) */
  coach_failed?: boolean;
  /** a teszt utáni döntés levele még nem ment ki */
  test_letter?: boolean;
  /** a legutóbbi kiadói döntés „Nem kell” (nem csak javaslat) */
  rejected?: boolean;
  /** eldöntetlen leiratkozási kérés a partnertől */
  optout_open?: boolean;
  /** lezárás (Dani 2026-12-18): a chat ellenőrzött indoklása; a játékhoz van-e beküldött emberi teszt; „Kell” döntés; a legutóbbi előszűrés */
  closing?: unknown; qa_tested?: boolean; kell?: boolean; prescreen?: string | null;
  /** nyitott szabály-ütközés érinti a témáját (Dani 2026-12-19: „álljon meg a küldés”) */
  rule_conflict?: boolean;
  /** új játékbeküldés (még nem írtunk nekik), amelyhez még egyáltalán nincs Publisher Score (2026-12-20) */
  unscored_pitch?: boolean;
  /** a legutóbbi pont régi szabályverziójú, és a chat még újraszámolja (2026-12-24) */
  stale_score?: boolean;
  /** ember nyitotta vissza („Visszasorolom”) – a chat későbbi átírása után sem megy ki magától (2026-12-20, átnézés) */
  reopened?: boolean;
  /** ember (vagy az app) már jóváhagyta ezt a verziót, de a küldés nem sikerült – nem próbálja percenként újra, és nem „folyamatban” (2026-12-20) */
  send_failed?: boolean;
  /** általunk kezdeményezett fejlesztő-megkeresés levelezése, amelyre még nem jött válasz (Dani 2026-12-20: utánkövetés az 5. és 12. napon – csak jóváhagyással) */
  dev_cold?: boolean;
  /** QA 2. rész (2026-12-20): a nyitott tesztelés utáni visszajelzés ítélete (ha van), van-e tiltó oka, és van-e nyitott / újrateszt tesztfeladat */
  qa_fb_verdict?: string | null; qa_fb_blocked?: boolean; qa_open?: boolean; nem_kell?: boolean;
  /** a Kiemelt lehetőségek húzásos döntése (2026-12-25) – élő választás */
  /** PC-s játék, de a válasz Quest-buildet kér (Dani 2026-12-26) */
  pc_quest?: boolean;
  /** az utolsó érdemi levél után belső továbbítás ment a csapatnak (2026-12-26) – ember foglalkozik vele, a válasz nem megy ki magától */
  forwarded?: boolean;
  lead_choice?: 'tovabb' | 'elutasit' | null;
  /** „Nem működik a kulcs” (2026-12-27): ez a tervezet az új kulcsot kérő levél */
  key_request?: boolean };

/** A közös utasítás is a levelezéshez tartozik: kijelölve, vagy cél nélkül (a Claude bármelyik nyitottat átírhatja). */
const COACH_FOR_THREAD = `(r.thread_id = t.id OR t.id = ANY(r.targets) OR (r.thread_id IS NULL AND cardinality(r.targets) = 0))`;
/** A partner levelei a mi utolsó levelünk óta (a legutolsó bejövő mindenképp; az utólag bekerült levél is – missed-inbound.ts). */
const NEW_INBOUND = `SELECT ni.id FROM mail_messages ni WHERE ni.thread_id = t.id AND ni.direction = 'in' AND (ni.id = t.last_inbound_id
  OR NOT EXISTS (SELECT 1 FROM mail_messages no WHERE no.thread_id = t.id AND no.direction = 'out' AND no.sent_at >= ni.sent_at AND no.created_at >= ni.created_at))`;

async function candidates(onlyDraft?: string): Promise<Candidate[]> {
  return q<Candidate>(
    `SELECT d.id, d.version, d.edited, d.thread_id, t.subject, t.provider_thread_id, ${AUTO_CAT} AS cat, d.body, d.to_addrs, t.last_message_id, d.risk_flags, d.tags, d.decision_deadline,
            d.ai_fallback, d.source, d.updated_at, coalesce(t.no_reply_suggested, false) AS no_reply_suggested, t.ai_pending_at IS NOT NULL AS ai_pending, (t.spam_verdict IS NOT NULL AND t.spam_decided IS NULL) AS spam,
            EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.kind = 'futo') AS futo,
            -- a közös utasítás (több levélre, vagy cél nélkül: bármelyik nyitottra) is ide tartozik (2026-12-28)
            EXISTS (SELECT 1 FROM coach_requests r WHERE r.status = 'var' AND ${COACH_FOR_THREAD}) AS coach_open,
            coalesce((SELECT NOT EXISTS (SELECT 1 FROM draft_versions v JOIN drafts vd ON vd.id = v.draft_id WHERE v.coach_request_id = r.id AND vd.thread_id = t.id) FROM coach_requests r
              WHERE (r.thread_id = t.id OR t.id = ANY(r.targets)) AND r.status IN ('kesz', 'hiba') AND r.created_at >= d.created_at ORDER BY r.created_at DESC LIMIT 1), false) AS coach_failed,
            EXISTS (SELECT 1 FROM qa_decisions qd WHERE qd.thread_id = t.id AND qd.coach_request_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'out' AND m.sent_at > qd.created_at)) AS test_letter,
            coalesce((SELECT pd.decision = 'nem_kell' AND NOT EXISTS (SELECT 1 FROM lead_choices l WHERE l.thread_id = t.id AND l.choice = 'tovabb' AND l.status = 'kesz' AND l.created_at > pd.created_at)
              FROM publisher_decisions pd WHERE pd.thread_id = t.id ORDER BY pd.created_at DESC LIMIT 1), false) AS rejected,
            EXISTS (SELECT 1 FROM contact_optouts o WHERE o.status = 'javaslat' AND (o.thread_id = t.id OR EXISTS (SELECT 1 FROM unnest(d.to_addrs || d.cc_addrs) x
              WHERE o.pattern = lower(x) OR o.pattern = '@' || split_part(lower(x), '@', 2)))) AS optout_open,
            s.status AS tried_status, s.message AS tried_message,
            (coalesce((SELECT ps.prescreen = 'nem_ment_at' FROM publisher_scores ps WHERE ps.thread_id = t.id ORDER BY ps.created_at DESC LIMIT 1), false)
              AND coalesce((SELECT pd.decision <> 'kell' FROM publisher_decisions pd WHERE pd.thread_id = t.id ORDER BY pd.created_at DESC LIMIT 1), true)) AS prescreen_failed,
            EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND j.status IN ('sorban','kuldes_alatt','ellenorzes_alatt','elkuldve')) AS sending,
            EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = d.id AND a.draft_version = d.version AND j.status = 'sikertelen') AS send_failed,   -- QA 2026-12-19: ember már jóváhagyta ezt a verziót, de nem ment ki → nem próbálja percenként újra
            coalesce((SELECT left(m.body_text, 20000) FROM mail_messages m WHERE m.id = t.last_inbound_id), '') AS inbound_text,
            coalesce((SELECT array_agg(left(m.body_text, 20000) ORDER BY m.sent_at) FROM mail_messages m WHERE m.id IN (${NEW_INBOUND})), '{}') AS inbound_all,
            coalesce((SELECT array_agg(a->>'name') FROM mail_messages m, jsonb_array_elements(m.attachments) a WHERE m.id IN (${NEW_INBOUND})), '{}') AS attachment_names,
            coalesce((SELECT array_agg(left(x.text, 60000)) FROM attachment_texts x WHERE x.status = 'kesz' AND x.message_id IN (${NEW_INBOUND})), '{}') AS attachment_docs,
            d.closing,
            (SELECT count(*)::int FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts x ON x.id = a.draft_id
              WHERE x.thread_id = t.id AND j.status = 'elkuldve' AND coalesce(a.auto_category, x.auto_category) = 'build_elobb') AS build_asks,
            (SELECT count(*)::int FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts x ON x.id = a.draft_id
              WHERE x.thread_id = t.id AND j.status = 'elkuldve' AND coalesce(a.auto_category, x.auto_category) = 'folytatas') AS follow_sent,
            NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'out') AS first_reply,
            EXISTS (SELECT 1 FROM qa_reports r JOIN qa_assignments qa ON qa.id = r.assignment_id WHERE r.game_id = t.game_id AND qa.status IN ('submitted', 'reviewed')) AS qa_tested,
            coalesce((SELECT pd.decision = 'kell' FROM publisher_decisions pd WHERE pd.thread_id = t.id ORDER BY pd.created_at DESC LIMIT 1), false) AS kell,
            (SELECT ps.prescreen FROM publisher_scores ps WHERE ps.thread_id = t.id ORDER BY ps.created_at DESC LIMIT 1) AS prescreen,
            (t.is_pitch AND t.category = 'normal' AND NOT t.internal AND NOT EXISTS (SELECT 1 FROM publisher_scores ps WHERE ps.thread_id = t.id)
              AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'out')) AS unscored_pitch,
            ${STALE_SCORE_SQL} AS stale_score,
            coalesce(t.state_overridden, false) AS reopened,
            EXISTS (SELECT 1 FROM qa_key_problems kp WHERE kp.draft_id = d.id) AS key_request,
            EXISTS (SELECT 1 FROM dev_outreach o WHERE o.provider_thread_id = t.provider_thread_id AND o.status = 'elkuldve') AS dev_cold,
            (coalesce((SELECT pd.decision = 'nem_kell' FROM publisher_decisions pd WHERE pd.thread_id = t.id ORDER BY pd.created_at DESC LIMIT 1), false)
              OR EXISTS (SELECT 1 FROM publisher_proposals pp WHERE pp.thread_id = t.id AND pp.status = 'nyitott' AND pp.proposal = 'nem_kell')) AS nem_kell,
            (SELECT f.verdict FROM qa_feedback f WHERE f.thread_id = t.id AND f.status = 'var' ORDER BY f.created_at DESC LIMIT 1) AS qa_fb_verdict,
            coalesce((SELECT cardinality(f.blocks) > 0 FROM qa_feedback f WHERE f.thread_id = t.id AND f.status = 'var' ORDER BY f.created_at DESC LIMIT 1), false) AS qa_fb_blocked,
            (EXISTS (SELECT 1 FROM qa_assignments x WHERE x.game_id = t.game_id AND x.status IN ('assigned', 'in_progress'))
              OR coalesce((SELECT x.status FROM qa_assignments x WHERE x.game_id = t.game_id AND x.status <> 'cancelled' ORDER BY x.created_at DESC LIMIT 1), '') = 'retest_required') AS qa_open,
            (SELECT l.choice FROM lead_choices l WHERE l.thread_id = t.id AND (l.choice = 'tovabb' AND l.status = 'kesz' OR l.choice = 'elutasit' AND l.status IN ('level_keszul', 'varakozik', 'kuldes')) LIMIT 1) AS lead_choice
       FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
       LEFT JOIN auto_sends s ON s.draft_id = d.id AND s.draft_version = d.version
      WHERE ${SCOPE} AND ($1::uuid IS NULL OR d.id = $1) ORDER BY d.ready_at`, [onlyDraft ?? null]).then(async (rows) => {
    const untested = await buildUntested(rows.filter((r) => r.cat === 'elutasitas' || r.cat === 'lezaras').map((r) => r.thread_id));
    const accepted = await steamQuestBuildThreads(rows.filter((r) => r.cat === 'build_elobb').map((r) => r.thread_id));
    const pcOnly = await pcOnlyThreads(rows.filter((r) => asksQuest(r.body)).map((r) => r.thread_id));
    const conflictCats = await conflictCategories();
    const forwarded = await forwardedThreads(rows.map((r) => r.thread_id), (await getSendConfig()).fromAddress);
    return rows.map((r) => ({ ...r, forwarded: forwarded.has(r.thread_id), build_untested: untested.has(r.thread_id), steam_quest_build: accepted.has(r.thread_id), pc_quest: pcOnly.has(r.thread_id), rule_conflict: !!r.cat && conflictCats.has(r.cat) }));
  });
}

/**
 * Creator díjat / fizetést kér-e (QA 2026-12-18). Szándékosan szűk: a médiakit százalékai (pl. „65% US audience”) és a nézettségi számok NEM számítanak –
 * csak pénznem melletti összeg, ill. díj / fizetés / szponzoráció szó.
 */
export function creatorAsksMoney(text: string): boolean {
  return /(?:[€$£]\s?\d|\d[\d.,]*\s?(?:[€$£]|eur\b|usd\b|gbp\b|huf\b|ft\b|dollars?\b|euros?\b))|(?<![\p{L}])(fees?|rate cards?|(?:my|our) rates?|paid|payments?|pay|sponsor(ed|ship|ships)?|compensation|invoice|budget|díj\p{L}*|fizet\p{L}*|szponz\p{L}*)(?![\p{L}])/iu.test(text);
}

/** Ennyi „előbb Steam- / Quest-build kell” levél mehet ki egy levelezésben magától (utána ember dönt, pl. lezárásról). */
export const BUILD_ASK_MAX = 2;
/** Ennyi „folytatas” levél mehet ki egy levelezésben magától (Dani 2026-12-30) – utána ember nézi meg, hova tart. */
export const FOLLOW_MAX = 4;
/** Első levelünk (Dani 2026-12-30: „build kérése; ha kaptunk, akkor köszönjük, teszteljük és jelentkezünk”): a bejövő levél pénz- / szerződésszava nem állítja meg, ha a mi válaszunk semleges. */
const FIRST_NEUTRAL = new Set<Category>(['elso_pitch', 'store_link', 'koszono']);

/** „Nem kell” döntés után magától csak ilyen levél mehet (2026-12-28: köszönő / anyagot kérő levél ellentmondana a döntésnek). */
const AFTER_REJECT = new Set<Category>(['elutasitas', 'lezaras', 'nemleges', 'qa_visszajelzes']);   // a tesztelés utáni „folytatjuk”-ot a qa_nem_kell állítja meg

/** Miért nem megy ki magától (üres = kimehet). A várakozási idő külön kód, hogy a kijelzés megkülönböztesse a végleges akadálytól. */
export function autoBlockReasons(d: Candidate, activeCats: Category[], graceMinutes: number, now = new Date()): AutoBlock[] {
  const r: AutoBlock[] = [];
  if (d.tried_status) r.push('mar_megprobalta');
  if (d.sending) r.push('kuldes_folyamatban');
  if (d.send_failed) r.push('kuldes_sikertelen');
  if (!d.cat) r.push('nincs_tema');
  else if (!activeCats.includes(d.cat)) r.push('tema_ki');
  if (d.risk_flags.length) r.push('kockazat');
  // Dani 2026-12-22: build nélküli üzleti kérdésnél („build_elobb”) a bejövő levél jogi szavai nem állítanak meg – nem tárgyalunk, csak buildet kérünk;
  // aláírandó szerződésnél / NDA-nál továbbra is ember dönt, és a mi válaszunkban ilyen szó itt sem lehet
  // 2026-12-28 (működési átnézés): nem csak a legutolsó levél szövege – minden levele a mi utolsó levelünk óta, a tárgy, a mellékletek neve és szövege is
  const inbound = [...(d.inbound_all?.length ? d.inbound_all : [d.inbound_text ?? '']).map(stripQuoted)].join('\n');
  const around = [d.subject ?? '', ...(d.attachment_names ?? [])].join('\n');
  // Dani 2026-12-30: az első levelünknél ugyanígy – de ígéret, időpont a válaszban ilyenkor sem lehet, és aláírandó iratnál ember dönt
  const first = !!d.first_reply && !!d.cat && FIRST_NEUTRAL.has(d.cat), neutralFirst = first && !commits(d.body);
  if ((d.cat === 'build_elobb' || neutralFirst ? legalTerms(d.body) || asksToSign(inbound) || asksToSign(around) : legalTerms(d.body, inbound, around)) || documentLegal(d.attachment_docs ?? [])) r.push('jogi');
  // elutasításnál és köszönő levélnél csak a mi szövegünkben lévő pénzügyi szó / összeg állít meg (Dani 2026-12-16: A, B) – a bejövő
  // pénzügyi kérésre ilyenkor nem válaszolunk érdemben (nemet mondunk, ill. „az értékelés után beszélünk”), a döntés feladatként marad
  // QA 2026-12-18: rutin creator-kérdés „fizetés nélkül” (a téma leírása) – ha a creator összeget / díjat ír, ember dönt. (Első pitch / anyagbekérés:
  // Dani 2026-12-16 – a partner pénzkérése önmagában nem állítja meg, ha a válaszunk nem felel rá érdemben.)
  if (d.cat === 'folytatas' || neutralFirst ? moneyOfferBeyondDeferral(d.body) : d.cat === 'elutasitas' || d.cat === 'koszono' || d.cat === 'build_elobb' ? moneyOffer(d.body) : autoMoneyBlocked(d.body, d.tags) || (d.cat === 'creator_rutin' && creatorAsksMoney(inbound)) || (d.cat === 'qa_visszajelzes' && moneyOffer(inbound))) r.push('penzugy');
  if (d.cat === 'elutasitas' && !d.prescreen_failed) r.push('nincs_elutasitasi_alap');
  if (d.cat === 'elutasitas' && d.build_untested) r.push('build_kiprobalatlan');
  if (d.cat === 'folytatas' && (d.first_reply || d.qa_tested || d.kell || (d.follow_sent ?? 0) >= FOLLOW_MAX || commits(d.body))) r.push('folytatas_feltetel');
  if (d.cat === 'build_elobb' && (d.steam_quest_build || d.qa_tested || d.kell || (d.build_asks ?? 0) >= BUILD_ASK_MAX || !/\b(steam|quest)\b/i.test(d.body))) r.push('build_elobb_feltetel');
  // 2026-12-20: a chat egy futáson belül előbb írja a választ, utána pontoz – az első pitch-válasz ne menjen ki a pont előtt
  // (ha a játék nem megy át az első szűrésen, a chat a következő futásban elutasításra írja át). Csak az első válasznál (még nem írtunk nekik), ha SOHA nem volt pontja;
  // az újrapontozás (új levél, új szabályverzió) nem tartja vissza. Nem játékról szóló nemleges válasznál és saját emlékeztetőnél nem számít.
  if (d.unscored_pitch && d.cat && d.cat !== 'nemleges' && d.cat !== 'utankovetes') r.push('pont_var');
  // 2026-12-24: elutasítás / tesztelés utáni visszajelzés csak a mostani szabályverzió szerinti pont alapján mehet ki magától
  if (d.stale_score && (d.cat === 'elutasitas' || d.cat === 'qa_visszajelzes')) r.push('pont_regi');
  if (d.reopened) r.push('visszanyitva');
  if (d.forwarded) r.push('belso_tovabbitas');
  if (d.pc_quest) r.push('quest_pcs');
  if (d.lead_choice === 'elutasit') r.push('huzas_elutasit');
  if (d.lead_choice === 'tovabb' && (d.cat === 'elutasitas' || d.cat === 'lezaras' || (d.cat === 'qa_visszajelzes' && d.qa_fb_verdict === 'nem_folytatjuk'))) r.push('huzas_tovabb');
  if (d.rejected && d.cat && !AFTER_REJECT.has(d.cat)) r.push('mar_nem_kell');
  if (d.test_letter) r.push('teszt_level');
  // proaktív fejlesztő-megkeresés: amíg nem válaszolt, az emlékeztető is megkeresés – soha nem megy ki magától (CLAUDE.md: megkeresés soha nem automatikus)
  if (d.dev_cold) r.push('proaktiv');
  // Dani 2026-12-18: lezárás csak a játék kipróbálása előtt, ellenőrzött indoklással; „Kell”, kipróbálatlan build vagy átment előszűrés esetén ember dönt
  if (d.cat === 'lezaras' && (!d.closing || d.qa_tested || d.kell || d.build_untested || d.prescreen === 'atment')) r.push('lezaras_feltetel');
  // QA 2. rész (Dani 2026-12-20: „Magától megy ki”): a tesztelés utáni visszajelzés csak nyitott, tiltó ok nélküli visszajelzésnél, ha a legutóbbi
  // előszűrés még mindig ugyanazt mondja (átment → folytatjuk, nem ment át → most nem folytatjuk), nincs „Kell” döntés és nincs nyitott / újrateszt feladat.
  // Ha a visszajelzésnek tiltó oka van (kritikus hiba, eltérés, jogi / pénz, „Kell”), a szál más témájú tervezete (pl. elutasítás) sem megy ki magától.
  if ((d.cat === 'qa_visszajelzes' && (!d.qa_fb_verdict || d.qa_fb_blocked || d.kell || d.qa_open
      || d.prescreen !== (d.qa_fb_verdict === 'folytatjuk' ? 'atment' : 'nem_ment_at'))) || (d.cat !== 'qa_visszajelzes' && d.qa_fb_blocked)) r.push('qa_feltetel');
  // 2026-12-25 (átnézés): 60 és 80 pont között a tesztelés után „folytatjuk” menne ki, miközben a végső kapu „Nem kell”-t javasol – ilyenkor ember dönt
  if (d.cat === 'qa_visszajelzes' && d.qa_fb_verdict === 'folytatjuk' && d.nem_kell) r.push('qa_nem_kell');
  if (d.decision_deadline) r.push('hatarido');
  if (d.ai_fallback) r.push('ai_hiba');
  if (d.key_request && !d.edited) r.push('kulcs_hibas');
  else if (d.source === 'kezi' || d.edited) r.push('kezi');                // ember írta vagy átírta: soha nem megy ki magától (2026-12-17)
  if (d.no_reply_suggested) r.push('nem_kell_valasz');
  if (d.ai_pending) r.push('ai_var');
  if (d.futo) r.push('futo_projekt');
  if (d.coach_open) r.push('coach');
  else if (d.coach_failed) r.push('coach_nincs');
  if (d.optout_open) r.push('leiratkozas');
  if (d.spam) r.push('spam_gyanu');
  if (d.rule_conflict) r.push('szabaly_utkozes');
  if (!r.length && new Date(d.updated_at).getTime() > now.getTime() - graceMinutes * 60_000) r.push('varakozas');
  return r;
}

/** „Miért nem ment ki magától?” – a várakozó tervezetek és az okuk (Önállóság oldal; a chat is lekérheti).
 *  QA 2026-12-19: egy oldalbetöltésen belül egyszer számol (React cache – a workerben nincs gyorsítótár). */
export const autoWaiting = cache((): ReturnType<typeof autoWaitingRaw> => autoWaitingRaw());
async function autoWaitingRaw(now = new Date()): Promise<{ threadId: string; providerThreadId: string; subject: string; category: Category | null; categoryLabel: string | null;
  reasons: { code: AutoBlock; label: string }[]; lastTry: string | null; sendAt: string | null }[]> {
  const active = (await q<{ key: Category }>(`SELECT key FROM autonomy_categories WHERE mode = 'auto'`)).map((c) => c.key);
  const th = await getThresholds();
  return (await candidates()).map((d) => {
    const reasons = autoBlockReasons(d, active, th.graceMinutes, now);
    return {
      threadId: d.thread_id, providerThreadId: d.provider_thread_id, subject: d.subject, category: d.cat, categoryLabel: d.cat ? CAT_LABEL[d.cat] : null,
      reasons: reasons.map((code) => ({ code, label: AUTO_BLOCK_LABEL[code] })),
      lastTry: d.tried_status ? `${d.tried_status}: ${d.tried_message ?? ''}`.slice(0, 300) : null,
      // Dani 2026-12-20: a Ma oldal kártyáján „kb. N perc múlva magától kimegy” – a várakozási idő a tervezet utolsó (Claude-)átírásától számít
      sendAt: reasons.includes('varakozas') ? new Date(new Date(d.updated_at).getTime() + th.graceMinutes * 60_000).toISOString() : null,
    };
  });
}

const SKIP_CODES = new Set(['AUTO_CHANGED', 'ALREADY_APPROVED', 'VERSION_CONFLICT', 'PENDING_SEND', 'DRAFT_INACTIVE', 'NOT_FOUND']);
/**
 * 2026-12-20 (átnézés): az önálló küldés zár alatti utolsó ellenőrzése (send.ts) – UGYANAZ a szabálykészlet, mint a kiválasztásnál
 * (közben „Későbbre” tették, „Kell” döntés, szabály-ütközés, futó tárgyalás, QA, AI-feldolgozásra vár stb.). A várakozási idő itt már nem számít.
 */
export async function autoBlockNow(draftId: string): Promise<AutoBlock[]> {
  const active = (await q<{ key: Category }>(`SELECT key FROM autonomy_categories WHERE mode = 'auto'`)).map((c) => c.key);
  const d = (await candidates(draftId))[0];
  if (!d) return ['tema_ki'];
  return autoBlockReasons(d, active, 0).filter((r) => r !== 'varakozas');
}

/**
 * Dani 2026-12-27: ha ember hagy jóvá egy levelet, eltesszük, miért nem ment ki magától. Ha nem állná semmi útját (vagy csak a várakozási idő),
 * az ok „varakozas”: magától is kiment volna. Üres lista: nem megállapítható. A küldést soha nem akadályozhatja.
 */
export async function blockReasonsAtApproval(draftId: string): Promise<AutoBlock[]> {
  try {
    const active = (await q<{ key: Category }>(`SELECT key FROM autonomy_categories WHERE mode = 'auto'`)).map((c) => c.key);
    const d = (await candidates(draftId))[0];
    if (!d) return [];
    const r = autoBlockReasons(d, active, 0);
    return r.length ? r : ['varakozas'];
  } catch (e) {
    console.error('[autonomy] a jóváhagyás oka nem állapítható meg:', (e as Error).message);
    return [];
  }
}

export async function autoSendTick(now = new Date()): Promise<{ sent: number; dry: number; rejected: number }> {
  const res = { sent: 0, dry: 0, rejected: 0 };
  const cats = await q<{ key: Category; dry_run: boolean; changed_by: string | null }>(`SELECT key, dry_run, changed_by FROM autonomy_categories WHERE mode = 'auto'`);
  if (!cats.length) return res;
  const th = await getThresholds();
  await ensureWeeklySample();
  const used = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM auto_sends WHERE created_at >= date_trunc('day', $1::timestamptz AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest' AND status <> 'elutasitva' AND NOT dry_run`, [now]))!.n;   // QA 2026-12-19: a próbaüzem nem fogyasztja az éles napi limitet
  let left = th.dailyLimit - used;
  if (left <= 0) return res;
  const active = cats.map((c) => c.key);
  const rows = (await candidates()).filter((d) => autoBlockReasons(d, active, th.graceMinutes, now).length === 0).slice(0, 20);
  for (const d of rows) {
    if (left <= 0) break;
    const cat = cats.find((c) => c.key === d.cat)!;
    const sample = Math.random() * 100 < th.samplePct;
    if (cat.dry_run) {
      await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, message, body, to_addrs, sample) VALUES ($1,$2,$3,$4,true,'proba',$5,$6,$7,$8)
               ON CONFLICT (draft_id, draft_version) DO NOTHING`, [d.cat, d.id, d.version, d.thread_id, 'Próbaüzem: nem küldtük el, ember dönt róla.', d.body, d.to_addrs, sample]);
      res.dry++; continue;
    }
    if (await emailStopped()) break;                                   // vészleállítás: nem rögzítünk semmit, később újrapróbálja
    if (!cat.changed_by) continue;
    // küldés előtt közvetlenül a postafiókból is megnézzük: ha jött új levél, amit az app még nem látott, nem megy ki – előbb a szinkron behozza (2026-12-28)
    if (await unseenInMailbox(d.thread_id)) continue;
    const r = await approveAndSend({ userId: cat.changed_by, draftId: d.id, version: d.version, expectedLastMessageId: d.last_message_id ?? '',
      idempotencyKey: 'auto' + d.id.replace(/-/g, '') + 'v' + d.version, mode: 'koteg', auto: d.cat! });
    if (r.code === 'STOPPED') break;
    // átmeneti hiba (pl. a Gmail-kapcsolat épp nem elérhető): nem rögzítjük „megpróbálta”-ként – a következő körben újra próbálja (2026-12-17)
    if (r.code === 'CONFIG') break;
    // QA 2026-12-18: átmeneti / közben megváltozott helyzet (pl. ember épp jóváhagyta, közben módosult, a feltételek megváltoztak) – nem rögzítjük
    // „megpróbálta”-ként, és nem számítjuk önálló küldésnek; a következő kör a friss állapot szerint dönt
    if (r.code && SKIP_CODES.has(r.code)) continue;
    // QA 2026-12-19: korábbi, ugyanilyen kulcsú jóváhagyás – a valódi küldési állapot számít (a sikertelen nem „elküldve”)
    const priorJob = r.status === 'mar_jovahagyva' && r.jobId ? (await q1<{ status: string }>(`SELECT status FROM send_jobs WHERE id = $1`, [r.jobId]))?.status ?? null : null;
    if (r.status === 'mar_jovahagyva' && priorJob !== 'sikertelen' && priorJob !== 'elkuldve') r.status = 'ellenorzes_alatt';
    else if (priorJob === 'sikertelen') r.status = 'sikertelen';
    const status = r.status === 'elkuldve' || r.status === 'mar_jovahagyva' ? 'elkuldve' : r.status === 'ellenorzes_alatt' ? 'ellenorzes_alatt' : r.status === 'sikertelen' ? 'sikertelen' : 'elutasitva';
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, job_id, message, body, to_addrs, sample) VALUES ($1,$2,$3,$4,false,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (draft_id, draft_version) DO NOTHING`, [d.cat, d.id, d.version, d.thread_id, status, r.jobId ?? null, r.message.slice(0, 300), d.body, d.to_addrs, sample && status !== 'elutasitva']);
    if (status === 'elutasitva') res.rejected++; else { res.sent++; left--; }
  }
  await ensureWeeklySample();                                          // a most rögzített levél is lehet a heti szúrópróba
  return res;
}

/** Hetente legalább egy szúrópróba, ha volt automatikus levél. */
async function ensureWeeklySample() {
  await q(`UPDATE auto_sends SET sample = true WHERE id = (SELECT id FROM auto_sends WHERE status <> 'elutasitva' AND created_at > now() - interval '7 days' ORDER BY created_at DESC LIMIT 1)
             AND NOT EXISTS (SELECT 1 FROM auto_sends WHERE sample AND created_at > now() - interval '7 days')`);
}

/** „AI megválaszolta” (és próbaüzemben „ezt küldte volna”) – az utolsó napok. */
export async function autoAnswered(days = 7) {
  return q<{ id: string; category: Category; thread_id: string; subject: string; dry_run: boolean; status: string; message: string; body: string; to_addrs: string[]; sample: boolean; sample_verdict: string | null; created_at: string }>(
    `SELECT s.id, s.category, s.thread_id, t.subject, s.dry_run, s.status, s.message, s.body, s.to_addrs, s.sample, s.sample_verdict, s.created_at
       FROM auto_sends s JOIN mail_threads t ON t.id = s.thread_id WHERE s.created_at > now() - make_interval(days => $1) ORDER BY s.created_at DESC LIMIT 100`, [days]);
}

/** Szúrópróba értékelése. Kritikus hiba → a kategória visszaáll jóváhagyásra, és az admin értesítést kap. */
export async function reviewSample(id: string, verdict: 'jo' | 'hiba' | 'kritikus', u: Who): Promise<{ paused: boolean }> {
  const s = await q1<{ category: Category; thread_id: string; sample_verdict: string | null; status: string }>(`SELECT category, thread_id, sample_verdict, status FROM auto_sends WHERE id = $1`, [id]);
  if (!s) throw new ConflictError('NOT_FOUND', 'Nincs ilyen automatikus levél.');
  if (s.sample_verdict) throw new ConflictError('ALREADY', 'Ezt már értékelték.');
  if (s.status === 'elutasitva') throw new ConflictError('BAD_INPUT', 'Ez nem ment ki (a küldés előtti ellenőrzés megállította).');
  await tx(async (c) => {
    await c.query(`UPDATE auto_sends SET sample = true, sample_verdict = $2, sample_by = $3, sample_at = now() WHERE id = $1`, [id, verdict, u.id]);
    await c.query(`INSERT INTO autonomy_cases (category, source, verdict, critical, thread_id, ref_id, decided_by) VALUES ($1,'szuroproba',$2,$3,$4,$5,$6) ON CONFLICT (source, ref_id) DO NOTHING`,
      [s.category, verdict === 'jo' ? 'jo' : verdict === 'hiba' ? 'modositott' : 'rossz', verdict === 'kritikus', s.thread_id, id, u.id]);
    await audit({ userId: u.id, action: 'auto_sample_reviewed', entityType: 'auto_send', entityId: id, details: { verdict } }, c);
  });
  if (verdict !== 'kritikus') return { paused: false };
  await q(`UPDATE autonomy_categories SET mode = 'jovahagyas', dry_run = true, note = $2, changed_by = $3, changed_at = now() WHERE key = $1`,
    [s.category, 'Kritikus hiba a szúrópróbában – automatikusan visszaállt jóváhagyásra.', u.id]);
  await audit({ userId: u.id, action: 'autonomy_auto_paused', entityType: 'autonomy_category', entityId: s.category, details: { sample: id } });
  const admins = (await q<{ id: string }>(`SELECT id FROM users WHERE active AND role = 'admin'`)).map((x) => x.id);
  const title = 'Önálló válaszolás leállítva', body = `Kritikus hiba a szúrópróbában (${CAT_LABEL[s.category]}). A téma visszaállt jóváhagyásra.`;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT unnest($1::uuid[]), $2, $3, '/levelek/onallosag'`, [admins, title, body]).catch(() => {});
  await pushToUsers(admins, { title, body, url: '/levelek/onallosag' }).catch(() => {});
  return { paused: true };
}

/** Romló teljesítmény: az utolsó 7 nap szúrópróbáiban legalább 2 hiba → javaslat a visszaállításra (nem kapcsol ki magától). */
export async function degradingCategories(): Promise<Category[]> {
  return (await q<{ category: Category }>(`SELECT category FROM auto_sends WHERE sample_verdict = 'hiba' AND sample_at > now() - interval '7 days' GROUP BY category HAVING count(*) >= 2`)).map((r) => r.category);
}

/** Ma: hány levél érkezett, hányat intézett az AI, hány vár emberi döntésre (a napi nézethez). */
export async function todayNumbers() {
  return (await q1<{ received: number; auto: number; waiting: number }>(
    `SELECT (SELECT count(*)::int FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE m.direction = 'in' AND NOT t.internal AND t.category = 'normal'
               AND m.sent_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest') AS received,
            (SELECT count(*)::int FROM auto_sends WHERE status IN ('elkuldve', 'ellenorzes_alatt')
               AND created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest') AS auto,
            (SELECT count(*)::int FROM mail_threads WHERE hidden_at IS NULL AND NOT internal AND category = 'normal' AND state = 'valaszra_var') AS waiting`))!;
}
