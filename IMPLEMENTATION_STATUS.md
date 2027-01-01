# Megvalósítási állapot – Publisher Agent V1.8

Mi működik ténylegesen, és mi hiányzik Dani V1.8-as leírásához képest.
A leírás nincs a repóban, mert a repó nyilvános. A fejezetszámok a leírásra utalnak.

**Állapotok**
- **kész**: megvan a kód, és teszt fedi.
- **részben**: egy része megvan.
- **nincs**: nincs a kódban.

Felmérve: 2026-12-10, ág `claude/keen-carson-05w184` (a 14. és 15.1 sor frissítve 2026-12-11). Kódolvasással készült; a jelölt pontokat szúrópróbával is ellenőriztem.
Tesztek: vitest 260/260, e2e 294/294 (`TZ=Europe/Budapest`).

| Fejezet | Állapot | Ami megvan (fájl) | Ami hiányzik |
|---|---|---|---|
| 3 Jogosultságok | részben | 5 szerep (Admin / Csapattag / Közreműködő / Olvasó / Tesztelő): `src/lib/permissions.ts`, `src/proxy.ts`, migráció 024, 032; teszt: `tests/roles-invite.test.ts`, `tests/qa.test.ts` | Marketing szerep, játékonkénti scope, döntési zár |
| 4.1 Ma nézet | részben | `src/lib/overview.ts`, `src/lib/summary.ts` (napi összefoglaló 08:30) | Pénzügyi, marketing és agent blokk |
| 4.2 Képernyők | részben | Levelek, Projektek, Játékok, Creatorok, Kampányok, Beállítások | QA, Social Inbox, Analytics, Döntések; worker-állapot és vészleállítás |
| 5 Gmail | részben (nagyrészt) | Szinkron, kétirányú olvasottság, küldés jóváhagyással: `src/lib/mail/*`, `src/lib/send.ts`. Márk alapból CC, BCC-re állítható; leiratkozási lista (21.); automatikus olvasottság (23.) | Globális „STOP levélküldés” kapcsoló |
| 5.1 / 5.4 AI Inbox, tömör nézet | részben | Kártyák, kötegelt küldés, „Van új?” összefoglaló: `src/lib/inbox.ts`, `src/lib/briefing.ts` | Az összes szűrőt nem ellenőriztem |
| 5.2 Beszélgetéses iteráció | nincs | – | Kártyánkénti AI-chat, szabálytanulás |
| 5.3 Betanítás → AUTO | részben | Csak jóváhagyásos mód; mérőszámok: `send.ts` `metrics()` | Kategóriánkénti pilot, AUTO mód |
| 5.5 Induló tanulókészlet | részben | Gmail-előzmény import (nem küld, megtartja az olvasottságot): `src/lib/history-import.ts` | Szabályjelöltek áttekintése |
| **5.6 V1.8 teljes válasz** | **kész** | `src/lib/placeholders.ts`, migráció 026, `src/lib/ai-pending.ts`; tesztek: `tests/v18-mail.test.ts`, `tests/placeholders.test.ts` | – |
| 6 Developer discovery | részben | Steam új / hamarosan listák, kézi link, CSV, duplikáció-szűrés: `src/lib/games/scout.ts` | A Quest-felderítés nincs bekapcsolva (nincs nyilvános lista) |
| 6.1 Adatbekérés | részben | Info- / demóra-várunk állapotok, `src/lib/draft-tags.ts` | Külön adatbekérő folyamat |
| 7 Market Intelligence | részben | Projektenkénti piacelemzés (a számok közvetlenül a forrásból jönnek): `src/lib/market/*`; teszt: `tests/market.test.ts` | Leadenkénti automatikus benchmark, release +7/+30/+90/+365, review-to-sales kalibráció |
| **7.1 Versenytársak** | **részben (új)** | Lásd lent | Lásd lent |
| **8 QA** | **részben (D1 + D2 Slack, élesben)** | Lásd lent | AUTO-kiosztás, csatolmány (kép/videó), AI-összegzés; Slack éles próbája (Dani beállítása után) |
| 9 Pontszám, döntési kapuk | részben | 11 szempontú értékelés (`src/lib/evaluation.ts`); ötrészes pontszám lefedettséggel (`src/lib/games/util.ts`) | A leírás 7 dimenziója, döntési kapuk |
| 10 Pénzügy | részben | 3 forgatókönyves kalkulátor, verziózva: `src/lib/finance.ts`; 12 havi bontás + recoup (70.); marketingbüdzsé (71., élesben) | Az elköltött marketing még nem kerül be a kalkulátorba |
| 10.1 AI-költség | részben | Havi keret, vészfék, külső AI mód: `src/lib/ai/budget.ts` | Modulonkénti költségriport |
| 11 Creatorok | részben | YouTube/Twitch mérés, keresés, megkeresés napi max. 25-tel: `src/lib/creators/*`, `src/lib/outreach.ts`; **mély felderítés hivatalos API-val + YouTube-kereszthivatkozás (munkaágon, lásd lent)** | – |
| 12 Marketing | részben | Marketing Studio (brief, naptár, jóváhagyás): `src/lib/marketing.ts` | Életciklus-terv, büdzsé, 12.1 heti csomag |
| 13 Tartalomgyártás | nincs | – | Egész fejezet |
| **14 Social Inbox, analitika** | **részben** | Posztnapló + automatikus posztszámok (YouTube, Discord, X, Facebook, Instagram), mérföldkövek; Tartalmak kimutatás (67.); Social Inbox váz (72., élesben, PR #83): YouTube-kommentek kulccsal, többi kézi felvétel, Claude-javaslat, kézi átadás; lásd lent | Social Inbox: automatikus olvasás / küldés a többi platformon, központi AI-chat, mérőszámok; TikTok-letöltés |
| **15 Saját Steam/Meta adat** | **részben (új)** | Havi CSV-import, lásd lent | XLSX, kalibráció, előrejelzés vs. tény |
| **15.1 Folyamatos platformadat, AI-memória** | **részben** | Steam-eladás + kívánságlista napi letöltése (élesben, PR #33, #34); havi elemzés a kiment tartalmakkal (munkaágon); döntési napló: `src/lib/learning.ts` | Meta Quest-eladás szinkron, verziózott AI-memória |
| 16 Riport, feladatok | részben | Napi összefoglaló, csapat-digest (jóváhagyással), teendők | Heti játékriport, közös feladatkezelő |
| 20 Biztonság | részben | Titkosított titkok (`src/lib/secrets.ts`), szerveroldali beléptetés, audit napló; kétlépcsős belépés (TOTP); vészleállítás modulonként (levélküldés, költés, háttérfolyamatok, Slack) + háttérfolyamat-állapot – munkaágon (24.); AI-költség vészfék | Mentés-visszaállítási próba (Render), részletes monitoring (sorhossz, tárhely) |

## 7.1 Versenytársak – 1. rész (2026-12-10, élesben, PR #28)

**Hol:** a játék adatlapján (`/jatekok/[id]`) a „Versenytársak” rész.

**Kód**
- Logika: `src/lib/games/competitors.ts`
- Számítások: `src/lib/games/competitor-util.ts`
- API: `src/app/api/games/[id]/competitors/route.ts`
- Migráció: `027_competitors.sql`

**Működés**
- **Kézi lista:** cím alapján Steam-találatokat mutat, a felhasználó választ. Felvehető store-linkkel vagy csak névvel. Archiválás, újraaktiválás, sorrend, megjegyzés. Legfeljebb 15 aktív. Az app magától nem vesz fel versenytársat.
- **Egy adat, egyszer:** a versenytárs saját adatlapot kap (`origin = 'versenytars'`). Több saját játékhoz is tartozhat, a bolti adat mégis csak egyszer gyűlik. A Játékok listán alapból nem jelenik meg leadként.
- **Steam:** az összes értékelés, ezen belül a pozitív és a negatív darabszám külön. A pozitív % ezekből számolódik. A szűrő („összes nyelv, összes vásárlástípus”) és a forrás-URL rögzítve van.
- **Meta Quest:** csillag (1–5) és értékelésszám külön skálán. Forrás: vrdb.app (másodlagos).
- **Idősor:** naponta egy pillanatkép (a worker naponta egyszer frissít), plusz kézi „Adatok frissítése”. A 7 és 30 napos változás csak valódi korábbi pillanatképből számolódik.
- **Elavult jelzés:** ha egy frissítés nem sikerül, az előző érték marad, „elavult” jelzéssel és a hiba okával. Nem nullázódik.
- **„Hol állunk?” összesítés:** a saját játék és a versenytársak mediánja. Kvartilis 4 versenytárstól, percentilis 5-től. A Steam és a Meta nincs összevonva.
- **Felület:** platformszűrő (Mind / Steam / Meta). 360 és 390 px-en nincs vízszintes görgetés.

**Tesztek**
- `tests/competitors.test.ts`: 11 teszt.
- e2e: 14 új ellenőrzés.

## 7.1 Versenytársak – 2. rész: „Mit mondanak a játékosok?” (2026-12-10, élesben, PR #29)

**Hol:** a játék adatlapján, a Versenytársak alatt.

**Kód**
- Logika: `src/lib/games/review-analysis.ts`; Steam-értékelések: `steamReviewPage` (`src/lib/market/sources.ts`)
- Felület: `src/app/(app)/jatekok/[id]/PlayerVoice.tsx`
- Chat-végpontok: `GET /api/ingest/competitors/[id]` (minta), `POST /api/ingest/competitors` (eredmény); a `/api/ingest/pending` listázza a várakozókat
- Migráció: `029_competitor_reviews.sql`

**Működés**
- **Minta (az app gyűjti):** játékonként legfeljebb 20 friss ajánló + 20 friss nem ajánló + 10 „hasznos” Steam-értékelés, ismétlés nélkül. A játékos azonosítója (steamid) nem tárolódik.
- **Elemzés (a chat végzi, az app nem hív AI-t):** gombbal vagy hetente magától (worker) kér mintát; a chat a következő futásakor elemzi.
- **Ellenőrzés (az app):** csak a mintában lévő értékelés-azonosító számít; 20%-nál több nem létező azonosító → elutasítva. A darabszámot és az arányt az app számolja. A szabad szövegben a forrásban nem szereplő szám → elutasítva. Bizonyíték nélküli „van / nincs” funkció → „nem ismert”. Saját értékelés nélkül nincs „jobbak / gyengébbek”. Javaslat bizonyíték nélkül nem fogadható be. Dupla beküldés elutasítva.
- **Felület:** AI-összefoglaló jelöléssel; témák játékonként „x / n értékelés említi (%)”; idézet az értékelésből; kielégítetlen igények; funkció-mátrix; legfeljebb 5 javaslat Elfogad / Elutasít gombbal (csak rögzít, nem küld ki); „Miből készült?” lefedettség és korlátok.
- **Korlát:** a Meta Questhez nincs engedélyezett szöveges forrás, ezért abból nincs szöveges elemzés.

**Tesztek**
- `tests/review-analysis.test.ts`: 10 teszt. e2e: 10 új ellenőrzés.

## 7.1 Versenytársak – 3. rész: ár, trend, jelzések (2026-12-10, élesben, PR #30)

**Kód:** `src/lib/games/competitor-alerts.ts`, `src/lib/games/competitor-util.ts` (`windowPct`, `releaseAge`, `detectAlerts`), `steamAnnouncements` és `parseSteamDate` (`src/lib/market/sources.ts`); beállítás: `src/app/api/settings/competitor-alerts/route.ts`; migráció `030_competitor_trends.sql`.

**Működés**
- **Ár:** listaár és aktuális (akciós) ár külön mezőben, kedvezmény %-kal, idősorban (Steam, USD).
- **Utolsó 30 / 90 nap és összes:** az időablakos pozitív % a pillanatképek pozitív/negatív különbségéből (közelítés; negatív különbségnél nincs érték).
- **Trendvonal:** csak valódi pillanatképek, 30 nap / 90 nap / összes szűrővel.
- **Megjelenés óta +7 / +30 / +90 / +365 nap:** csak tűréshatáron belüli valódi pillanatképből (±1 / ±3 / ±7 / ±14 nap); nincs visszabecslés. A megjelenési nap a Steam-oldalról, csak napra pontos dátumból.
- **Hivatalos Steam-bejelentések:** a fejlesztő saját csatornája (frissítés, akció vagy hír), független oldalak nélkül; nyilvános Steam Web API, kulcs nélkül.
- **Jelzések** (admin + csapattag értesítés és push; külső félnek semmi): romlás / javulás (az utolsó 30 nap és az összesített % eltérése), megugró értékelésszám, új hivatalos bejelentés. Mintaméret-küszöb; ugyanarra 14 napon belül nincs ismétlés; első gyűjtéskor a régi bejelentésekről nincs jelzés. Küszöbök és ki/be: Beállítások → Versenytárs-jelzések (csak admin).
- **„Hol állunk?”:** felül a jelzések és a top 3 (nem elutasított) javaslat.

**Tesztek:** `tests/competitor-trends.test.ts` 8 teszt; e2e 10 új ellenőrzés.

**4. rész (2026-12-10, élesben, PR #31):** elfogadott javaslatból feladat a játékhoz tartozó projekt teendői közé (`actionToTodo`, migráció 031; projekt nélkül nem lehet, ismételt kérésre nem duplikál); a Ma oldalon az utolsó 7 nap fontos versenytárs-változása (romlás, javulás, megugrás – bejelentés nem). Tesztek: `tests/competitor-actions.test.ts` 2 teszt, e2e 2 új ellenőrzés.

**Még hiányzik a 7.1-ből**
- Közösségi média (YouTube, TikTok, Instagram, Facebook, Reddit, Discord) – csak engedélyezett forrásból, olvasási joggal (22. fejezet 8. fázis).
- Hasonló játékok javaslata (jóváhagyásra, nem automatikus felvétellel).
- Heti belső riport versenytárs-deltával (a 16. fejezet heti riportjával együtt).
- Meta Quest ár és szöveges értékelésszám: még nincs gyűjtve.

## 8. QA & Playtesting – D1, Slack nélkül (2026-12-10; élesben 2026-12-11, PR #32)

**Hol:** Játékok → **Tesztelés** fül (Admin, Csapattag); a Tesztelő csak ezt az egy fület látja. A játék adatlapján „Játékteszt (emberi)”.
**Kód:** `src/lib/qa.ts`, API `src/app/api/qa/**`, oldalak `src/app/(app)/teszteles/**`, migráció `032_qa_playtesting.sql`.

**Dani döntései (2026-12-10):** a tesztelők új fiókot kapnak (Tesztelő szerep, meghívóval); a kulcs kiadását Admin gombbal hagyja jóvá (ez indítja a Slack-üzenetet is – D2); teszt nélküli döntési szakasz egyelőre csak figyelmeztet, nem tilt.

**Működés**
- **Tesztelő szerep:** csak a saját feladatai (játék neve, brief, build, link, határidő, jóváhagyás után a kulcs, űrlap). Levelet, játék-adatlapot, projektet, pénzügyet, más tesztelő adatát nem látja (oldal és API is tiltva).
- **Kiosztás:** Admin vagy Csapattag, kézzel; alap határidő 3 munkanap; egy tesztelőnek egy játékhoz egyszerre egy nyitott feladata lehet. Állapot: kiosztva → folyamatban → beküldve → átnézve / újrateszt kell (vagy visszavonva).
- **Kulcstár (Admin és Csapattag – Dani döntése, 2026-12-11; a kiadás jóváhagyása csak Admin):** AES-256-GCM titkosítás; a felületen csak az utolsó 4 karakter; platform, build, lejárat, állapot (szabad / csatolva / kiadva / beváltva / visszavonva). A teljes kulcsot csak a kijelölt tesztelő látja, a jóváhagyás után, a saját nyitott feladatánál. Naplóba, értesítésbe, AI-ba nem kerül. Visszavont feladatnál a meg nem nézett kulcs újra szabad.
- **Űrlap:** 7 kötelező egész pont 1–10, erősségek, gyengeségek, hibák, javaslatok, összbenyomás, eszköz, játékidő, build, dátum, „ténylegesen játszottam” megerősítés, kritikus-probléma jelölő. Beküldés után nem módosítható és nem törölhető (adatbázis-trigger).
- **Összegzés:** QA-pont = a 7 pont átlaga × 10. Több tesztelőnél külön vélemények, dimenziónként medián és átlag, eltérés-jelzés (≥ 4 pont különbség – app-szabály, állítható).
- **Kritikus probléma:** értesítés a csapatnak; átengedés csak indoklással, egyébként újrateszt.
- **Emlékeztető (worker):** határidő előtti napon és aznap a tesztelőnek; lejártnál egyszer a tesztelőnek, a kiosztónak és az adminoknak (8–20 óra között).
- **Figyelmeztetés:** ha a játék finanszírozási / szerződéses tárgyalás vagy aktív együttműködés szakaszban van emberi teszt nélkül (adatlap és kézi szakaszváltás).

**Tesztek:** `tests/qa.test.ts` 9 teszt; e2e 16 új ellenőrzés (294 → 310).

## 8. QA – D2: Slack (2026-12-10; élesben 2026-12-11, PR #32; alapból próbaüzem, titok nélkül a Slack-végpontok 503-at adnak)

**Hol:** Beállítások → **Slack (játéktesztelés)** (csak Admin); a feladat oldalán „Slack (csak Admin)” blokk és „Vélemények a Slack-threadből”.
**Kód:** `src/lib/slack/*` (kliens, beállítás, üzenetek, kimenő sor, bejövő események, admin), végpontok `src/app/api/slack/events`, `src/app/api/slack/interactions`,
`src/app/api/settings/slack`; migráció `033_slack_qa.sql`; Slack-alkalmazás leírófájlja: `docs/slack-app-manifest.json`; beállítási lépések: `docs/SLACK-BEALLITAS.md`.

**Működés**
- **Indítás:** a kulcskiadás Admin-jóváhagyása (Dani döntése) tesz sorba **egy** főüzenetet; kulcs nélküli feladatnál „Küldés Slackre” gomb (Admin). Ismételt kattintás nem küld újat (egyedi kulcs a sorban).
- **Mi megy ki:** játék neve, platform, build-verzió, műfaj, határidő, kijelölt tesztelő (megemlítve, ha meg van adva a Slack-azonosítója), ellenőrzött store-link, „Megnyitás az appban” gomb.
  **Soha:** kulcs, build-letöltési link, pénzügyi / szerződéses adat. A thread első üzenete a 7 szempont + „Értékelés kitöltése” gomb.
- **Próbaüzem (alap):** semmi nem megy ki; a listában látszik, mit küldött volna. **Éles küldés** csak sikeres csatorna-ellenőrzés után kapcsolható be (bot-azonosítás, csatorna: privát-e; külső szervezettel megosztott csatornába nem küld). **STOP:** minden Slack-küldés szünetel, az app tovább működik.
- **Megbízhatóság:** kimenő sor a worker-ben 15 mp-enként; Slack-korlát (429) → később újra; elutasítás → legfeljebb 5 próba, utána „hiba”; ha nem tudható, kiment-e a főüzenet → „bizonytalan”, nincs vak újraküldés (Admin dönt). A thread-üzenetek megvárják a főüzenetet.
- **Állapot a főüzeneten:** kiosztva / folyamatban / beküldve / átnézve / újrateszt / visszavonva (a főüzenet frissül, nem új üzenet). Beküldéskor rövid visszaigazolás a threadbe (QA-pont, legerősebb és leggyengébb 2 szempont).
- **Bejövő:** csak aláírt Slack-kérés (5 perces időablak), csak a beállított workspace és csatorna, csak ismert QA-thread válaszai; bot-üzenet kihagyva; ugyanaz az esemény kétszer nem. A thread szövege **adat, nem utasítás**: pontot belőle nem számolunk, jogot, kulcsot nem ad. A kijelölt tesztelő megjegyzésére naponta legfeljebb egy visszakérdezés (töltse ki az űrlapot). Szerkesztésnél a régi szöveg a naplóba kerül, törlésnél jelölve.
- **Slack-űrlap:** az „Értékelés kitöltése” gombra csak a kijelölt, hozzárendelt tesztelőnek nyílik meg (másnak csak neki látszó üzenet). Hiba a mezőnél; a beírt adat piszkozatként megmarad (appban is folytatható). Előnézet → végleges beküldés; ha közben az appban változott, újra kell nyitni. Egy feladatra egy értékelés (Slackből vagy appból, a másik már nem küldhető be). A „ténylegesen játszottam” jelölést piszkozatból sem töltjük ki előre.
- **Felhasználók összerendelése:** Beállítások → Slack → „Kik ők Slackben?” (Slack-tagazonosító felhasználónként).

**Nincs még kipróbálva valódi Slackkel** (nincs token): a Slack felé menő hívásokat a tesztek rögzítik és ellenőrzik. A Block Kit elemek (legördülő, szám-, dátum-, jelölőnégyzet-mező) formátumát az első éles próbán érdemes megnézni.

**Tesztek:** `tests/slack.test.ts` 16 teszt (aláírás, próbaüzem, éles küldés, egy főüzenet, 429, bizonytalan eredmény, STOP, bejövő szűrők, jogosultság, előnézet, verzió, nincs dupla értékelés, a kulcs és a build-link sehol nincs a Slack-forgalomban); 2 szándékos hibával ellenőrizve, hogy a tesztek elkapják. vitest 285/285; e2e 8 új ellenőrzés (310 → 318).

**Még hiányzik a 8-ból:** AUTO-kiosztás (eszköz, tapasztalat, terhelés szerint), kép/videó csatolmány, AI-összegzés a véleményekről, QA-felvétel marketinghez.

## 15. Saját havi eladási adat – ami elkészült (2026-12-10, élesben, PR #28)

**Hol:** Beállítások → „Saját eladási adatok (Steam / Meta)”. A játék adatlapján a „Saját eladási adatok (bizalmas)” rész.
**Ki látja:** csak admin (az oldal, az adatlap része és az API is).

**Kód**
- Logika: `src/lib/own-data/index.ts`
- Feldolgozás: `src/lib/own-data/parse.ts`
- API: `src/app/api/own-data/route.ts`
- Migráció: `028_own_sales.sql`

**Működés**
- **Feltöltés:** CSV-fájl, vesszővel, pontosvesszővel vagy tabulátorral elválasztva. A nyers fájl változatlanul tárolódik (SHA-256), ugyanaz a fájl kétszer nem tölthető be.
- **Oszlopfelismerés:** az app felismeri az oszlopokat, de a leképezés átállítható. A tizedesjelet (pont vagy vessző) is felismeri, ez is átállítható. A deviza és a játék megadható a teljes fájlra.
- **Ellenőrzés soronként:**
  - ismeretlen vagy nem egyértelmű játék (azonos nevű játékok közül nem találgat);
  - értelmezhetetlen hónap vagy szám;
  - negatív érték;
  - deviza nélküli pénzösszeg;
  - ugyanaz a játék és hónap kétszer a fájlban.
  A hibás sor nem kerül be, és az oka látszik.
- **Összesítő sor** („Összesen”, „Total”): nem töltődik be. Az app összeveti a betölthető sorok összegével, és jelzi, ha eltér.
- **Meglévő adat:** egy másik fájl ugyanarra a hónapra kiegészíti az adatot (pl. a kívánságlista az eladásokat). Eltérő meglévő értéket csak külön jóváhagyással ír felül. A régi érték ilyenkor is megmarad (verzió). Eltérő devizánál hibát jelez, nem vált át.
- **Kézi javítás:** csak indoklással, új verzióként.
- **Ami nincs:** napi adat (havi adatból nem számol ki napit), devizaváltás, kitalált érték (a hiányzó mező üres marad).

**Tesztek**
- `tests/own-data.test.ts`: 10 teszt.
- e2e: 8 új ellenőrzés, köztük az, hogy Csapattag nem látja az adatot.

**Még hiányzik a 15-ből**
- XLSX közvetlenül: most Excelből CSV-be mentve kell feltölteni.
- Review-to-sales és wishlist-to-sales kalibráció.
- Előrejelzés és tény összevetése (+30 / +90 / +365 nap).
- Meta automatikus szinkron (15.1) – a Steam-rész kész (PR #33), lásd lent.

## 15.1 Saját Steam-eladások automatikus letöltése – élesben (2026-12-11, PR #33)

**Hol:** Beállítások → Saját eladási adatok → „Automatikus Steam-letöltés (napi)”. **Ki látja:** csak admin.
**Forrás:** Steamworks `IPartnerFinancialsService` (GetChangedDatesForPartner + GetDetailedSales), kulcs: `STEAM_FINANCIAL_API_KEY` (Render env, web + worker).

**Kód:** `src/lib/steam-financial.ts`, API `src/app/api/own-data/steam/route.ts`, felület `beallitasok/sajat-adatok/SteamAuto.tsx`, worker `steam()`, migráció `034_steam_financial.sql`.

**Működés**
- Naponta egyszer (vagy az Admin „Letöltés most” gombjára) lekéri, mely napok változtak a legutóbbi futás óta (highwatermark), és csak azokat tölti le.
- Egy nap minden lapját (max_id lapozás) letölti, és csak teljes letöltés után cseréli a nap régi sorait (nincs duplikáció, nincs félig betöltött nap).
- Egy nap hibája nem állítja meg a többit; 5 sikertelen próba után „sikertelen”, gombbal újra sorba állítható.
- Kulcs-, keret- (429) vagy hálózati hibánál a futás megáll, a highwatermark nem lép; hiba után óránként próbál újra.
- „Kapcsolat ellenőrzése”: egy olvasó hívás, semmit nem ment, nem léptet.
- Havi összesítő alkalmazásonként (USD, a Steam szerint: bruttó, visszatérítés, adó, nettó; darabszámok); a saját játékhoz a Steam appid (`game_links`) köti.
- A kulcs nem kerül adatbázisba, naplóba, hibaüzenetbe (kitakarva). Levelet nem küld, nem publikál.
- Elkülönül a kézi CSV-importtól (`sales_monthly`): a két forrás nem írja felül egymást.

**Élő ellenőrzés:** Dani 2026-12-11-én kipróbálta (kapcsolat + letöltés): működik.

**Kívánságlista (élesben, PR #34, 2026-12-11):** `GetAppWishlistReporting`, ugyanazzal a kulccsal; az appid-k a saját eladási sorokból (primary_appid).
- App első alkalommal: a Steam `app_min_date`-je mondja meg a kezdőnapot; onnan tegnapig napi lekérés (GMT szerinti nap), 10 percenként legfeljebb 200 hívás, amíg be nem éri.
- A tegnapi napot másnap újra lekéri (a Steam szerint a lezárt nap már nem változik). Hiányzó érték = null.
- Egy app hibája nem állítja meg a többit (6 óra múlva újra); kulcs-/keret-/hálózati hiba megállítja a futást (óránként újra).
- Megjelenés: a hónap kártyáján „Kívánságlista (N nap): +új · −törölt · megvásárolta · ajándék”; migráció `035_steam_wishlist.sql`.

**Havi elemzés a kiment tartalmakkal:** lásd lent (14.1 + 15.).

**Tesztek:** `tests/steam-financial.test.ts` 17 teszt (hamis Steam-szerverrel); e2e 7 ellenőrzés.

## 14.1 Kiment tartalmak (posztnapló) + havi elemzés – munkaágon (2026-12-11)

**Hol:** Játékok → **Tartalmak** fül (`/tartalmak`; Admin, Csapattag, Közreműködő szerkeszt, Olvasó lát); a játék adatlapján „Kiment tartalmak”;
Beállítások → Saját eladási adatok → **Havi elemzés** (csak admin, bizalmas). Beállítási leírás: `docs/TARTALOM-BEALLITAS.md`.

**Kód:** `src/lib/content/` (index.ts szerveroldal, shared.ts kliensbiztos konstansok), `src/lib/monthly-report.ts`, API `api/content`, `api/own-data/monthly` (admin),
`api/ingest/monthly` + `api/ingest/monthly/[id]` (betöltési kulccsal), oldalak `tartalmak/`, `beallitasok/sajat-adatok/havi-elemzes/`, migráció `036_content_posts.sql`, worker `steam()`.

**Posztnapló**
- Link → platform + poszt-azonosító (YouTube, TikTok, Instagram, Facebook, Reddit, X, Discord, egyéb); a követőkódokat levágja; ugyanaz a poszt kétszer nem vehető fel.
- Játékhoz kötés, cím, megjelenés napja; törlés csak a listából (a mérések megmaradnak, a platformon semmi nem változik).
- Kézi mérés: legalább egy szám, nemnegatív egész; az üres mező null (nem 0); nem lehet jövőbeli vagy a megjelenés előtti.
- Mérföldkövek: 1/3/7/14/30 nap – az N. nap utáni első mérés, legfeljebb N/2+1 nap késéssel; különben „—” (nem becsül).
- **YouTube automatikusan** (`YOUTUBE_API_KEY`, web + worker): naponta egyszer `videos.list` (statistics, 50 videó / hívás): nézés, lájk, komment;
  a cím (ha nincs kézi), formátum (≤180 s short / long / live) és megjelenés a YouTube-tól. Megosztást a YouTube Data API nem ad → null.
  Saját csatorna (`@nev`) megadásával az új feltöltések naponta bekerülnek (játék nélkül; a törölt nem jön vissza).
- **Discord / X / Facebook / Instagram automatikusan** (kód kész, a kulcsra vár; `src/lib/content/platforms.ts`; a végpontok a hivatalos leírásokból, 2026-12-11):
  Discord – saját bot (`DISCORD_BOT_TOKEN`): reakciók összege, a szál válaszai (szál nélkül null); X – `X_BEARER_TOKEN`, `public_metrics`,
  0,005 $ / poszt, naponta legfeljebb 50 poszt (`X_DAILY_MAX_POSTS`), csak 90 napnál fiatalabb; Facebook – `META_ACCESS_TOKEN` + `META_PAGE_ID`,
  /published_posts permalinkkel párosítva, reakció, komment (stream), megosztás, nézés, egyedi nézők; Instagram – ugyanaz a kulcs (vagy `META_IG_ACCESS_TOKEN`),
  shortcode alapján, insights (nézés, elérés, lájk, komment, megosztás, mentés), album esetén a média saját lájk/komment száma.
  Admin „Meta-kapcsolat ellenőrzése” gomb (lépésenként, nem ment). A kulcs kitakarva minden hibaüzenetben. Platform-dátum kézzel nem írható át.
- TikTok: a hozzáférésig kézi (a letöltés még nincs megírva). Reddit: kézi (új API-hozzáférés nincs).

**Havi elemzés (15. + 14.)**
- Az app számolja a tényeket: Steam-eladás appok szerint (nettó/bruttó USD, darab, visszaküldés, előző hónap, tavaly ugyanez, változás %, top 5 ország),
  kívánságlista (és változás), a hónapban kiment tartalmak hónap végi számai, „előtte 7 nap / utána 3 nap” napi új kívánságlistás átlag
  (csak teljes idősornál), a régebbi tartalmak havi nézésnövekedése, a CSV-importált havi adat. Lefedettség: betöltött napok száma.
- A szöveget a chat írja (`/api/ingest/pending` → `monthlyReports`); a lekéréskor a tények frissülnek. Az app minden számot ellenőriz
  (a tények értékeiből; azonosítók, linkek, időbélyeg számjegyei nem számítanak) – ismeretlen szám vagy appid → elutasítás, oka mentve.
- Próba-elemzés bármikor (egy hónapra egy váró próba; újrakérés a számait frissíti). Hivatalos: minden hónap 2-án (ha hétvége, az utána következő hétfőn), Budapest szerint 6 óra után
  az előző hónapra, egyszer (worker). Kész elemzés → értesítés + push csak adminoknak.
- Ok-okozatot nem állít; a javaslatok belső javaslatok, ember dönt.

**Tesztek:** `tests/content.test.ts` 11, `tests/monthly-report.test.ts` 9, `tests/content-platforms.test.ts` 10 (hamis szerverekkel); platform-letöltők mutációs próbája: 14/14; mutációs próba: 18-ból 17 elkapva
(a 18. egyenértékű: a hónap végi határt az SQL is levágja). e2e: havi elemzés, Tartalmak, adatlap, jogosultság (Csapattag 403). Teljes futás: vitest 337/337, e2e 348/348. Havi elemzés: platformonkénti tartalom-összesítő (az app adja össze, csak a mért posztokból; platformok között nincs összeg). Független kódátnézés (2026-12-11 este): 2 fontos + 4 kisebb hiba, mind javítva, tesztelve (X-keret körforgás, számellenőrzés érték szerint tizedesjellel, ismeretlen visszaküldés = null, csatorna-hiba utáni szünet, 300-as listakorlát jelzése, Facebook megosztási link tipp).

**Nyitott (Dani):** `YOUTUBE_API_KEY` a Renderben; Meta-app, TikTok Accounts API jelentkezés, X döntés, Discord bot.
Összevonás után: a reggeli (H–P) ütemezett feladat kiegészítése a havi elemzéssel; mivel hétvégén a hétfő a futás napja, külön futás nem kell.

## 11. Mély creator-felderítés (CLAUDE.md 4. pont) – munkaágon (2026-12-11 éjjel)
- **Felderítés hivatalos API-val, AI és költség nélkül** (`src/lib/influencers/discovery.ts`, migráció 037):
  - YouTube: videókeresés a kulcsszavakra (utolsó 90 nap); jelölt csak célhardveres videócímmel (ez a bizonyíték, linkkel). Utána hivatalos feliratkozó- és nézettségmérés.
  - Twitch: pontos nevű játékkategóriák havi legnézettebb VOD-jai és élő adásai; más nyelvű élő adás kimarad.
  - Cél csatornánként: VR 100 / PS VR2 50 / PC 100. Rangsor a meglévő pontozással, a legjobbak az Influencer-adatbázisba („már ismert” jelöléssel).
- **Lépésenként a workerben**, a YouTube napi keretén belül (alap: 80 keresés + 4000 egység; env-ben átírható). Ha elfogy, másnap folytatja.
  A keret hivatalos adatai (100 keresés külön keret, 10 000 egység, PT éjféli visszaállás) a Google leírásából, 2026-12-11.
- **YouTube-kereszthivatkozás TikTok / Instagram / X profiloknál:**
  - megerősített csak akkor, ha a YouTube-csatorna leírása a profil linkjére hivatkozik (ekkor számokkal);
  - ha csak a felhasználónév egyezik: „nem megerősített”, szám nélkül;
  - a forrásban talált YouTube-link csak visszahivatkozással számít;
  - 30 naponként újraellenőriz; külön napi keret (1000 egység). Megjelenik a listában és a CSV-ben.
- Felület: Creatorok → Keresés → „Mély felderítés” (Admin / Csapattag; kulcs nélkül tiltva, a szerver is 409-et ad); állapot a találati oldalon.
- Beállítás: `docs/CREATOR-FELDERITES.md` (Twitch-app lépései a hivatalos leírásból). Daninak kell: `YOUTUBE_API_KEY` (már a listán), `TWITCH_CLIENT_ID` + `TWITCH_CLIENT_SECRET`.
- Tesztek: `tests/influencer-discovery.test.ts` (10); teljes futás: vitest 347/347, e2e 353/353. 8 szándékos hibából mind a 8-at elkapják (címszűrő, visszahivatkozás, nem megerősített szám nélkül,
  keresési keret, élő adás nyelve, régi kereső elkülönítése, 30 napos újraellenőrzés, forrásbeli link). e2e: felderítés űrlapja kulcs nélkül, 409, PS VR2 cél, kereszthivatkozás megjelenítése.
- Korlátok:
  - a Twitch-követőszám alkalmazáskulccsal a leírás szerint nem biztos (ekkor „nem ismert”);
  - a „Gaming” kategóriaszűrőt nem használjuk (az azonosítója hivatalosan nincs megerősítve);
  - valódi kulccsal még nincs kipróbálva.

## 20. Kétlépcsős belépés (TOTP) – munkaágon (2026-12-12)
- **Mi készült** (migráció 038, `src/lib/mfa.ts`, leírás `docs/KETLEPCSOS-BELEPES.md`):
  - minden szerep bekapcsolhatja magának (Beállítások → Kétlépcsős belépés): QR-kód / app-link / kézi kulcs, megerősítés kóddal;
  - 10 egyszer használható tartalékkód; új tartalékkódok kérhetők; kikapcsolás jelszóval + kóddal;
  - belépés két lépésben: a jelszó után még nincs munkamenet, csak egy 5 perces, egyszer használható kihívás;
  - Admin: 2FA-jelvény felhasználónként, „kötelező a csapatnak” (előbb a saját 2FA kell), visszaállítás elveszett telefonnál;
  - vészhelyzeti parancs: `npm run user:mfa-reset -- --email …`.
- **Védelem:**
  - a kulcs titkosítva, a tartalékkódokból csak hash;
  - egy kód csak egyszer fogadható el;
  - körönként 5 hibás kód, felhasználónként 15 percen belül max. 10;
  - kötelező állapotban beállítás nélkül csak a beállító oldal és a saját fiók / értesítés API-ja érhető el (403 `MFA_SETUP`).
- Új függőség: `qrcode` (MIT) a QR-képhez.
- **Tesztek:**
  - `tests/mfa.test.ts` (17): RFC 6238 és RFC 4226 hivatalos tesztvektorok, folyamatok;
  - 14 szándékos hibából mind a 14-et elkapják;
  - teljes futás: vitest 364/364; e2e: bekapcsolás, belépés kóddal, rossz kód, kötelezővé tétel (Márk átirányítva, API 403), kikapcsolás tartalékkóddal.
- **Korlát:** valódi telefonos appal még nincs kipróbálva (a kódszámítás az RFC tesztvektorain ellenőrizve).

## 21. Leiratkozási lista (opt-out) – munkaágon (2026-12-12)
- **Mi készült** (migráció 039, `src/lib/optout.ts`, leírás `docs/LEIRATKOZAS.md`):
  - Beállítások → Leiratkozott címek (Admin + Csapattag): jóváhagyásra váró javaslatok, aktív lista, kézi felvétel, levétel, 90 napos előzmény;
  - felismerés beérkező levélből (angol + magyar mondatok, csak az új rész, hírlevél / automatikus / csapat-levél kihagyva) → csak **javaslat**, értesítés + push; a levél oldalán jóváhagyó doboz;
  - cím vagy egész céges domain (`@ceg.com`); ingyenes levelezők domainje és a csapat címei nem vehetők fel.
- **Tiltás:** creator-megkeresés (készítés, jóváhagyás, sorba állítás, kiküldés, kézi „elküldtem”), emlékeztető, automatikus utánkövetés (CC-ből kimarad);
  válasz csak egyenként, megerősítő jelölőnégyzettel (`send_approvals.optout_ack` + napló), kötegben soha (szerver is ellenőrzi: `OPTED_OUT`).
- **Tesztek:**
  - `tests/optout.test.ts` (10): felismerés igen/nem esetek, minták, javaslat-folyamat, küldési szabályok, utánkövetés, megkeresés;
  - 17 szándékos hibából mind a 17-et elkapják;
  - teljes futás: vitest 374/374, e2e 376/376 (javaslat levélből, jóváhagyás, kézi felvétel, @gmail.com elutasítva, küldés megerősítéssel, levétel).
- **Korlát:** a felismerés kulcsmondat-alapú (angol, magyar); más nyelvű vagy körülírt kérést nem vesz észre – ilyenkor kézzel kell felvenni.

## 22. Ma oldal: csempék, magyarázat, negatív címke, „Eddig” – munkaágon (2026-12-12)
Dani kérése (képernyőkép, 2026-12-12): a Ma a csempékkel kezdődjön, kattinthatók legyenek, a számok jöjjenek össze, a negatívumnál látszódjon röviden, mi a gond, a hosszú levelezésnél legyen rövid összefoglaló, és legyen magyarázó mező.
- **Csempék elöl**, mindegyik kattintható → `/ma/lista/[kind]`. A csempe száma és a lista ugyanabból az SQL-ből jön (`src/lib/overview.ts` → `KPI_SQL`), ezért mindig egyezik.
- **Feliratok:** a félrevezető „Utolsó 24 óra” fejléc helyett csak a valóban 24 órás csempén van „24 óra”. „ℹ️ Mit jelentenek a számok?” lenyitható magyarázó mező (`src/lib/kpi-info.ts`).
- **Olvasatlan bontás:** ha az appban több olvasatlan levelezés van, mint a csempén, kiírja, mi nincs rajta (tájékoztató, „Nem kell válasz”, „Később”, törölt). A Gmail a saját szabálya szerint számol – teljes egyezést nem ígérünk.
- **OK mindegyik:** minden válaszra váró levelezés kész, kockázat nélküli tervezete (korábban csak a látható első 20 kártyából számolt); leiratkozott címzett tervezete nincs benne; egyszerre max. 50.
- **Negatív fejlemény:** 1–3 szavas címke (pl. „kizárólagosság”) + a levélből idézett mondat. Külső AI módban a jelzést egy kulcsszó-kereső adja (`demo-ai` → `track`), ezért a reggeli futáskor a Claude átnézi (`negativesToCheck` → `/api/ingest/review`): valós → saját címke; téves → a jelzés és a hozzá tartozó AI-döntés visszavonva, projekt-eseményben indoklással. Új jelzésnél az ellenőrzés nullázódik. Migráció 040.
- **🧵 Eddig:** 4+ levelű válaszra váró levelezésnél 2–3 mondatos összefoglaló a kártyán és a levél oldalán. A Claude írja (`recapsNeeded` → `/api/ingest/review`); az app elutasítja az elavultat, a kitöltendő részt és a levelekben nem szereplő számot. Ha közben új levél jött: „(a legutóbbi levél még nincs benne)”. API módban nem készül.
- **Kilógás javítva:** egy hosszú, szóköz nélküli szöveg (pl. link) szélesebbre tolta az oldalt (iPhone-on a fejléc „rövidebb” lett). Mérés: a régi CSS-sel 935 px széles volt az oldal a 390 px-es képernyőn, az újjal 390 px (`globals.css`: `.stack` → `minmax(0,1fr)`, `overflow-wrap: anywhere`, a táblázatok továbbra is görgethetők).
- **Tesztek:** `tests/overview-kpi.test.ts` (7) + `tests/tracking.test.ts` bővítve; 24 szándékos hibából 24-et elkapnak; vitest 381/381, e2e 386/386.
- **Összevonás után teendő:** a reggeli ütemezett feladat promptjába a `recapsNeeded` és `negativesToCheck` feldolgozása (élesítés előtt a végpont még nem létezik).

## 23. Automatikus olvasottság – munkaágon (2026-12-12)
Dani kérése: „teljesen automatikusan működjön a levelező rendszer, és ne legyen olvasatlan levelem”. Döntései: olvasott lesz minden, amit a rendszer feldolgozott; a futás 2 óránként 8–18 között, H–P; **automatikus kiküldés nincs**, a válasz továbbra is jóváhagyással megy.
- **Mi lesz olvasott** (az appban és a Gmailben is, `src/lib/auto-read.ts` → `autoReadTick`): hírlevél / tájékoztató, „Nem kell válasz”, „Később”, megválaszolt, „Törlés innen”-nel kivett; a válaszra váró levelezés akkor, ha a legutolsó levélhez elkészült az összefoglaló és a teljes választerv (külső AI módban: a chat (Claude) betöltötte, és nem „AI-feldolgozásra vár” – ugyanaz a határ, mint a `/api/ingest/pending` listában; API módban: teljes, nem tartalék AI-tervezet a legutolsó bejövő levélre).
- **Mi marad olvasatlan:** amit még senki nem dolgozott fel, és ami AI-feldolgozásra vár (pl. nem teljes választerv). Új bejövő levél → újra olvasatlan, amíg arra is el nem készül a terv.
- **Mikor fut:** a worker percenként (a Gmail-szinkron után), és a chat betöltése (`/api/ingest/briefing`) után azonnal. Egy körben legfeljebb 50 levelezés.
- **A teendő megmarad:** az olvasottság és az üzleti állapot külön; a válaszra váró levelezés a Ma oldalon és a Levelekben „válaszra vár” marad, amíg el nem küldöd / el nem döntöd.
- **Ma oldal:** az első csempe mostantól „válaszra vár” (minden válaszra váró levelezés, az olvasott is – ugyanannyi, mint a Teendők), mert az „olvasatlan” szám automatikus olvasottság mellett többnyire 0 lenne. Alatta: hány olvasatlan levelezés van még (és miért), vagy „✓ Nincs olvasatlan levél az appban”.
- **Beállítás:** Beállítások → Gmail-kapcsolat → „Feldolgozott levél automatikusan olvasott” (**alapból KI** a leírás 5., 5.1., 22.1. pontja szerint – Dani 2026-12-12 esti szabálya: „minden a leírás szerint”; bekapcsolni csak admin tudja, tudatos eltérésként; naplózva). Ha a Gmail-kapcsolatnak nincs olvasottság-joga, figyelmeztet: ekkor csak az appban lesz olvasott.
- **Ami nem változott:** levelet semmi nem küld ki magától; a „Törlés innen” továbbra sem töröl a Gmailből. A korábbi „az AI nem változtat az olvasottságon” és „az előzmény-import megtartja az olvasottságot” szabály a feldolgozott levelezésre már nem érvényes (az import maga továbbra sem jelöl olvasottnak semmit; a feldolgozás után a fenti szabály dönt).
- **Ütemezett futás:** H–P 7:40, 9:40, 11:40, 13:40, 15:40, 17:40 (Budapest) – így a nap közben jött levél is 2 órán belül feldolgozott és olvasott lesz.
- **Tesztek:** `tests/auto-read.test.ts` (3: API/demó mód, új levél + kikapcsolás, külső mód), a Ma-tesztek az új csempéhez igazítva; 19 szándékos hibából 19-et elkapnak; vitest 384/384, e2e 392/392 (e2e 26. rész: kapcsoló, mentés, napló, Ma-szöveg).

## 24. Vészleállítás + háttérfolyamatok állapota (20.) – munkaágon (2026-12-12 este)
- **Kapcsolók:** Beállítások → Vészleállítás (legfelül): STOP levélküldés / költés / háttérfolyamatok / Slack. Bekapcsolni Admin és Csapattag tudja (vészfék), **feloldani csak admin**. Ki, mikor, miért: naplózva (`stop_on`, `stop_off`), a kártyán is látszik. Publikálás: az app nem publikál automatikusan – a felület ezt írja ki, nincs kapcsoló.
- **Levélküldés:** két ponton áll meg – a jóváhagyásnál (nem rögzül jóváhagyás, kód `STOPPED`) és a levelezőszolgáltatónál, minden küldés előtt (válasz, creator-megkeresés, csapat-összefoglaló, továbbítás, meghívó). A creator-megkeresés sora megmarad. Ha a STOP-állapot nem olvasható: tiltva (fail closed). Az olvasás nem érintett.
- **Költés:** az AI-kapu (`aiGate`) nem enged fizetős hívást; az X posztszám-lekérés kimarad. Az ingyenes adatgyűjtés fut.
- **Háttérfolyamatok:** minden worker-feladat szünetel, kivéve a Gmail-levelek beolvasását (a leírás: „az olvasási modulok külön tovább működhetnek”).
- **Piros sáv** minden oldalon, amíg bármelyik STOP be van kapcsolva (Admin, Csapattag látja).
- **Háttérfolyamatok állapota:** Beállítások → „Háttérfolyamatok állapota”: utolsó jelentkezés (5 percnél régebbi → piros), feladatonként utolsó futás, OK / Hiba, hibás körök száma, utolsó hiba (kulcs, token kitakarva). Tábla: `worker_jobs` (migráció 042), `src/lib/worker-jobs.ts`.
- **Tesztek:** `tests/stops.test.ts` (9); 10 szándékos hibából 9-et elkap (a 10. – az API-jogosultság külön sora – kettős védelem: Közreműködő, Olvasó, Tesztelő a Levelek területhez sem fér hozzá). vitest 399/399, e2e 400/400 (27. rész).

## 25. Közös feladatkezelő (16.1) – munkaágon (2026-12-12 éjjel)
- **Hol:** Feladatok oldal (`/feladatok`), a Ma oldal fejlécéből „📋 N” gombbal (N = rám osztott nyitott; lejárt külön, pirossal). Nézetek: **Nekem** (rám osztott), **Csapat** (minden nyitott), **Elakadt** (blokkolt, lejárt, vagy nyitott feladatra vár).
- **Adatmodell:** a meglévő projekt-teendők (`todos`) bővítve (migráció 043): indok, típus (feladat, adatbekérés, QA, bug, fejlesztési javaslat, döntés-előkészítés), forrás (kézi, projekt, versenytárs-elemzés …), felelős (felhasználó), prioritás, státusz (új, folyamatban, átnézésre, blokkolt, kész, elutasítva), elakadás oka, függés (körkörös tiltva), becsült / tényleges óra, eseménynapló (`todo_events`, csak hozzáírás). A régi teendők megmaradnak: a kész → „Kész”, a szabad szöveges felelős a felhasználóhoz kötve, ha egyértelmű (csak aktív Admin / Csapattag).
- **Szabályok:** felelős csak aktív Admin vagy Csapattag; blokkolt csak indokkal; ha közben más módosította, nem írja felül (ütközés-üzenet); a projekt pipája és a státusz együtt mozog; a versenytárs-javaslatból lett feladat forrása „versenytárs-elemzés”. Jogosultság: a Projektek területtel azonos (Admin, Csapattag ír; Olvasó, ha a Projektek fület megkapta, csak néz; Közreműködő nem fér hozzá). Nem küld levelet, nem küld külön értesítést minden eseményről.
- **Még nincs (a leírás 16.1 része, később):** automatikus kiosztás (MANUAL/AUTO, kapacitás), napi feladatcsomag-értesítés, Slack-szinkron, Tamás / marketinges szerep.
- **Tesztek:** `tests/tasks.test.ts` (7); 11 szándékos hibából 11-et elkap. vitest 406/406, e2e 409/409 (28. rész). Mellékesen javítva: `tests/projects.test.ts` 2 teszt 23 óra után elbukott (a demó-adat 23:00-s emlékeztetője miatt) – a teszt már csak a saját emlékeztetőit nézi.

## 26. Hibajavítás: ingyenes levelezőcím rossz projekthez kötötte a leveleket – munkaágon (2026-12-13)
- **Dani jelezte:** a „Snowball VR” pitch a „METAL RAGE: DEMONS REIGN” projekt alatt jelent meg. **Ok (a kódból):** külső AI módban a szabályalapú besorolás a feladó domainjét a projekt partner domainjeivel veti össze, és egyezésnél „biztosra” kapcsol. (1) Az automatikusan (érdeklődő válaszunkból) létrehozott projekt a feladó domainjét akkor is partner domainnek vette, ha az ingyenes levelező (pl. gmail.com) – így minden gmailes levél ide kerülhetett; (2) az egyezés csak a végződést nézte („mail.com” ⊂ „gmail.com”). Élesben megerősítve (2026-12-13, a betöltési végpont adataiból): a Metal Rage projekt egy gmailes feladótól jött létre, és 24 idegen gmailes szál került alá.
- **Javítás:** közös ingyenes-levelező lista (`src/lib/email.ts`: `isFreeMailDomain`, `domainMatches`, `normDomain`); egyezés csak pontos vagy aldomain; ingyenes levelező partner domain **soha** (automatikusan sem, kézzel sem – a mentés hibaüzenettel áll meg); a domainek egységesítve (kisbetű, „@”/„www.” nélkül).
- **Régi adatok:** a worker indulásakor egyszer (idempotens) kitörli a hibás domaineket, eseményt ír a projektbe, és a projekt azon szálait, amelyekben ilyen domainről jött levél (kivéve azt, amiből a projekt létrejött), ellenőrzésre jelöli (migráció 044, `project_link_reviews`). **Magától semmit nem választ le.** Felület: a levélen „Lehet, hogy rossz projekt” sáv (Leválasztom / Jó helyen van, marad), a Projektek és Asztalon oldal tetején lista – csak aki leveleket láthat (Admin, Csapattag). Kézi projektváltás is lezárja.
- **Élesítési tanulság (2026-12-13, PR #37):** a worker 3 perccel a migráció előtt indult (a migrációt a web előtelepítése futtatja), így az induláskori egyszeri takarítás hibára futott, és nem változtatott semmit. Javítva: a takarítás az 5 percenkénti körben fut (idempotens). Csupasz végződés (pl. „com”) sem lehet partner domain.
- **A chat is dönthet** (Dani 2026-12-13: „élesítsd és válaszd le te azokat, amik rosszul vannak”): `GET/POST /api/ingest/link-reviews` (csak betöltési kulccsal; indok kötelező, a projekt eseménynaplójába „Claude, Dani kérésére” megjelöléssel kerül, auditálva). Levelet nem küld, nem töröl; a leválasztás kézzel visszakapcsolható. Bizonytalan esetben a chat nem dönt, Danira hagyja.
- **Elvégezve (2026-12-13, PR #38 után):** a chat 30 jelölt szálból 27-et leválasztott (24 Metal Rage, 3 „Moroccan indie game project”), 3 maradt (a feladó azonos a projekt forrásával, és a tárgyban a projekt neve).
- **2. kör (Dani 2026-12-13: „te csináld, mert kell a jó működésedhez”):** (1) a forrásszál felismerése szűkítve: csak a „Levélből létrehozva” / „AI-követés: automatikusan az Asztalra került” bejegyzés számít, a többi „AI-követés” (pl. romló feltétel) nem – emiatt maradt ki 2 téves szál; az 5 percenkénti kör a már takarított projekteket is újranézi (`rescanCleanedProjects`), meglévő döntést nem változtat. (2) **Rossz játék javítása:** a téves projektből a szál a projekt játékát is megörökölte (pl. Snowball VR → „Brick by Brick”). `GET/POST /api/ingest/game-reviews` (betöltési kulccsal, indokkal): „rossz” esetén a szál hozzájárulásai lekerülnek az adatlapról (események, tények, e-mailből jött linkek, kapcsolattartók) – amit másik, megmaradó szál is alátámaszt, az marad –, a szál játéka törlődik (a háttérfolyamat újra keresi), a projekt játéka is, ha nincs több ilyen játékú szála; javítás-bejegyzés az adatlapon, audit. „Jó” esetén nem változik semmi, többé nem kéri. Migráció 045 (`thread_game_reviews`).
- **3. kör (2026-12-13, élesben észrevett hiba, PR #39 után):** a 7 „rossz” szálat a háttérfolyamat új, rossz nevű adatlapokhoz kötötte (pl. Snowball VR → új „METAL RAGE: DEMONS REIGN” adatlap + összevonási javaslat). **Ok:** a szabályalapú besorolás a szál témájának a projekt nevét írja be (`demo-ai.ts`), és ez leválasztás után megmaradt; a játék-hozzárendelés ebből a névből dolgozott. **Javítás:** leválasztáskor és „rossz játék” döntéskor az örökölt téma törlődik (a tárgyból töltődik újra), a korábban leválasztott szálaknál az 5 percenkénti kör pótolja (`clearDetachedTopics`); „rossz”-nak mondott szál–játék párt a háttérfolyamat többé nem köt össze; ha egy adatlap csak a rossz szálból állt (semmi más nem hivatkozik rá), rejtve lesz (`deleted_at`, visszaállítható), az összevonási javaslatai lezárulnak. A levelekből számolt adat (AI-állapot, bolti pillanatkép, pontszám) nem akadály; kézi bejegyzés, versenytárs-követés, kampány, kulcs, QA, eladás stb. igen. A később kiürülőket az 5 percenkénti kör pótolja (`hideEmptiedGames`).
- **Tesztek:** `tests/project-links.test.ts` (13) + `tests/tracking.test.ts` +1; szándékos hibák: 1. kör 11/11, 2. kör 11/11, 3. kör 8/8 + 6/6. vitest 420/420, e2e 417/417 (29. rész).

## 27. Tanítható agent (5.2): „Mit változtassak?”, közös utasítássor, szabálytár – munkaágon (2026-12-13)
- **Dani kérése (2026-12-13):** „az agent magától válaszol, és csak az érdekeseket hozza elénk”. A leírás (5., 5.2., 5.3.) útja: előbb tanítható agent (5.2), utána kategóriánkénti pilot és admin által bekapcsolt AUTO (5.3). Ez a rész az 5.2; **levelet továbbra sem küld magától**.
- **Kártyánként („Mit változtassak?”):** a levél oldalán szabad szöveg + 4 gyorsgomb (Rövidebben, Barátságosabban, Kérj store linket, Ne ajánlj még semmit); többkörös, a korábbi kérések és válaszok látszanak; saját, még feldolgozatlan kérés visszavonható; a tervezet változatai (ki/mi, mikor, mi volt a szöveg) visszanézhetők.
- **Közös utasítássor** a Levelek tetején: egy utasítás több levélre (kijelölés nélkül a chat választ a nyitottak közül, vagy „csak az itt láthatókra”); legutóbbi utasítások állapottal.
- **Feldolgozás:** külső AI módban a chat (Claude) a `GET/POST /api/ingest/coach` végponton (csak betöltési kulccsal), a következő ütemezett futáskor, vagy azonnal, ha a chatben kérik. **Az app ellenőriz:** a levél a kéréshez tartozik; közben nem jött új bejövő levél; a tervezetet közben nem módosították (verzió); nincs küldés folyamatban; teljes szöveg (V1.8, `incompleteParts`); nincs kitalált szám (`guardInventedFigures`); a címzett nem változhat. Az elfogadott változat kézi szerkesztésként védett (a következő összefoglaló nem írja felül). API módban a kérést nem dolgozza fel (ismert korlát).
- **Szabálytár** (`/levelek/szabalyok`, migráció 046): közös (Arctavia) és személyes szabály, verziózva, visszaállítható. „Mostantól mindig…” kérésnél a chat javaslatot tesz; **ember menti**: admin → közös; Csapattag → saját, vagy „Javaslom közösnek” (az admin hagyja jóvá). Közös szabályt csak admin kapcsol / módosít; személyest csak a gazdája. Az aktív közös szabályok a chat minden feldolgozásában (`replyRules` a pendingben) és API módban a besorolás + összefoglaló promptjában is ott vannak (a szám-ellenőrzés forrásai közé NEM kerülnek). Elsőbbség: kötelező szabályok > közös > a jogosult ember utasítása > személyes stílus.
- **Tesztek:** `tests/coach.test.ts` (10) + `tests/ai.test.ts` +1 (API-prompt); 19 szándékos hibából 19-et elkap. vitest 431/431, e2e 432/432 (30. rész).
- **Ütemezett feladat:** a promptot összevonáskor kell kiegészíteni a `coachRequests` lépéssel (élesítés előtt nincs mit feldolgoznia).

## 28. Önállósági kapu (5.3): mérés témánként, kérdéssor, próbakör, AUTO csak admin kapcsolja – munkaágon (2026-12-14)
- **Dani döntése (2026-12-14):** ne kelljen kivárni 30 élő esetet → „B”: ellenőrző kérdéssor + próbakör a régi leveleken, a küszöb **20 eset / téma** („Egyelőre 20”). A 90% és a 0 kritikus hiba a leírás szerint marad. A küszöböt csak admin állítja (Levelek → 🤖 Önálló válaszolás → Küszöbök).
- **Témák (4):** első válasz játékbeküldésre, store link / anyag bekérése, rutin creator-kérdés, utánkövetés. A chat minden választervnél megadja az `autoCategory`-t (vagy null-t, ha nem rutin). **Alapból minden téma jóváhagyásos.**
- **Mérés (migráció 047):** ellenőrzött eset = (a) ember jóváhagyott egy besorolt tervezetet (kézi módosítás nélkül „jó”, különben „módosított”); (b) próbakör-értékelés; (c) szúrópróba. Csak az utolsó **közös szabályváltozás** óta számít (óvatos olvasat: minden közös szabályváltozás újraindítja; admin kézzel is újraindíthatja).
- **Kapu:** legalább 20 eset, legalább 90% változtatás nélkül jó, 0 kritikus hiba, **és** legyen próbakör-eset, annak aránya is legalább 90%. A felület kiírja, mi hiányzik.
- **Ellenőrző kérdéssor:** „Kérdéssor kérése” → a chat a következő futáskor 2–4 válaszlehetőséges kérdéseket ír (témánként legfeljebb 15, ismétlés nélkül). A válasz közös szabály lesz (admin: rögtön aktív; Csapattag: javaslat). Üres szabályú lehetőség = nincs új szabály.
- **Próbakör a régi leveleken:** az app kiválaszt olyan bejövő leveleket, amelyekre már válaszoltunk; a chat **csak a bejövő levélig** kapja meg a levelezést (a mi válaszunkat nem), megírja a választ; ugyanaz az ellenőrzés fut, mint élesben (teljes szöveg, nincs kitalált szám). Ember összeveti a ténylegesen elküldött válaszunkkal: jó / módosítanék / rossz (+ kritikus). **Levél nem megy ki.**
- **Bekapcsolás:** csak admin, csak teljesült kapuval, **próbaüzemben indul** (rögzíti, mit küldene, nem küld). Éles küldés külön admin-kapcsoló. Vissza jóváhagyásra: Admin és Csapattag is.
- **Soha nem automatikus:** kockázati jelölés, pénzügyi címke, döntési határidő, tartalék vagy kézi tervezet, „nem kell válasz”, AI-feldolgozásra vár, futó projekt (tárgyalás), nyitott „Mit változtassak?” kérés, és minden, amit a küldés előtti ellenőrzés egyedi jóváhagyásra tesz (új / ismeretlen címzett, frissült szál, leiratkozott…). Nem besorolt levél sem.
- **AUTO alatt:** a worker percenként nézi (`autoSendTick`); várakozás az utolsó módosítás után (alap 10 perc – állítható javaslat), napi limit **100 levél** (Dani 2026-12-14: „napi az összes” → a leírás szerint kötelező felső határ marad, Dani a 100-at választotta; állítható, max. 500); **sikeres küldés után a levelezés olvasott lesz** (itt és a Gmailben; Dani kérése, a leírással egyező: a levél sikeres küldés után olvasott), a próbaüzemben rögzített olvasatlan marad; vészleállítás megállítja; szúrópróba 10% + hetente legalább 1; kritikus hiba → a téma azonnal visszaáll jóváhagyásra, az admin értesítést kap. A jóváhagyáson jelölve, hogy AUTO volt (`send_approvals.auto_category`), és az élő mérésbe nem számít bele.
- **Kérdések a chatben (2026-12-14):** Dani kérésére a chat (Claude) a beszélgetésben teszi fel az ellenőrző kérdéseket, és a válaszokat a `chatAnswers` mezőben tölti be. Dani döntése: admin kulcsánál rögtön aktív közös szabály (eltérés a „csak az appban hagyja jóvá” menettől; nem admin kulcsnál javaslat). A szabálytárban kikapcsolható / visszaállítható.
- **Tesztek:** `tests/autonomy.test.ts` (13); 40 szándékos hibából 40-et elkap. vitest 443/443, e2e 446/446 (31. rész).
- **Ütemezett feladat:** összevonáskor a promptba: `autoCategory` a választervekhez, `autonomy` (próbakör + kérdéssor) feldolgozása.

## 29. Régi tervezetek az új szabályok szerint + megválaszolt levél olvasott – munkaágon (2026-12-14)

Dani kérése (2026-12-14): „a régebbieket is így kezelje” (43A: csak választerv, a kiküldést ő hagyja jóvá), és „ha válasz van neki küldve, akkor olvasott legyen a levél”.
- **Újraírás:** a chat (`/api/ingest/pending`) a már feldolgozott, még el nem küldött, kézzel át nem írt tervezetet is megkapja, ha azóta új aktív közös szabály lett
  (`rewriteForNewRules: true`); egyszer, amíg újabb szabály nem jön. Az új, még fel nem dolgozott levél előrébb van a sorban. Régi levelezésre AUTO nincs (V1.8 5.5).
- **Utánkövetés:** az emlékeztető-tervezet (`followUp: true`) a chat újraírása után is utánkövetés marad. **Javított régi hiba:** eddig a chat által átírt emlékeztető
  „ai” forrású lett, és a küldés elavultnak látta (nem lehetett elküldeni). Az emlékeztetőt külső módban eddig egy kész szöveg írta, most a chat a szabályok szerint.
- **Olvasottság:** ha a levelezés legutolsó levele a miénk (az appból, a Gmailből vagy egy csapattag saját fiókjából küldve), a levelezés olvasott lesz itt és a Gmailben
  (`answeredReadTick`, worker percenként, mindig BE; levelenként egyszer – a kézi „Olvasatlannak jelölöm” megmarad; migráció 048). Az appból küldött válasznál ez eddig is így volt.
- Tesztek: `tests/rewrite-read.test.ts` (3); 6 szándékos hibából 6-ot elkap. vitest 447/447, e2e 446/446 (a 31. szakasz saját tervezetet készít, ha a korábbi lépések mindet elküldték).

## 30. Hangasszisztens „B”: Claude-csatlakozó (MCP + OAuth), 1. fázis – csak olvasás – munkaágon (2026-12-14)

Dani döntése (2026-12-14): „legyen az A és B is, és én döntök, melyiket kapcsolom be (kezdd a B-vel)”. Tudatos eltérés a V1.8 2.1-től: a B nem az appba épül,
hanem a Claude-app (szöveg + hangmód) éri el az appot saját csatlakozóként. Az A (appba épített, API-díjas) később.
- **Alapból KI**; admin kapcsolja (Beállítások → Claude-csatlakozó). Kikapcsolva minden kulcs azonnal érvénytelen. Hozzáférések listája + visszavonás (admin).
- **Belépés:** OAuth 2.1 – automatikus kliens-regisztráció (csak claude.ai / claude.com visszahívási cím), PKCE S256 kötelező, egyszer használható kód (hibás próbánál is elhasználódik),
  1 órás hozzáférési kulcs, 30 napos frissítő kulcs forgatással; csak hash tárolódik. A felhasználó a saját fiókjával (és 2FA-val) lép be és jóváhagyja (`/oauth/authorize`).
  Csak Admin és Csapattag; szerepváltásnál / inaktiválásnál megszűnik. Migráció 049.
- **7 eszköz, mind csak olvas:** Mi van ma (a Ma oldal számai), döntésre váró levelek, egy levelezés (utolsó 6 levél + választerv), keresés, játék adatlap, feladatok, válaszszabályok.
  Levelet nem küld, semmit nem módosít; kulcsok kitakarva; belső játékadat csak adminnak; eladási adat nincs. Minden hívás naplózva (`mcp_tool`).
- Leírás: `docs/CLAUDE-CSATLAKOZO.md`. Tesztek: `tests/mcp.test.ts` (11); 11 szándékos hibából 11-et elkap; e2e 32. szakasz (belépés → jóváhagyás → kulcs → kérdés → visszavonás).
- Nyitott: hogy a Claude **hangmódja** használja-e az egyéni csatlakozót, előre nem ellenőrizhető – Dani kipróbálja.

## 31. Feladat-javaslatok a levelekből (16.1) – jóváhagyásos mód – munkaágon (2026-12-14)

Dani kérdése (2026-12-14): „Miért nem csinál feladatokat?” – a 16.1 szerinti „az agent feladatot oszthat ki” rész hiányzott (a feladatkezelő csak kézi volt;
ez a hiánylistáról is kimaradt). Dani: „Mehet” (jóváhagyásos mód).
- A chat a levélfeldolgozáskor levelezésenként legfeljebb 3 teendőt javasolhat (`tasks` a briefing-elemben): cím, indok, típus, prioritás, felelős (csak aktív Admin /
  Csapattag neve, különben nincs felelős), határidő CSAK a levélből szó szerint idézve (`dueQuote`, az app ellenőrzi). Kitöltetlen rész tilos.
- **Csak javaslat:** Feladatok oldal → „💡 Javaslatok a levelekből”: Elfogadom (a felelős átírható) → feladat lesz (forrás: levél, link a levelezésre); Elvetem → nem jön vissza.
  Automatikus kiosztás nincs (a leírás AUTO módja később, admin kapcsolná). Ma oldal: „📋 … · 💡 N javaslat”. Külön értesítés nincs (16.1: ne minden eseményből push).
- Ismétlés nincs: levelezésenként ugyanaz a teendő egyszer (az elvetett sem); a chat látja a meglévőket (`openTasks`).
- **Régi levelezések visszamenőleg:** a már feldolgozott, válaszra váró levelezéseket a chat körönként 15-ösével átnézi (`taskSuggestions.checks` → `/api/ingest/tasks`).
- Migráció 050, `src/lib/task-suggestions.ts`. Tesztek: `tests/task-suggestions.test.ts` (5); 10 szándékos hibából 9-et elkap, 1 egyenértékű (ugyanazt csinálja). e2e 33. szakasz.
  vitest 463/463, e2e 463/463.

## 32. Hibajavítás: a chat „nem kell válasz” döntése beragadt – munkaágon (2026-12-14)

Élesben talált hiba (Dani kérdése: „0 olvasatlan/megválaszolatlan levelem van?”): a chat két levelezésre (Liyah / KICKSLAUGHT, Arcade Heroes) helyesen
`needsReply = false`-t adott, de az app ezt nem dolgozta fel – a levelezés „válaszra vár” + „AI-feldolgozásra vár” maradt, és a chat 2 óránként újra megkapta.
Dani: „Igen!”.
- Mostantól ugyanaz, mint az app saját feldolgozásánál: „Nem igényel választ” **javaslat** (`no_reply_suggested`, indok = a chat javasolt teendője), az AI-várakozás törlődik.
  Ember visszanyithatja. Olvasottságot nem változtat, levél nem megy ki. Új bejövő levél újra „válaszra vár”-ra teszi.
- Nem nyúl hozzá, ha ember kézzel visszanyitotta (`state_overridden`), vagy ha van élő tervezet.
- `src/lib/briefing.ts` (`ingestBriefItem`), a betöltés válaszában `noReply: true`. Teszt: `tests/chat-no-reply.test.ts` (2); a javítás visszavonását és a kézi visszanyitás
  védelmének kivételét is elkapja.

## 33. Önálló küldés: bekapcsoláskor rögtön élesben (próbaüzem nélkül) – munkaágon (2026-12-14)

Dani (2026-12-14): „Én nem akarok már próbaüzemet” → visszakérdezve; döntései: (1) bekapcsolás után rögtön élesben – igen; (2) a kapu (20 eset / 90% / 0 kritikus + próbakör)
marad – igen; (3) a chat írja meg a 120 próbakör-választ – igen.
- `activateCategory` → `dry_run = false`. A gomb: „Bekapcsolás (éles)”, a megerősítés kiírja, hogy jóváhagyás nélkül küld (napi limit, szúrópróba, olvasott lesz; ember dönt: ajánlat, pénz, szerződés, tárgyalás, új címzett).
- A leírás (5.3) szerint a próbaüzem mint lehetőség kötelező: „Vissza próbaüzemre” gomb megmarad (csak admin). A kapu és az admin-bekapcsolás változatlan.
- Tesztek: `tests/autonomy.test.ts` (a régi viselkedés visszaállítását 3 teszt elkapja); e2e 31. szakasz: bekapcsolás élesben → vissza próbaüzemre → levél nem megy ki.

## 34. Kézi frissítés indítja a Claude-ot + elavult tervezet javítása – élesítve (PR #48, 2026-12-15)

Dani (2026-12-15): Battle Chicks tervezete nem volt küldhető („A szálba a tervezet óta új levél érkezett”), és nem frissült; „kézi frissítésnél is jó lenne, ha működne”.
- **Elavult tervezet:** ha a chat átír egy tervezetet, az a szál legutolsó bejövő levelére és annak küldőjére szól (`applyReply`, ugyanaz a levél, amit a küldés frissnek tekint).
  Kézzel szerkesztett tervezethez és utánkövetéshez nem nyúl. A nem szerkesztett, elavult tervezet visszakerül a chat sorába (`pendingForChat`); ha a chat szerint nem kell válasz, a tervezet „elavult” lesz.
- **„Frissítés most”:** Gmail-lehúzás után, ha van feldolgozandó levél, a Claude ütemezett feladat azonnal elindul (Claude API-indító, kísérleti funkció; `src/lib/chat-run.ts`).
  Csak külső AI módban, legfeljebb 10 percenként egyszer (atomikus foglalás), „Háttérfolyamatok” vészleállítás alatt nem. Render env (csak web): `CLAUDE_ROUTINE_FIRE_URL`, `CLAUDE_ROUTINE_TOKEN`.
  A token csak a hivatalos címre mehet (`api.anthropic.com/v1/claude_code/routines/trig_…/fire`), soha nem kerül naplóba, hibaüzenetbe, válaszba. Levelet nem küld.
- Tesztek: `tests/stale-draft.test.ts` (5), `tests/chat-run.test.ts` (5); szándékos hibák: 9/9 elkapva.

## 35. Publisher Score – 1. lépés (V1.8 9.) – élesítve (PR #48, 2026-12-15)

Dani (2026-12-15): „a projektek jól fel legyenek mérve, hogy felesleges időt / levelezést ne töltsünk nem jó címekkel”; 60 alatt „A”: udvarias elutasító választerv, ember hagyja jóvá.
- A chat (Claude) a 7 szempontot (súly: piac 20, minőség 20, wishlist 15, csapat 10, készültség 10, megtérülés 15, marketing 10) 0–10-ig pontozza, mindegyikhez szó szerinti
  idézettel (levél, pitch deck vagy store-adat) – `/api/ingest/scores`. Az app ellenőrzi az idézetet; ha nem található, a szempont „nincs adat”. Szám az indoklásban csak idézettel.
- A 0–100-at a szerver számolja (`src/lib/publisher-score.ts`). Hiányzó szempont null, nem nulla → előzetes pont min–max sávval (nem normalizáljuk fel 100-ra).
  Ebben a lépésben minden pont ELŐZETES (végleges kapuhoz QA, benchmark, 3 pénzügyi forgatókönyv kell – 2. lépés).
- Előszűrés (alap 60, végleges 80 – a leírás induló értékei): átment, ha a sáv alja is eléri; nem ment át, ha a teteje sem; különben „adat kell”.
- Nem ment át → a chat udvarias elutasító tervezetet ír (anyagot nem kér, okot / pontot nem ír), prioritás alacsony, és a tervezet soha nem megy AUTO-ban (a szerver kényszeríti).
  Ha a pont egy meglévő (anyagbekérő) tervezet után jött, a szál újraírásra visszakerül.
- Adatbizalom (külön mutató, 0–100): lefedettség 40 + bizonyíték minősége 35 (store 1, a fejlesztő állítása 0,6) + frissesség 25 (ellentmondó forrás −10). Javasolt képlet, a pilot alapján kalibrálandó.
- Minden értékelés új sor (`publisher_scores`, migráció 051) – az előzmény megmarad. Régi játékbeküldések is pontozást kapnak (visszamenőleg, futásonként 10).
- Felület: a levél oldalán „Publisher Score” kártya (pont / sáv, előszűrés, adatbizalom, 7 szempont idézettel, mellette / kockázat).
- **2. lépés (hátra):** döntési kártya (Kell / Nem kell / További adat), emberi felülbírálás indokkal, Automation Score, küszöb állítása a felületen, QA-pont emberi tesztből,
  „Más kiadóval is tárgyal” szabály átírása „csak 85 pont felett”-re.
- Tesztek: `tests/publisher-score.test.ts` (6); szándékos hibák: 6/6 elkapva; e2e 33. szakasz.

## 36. Témánkénti számlálás az önállósági kapunál (V1.8 5.3) – élesítve (PR #49, 2026-12-15)
Dani 2026-12-15 („Igen csináld meg a számlálást”): eddig minden közös szabályváltozás mind a négy téma számlálását nullázta, ezért egy
creator-kérdésre adott válasz az anyagbekérés értékeléseit is elvitte. A leírás (5.3) szerint a kapu „kategóriánként … az utolsó érdemi
szabályváltozás óta” számol.
- `src/lib/autonomy-reset.ts`: `categoriesForScopes` – a szabály hatóköre egy téma neve → csak az a téma indul újra; üres hatókör (minden levélre)
  vagy témához nem köthető szöveg → minden téma (óvatos olvasat). Szerkesztésnél a régi és az új hatókör témája is; kikapcsolás, visszaállítás ugyanígy.
- `src/lib/autonomy-categories.ts`: a témák listája külön fájlban (körkörös import nélkül); az `autonomy.ts` tovább exportálja.
- Önállóság oldal: a magyarázó szöveg ennek megfelelően.
- Migráció `052` (egyszeri visszaszámolás): a régi „mindent nulláz” miatt elveszett esetek visszakerülnek – témánként a számlálás kezdete az utolsó olyan
  esemény, ami az új szabály szerint is újraindította volna (közös szabály aktív / kikapcsolt verziója a hatóköre és az előző hatóköre szerint; kézi újraindítás az auditból).
  Csak korábbra hozhat, soha nem későbbre. (Ok: Dani 2026-12-15 délután 10 creator-kérdésre válaszolt, ami a régi kóddal az anyagbekérés értékeléseit is nullázta.)
- Teszt: `tests/autonomy.test.ts` két új eset (téma, kikapcsolás, hatókörváltás, személyes, ismeretlen hatókör; a 052 visszaszámolás); 4 szándékos hibából 4-et elkap.
- Megjegyzés: a kapu továbbra is kér legalább egy próbakör-esetet (régi levélen) – a creator-kérdés és az utánkövetés témában a próbakör nem ad esetet,
  ezért ott élő jóváhagyásokkal sem nyílik ki (javítandó, lásd a hátralévő teendőket).

## 37. Célzott próbakör: creator-kérdés és utánkövetés (V1.8 5.3) – élesítve (PR #50, 2026-12-15)
Dani 2026-12-15 („oké”): az általános próbakör (a 30 legfrissebb régi levél, amire válaszoltunk) 270 esetből egy creator-levelet sem adott,
az utánkövetést pedig elvből nem (bejövő levélre épül) – a kapu viszont próbakör-esetet is kér, így ez a két téma nem nyílhatott ki.
- Migráció `053`: `shadow_tests.kind` ('valasz' | 'utankovetes').
- `createShadowTests(u, limit, focus)`: „creator” – csak creatorra utaló régi bejövő levelekből (a Creatorok fül üzleti e-mail-címe, csatornalink,
  „subscribers”, kulcskérés, kurátor…; a témát a chat dönti el, ami nem creator, kihagyja); „utánkövetés” – régi saját levelünk, amire nem jött válasz,
  és legalább 1 nap múlva újra írtunk (a „tényleges válasz” az emlékeztetőnk; 1 napon belüli saját levél – pl. elfelejtett melléklet – nem számít).
- A chat utánkövetési esetnél `followUp: true` jelzést kap, a levelezést a mi levelünkig látja (az emlékeztetőnket nem); csak `utankovetes` témájú emlékeztető vagy kihagyás fogadható el.
- Önállóság oldal: „Creator-próbakör” és „Utánkövetés-próbakör” gomb; 0 találatnál őszinte „Nem találtam ilyen régi levelet…”; az értékelésnél a feliratok („A mi levelünk, amire nem jött válasz”, „Az emlékeztető, amit akkor küldtünk”).
- Teszt: `tests/autonomy.test.ts` új eset; 4 szándékos hibából 4-et elkap. e2e: gombok + visszajelzés, képernyőkép `110-celzott-probakor.png`.
- Teljes futás (2026-12-15): vitest 484/484, build OK, e2e 474/474.
- Ha élesben a creator-próbakör sem talál creator-levelet, akkor a levelezésben nincs ilyen régi eset – ezt Danival meg kell beszélni (kapu-feltétel).

## 38. Creator- és utánkövetés-téma: kapu nélkül is bekapcsolható (V1.8 5.3) – élesítve (PR #51, 2026-12-15)
Dani 2026-12-15 („B”): a célzott creator-próbakör sem talált creator-levelet (eddig kb. 300 régi levélből egy sem volt creator-levél), ezért
a creator-témánál a kapu a próbakörből nem nyílhatott ki.
- `PROBA_OPTIONAL` (`src/lib/autonomy-categories.ts`): `creator_rutin`. Ennél a témánál a „még nincs próbakör-eset” feltétel elmarad;
  a 20 eset / 90% / 0 kritikus az élő jóváhagyásokból is teljesülhet. Ha mégis van próbakör-eset, annak is legalább 90% kell.
- A többi témánál (első pitch, anyagbekérés, utánkövetés) a próbakör kötelező marad. Ez tudatos eltérés Dani korábbi döntésétől (a próbakör minden témánál kell).
- Önállóság oldal: „ebből próbakör: 0 – ennél a témánál nem kötelező”.
- Teszt: `tests/autonomy.test.ts` új eset; 3 szándékos hibából 3-at elkap.
- Teljes futás (2026-12-15 este): vitest 498/498, build OK, e2e 488/488.
- Élesítés ellenőrizve: web + worker success; `/api/health` 200; `/api/settings/auto-read` belépés nélkül 401; `/beallitasok` 307 (8 bájt).
- **Kiegészítés (Dani 2026-12-15: „Nem jön elő annyi kérdés… lehessen kérdések nélkül engedélyezni” → „A”):** `GATE_OPTIONAL = ['creator_rutin', 'utankovetes']` –
  admin a kapu teljesülése nélkül is bekapcsolhatja (tudatos eltérés az 5.3-tól). Kritikus hiba után itt is tilt (előbb számlálás-újraindítás kell);
  a megerősítő ablak figyelmeztet („a feltételek még nem teljesültek…”), a napló külön bejegyzést kap (`autonomy_activated_without_gate`).
  A védelmek maradnak: napi limit, szúrópróba, vészleállítás, kritikus hiba → visszaáll; soha nem AUTO: pénz, szerződés, tárgyalás, új / ismeretlen címzett, kockázat.
  Teszt: új eset, 4 szándékos hibából 4-et elkap; e2e: a két téma gombja aktív, a többi tiltva, képernyőkép `111-creator-kapu-nelkul.png`.
- Teljes futás (2026-12-15): vitest 486/486, build OK, e2e 475/475.
- **Hibajavítás (2026-12-15 este, az élesítés után találtam):** az emlékeztető (source = 'utankovetes') eddig magától „utankovetes” kategóriát kapott
  (`AUTO_CAT` coalesce). A worker minden levelezéshez sablon-emlékeztetőt készít, ahol mi írtunk utoljára – elutasításhoz, „jelentkezünk”-höz,
  pénzügyi tárgyaláshoz is –, így bekapcsolt Utánkövetés mellett ezek a chat átnézése nélkül kimehettek volna. Javítás: csak a chat által kifejezetten
  megadott `auto_category` számít; a chat utasítása: „utankovetes” csak rutin kérésre (anyag, build, adat), pénz / feltétel / tárgyalás / hívás / lezárt ügy → null.
  Teszt: új eset (sablon-emlékeztető kategória nélkül nem megy; a régi kóddal elbukik).
  Teljes futás: vitest 487/487, build OK, e2e 475/475. Az ütemezett feladat promptja is javítva (a „followUp → mindig utankovetes” sor helyett a rutin-feltétel).
- **2. rész (migráció 054):** a régi utasítással (2026-12-15 17:40-ig) a chat minden emlékeztetőt „utankovetes”-nek jelölt; ezek a jelölések megmaradtak volna.
  Egyszeri törlés: élő emlékeztető (`source = 'utankovetes'`, aktív) → `auto_category = NULL` (ember dönt), naplózva (`followup_category_reset`). Más tervezet nem változik.
  Teszt: új eset, 2 szándékos hibából 2-t elkap.
  Teljes futás: vitest 488/488, build OK, e2e 475/475.

## 39. Önálló küldés: pénzügy-szűrő pontosítása + „Miért nem ment ki magától?” (V1.8 5.3) – élesítve (PR #53, 2026-12-15)
Dani 2026-12-15 (mind a 4 téma élesben, mégis „ma 0 levél”; „Igen igen.”). Gyökérok: Dani szabálya szerint minden anyagbekérés megkérdezi a játék
tervezett árát („planned price”), a válasz emiatt „Pénzügy” címkét kapott, és pénzügyi címkés tervezet nem ment ki magától. A próbakörben ez a szűrő
nem futott, ezért ott 100%, élesben 0. (A kódból levezetve; levelenként az új kijelzés mutatja meg élesben.)
- `src/lib/draft-tags.ts`: `moneyOffer` / `autoMoneyBlocked`. Önálló küldést megállít: összeg, pénznem, százalék, ár mellett szám, pénzügyi kifejezés
  (díj, költségvetés, bevétel, bevételmegosztás, jogdíj, finanszírozás, befektetés, fizetés, számla, előleg, minimumgarancia), valamint ha a „Pénzügy” címke
  nem a válasz szövegéből jön (hanem a bejövő levél pénzügyi jelöléséből). Az ár puszta megkérdezése nem állítja meg. A tájékoztató „Pénzügy” címke a felületen marad.
- `src/lib/autonomy.ts`: a küldhetőséget egy függvény dönti el (`autoBlockReasons`), ugyanez adja az okot a kijelzéshez (`autoWaiting`) – nem csúszhat szét.
  Önállóság oldal → „Miért nem ment ki magától?”: minden várakozó válasz, a témája és az ok (nincs téma, téma kikapcsolva, pénzügy, kockázat, határidő,
  futó projekt, „Mit változtassak?” kérés, várakozási idő, utolsó próbálkozás üzenete). A chat is lekérheti (`GET /api/ingest/autonomy` → `waiting`, csak kódok, levélszöveg nélkül).
- Chat-utasítás (`src/lib/ingest.ts`): „új címzett” = akinek MI írnánk először; a nekünk írónak adott válasz (pl. első pitch) nem új címzett. Az ár megkérdezése
  nem pénzügyi ajánlat. Kikerült az elavult „a kiküldést most is ember hagyja jóvá” mondat (helyette: a bekapcsolt témában jelölt válasz jóváhagyás nélkül kimegy).
- Tesztek: `tests/draft-tags.test.ts`, `tests/autonomy.test.ts` új esetek; 3 szándékos hibából 3-at elkap. e2e: a kijelzés és a chat-végpont, képernyőkép `112-miert-nem-ment-ki.png`.
- Teljes futás (2026-12-15 este, a 054-gyel együtt): vitest 490/490, build OK, e2e 477/477.
- **Élesítve: PR #53** (2026-12-15). Az első élő kijelzés: 11 várakozó válasz, mind „nincs téma” (2-n „pénzügy” is). A pénzügy-címke tehát csak mellékes ok volt; a fő ok, hogy a chat ezeket (a régi utasítással) nem sorolta témába – többségük finanszírozási vagy partneri megkeresés.

## 40. Régi tervezetek újrabesorolása az új utasítás szerint – élesítve (PR #54, 2026-12-15)
Dani 2026-12-15 („Igen, csináld meg az újrabesorolást”): az élő kijelzés szerint a 11 várakozó válasz mind „nincs téma”, mert a régi utasítással készültek.
- Migráció 055: `app_settings.chat_rules_changed_at` = a migráció ideje (naplózva). A pending (`pendingForChat`) a közös szabályok mellett ezt az időpontot is figyeli:
  az ennél korábban feldolgozott, még el nem küldött, kézzel nem átírt tervezet **egyszer** újra a chathez kerül (`rewriteForNewRules: true`), és a chat a mostani
  szabályok szerint adja meg az autoCategory-t is (a régi „null” nem kötelez). Ha a bekapcsolt témába sorolja, a várakozási idő után magától kimegy; különben marad ember előtt.
- Később, ha a chat utasítása újra változik, ezt az időpontot kell frissíteni (új migrációval).
- Teszt: `tests/rewrite-read.test.ts` új eset (egyszer kerül vissza, új témát kap, kézzel átírt nem, levél nem megy ki); 2 szándékos hibából 2-t elkap.
- Teljes futás (2026-12-15 este): vitest 491/491, build OK, e2e 477/477.
- Élesítés után a pendingben mind a 11 várakozó levelezés `rewriteForNewRules: true` (a következő chat-futás sorolja be újra).

## 41. Ma oldal új sorrend + „Minden OK” + spam-szűrés a Claude-dal – élesítve (PR #55, 2026-12-15)
Dani 2026-12-15: „Az egész Ma nagyon hosszú … Kerüljön feljebb a vezetői összefoglaló. Alatta a kiemelt lehetőségek és alatta a döntésre várnak. Legyen egy minden OK gomb …
A leveleknél a spam levelek leválogatása is fontos, hogy jól működjön.” → „Minden válaszra váróra legyen, mehet a terv.”
- **Ma oldal sorrendje:** csempék → szinkron-sor („Van új?”) → vezetői összefoglaló → kiemelt lehetőségek → „Döntésre várnak – legfrissebb elöl (N)” → „Minden OK” doboz → kártyák.
  A többi (negatív jelzések, versenytárs-változás, „Van új?” összefoglaló, olvasatlan bontás, magyarázó mező) egy összecsukott „További részletek” részbe került (a „Van új?” után magától kinyílik).
  Az alsó műveletsáv megszűnt (a gomb a lista fölé került).
- **„Minden OK – N kész válasz jóváhagyása”:** minden válaszra váró levelezés (az olvasott is, nem csak a látható 20) kész, kockázat nélküli tervezete; egyszerre legfeljebb 50 (a meglévő határ).
  Mellette „Nem megy vele (N): …” – ok szerint: nincs még teljes válasz, kockázatos, kézzel írt, leiratkozott címzett, nem igényel választ, spam-gyanú. Ezeket egyenként kell megnyitni. A küldés ugyanaz a jóváhagyásos menet, mint eddig.
- **Spam – beérkezett levél:** a chat a választerv-betöltéssel együtt `spam` mezőt adhat (`{verdict: "spam" | "ketes", reason}` vagy null). Ez **csak javaslat**: Levelek → Spam-ellenőrzés →
  „Spam-gyanús a beérkezettek között” – „Spam – elrejtés” / „Spam + a feladó minden levele” (feladói szabály) / „Nem spam”. Elrejtve = az „Elrejtett (hírlevél, kéretlen)” fülre kerül, a tervezet elvetve;
  **a Gmailből semmi nem törlődik, levél nem megy ki.** A „Nem spam” döntést a chat később sem írja felül. A gyanús levél kimarad a „Minden OK”-ból és az önálló küldésből („Miért nem ment ki magától?” → spam-gyanú).
  A Levelek tetején figyelmeztetés, ha van spam-gyanús beérkezett levél.
- **Spam – Gmail Spam mappa:** külső AI módban nem a szabályalapú szűrő dönt: az előszűrésen átjutott levelek (nem tömeges, nekünk címzett, vagy ismert feladó) a chatre várnak
  (`GET /api/ingest/spam`, kulcsok kitakarva), a chat ítéletét (`POST /api/ingest/spam`, `{folder:[{id, legit, reason}]}`) az app eltárolja; a valódinak ítélt levél a megszokott
  „Lehet fontos levél a Gmail Spam mappájában” listára kerül, értesítéssel. Áthelyezni („Nem spam – a Beérkezőbe”) továbbra is csak ember tud. A pendingben: `spamFolder.open`.
- Migráció 056 (`mail_threads.spam_*`, `spam_candidates.legit` NULL-ozható + `body_excerpt`, `known_sender`); `src/lib/spam.ts`, `/api/ingest/spam`, `/api/spam/inbox/[id]` (Levelek joga kell).
- Teszt: `tests/spam-chat.test.ts` (5 teszt; 8 szándékos hibából 8-at elkap); e2e: Ma sorrend, „Minden OK” szöveg és „Nem megy vele” szám, spam-gyanú fül (képernyőkép 113, 114).
- Teljes futás (2026-12-15 este): vitest 496/496, build OK, e2e 486/486.
- Élesítés ellenőrizve (2026-12-15 este): web + worker success; `/api/health` 200; `/ma` 307 (8 bájt); `/api/spam/inbox/…` belépés nélkül 401; a pendingben megvan a `spamFolder`.

## 42. Automatikus olvasottság: „Csak ami nem igényel választ” – élesítve (PR #56, 2026-12-15)
Dani 2026-12-15: „Szeretném, ha a kettő szinkronban lenne… ha nem kell rá válasz, akkor simán tegye olvasottá. Mindenre legyen valami action.” → választása: „Csak ami nem kell”.
- Három mód (Beállítások → Gmail-kapcsolat, csak admin): **Csak ami nem igényel választ** (hírlevél / tájékoztató, „Nem kell válasz”, „Később”, megválaszolt, törölt → olvasott itt és a Gmailben;
  a válaszra váró olvasatlan marad, amíg a válasz el nem megy – így a Gmailben olvasatlan = teendő van), **Minden feldolgozott** (a régi „bekapcsolva”), **Kikapcsolva** (a V1.8 alapértéke).
- Migráció 057: a mód „Csak ami nem igényel választ” (tudatos eltérés a V1.8 alapértékétől, Dani döntése; naplózva). Levelet ettől semmi nem küld ki.
- Teszt: `tests/auto-read.test.ts` új eset, `tests/chat-no-reply.test.ts` (a „nem kell válasz” most olvasott lesz; kikapcsolva nem változik); 3 szándékos hibából 3-at elkap.

## 43. Publisher Score 2. lépés (V1.8 9.) – élesítve (PR #57, 2026-12-16)
Dani 2026-12-16: „Oke menjen majd a publishing score 2. De jól legyen szofisztikálva, hogy minél validabb számok jöjjenek ki”; megtérülés mércéje: „az a és b keveréke”
(saját eladási adatból javaslat + admin által állítható mérce); „Nekünk csak fizetősek vannak még egyelőre, de lesz F2P”.
- **Tények adatból (`src/lib/ps-data.ts`):** a chat összehasonlító játékokat ad (Steam appid / Quest-azonosító), a számokat az app a hivatalos boltból kérdezi le (gyorsítótár 7 nap, `ps_store_cache`).
  - Piac = az összehasonlító játékok értékelésszám-mediánja a saját játékaink szintjéhez mérve (legalább 3 használható; 6 évnél régebbi és – fizetősnél – ingyenes kimarad).
  - Megjelent játék közönsége = saját értékelésszáma ugyanígy; különben igazolt wishlist-állítás a beállított mércéhez.
  - Megtérülés: (1) a játék 3 pénzügyi forgatókönyve (Arctavia-profit; automatizált profilban profit / emberóra) a beállított mércéhez; ha nincs,
    (2) prémiumnál korai becslés: összehasonlító értékelésszám (alsó negyed / medián / felső negyed) × saját eladás / értékelés arányunk (legkisebb / medián / legnagyobb) × ár × realizált hányad,
    a saját játékaink nettó mediánjához; (3) F2P-nél csak a fejlesztő idézett adataiból (havi aktív × fizetők aránya × havi költés × 12) a beállított F2P-mércéhez. Értékelésszámból F2P-nél nem becslünk.
  - Minőség kizárólag emberi QA-ból (beküldött / átnézett teljes űrlap mediánja; kritikus hiba → legfeljebb 4); QA nélkül a chat pontja előzetes, legfeljebb 7.
  - A saját arány: Steam pénzügyi letöltés (mikrotranzakció nélkül) vagy CSV-import ÷ nyilvános értékelésszám; csak legalább 50 értékelésnél; egyetemes szorzó nincs.
  - Pontozás log skálán: a mércével egyező = 5, kétszeres = 7,5, négyszeres = 10, fele = 2,5, negyede = 0 (induló szabály, pilot után kalibrálandó).
- **A fejlesztő igazolatlan állítása legfeljebb 7 pont** (8+ csak store / saját adat bizonyítékkal). Számszerű állítás csak akkor számít, ha az idézet szó szerint ott van, a szám benne van, pénznél dollárban.
- **Adatbizalom:** forrás szerint – saját adat / QA 1 (egyetlen saját játékból kalibrálva 0,8), store 0,85, fejlesztői állítás 0,5; lefedettség 40, minőség 35, frissesség 25.
- **Végső kapu** (mindig az aktuális adatból): valós QA, benchmark, üzleti adat vagy dokumentált „nincs adat”, 3 pénzügyi forgatókönyv, jogok tisztázva (ember jelöli), teljes pont, pont ≥ 80,
  adatbizalom ≥ 75; automatizált profilban Automation Score ≥ 85 és legfeljebb 2 emberóra / hó. Állapot: Döntésre kész / Adat kell / Emberi teszt kell / Felfüggesztve / Küszöb alatt.
- **Döntési kártya (csak admin):** Kell / Nem kell / További adat; „Kell” emberi QA nélkül nem adható (a QA-kapu nem kerülhető meg), más hiánynál csak indokkal (felülbírálás, jelölve).
  Profil (prémium / automatizált), jogok, dokumentált „nincs adat”; szempont-felülbírálás indokkal (a minőség nem írható felül) – minden új sor, a régi értékelés megmarad, naplózva.
- **Automation Score:** 6 szempont (20/20/15/15/15/15), a terhelés a tervezett órákból (÷ 12) a havi kapacitáshoz mérve.
- **Bizalmasság:** a saját kalibráció, a mércék és a becsült darab / bevétel csak adminnak látszik (Csapattagnak nem); a jegyzetekben nincs saját szám.
- **Beállítások → Publisher Score:** küszöbök (60 / 80 / 75 / 85 / 2) és 8 mérce; üresen a saját adatból számolt javaslat; döntés-statisztika (elfogadási arány a döntésre kész kártyáknál).
- **Újraszámolás (worker, 5 percenként):** ha a QA, a pénzügyi számítás, a beállítás vagy a saját adat frissebb az utolsó értékelésnél; változás nélkül nem ír új sort. A saját játékok értékelésszáma hetente.
- A régi (1. lépés szerinti) pontokat az app újra kéri a chattől (visszamenőleg); a chat egyszerre legfeljebb 3 szálat küld.
- Migráció 058; `src/lib/publisher-score.ts`, `src/lib/ps-data.ts`, `/api/threads/[id]/publisher`, `/api/settings/publisher-score` (mindkettő csak admin).
- Teszt: `tests/publisher-score-2.test.ts` (új) + `tests/publisher-score.test.ts` (igazítva a 7-es plafonhoz és az új minőségi súlyokhoz); e2e: kapu, döntés, felülbírálás, Beállítások (képernyőkép 115, 116).
- Mutációs ellenőrzés: 22 szándékos hibából 22-t elkap. Teljes futás (2026-12-16): vitest 518/518, build OK, e2e 502/502.

## 44. Ma oldal és önálló küldés javítása (Dani 2026-12-16) – élesítve (PR #58, 2026-12-16)
Dani kérése: (1) a kiemelt játékok mind 70 pontosak → valódi pont, mind a körhintában, videó magától; (2) kevés levél megy ki magától; (3) a vezetői összefoglaló legyen naprakész, mondja el a tegnapot, lenyitható; (4) jobb spam-szűrés.
Dani döntései: „Legjobb 5 + Összes”; új témák „Köszönő / átnézzük” és „Pitch elutasítása”, „Kapu nélkül”; spam: „Valódi levél a spambe”.
- **Kiemelt lehetőségek:** a régi, szabályalapú demó-értékelés (külső AI módban minden VR-játékra ~70) helyett a Publisher Score. A Ma oldalon a legjobb 5 (az előszűrésen elbukott nem kiemelt), a végén „Összes játék (N)” → `/ma/lehetosegek`
  (pontszám szerint, az elbukottak külön, a lista végén). A kártyán: pontsáv, előszűrés, adatbizalom, erősség, kockázat, linkek. Csak az utóbbi 45 napban mozgott, nem rejtett levelezés.
- **Videó magától, hang nélkül**, amikor a kártya legalább félig látszik: Steam-trailer, különben YouTube / Vimeo link a levélből (YouTube: `youtube-nocookie.com`). A Steam 2025 óta HLS-ben adja a trailert
  (ellenőrizve 2026-12-16 a Steam appdetails válaszán: `movies[].hls_h264`, mp4 nincs) – iPhone / Safari natívan játssza (valódi iPhone-on még nem kipróbálva: a teszt-böngésző Chromium); ahol nem (pl. asztali Chrome), ott kép + „Trailer a Steamen” link.
  A régebben mentett bolti adatokban nincs trailer: a worker 5 percenként legfeljebb 4 pontozott játéknál pótolja (`fillMissingTrailers`); a „nincs trailer” is mentődik.
- **Önálló küldés – két új téma (kapu és próbakör nélkül bekapcsolható, alapból KI):** „Köszönő / átnézzük válasz” (csak köszönet / átnézzük, ígéret és üzleti érdemi válasz nélkül; a bejövő pénzügyi kérés itt is megállít)
  és „Pitch elutasítása” (csak ha a legutóbbi Publisher Score előszűrése „nem ment át”, és nincs „Kell” döntés; pénzügyi összeg a mi szövegünkben megállít). A chat utasítása: többedik körnél nem eszkalál pusztán a sorszám miatt (leírás 5.).
  Migráció 059 (a téma-lista + a régi tervezetek egyszer újra a chathez kerülnek besorolásra).
- **Vezetői összefoglaló az adatbázisból** (nem AI, nem demó): tegnap / ma eddig beérkezett, elküldött, ebből magától; most hány levél vár a döntésedre és miért (a „Miért nem ment ki magától?” okaiból), hány megy ki hamarosan magától;
  legjobb 3 játék; spam. Legfeljebb 150 szó. „Bővebben”: táblázat, a rád váró levelek okkal, a magától kiment levelek, legjobb játékok, spam-linkek.
- **Spam mappa:** eddig a tömeges (hírlevél-eszközzel küldött) és a titkos másolatban (BCC) kapott levél ellenőrzés nélkül kiesett – így valódi pitch is elveszhetett. Most a BCC-s levél mindig a chat elé kerül, a tömeges is, ha játékbeküldésre utal
  (Steam / itch / Quest link, pitch, demo, trailer, press kit stb.). Lapozva 200 szálig visszanéz, a már látottat kihagyja. Migráció 060: a régi „Tömeges vagy nem nekünk címzett” kiszűrtek újra átnézésre kerülnek.
- Fájlok: `src/lib/featured.ts`, `src/components/FeaturedGames.tsx`, `src/app/(app)/ma/lehetosegek/`, `src/lib/exec-summary.ts`, `src/lib/autonomy*.ts`, `src/lib/spam.ts`, `src/lib/mail/gmail-provider.ts`, `src/lib/market/sources.ts`.
- Teszt: `tests/featured.test.ts`, `tests/exec-summary.test.ts` (új), `tests/autonomy.test.ts`, `tests/publisher-score.test.ts`, `tests/spam.test.ts` (bővítve); e2e: kiemelt sáv, Összes játék, összefoglaló lenyitva, 6 téma.
- Mutációs ellenőrzés: 19 szándékos hibából 19-et elkap (az első körben 6-ot nem – a teszteket szigorítottam). Teljes futás (2026-12-16): vitest 532/532, build OK, e2e 511/511.
- Az Önállóság oldalon az új témák közérthető leírást kapnak (`CAT_HELP_UI`); a Claude a mezőnevekkel ellátott változatot kapja.

## 45. Meta (Quest) trailer + fő platform; 41. szabály 85 felett (Dani 2026-12-16) – élesítve (PR #59, 2026-12-16)
Dani kérése: „Ne csak a steam induljon el (videó), hanem a metás is, ha van (először a main platformjának a videója, ha meg lehet állapítani)”; a 41. szabályhoz: „B”.
- **Quest-trailer:** a Meta Quest-adat eddig is a vrdb.app játékoldaláról jön (másodlagos forrás, lásd „Ismert korlátok”); az oldal első videója MP4 (a Meta bolti trailer másolata, kb. 16 MB / videó), minden böngésző lejátssza.
  Csak a vrdb.app saját tárhelyéről (`https://…vrdb.app/videos/….mp4`) fogadjuk el, másképp „nincs trailer”. A régi bolti adatokhoz a worker pótolja (Steam + Quest, 5 percenként legfeljebb 4).
- **Fő platform** (`mainStoreOf`): ha csak egy bolt adata van, az; különben a levélben előbb linkelt bolt (Steam / Quest store); ha ez sem dönthető el, VR-játéknál a Quest, egyébként a Steam.
  Elöl a fő platform videója (és képe); ha az a böngészőben nem játszható (pl. Steam HLS asztali Chrome-ban), a következő jön, végül YouTube / Vimeo a levélből, ha egyik sem: kép + „Trailer a … oldalon” link.
- **41. szabály („Más kiadóval is tárgyal.” jelzés), Dani: „B”:** csak ha a legutóbbi Publisher Score sávjának felső vége legalább 85. A chat erre utasítást kap, és a szerver is kiveszi a jelzést (javasolt lépés + figyelmeztetés), ha nincs pontszám, vagy a felső határ 85 alatt van (`stripOtherPublisher`).
- Teszt: `tests/featured.test.ts` (fő platform, Quest-trailer, pótlás, idegen cím), `tests/market.test.ts`, `tests/publisher-score.test.ts` (41. szabály); e2e: a kiemelt kártya videó-sorrendje a linkek szerint.
- Teljes futás (2026-12-16): vitest 536/536, build OK, e2e 513/513; mutációs ellenőrzés: 9 szándékos hibából 9-et elkap.

## 46. Publisher Score 3. szabályverzió + a régi játékoknál is a Publisher Score (Dani 2026-12-16) – élesítve (PR #59, 2026-12-16)
Dani: „javíts ki ezt a 3-at, utána élesíts mindent”, „a régi játékoknál is már a Publisher Score jelenne meg, mert azokat is frissíteni kellene”.
- **Bolti leírás:** a chat pontja bolti (store-oldali) idézettel is legfeljebb 7 – a bolti leírást is a fejlesztő írja. 8+ csak ott lehet, ahol az app adatból számol (hivatalos bolti számok, saját eladás, emberi QA).
- **Wishlist-mérce a saját adatból:** ha a Beállításokban üres, a saját Steam-játékaink kívánságlista-állománya a megjelenés napján (medián). A Steam napi adataiból számolva (hozzáadás − törlés − ajándékozás
  a megjelenés előtti napokra; megjelenés = az első nap, amikor kívánságlistáról vásárlás történt). Csak hézag nélküli, minden napon ismert hozzáadású játék számít (`ownWishlistAtRelease`). BIZALMAS (csak admin látja a mércét).
  A fejlesztő wishlist-száma (idézettel) ehhez mérve, legfeljebb 7 pont. Megjegyzés: a fejlesztő száma a megjelenés előtti, a mérce a megjelenéskori – az összevetés inkább óvatos.
- **Hasonló játékok:** a chat utasítása: 4–8 játék, hasonlóság szerint, ne siker szerint (a közepesen és gyengén teljesítők is). Az app legalább 4 azonos boltbeli hasonló játéknál a legtöbb értékelésűt kihagyja (indokkal a kihagyottak között).
  Ez csak egy kiugró sikerjáték torzítását szűri; ha a chat következetesen csak sikerjátékokat választ, azt a lista mutatja a panelen, és admin a piaci pontot indokkal felülbírálhatja.
- **Szabályverzió 3:** minden régebbi pont újra a chathez kerül (`threadsToScore`, a `remaining` mutatja a hátralékot). Migráció 061: a worker a meglévő pontokat a chat korábbi bemenetéből azonnal újraszámolja az új szabályokkal
  (a régi értékelés megmarad; az újraszámolt sor a régi szabályverziót viseli, így a chat teljes újrapontozása sem marad el).
- **A régi szabályalapú pontszám sehol nem látszik, helyette a Publisher Score:** Ma (levélkártya), levél oldala (ha még nincs: „még nincs” jelzés; a régi elemzés tényei pont nélkül, „Játék-adatok”), projekt oldala (nav + szakasz, link a levelezéshez),
  Játékok lista (jelvény, alapértelmezett rendezés Publisher Score szerint; a régi verdikt-szűrő kikerült) és adatlap, csapat-összefoglaló (a tesztelési prioritás a sáv alsó végéből; előszűrésen elbukott: alacsony), a vezetői összefoglaló alapja.
  Az „Összes játék” oldal a régebbi (45 napnál régebben mozgott) levelezések játékait is mutatja; a Ma kiemelt sávja továbbra is az utóbbi 45 napból választ. A trailer-pótlás a régebbi pontozott játékoknál is fut.
- Fájlok: `src/lib/publisher-score.ts`, `src/lib/ps-data.ts`, `src/components/PsBadge.tsx` (új), `src/components/EvaluationPanel.tsx`, `src/components/ProjectView.tsx`, `src/app/(app)/jatekok/*`, `src/lib/overview.ts`, `src/lib/digest.ts`, `src/lib/featured.ts`, `db/migrations/061_ps_rubric3.sql`.
- Teszt: `tests/publisher-score-2.test.ts` (bolti idézet, kihagyás, wishlist-mérce és saját kívánságlista, szabályverzió + újraszámolás, rövid pont listákhoz), `tests/featured.test.ts`, `tests/decks-digest.test.ts`; e2e: levél, Ma kártya, Összes játék (régebbi is), Játék-adatlap.
- Teljes futás (2026-12-16): vitest 541/541, build OK, e2e 517/517; mutációs ellenőrzés: 14 szándékos hibából 14-et elkap (az első körben 3-at nem – a teszteket szigorítottam).

## 47. Kevesebb emberi döntés: pénzkérésnél is önálló elutasítás / köszönő levél (Dani 2026-12-16: „A: Igen”, „B: Igen”) – élesítve (PR #60, 2026-12-16)
Kiinduló helyzet (élesben, 2026-12-16 délután, a két új téma bekapcsolása után): 6 levelezés várt emberi döntésre, mind „nincs téma” okkal – a chat a pénzügyi kérés
(finanszírozás, bevételmegosztás, NDA) miatt ember elé tette őket, akkor is, ha a válasz elutasítás vagy csak „átnézzük” lett volna. **Tudatos eltérés a V1.8-tól**
(ott pénzügyi kérdésnél mindig ember dönt), Dani döntése:
- **A) Pitch elutasítása:** az előszűrésen nem átment játék elutasítása akkor is mehet magától, ha a fejlesztő pénzt / finanszírozást / bevételmegosztást / NDA-t kér
  (elutasításkor semmit nem vállalunk). A szerver eddig is csak a saját szövegünkben lévő pénzügyi szót / összeget nézte; most a chat utasítása is ezt mondja.
- **B) Köszönő / átnézzük:** pénzügyi / feltétel-kérdésre a köszönő levél („a részletekről az értékelés után beszélünk”) mehet magától; a saját szövegben pénzügyi szó,
  összeg nem lehet (`moneyOffer` → megáll). A döntés nem vész el: a chat döntési feladat-javaslatot ad, és ha kihagyja, az app veszi fel
  (`MONEY_DECISION_TASK`, magas, „döntés-előkészítés”), ha az utolsó bejövő levélben pénzügyi tartalom van. Más témánál a bejövő pénzügyi jelölés továbbra is megállít.
- Továbbra is ember dönt: valódi tárgyalás / szerződés, rendezvény, kiadói együttműködés, mobiljáték, spam-gyanú, a replyRules „ember dönt” esetei, futó projekt, a végső „Kell” döntés.
- Migráció 062: `chat_rules_changed_at` frissítve → a meglévő, el nem küldött, kézzel nem átírt tervezetek egyszer újra a chathez kerülnek besorolásra.
- Tesztek: `tests/autonomy.test.ts` (köszönő: bejövő pénz nem állít meg, saját pénzügyi szó igen, más témánál igen; döntési javaslat: pénz nélkül nincs, pénznél az app veszi fel,
  a chat sajátja mellé nem tesz másikat, más témánál nincs; a chat utasítása mindkét eltérést leírja). Mutáció: 7-ből 6 elkapva (a 7. csak szövegátírás, a teszt más részletet néz).

## 48. Kipróbálatlan build → nincs önálló elutasítás (Dani 2026-12-16: „Építsd be”) – élesítve (PR #61, 2026-12-16)
Előzmény: a vulkáni sandbox-játék (előszűrés „nem ment át”, 32,5–47,5 pont, adatbizalom 54) fejlesztője december 7-én játszható Windows-buildet ígért;
az elutasítás magától kiment volna. Dani: „Ne utasítsd így el, várjuk meg a válaszát.” (Az élő tervezetet a chat aznap semlegesre cserélte, téma nélkül.)
- **Szabály:** ha a fejlesztő buildet / demót / kulcsot / letöltési linket küldött vagy ígért (levélszövegben vagy csatolmánynévben, pl. `.apk`, `.exe`),
  és a játékhoz még nincs beküldött emberi QA-űrlap (`qa_reports` + `qa_assignments.status` = submitted / reviewed), az elutasítás nem megy ki magától
  (`build_kiprobalatlan`, látszik a „Miért nem ment ki magától?” listában). Beküldött QA után a szokásos szabály él.
- Felismerés: `src/lib/build-detect.ts` (`BUILD_RE`, `mentionsBuild`, `buildUntested`) – szándékosan tág (inkább kerüljön ember elé); a „demo video / trailer” nem számít.
  Ha a levélhez nincs játék-adatlap, QA sem lehet → kipróbálatlannak számít.
- A chat a pendingben szálanként `buildUntested` jelet kap; ilyenkor nem elutasít, hanem megköszöni, jelzi, hogy kipróbáljuk / várjuk, „koszono” téma, és
  „Build kipróbálása” feladat-javaslat (QA). Nem átment előszűrésnél ez az egyetlen eset, amikor a köszönő téma megmarad (más téma továbbra sem).
- Migráció nincs: a meglévő tervezetek nem kerülnek vissza a chathez (különben a sandbox-szál semleges tervezete helyett felesleges köszönő levél mehetne ki);
  a szerveroldali tiltás a meglévő elutasítás-tervezetekre is azonnal érvényes.
- Tesztek: `tests/autonomy.test.ts` (build nélkül mehet; ígért build sortöréssel is, csatolt `.apk` → megáll; kiosztott, be nem küldött teszt nem elég; beküldött QA után mehet;
  felismerés 11 igen / 7 nem példa; chat-betöltés: build nélkül nincs téma, kipróbálatlan buildnél „koszono”, más téma nem; a pending jelzi). Mutáció: 8-ból 7 elkapva,
  a 8. egyenértékű (kiosztott teszthez nincs űrlap, így az állapotfeltétel bővítése nem változtat).

## 49. Publisher Score 4. szabályverzió: részpontok, Platform szempont, háromlépcsős küszöb (Dani 2026-12-16) – élesítve (PR #62)
Dani: „Ezt a score rendszert kicsit jobban át kéne dolgozni” – túl sok a „nincs adat”, túl korán utasít el, a szempontokat „jobban kibontani és szofisztikálni”;
„Új szempont: Platform”; „az elején kevesebb pont érhető el, mert még nem jött be build … az elején kevesebb kelljen a továbbmenetelhez, a tárgyalások közepén
egy checkpoint magasabb, a végén is magasabb” → **„40 / 60 / 80”**, félúti bukásnál **„Magától elutasít”**, súlyok és platformpontok **„Jó így”**.
**Tudatos eltérés a V1.8 9.-től** (ott egy előszűrés 60 és a végső kapu 80; félúti lépcső nincs) – Dani döntése.
- **Súlyok (100):** piac 15, minőség 20, közönség 10, megtérülés 15, **platform 10**, csapat 10, készültség 10, marketing 10. Minden szempont részpontokra bomlik
  (`src/lib/ps-subs.ts` → `SUB_DEFS`; a szempont súlya = a részpontok összege; a szempont kijelzett pontja a részpontok pontértékkel súlyozott átlaga).
- **Részpontok és forrásuk** (adatból 10-ig; a fejlesztő állítása – levél, deck, bolti leírás – legfeljebb 7):
  platform (Steam VR-kategória / Quest-oldal, vagy a chat idézett állítása; VR 10, csak PC 6, csak mobil 3, csak konzol 0 – Dani 2026-12-16: „nem kell adni”);
  piac: hasonló játékok értékelésszáma (7), pozitív arányuk a Steam-sávok szerint (4), trend: friss (½–2 éves) vs régebbi hasonló játékok évi értékelésszáma (4; a régebbieknél az első 2 évre vetítve – óvatos irány, induló szabály);
  minőség: első benyomás (6; a játék saját Steam-értékelése ≥ 10 értékelésnél, különben a chat előzetes véleménye), emberi QA (14, csak a félúti ellenőrzéstől);
  közönség: méret (6; megjelent játéknál értékelésszám, különben igazolt wishlist), wishlist-ütem (2, chat), közösség (2, chat);
  megtérülés: várható profit (9; pénzügyi számítás alap forgatókönyve > korai becslés > F2P > chat), pénzügyi kockázat (3, chat), pesszimista forgatókönyv (3, csak pénzügyi számításból, végső kapu);
  csapat: korábbi Steam-játékaik (5; a chat adja az appid-t, az app a Steamen ellenőrzi, hogy ugyanaz a fejlesztő – a beküldött játék kimarad), válaszidő a mi leveleinkre (3; medián, az automatikus válasz nem számít), tapasztalat (2, chat);
  készültség: build (4; beküldött QA 10, a fejlesztő buildet küldött / ígért 6), bolti állapot (3; megjelent 10, Early Access 8, dátummal 6, dátum nélkül 4), ütemterv (3, chat);
  marketing: bolti anyagok (4; trailer 8, csak kép 4, semmi 2; régi bolti adatnál „nem tudjuk”), illő creatorok a saját adatbázisunkban (3; csak 20 aktív creator felett), hook (3, chat).
- **Lépcsők:** emberi teszt előtt az *első szűrés* (40) csak a pitchből elérhető részpontokat nézi (83 pont), beküldött QA után a *félúti ellenőrzés* (60) a 97 pontot;
  a *végső kapu* (80) a teljes 100-at. „Nem ment át” = a legjobb esetben sem éri el az aktuális lépcső küszöbét → a „Pitch elutasítása” témában magától mehet
  (félúton is, Dani: „Magától elutasít”; QA után a kipróbálatlan-build védelem már nem áll meg). A lépcső eredménye a levél oldalán és a chatnek (`stage`, `stageMin`, `stageMax`, `threshold`).
- **Végső kapu:** „Minden szempontra van adat” = minden szempontnak legalább egy részpontja ismert; a végleges pont az alsó határ (a hiányzó részpont 0-nak számít – óvatos).
- **Adatbizalom** részpontonként (lefedettség, forrás minősége), a képlet változatlan.
- Beállítások → Publisher Score: új mező „Félúti ellenőrzés küszöbe”; sorrend kötelező (első ≤ félúti ≤ végső). **Migráció 063:** a mentett beállításban 40 / 60
  (ha a végső legalább 60), és újraszámolás-jelzés; a chat a szabályverzió miatt (3 → 4) minden szálat újra megkap.
- A chat új mezői: `platforms`, `developer`, `devGames`, `subs` (ütem, közösség, pénzügyi kockázat); a régi bemenet is olvasható (az app azonnal újraszámol belőle).
- Tesztek: `tests/publisher-score.test.ts`, `tests/publisher-score-2.test.ts` (részpontos elvárások; teljes kézi számítás a végső kapura: 81,9 pont, adatbizalom 92;
  félúti bukás 16,8–55,8 < 60), új `tests/publisher-score-4.test.ts` (rubrika, bolti adat, platform-idézet, levezetés, korábbi játékok ellenőrzése a Steamen, válaszidő, creatorok, beállítás + migráció).
  A levél oldalán a részpontok szempontonként lenyithatók (alapból csukva, mobilon rövid marad). Dani 2026-12-16 este: csak konzol 0 pont; a 41. szabály marad (sáv felső vége ≥ 85); végső kapu = 100-ból legalább 80. vitest 558/558, e2e 519/519, mutáció 24/24 (szándékos hibát a tesztek mind elkapják).

## 50. „Nem igényel választ” = lezárva + olvasott; Dani chatben adott utasításai (Dani 2026-12-16) – élesítve (PR #63)
Dani: „ha nem igényel választ is legyen egy válasz, ami nálunk be van kattintva (eltűnik tőlünk, és a levelezésünkben olvasott lesz)”; „Rejtsd el, ha spam!”; „ugyanúgy viselkedjen, hogy nem igényel választ”.
- A chat „nem kell válasz” döntése eddig nem zárta le a levelezést, ha már volt hozzá (a chat korábbi) tervezete. Most a chat saját, kézzel nem szerkesztett tervezete (`source = 'ai'`)
  elvetett lesz, a levelezés „Nem igényel választ”, és az automatikus olvasottság („Csak ami nem kell”) olvasottá teszi itt és a Gmailben. A „Visszasorolom” a tervezetet visszaállítja.
  Ember írta / átírt tervezethez, emlékeztetőhöz, küldés alatt lévőhöz és kézzel visszanyitott levelezéshez nem nyúl (`src/lib/briefing.ts`).
- A chat utasítása pontosítva: nem kell válasz, ha a levél csak tájékoztat (pl. „for your reference”, portfólió), vagy ha az ügy egy újabb levelezésben folytatódik. Migráció 064: a régi, el nem küldött tervezetek egyszer újra a chathez kerülnek.
- `POST /api/ingest/thread-actions` (`src/lib/chat-thread-actions.ts`): Dani chatben adott, kifejezett utasítására a chat lezárhat („nem_igenyel”) vagy spamként elrejthet („spam” → Elrejtett fül) egy levelezést;
  csak aktív admin kulcsával, indokkal naplózva; ütemezett futásban soha (nincs a pending / howTo listában). Levelet nem küld, a Gmailből semmit nem töröl; az appban visszacsinálható.
- Tesztek: `tests/chat-thread-actions.test.ts` (5), `tests/chat-no-reply.test.ts` igazítva; mutáció 6/6; vitest 563/563, e2e 519/519.

## 51. Publisher Score: egy szám a sáv helyett (Dani 2026-12-16) – élesítve (PR #64)
Dani: „A publishing score-ok ne tól–ig legyenek, hanem egy szám. Akkor alsó–felső nem jó.” → választása: **„Várható pont”**.
- A kijelzett szám = az ismert részpontok + a hiányzó részpontok fele, vagyis a hiányzó adat átlagosnak (5/10) számít (`expectedScore` a `src/lib/ps-subs.ts`-ben).
  Mindenhol egy szám: levél oldala (fejléc, lépcső-sor, döntések), Ma (levélkártya, kiemelt játékok, vezetői összefoglaló), Lehetőségek, Játékok, napi játék-összefoglaló.
  A sorrend is e szerint (kiemelt, legjobb játékok, Játékok lista); a tesztelési prioritás is ebből.
- A döntések NEM változnak: első szűrés / félúti ellenőrzés „nem ment át” csak ha a legjobb esetben sem érné el a küszöböt; a végső kapunál a hiányzó részpont továbbra sem ad pontot
  (a kapu-sor ezt szövegesen jelzi). A 41. szabály marad (a belső felső határ ≥ 85). A chat a `score` mezőt is megkapja.
- Tesztek: `tests/publisher-score-4.test.ts` (várható pont), `tests/exec-summary.test.ts` (a sorrend a várható pont szerint – az alsó határ szerint más lenne), `tests/featured.test.ts`, `tests/decks-digest.test.ts`, e2e; vitest 564/564, e2e 519/519.

## 52. Kódátnézés: videók, önálló küldés, jogosultság, Publisher Score (Dani 2026-12-17: „nézd át a teljes agent kódot … van-e benne hiba vagy ellentmondás”) – élesítve (PR #65)
- **Kiemelt videók:** a Steam-trailer (HLS) asztali Chrome-ban is indul (`hls.js/light`, a kártya méretéhez illő minőség); ha a böngésző nem engedi az automatikus indítást, ▶ gomb;
  hibás / törölt YouTube-videó → a következő videó jön (YouTube-üzenet `onError`); kép nélkül a YouTube-bélyegkép a háttér; a játékonkénti 3 videó-link mind számít;
  a hiányzó vagy 7 napnál régebbi trailert a worker újra lekéri (`trailerAt`). Valódi Chrome-ban kipróbálva (Steam HLS, hibás YouTube → Vimeo, ▶ gomb).
- **Önálló küldés – a kevés kiküldés valószínű fő oka:** a pénzügyi szavakat szórészletként is kereste (pl. „feedback” → „fee”, „Thanks in advance”, „advanced”, „díjnyertes”),
  és a levelet „Pénzügy” miatt megállította. Most csak teljes szó számít (`src/lib/draft-tags.ts`; 11 hamis és 10 valódi példa tesztelve).
- **Önálló küldés – biztonsági javítások:** kézzel átírt tervezet csak emberrel megy ki, és a chat nem sorolja át témába; átmeneti Gmail- / beállítási hiba nem számít „megpróbálta”-nak;
  későbbre tett vagy lezárt levelezés emlékeztetője nem megy ki magától; a chat nem nyit újra egy közben megválaszolt levelezést; „Visszasorol” törli a „nem igényel választ” javaslatot;
  a worker egy feladatának két köre nem fut egymás mellett (`scripts/worker.ts`). Teszt: `tests/auto-safety.test.ts`.
- **Szinkron:** egy hibás levelezés (NUL-karakter a fejlécben) nem akasztja meg a többit (szálankénti hibakezelés, `failedThreads`).
- **Jogosultság („Leveleket csak Admin és Csapattag lát”):** a játék- és projektoldal (és a projekt-API) Közreműködőnek / Olvasónak levél, levélrészlet, levélből idézett adat, partnercím
  és szakasz-idézet nélkül jelenik meg (`withoutMail`, `gameWithoutMail`); a személyes szabály verziótörténetét csak a gazdája kérheti le; a Beállítások naplójában a csak admin döntések
  (Publisher Score, eladási adat) Csapattagnak nem látszanak. Teszt: `tests/no-mail-view.test.ts`, `tests/coach.test.ts`.
- **Publisher Score:** veszteséges pénzügyi forgatókönyv 0 pont (eddig 2 – így több pontot kapott, mint egy kis nyereség); a kijelzett szám mindenhol egyszer kerekített egész
  (`shownScore`; eddig 47,45 → 47,5 → 48 is előfordult, a panel tizedest mutatott); a napi játék-összefoglaló legjobb 15-je, a projekt legjobb levelezése a várható pont szerint;
  a vezetői összefoglaló legjobb játékaiból kimarad a lezárt / törölt projekt; a fejlesztő számszerű állítása mellett a saját idézete látszik; a Játékok oldal régi „érdemes” szűrője kivéve.
- **Teszthiba:** `tests/steam-financial.test.ts` UTC éjfél előtti fél órában elbukott (időfüggő) – javítva.
- **Dani döntésére vár (nem változtattam):** lásd a chatben feltett kérdéseket (7 napos automatikus lezárás, utánkövetés önálló elutasítás után, lezárt levelezésbe jött új válasz,
  kijelzett pont ↔ küszöb, kockázat-jelölés külső módban, „Kell” döntés ↔ elutasító tervezet, automatikus olvasottság ↔ kézi „olvasatlan”, „kiemelt lehetőség” csempe ↔ kiemelt sáv, játék-pénzügy láthatósága).
- vitest 573/573, e2e 519/519.

## 53. Dani döntései a kódátnézés kérdéseire (2026-12-17: „1. A 2. A 3. A 4. A … 5. A 6. A 7. A 8. A 9. B”) + spam a chattel – élesítve (PR #66)
- **1A – 7 napos automatikus lezárás:** a kézzel átírt vagy kézi tervezetű levelezést nem zárja le, és a tervezetét nem teszi elavulttá (`src/lib/maintenance.ts`).
- **2A – nincs emlékeztető elutasítás / köszönő levél után:** ha a mi utolsó levelünk „Pitch elutasítása” vagy „Köszönő / átnézzük” témájú volt, nem készül utánkövetés (`src/lib/followup.ts`).
  Akkor is így van, ha a levelet ember hagyta jóvá ezzel a témával.
- **3A – új válasz újranyitja a kézzel lezárt levelezést** (eddig csak sürgős levélnél) (`src/lib/inbox.ts`).
- **4A – a pont mellett a lépés:** az első két lépésben a szám mellett „Első szűrés: 33 / 83, küszöb 40” (Ma kiemelt sáv; a keskeny jelvényben rövid forma: „53/100 · szűrés 44/83”) – a döntés a lépés pontjaiból
  (83 / 97 elérhetőből) számol, nem a 100-as várható pontból (`stageText` a `src/lib/ps-subs.ts`-ben). A küszöb nem változott (40 / 60 / 80) – Dani kérdése a 45-ről nyitott.
- **5A – szerződés / NDA / kizárólagosság → ember dönt:** ha a tervezetben vagy a bejövő levélben ilyen szó van (angol és magyar, teljes szóként), nem megy ki magától
  („jogi” ok a „Miért nem ment ki magától?” listában) (`legalTerms` a `src/lib/draft-tags.ts`-ben, `src/lib/autonomy.ts`).
- **6A – „Kell” döntés:** a chat megkapja (`publisherDecision` a pendingben, a döntés után újra írja a választ); elutasítást („elutasitas”) ilyenkor az app nem fogad el:
  a régi, nem átírt tervezet elavul, a levelezés a chatre vár (`kell_dontes`) (`src/lib/ingest.ts`).
- **7A – a kézi „olvasatlan” megmarad:** az automatikus olvasottság nem írja felül, amíg nem jön új levél (migráció 065: `mail_threads.manual_unread_msg`; `src/lib/auto-read.ts`).
- **8A – „kiemelt lehetőség” csempe = Publisher Score:** válaszra váró levelezés, amelynek van Publisher Score-ja és az előszűrésen nem bukott el (ugyanaz az alap, mint a kiemelt sávé) (`src/lib/overview.ts`).
- **9B:** a játék-pénzügy láthatósága nem változott.
- **Spam a chattel (Dani utasítására):** `GET /api/ingest/thread-actions` – a Spam mappából még el nem döntött levelek és a beérkezettek spam-gyanúi (kulcs kitakarva); `POST` `spamFolder`
  [{id, legit, reason}] (valódi levél → vissza a Beérkezőbe; spam → marad) és `actions` `nem_spam` (téves gyanú). Csak admin kulcs, csak Dani kifejezett utasítására, ütemezett futásban soha.
  A Gmailből semmi nem törlődik.
- Teszt: `tests/decisions-1217.test.ts` (12 teszt; 7 szándékos hibából 7-et elkap), `tests/ai.test.ts`. vitest 585/585, e2e 519/519.

## 54. Játékok fül: minden játék kártya videóval, „Mit tudunk róla”, teljes levelezés (Dani 2026-12-17: „ugy jelenne meg a jatek ahogy a ma fulon a kiemelt lehetosegeknel”; „Mindenki kártyát kap”) – élesítve (PR #67)
- **Kártya minden játéknak** (a felderítettnek is): kép / videó hang nélkül (ugyanaz a lejátszó, mint a Ma kiemelt sávban: csak a félig látható kártya tölt és játszik),
  név, Publisher Score + lépés, előszűrés, demó, Steam-értékelés, eredet (`src/lib/game-cards.ts`, `src/app/(app)/jatekok/GameCards.tsx`).
- **„Mit tudunk róla”:** összefoglaló („Eddig” vagy a chat összefoglalója), levélváltás száma (tőlük / tőlünk, hány levelezésben, utolsó dátum), hol tartunk (szakasz, kinél a labda,
  következő lépés vagy mire várunk), „Menjünk tovább?” javaslat a Publisher Score lépése és az emberi döntés szerint (a „Kell” / „Nem kell” döntés mindig felülírja).
- **Teljes levelezés:** kattintásra lenyílik, időrendben, a kulcsok kitakarva (`GET /api/games/[id]/mail`). Csak Admin és Csapattag – Közreműködőnél a kártyán nincs levélszám, összefoglaló,
  gomb, és az API 403.
- **Videó:** sorrend: a fő platform bolti trailere (Steam / Meta Quest), a másik bolté, a játék saját trailere, végül a levelezésben linkelt YouTube / Vimeo (legfeljebb 5, ismétlés nélkül).
  A levelezés nélküli (felderített) játékok Steam-trailerét a worker tölti le (`fillGameTrailers`, futásonként 3, hetente frissít; migráció 066: `games.trailer`, `games.trailer_at`).
  Ha a Steam nem válaszol, nem ment semmit (később újra próbálja).
- **Videó kérése a fejlesztőtől (Dani: „elég a Steam … nem menjen ki külön levél”):** a pendingben minden szálnál `hasVideo`; ha nincs bolti trailer és a levelezésben sincs videólink, a chat
  a válaszlevélben egy mondatban kér gameplay-videót / trailert. Külön levél soha; elutasításban és spamre nem. A régi tervezetek emiatt nem íródnak újra (szándékosan nincs új `chat_rules_changed_at`).
- Teszt: `tests/game-cards.test.ts` (8 teszt; 5 szándékos hibából 5-öt elkap), e2e: kártya-tartalom, lenyíló levelezés, Közreműködő nem lát levelet. vitest 593/593, e2e 522/522.

## 55. Új vizsgált Quest VR-játékok (Dani 2026-12-17: „csak VR … Metarol es a Side questrol is … kulon … levelezes nelkul videoval de publisher scoreral … erdekel e minket vagy nem”; v2: „a steam csak vr coming soon jatekokat nezze … a meta storepagre … comming soonat … a side questen … minden”; a Meta / SideQuest engedély szóban, Dani 2026-12-17) – összevonva, PR #68 (2026-12-17)
- **Források** (Játékok → Új vizsgált játékok → Források; csak admin kapcsolja):
  - **Meta Quest – hamarosan megjelenők** és **SideQuest – minden játék**: a SideQuest nyilvános adatszolgáltatásából (`api.sidequestvr.com/v3/apps`, ellenőrizve 2026-12-17: 817 hamarosan megjelenő, 22 601 megjelent tétel; tartalék: a dokumentált `v2/apps` – lásd 59.).
    A Meta-bolti tételeknél a SideQuest a Meta-adatlap linkjét is adja – ez a Meta-kártya forrása. A meta.com-ot az app nem kéri le (az oldal adatai csak JavaScripttel jelennek meg).
    **Alapból KI**; bekapcsolni csak engedély-megjegyzéssel lehet (kitől, mikor – naplózva, ki kapcsolta be). Az app nyíltan megnevezi magát (`ArctaviaDesk/1.0 …`), kérésenként 3 mp szünet,
    naponta egyszer (a worker 20 óránként), és ha a SideQuest elutasítja (401 / 403 / 429), mindkét forrás magától kikapcsol („LETILTVA”). Nincs álcázás, IP-váltás, captcha-megkerülés.
  - **Steam – hamarosan megjelenő VR**: a Steam bolt keresője csak „Coming soon” + VR szűrővel; új játékot a Steam magában nem hoz be, csak ha Questen is megvan
    (a SideQuest-adatból ismert Steam-link alapján) – a többi „nincs Quest-változat” indokkal a Kizárva listára kerül.
- **Szűrés:** csak Quest-játék. Kizárva (külön „Kizárva” lista indokkal): csak PC-s VR (a Steamen jelölt Quest-headset Link-es PC-játékot jelent, nem számít), Quest nélküli (pl. csak PICO),
  2D app / eszköz (app-címke játék-műfaj nélkül), mod / port / emulátor. Demó, Early Access, bejelentett játék bekerülhet. A Meta-boltban már megjelent játék nem kerül be (a kérés: hamarosan megjelenők).
- **Egy játék = egy kártya:** egyezés linkkel (SideQuest / Meta / Steam), vagy azonos név + egyező fejlesztő / kiadó; azonos név más fejlesztővel → külön adatlap + „lehet, hogy ugyanaz” javaslat (ember dönt).
  Levelezésben lévő (pitch) játékot a felderítés nem ír át, csak linket ad hozzá. Az ismételt átnézés a bolti adatot frissíti; tartalmi változásnál (nem az értékelésszám ingadozásánál) a chat újrapontoz.
- **Kártya:** cím, forráslinkek (Meta Quest / SideQuest / Steam; „adat: SideQuest” jelzéssel), videó hang nélkül (a SideQuest-trailer, MP4) vagy „Nincs nyilvános videó”, pont, 1–2 mondatos magyar potenciál,
  „Egyéni fejlesztő” / „Stúdió · név” / „Fejlesztői háttér nem igazolt”, Kiadó (külön mező, bolti adat). Lenyitva (minden állítás forráslinkkel, szó szerinti idézettel ellenőrizve):
  hivatalos weboldal, korábbi VR-játékok, kiadói kapcsolatok, üzleti kapcsolat, a döntések története.
- **Pont: „szerzett / 60”.** A Publisher Score első szűrésének részpontjai közül a levelezés nélkül nem megszerezhetők (válaszidő, előleg-igény, build, ütemterv – 13 pont) kimaradnak: 70 elérhető pont,
  arányosan 60-ra; **a hiányzó adat 0** (a kártyán „értékeletlen: N pont”). 45-től „ajánlott”, alatta „nem ajánlott” – ez csak ajánlás, a döntést nem állítja.
  Megjegyzés: hamarosan megjelenő játékról sokszor kevés a nyilvános adat, ezért gyakran 45 alatt marad; a teljes (100 pontos) skála a levelezés után jön, 80 felett érdekes.
- **Érdekel / Nem érdekel** (Admin és Csapattag): elmentve, szűrhető (Nyitott / Érdekel / Nem érdekel / Összes / Kizárva), bármikor módosítható vagy visszavonható; a története megmarad
  (`game_scout_decisions`), frissítéskor nem változik. **Egyik sem ír vagy küld levelet, levéltervet, és feladatot sem hoz létre**; a játék állapota nem változik. A „Nem érdekel” játékot a chat nem pontozza újra.
  Összevonásnál eltérő döntés esetén az „Érdekel” marad.
- Chat: `GET/POST /api/ingest/scout` (betöltési kulccsal); pendingben `scoutGames {open, fetch, submit}`. A chat pontoz és kutat, levelet nem ír, döntést nem állít.
- Migráció 067 és 068 (még nem futott élesben): `publisher_scores.game_id`; `games.publisher`, `scout_*`; `game_scout_decisions`; `scout_excluded`; `scout_sources` engedély-mezői; források `steam_vr` (BE), `sq_meta`, `sq_native` (KI).
- VRDB API (Meta Quest lista hivatalos kulccsal) ebben a körben nem kell; ha később kell, `VRDB_API_KEY`.
- **Meta-oldal napi ellenőrzés** (Dani 2026-12-17: „Igen, építsd” – a Meta-próba után). Előzmény (próba, 2026-12-17): belépés nélkül a Metán nincs böngészhető „Coming soon” lista
  (kezdőlap, Games, 25 lista átnézve); a SideQuest hamarosan-listájából 166 tételnek van Meta-linkje; a SideQuest-dátum sokszor helykitöltő (év / negyedév vége) vagy elavult
  (18 elmúlt dátumú „hamarosan”; a Paramount+ a Meta szerint 2026-12-16-án megjelent). Megoldás:
  - forrás `meta_pages` (migráció 068) – **alapból KI**, csak admin kapcsolja be engedély-megjegyzéssel (a szerver is ellenőrzi); 401 / 403 / 429-nél magától leáll („LETILTVA”);
  - **böngésző nélkül**: a Meta-bolti oldal HTML-jében lévő szabványos schema.org adatblokkból (`application/ld+json`) – állapot (PreOrder → előrendelhető, InStock → kapható,
    nincs ajánlat → még nem kapható), ár, eszközök, kategória (Games / Apps), kiadó, készítő (`src/lib/market/meta-page.ts`). **A megjelenési dátum nincs benne** (JavaScripttel töltődik) –
    ezért a dátum a SideQuestből jön, a kártyán „SideQuest szerint”, elmúlt dátumnál „már elmúlt, nem friss”; ha a Meta szerint kapható, „Megjelent (Meta-oldal szerint)”;
  - **csak a hamarosan megjelenőket nézi** (Dani 2026-12-17: „a metán elég lenne, ha csak a coming soont nézné”): a SideQuest / Steam bolti adata vagy a játék állapota szerint „hamarosan”,
    és a Meta még nem írta, hogy kapható (`META_SOON_SQL`); amint a Meta szerint megjelent, egyszer bejegyzi, utána többet nem nézi;
  - nyílt User-Agent, csak `https://www.meta.com/experiences/<szám>/`, átirányítás csak a meta.com-on belül, 3 mp szünet; játékonként naponta egyszer, a worker 5 percenként legfeljebb 20 oldalt néz
    (166 oldal kb. 45 perc alatt), a „Nem érdekel” jelölésűt nem; átmeneti hiba nem írja felül a korábbi adatot; a levett oldal („Error | Meta Store”) „nem érhető el” jelzést kap;
  - eredmény: `games.meta_check` + `meta_checked_at`; üres kiadó / fejlesztő a Meta adatából; „kapható” → `release_state = megjelent`; állapotváltozás → bejegyzés a játék történetében;
    a kártyán „Meta-oldal:” sor; a chat a Meta-adatot is megkapja (`meta.store.*` a `<data>`-ban, idézhető), és ha a Meta-állapot változik, újrapontoz (Meta-ellenőrzés nélkül a kulcs változatlan).
  - A döntést (Érdekel / Nem érdekel) nem érinti, levelet / levéltervet / feladatot nem hoz létre. A Publisher Score szabályai nem változtak (a „bolti állapot” részpont továbbra is a Steam / vrdb adatból).
  - Teszt: `tests/meta-page.test.ts` (12 teszt; 18 szándékos hibából 18-at elkap), e2e 15c: Meta-sor a kártyán, a `meta_pages` alapból KI, megjegyzés nélkül 400.
- Teszt: `tests/scout-vr.test.ts` (18 teszt; 17 szándékos hibából 17-et elkap), e2e 15c: SideQuest-link → külön nézet → Érdekel / Nem érdekel / módosítás / visszavonás / szűrők, forráskapcsoló engedély-megjegyzéssel.
  vitest 623/623, e2e 535/535 (a Meta-oldal ellenőrzéssel együtt). Képernyőképek: `kepernyokepek-12/` (demóadattal).
  Élesítés ellenőrizve (2026-12-17): web + worker success; `/api/ingest/scout` él (067 / 068 lefutott); az ütemezett feladat promptjában új 3j lépés (`scoutGames`).

## 56. Duplikált játék-adatlapok: a Claude dönt; Játékok fül: a 10 legjobb elöl (Dani 2026-12-17: „ezt nem nekem kellene megállapítani, hanem az agentnek”, „a 10 legjobb játék legyen megjelenítve, utána legördülő megnyomásával jöjjön a többi”; terv: „mehet”) – összevonva (Dani: „Elesitheted”, 2026-12-17), PR #69
- **Miért volt két adatlap:** minden levelezésből adatlap készül; ha ugyanaz a játék más feladótól (közvetítő, scout), más néven (ugyanattól a cégtől), egy levélben szereplő bolti linkkel vagy a felderítésből is bejön, az app összevonási javaslatot tett, és eddig az ember döntött.
- **Most a Claude dönt** (`src/lib/game-merge-ai.ts`, `GET/POST /api/ingest/game-merges`, pendingben `gameMerges`, migráció 069): mindkét adatlapot megkapja (név, aliasok, fejlesztő, kiadó, platformok, linkek, feladó-domain, legfeljebb 3 levelezés tárgya + összefoglalója + az első bejövő levél eleje, kulcs kitakarva).
  - `ugyanaz` → az app összevonja; csak szó szerinti bizonyítékkal, amely a kapott adatokban szerepel (különben elutasítja – az összevonás nem vonható vissza). Megmarad: több levelezés → levelezéses (nem felderített) → régebbi. A játék történetébe: „Összevonva (Claude) … – indok”; audit `games_merged_ai`.
  - `kulon` → külön maradnak, a javaslat lezárul (többet nem kérdez).
  - `bizonytalan` → az embernél marad, elöl: „Ugyanaz a játék? – a Claude nem tudta eldönteni, te döntesz”, a Claude indoklásával. A chathez nem kerül vissza.
  - A még át nem nézett javaslat összecsukva („a Claude a következő feldolgozáskor eldönti”); kézzel továbbra is eldönthető.
- **Eltérés a jóváhagyott tervtől (jelezve Daninak):** az „azonos bolti link → az app magától összevonja” nem került be, mert a linkek a levél teljes szövegéből jönnek – ha a fejlesztő egy másik játék (pl. versenytárs) linkjét írja a levélbe, az app tévesen vonná össze. Ezt is a Claude dönti el („a játék saját linkje, nem egy említett másik játéké”).
- **Játékok fül:** az első 10 kártya (a választott rendezés szerint; alapból Publisher Score) elöl, a többi „A többi játék (N)” lenyílóban – mindkét nézetben (Játékok, Új vizsgált játékok).
- Tesztek: `tests/game-merge-ai.test.ts` (6), e2e (kitalált bizonyíték elutasítva, „bizonytalan” elöl a Claude indoklásával, legfeljebb 10 kártya elöl); szándékos hibák: 6/6 elkapva. vitest 629/629, e2e 541/541. Képernyőképek: `kepernyokepek-13/` (demóadattal: 16 játék → 10 + 6).
- Összevonás után: az ütemezett feladat promptjába új lépés (3k, `gameMerges`).

## 57. Döntési kártya: a „Döntésre vár” mindent mutat, ami nálad van (Dani 2026-12-17: „a döntésre várnál csak 1 van, a válaszra várnál 4 … egyszerűbb, letisztultabb kép … onnan szeretnék válaszolni kattintással … legyen ott, miért nekem kell válaszolni, és 1-2 szóban mit válaszolnál”; terv: „mehet így”) – összevonva (Dani: „Elesitheted”, 2026-12-17), PR #69
- **Miért volt 1 a 4 helyett:** a „Döntésre vár” csempe eddig csak a projekt-döntéseket és a kockázati jelölésű (jogi / pénzügyi) tervezeteket számolta. A 4 levél tervezete más ok miatt nem ment ki magától (pl. nem rutin levél – nincs téma), ezért csak a „Válaszra vár”-ban látszott.
- **Most** (`src/lib/decisions.ts`, `KPI_SQL.dontes` + `kpis()` / `kpiList()` az `overview.ts`-ben): Döntésre vár = minden levelezés, amelynek kész tervezete nem megy ki magától – ugyanaz a szabály dönt (`autoBlockReasons`), mint a küldésről –, plusz a nyitott projekt-döntések. Nem döntés (kimarad): ami csak a várakozási idő miatt áll, küldés alatt van, vagy amire a Claude még ír választ. A csempe száma = a lista hossza (teszt).
- **Kártya (4 sor):** ki és miről · „Miért te?” (a Claude rövid indoklása; ha nincs, az app okai röviden, pl. „Nem rutin levél · Pénzügy”) · „Javaslatom: Elutasítanám / Folytatnám / Infót kérnék / Megköszönném – rövid ok” · „Elküldöm” (megerősítő ablak a teljes szöveggel; kockázatosnál a levél megnyitását kéri, mint eddig) és „Átírom” (a levél oldala). Ugyanez a Ma oldal levélkártyáján (a részletek – játékadatok, kulcspontok, javasolt válasz – lenyitva) és a „Válaszra vár” listában.
- **Új Claude-mező:** a briefing elemében `proposal: {action, why, humanReason}` (`mail_threads.ai_proposal`, migráció 070). Csak a mostani bejövő levélre szól: új levél után a régi nem látszik (helyette a Claude „javasolt teendő” szövegének eleje). A javaslatban a levelezésben nem szereplő szám helyén „…”. Levelet ez nem küld, döntést nem hoz.
- A 070 a `chat_rules_changed_at`-et is frissíti: a mostani, el nem küldött, kézzel nem átírt tervezetek egyszer újra a Claude-hoz kerülnek, hogy javaslatot kapjanak.
- **Vezetői összefoglaló igazítva:** a „N levél vár a döntésedre” eddig azt is beszámolta, amire a Claude még ír választ; most ugyanazokat számolja, mint a „Döntésre vár” csempe levelei, a többi külön: „M levélre a Claude még ír választ”, „K hamarosan magától kimegy”.
- Tesztek: `tests/decision-card.test.ts` (7), e2e (kártyasorok, Elküldöm → megerősítő ablak, Átírom → levél oldala, Ma kártya); szándékos hibák: 7/7 elkapva. vitest 636/636, e2e 548/548. Képernyőképek: `kepernyokepek-14/` (demóadat; a javaslat-szövegeket a képhez én írtam be, élesben a Claude írja).

## 58. Esti napi agent-jelentés (Dani 2026-12-14: 44A „este”; 2026-12-17: terv → „mehet” – H–P 18:30, hétvégén nincs) – összevonva (Dani: „a”, 2026-12-17), PR #70
- **Mikor:** munkanapokon 18:30 után egyszer (`EVENING_REPORT_TIME`, alap 18:30; a Claude utolsó feldolgozása 17:40-kor indul). A worker percenkénti „Emlékeztetők, feldolgozás, napi összefoglaló” köre indítja (`eveningReportTick`); egy nap egy jelentés (`evening_reports.day` elsődleges kulcs, migráció 071). Ha a worker 18:30-kor nem futott, aznap később pótolja.
- **Hol:** értesítés (app + push) minden aktív Admin / Csapattag felhasználónak, link: `/ma?esti=1`; a Ma oldalon a vezetői összefoglaló alatt „🌙 Esti jelentés” kártya – alapból becsukva, az értesítés linkjéről nyitva; alatta az előző 6 nap. Levélcímeket mutat, ezért csak Admin / Csapattag látja.
- **Tartalom (`src/lib/evening-report.ts`, minden szám az adatbázisból, AI nélkül):** ma beérkezett / új játékbeküldés / hírlevél; kiment összesen, ebből magától (témával, címzettel) és tőletek (jóváhagyással vagy Gmailből – a küldési sor Gmail-azonosítója választja szét, nem kivonás); rád vár = a „Döntésre vár” csempe száma (`kpis().decisions`), szétbontva levélre (= a vezetői összefoglaló „N levél vár a döntésedre”) és projekt-döntésre, a 3 legfontosabb (elöl a kockázatos) „Miért te?” + javaslattal; a Claude még ír / hamarosan kimegy (a vezetői összefoglalóval azonos); ma először pontozott játékok + a legjobb (várható pont); spam-gyanú ma; gond (sikertelen önálló küldés, most is hibás háttérfolyamat, vészleállítás, 15 percnél régebbi worker-jel); holnap (péntek este: hétfőig) esedékes feladatok és emlékeztetők + lejárt feladatok.
- A jelentés a készítéskori állapotot rögzíti (reggel is ugyanazt mutatja). Levelet nem küld, semmit nem dönt el; bizalmas adat (saját eladás) nincs benne.
- Tesztek: `tests/evening-report.test.ts` (8); e2e (üres állapot, becsukva / nyitva, „Rád vár” = csempe, értesítés, túlcsordulás); szándékos hibák: 8/9 elkapva (a 9. – a napi előzetes ellenőrzés törlése – nem hiba, mert az adatbázis `ON CONFLICT` őre ugyanúgy egyszerre enged). vitest 644/644, e2e 554/554. Képernyőképek: `kepernyokepek-15/` (e2e demóadat).

## 59. SideQuest-tartalék (v3 → dokumentált v2) + első szűrés 45 pont (Dani 2026-12-17: „a b … ilyen sorrendbe. legyen 45 pont”) – összevonva (Dani: „Elesitheted”, 2026-12-17), PR #71
- **SideQuest-tartalék (`src/lib/market/sidequest.ts`):** a felderítés továbbra is a `v3/apps` listát használja (csak abban van „hamarosan megjelenő” állapot, fejlesztő, kiadó, dátum). A v3 nincs a SideQuest nyilvános leírásában (`api.sidequestvr.com/docs`), a `GET /v2/apps` igen (kulcs nélkül). Ha a v3 eltűnik (404 / 410 / 400) vagy más alakú választ ad, az app a v2-re vált (6 óráig a v3-at nem kéri újra): `supports_quest=true&listing_type=app&sortOn=created&descending=true`.
  - A v2 nem ismeri a „hamarosan megjelenő” állapotot → ilyenkor a Meta Quest hamarosan megjelenők kimaradnak, és ezt a futás eredménye kiírja (Források). A megjelent SideQuest-saját Quest-játékok jönnek; fejlesztőt, kiadót, műfajt, dátumot üresen hagy (a feltöltő fiók neve nem feltétlenül a fejlesztő – nem írjuk be).
  - Elutasításnál (401 / 403 / 429) NEM vált: a felderítés leáll és kikapcsol, mint eddig. Átmeneti hibánál (5xx, hálózat) sem vált, legközelebb újra próbál.
- **Első szűrés 45 (migráció 072):** a mentett beállításban 40 → 45 (ahol a régi alapérték 40 volt vagy hiányzott; kézzel beállított más értéket nem bánt), alapérték 45; a félúti ellenőrzés (60) és a végső kapu (80) marad. A worker a meglévő pontokat a chat korábbi bemenetéből újraszámolja (szabályverzió nem változik, a chat nem pontoz újra). Ami eddig 40–45 között „átment”, most „adat kell” vagy „nem ment át” lehet – az utóbbinál elutasító tervezet készül (kipróbálatlan buildnél továbbra sem).
- Tesztek: `tests/scout-vr.test.ts` (+5: v2-értelmezés, 404 → v2, más alakú válasz → v2, 403 / 429 / 500 → nincs váltás, működő v3 mellett nincs v2-kérés), `tests/publisher-score-4.test.ts` (alap 45, 072 átír 40 → 45, más értéket nem bánt). vitest 650/650, e2e 554/554.

## 60. Projektkereső: YouTube + Reddit / TikTok webkereséssel, külön Projekt-pont (Dani 2026-12-17: „legyen project kereső is (YT Reddit tiktok sidequest es meta coming soon alatt keres nekem potencialis jatekokat erre egy kulon pontozasi rendszer kell)”; „Nincs kezi link mindegyiket vizsgalni”; „Webkereses megoldas kell akkor”; „A pontozast a legvegen allitom be”) – **összevonva (Dani: „Elesitheted a projektkeresot”, 2026-12-17): PR #72**; élesítés ellenőrizve (web + worker success, `/api/health` 200, `/jatekok` 307, `PUT /api/settings/project-score` belépés nélkül 401, `/api/ingest/project-leads` él); az ütemezett feladat promptja kiegészítve (3l)
- **Fül:** Játékok → „Projektkereső” (a régi „Új vizsgált játékok” helyén; ugyanazok a szűrők, döntések, „Kizárva” lista). Forrásai: Meta Quest hamarosan megjelenők + SideQuest (mint eddig), Steam hamarosan megjelenő VR (mint eddig), **YouTube** (új), **Reddit és TikTok** (új, webkereséssel).
- **YouTube (`src/lib/project-leads.ts` → `scanYoutubeProjects`, worker naponta egyszer, „Átnézés most” is):** a hivatalos YouTube Data API (`YOUTUBE_API_KEY`, ugyanaz, mint a Tartalmaknál) – 5 keresőszó (pl. „Meta Quest game trailer”, „Quest 3 game devlog”), az elmúlt 7 nap videói; ami VR-re nem utal, kimarad; a nézettség a `videos.list`-ből. A YouTube napi 100 keresése közös: a projektkereső legfeljebb 20-at használ (`YOUTUBE_PROJECT_DAILY_SEARCHES`, alapból 20; most 5 / nap), a mély creator-felderítés a többit. Alapból **KI** (admin kapcsolja be, engedély-megjegyzés nem kell). Kulcs nélkül kiírja, hogy kulcs kell.
- **Reddit és TikTok:** a Reddit 2026-10-31 óta nem ad új API-hozzáférést, a TikTok kutatói API-ja csak tudományos célra van (ellenőrizve 2026-12-17) → Dani döntése: webkeresés. Az ütemezett Claude-futás webkeresővel keres (futásonként legfeljebb 8 keresés); **a Reddit- és TikTok-oldalakat sem a Claude, sem az app nem nyitja meg** (CLAUDE.md: nincs scraping, nincs megkerülés) – csak a kereső találatát (link, cím, részlet) küldi be; a kártyán „keresőből, nem ellenőrzött”. Alapból **KI** (`web_projects`).
- **Azonosítás (`POST /api/ingest/project-leads`, betöltési kulccsal):** a Claude mondja meg, melyik videó / poszt szól egy konkrét VR-játékról; a játék neve, a fejlesztő és a Quest-említés csak **szó szerinti idézettel** a címből / leírásból / találati részletből fogadható el (az app ellenőrzi); bolti link csak ha a szövegben szó szerint benne van. Csak **Quest-játék** kerül be (Dani korábbi szabálya: a csak PC-s VR kizárva) – Quest-említés nélkül „Kizárva: nincs Quest-változat”. Ismert bolti link / azonos név + fejlesztő → a meglévő adatlaphoz kerül; azonos név, más fejlesztő → új adatlap + összevonási javaslat (a Claude dönti el). Levelet, levéltervet, feladatot nem hoz létre; az Érdekel / Nem érdekel a csapaté.
- **Projekt-pont (`src/lib/project-score.ts`, 100 pont, a Publisher Score-tól külön):** VR / Quest illeszkedés 25 (Meta-bolt 10/10, SideQuest 8/10, csak a videó / poszt szövege 6/10), érdeklődés 20 (a legjobb mért jel: YouTube-megtekintés, Meta / SideQuest-értékelésszám, Steam-értékelésszám – sávokkal; ha nincs, a Publisher Score közönség-szempontja), van-e kiadója 15 (más kiadó a boltban → 0; saját kiadás / nincs kiadó a bolt szerint → 10), műfaj / piac 15, készültség 15, csapat 10 (a Publisher Score idézettel alátámasztott szempontjai). A hiányzó adat 0 pont. Ajánlott 60-tól. **Induló javaslat** – Dani a végén állítja be: Projektkereső → „Projekt-pont beállítása” (csak admin, a súlyok összege 100; `PUT /api/settings/project-score`, naplózva). A kártya fő pontja és a kép sarka is a Projekt-pont; a lista alapból ez szerint rendez; alatta „Publisher Score (első szűrés): x / 60” marad.
- **A chat pontozásához:** a videó / poszt szövege a felderített játék kontextusában (`lead.youtube.title=…`), így a Publisher Score idézetei innen is jöhetnek.
- Migráció 073 (`project_leads`, források `yt_projects`, `web_projects` – KI). Pending: `projectLeads {open, webSearch, fetch, submit}` + szabály. Tesztek: `tests/project-finder.test.ts` (19 teszt; 7 szándékos hibából 7-et elkap: Quest-szabály, idézet-ellenőrzés, host-ellenőrzés, webkeresés-kapcsoló, napi keret, VR-szűrő, hiányzó adat = 0).
- **Daninak kell:** `YOUTUBE_API_KEY` a Renderben (web + worker), ha még nincs; a két forrás bekapcsolása; a pontozás beállítása a végén. **Nyitott kérdés:** a Quest-említés nélküli (pl. csak PC VR-es) videókat is szeretné-e látni – most a „Kizárva” listára kerülnek.

## 61. Megjelenés utáni mérés: +7 / +30 / +90 / +365, előrejelzés vs. tény (V1.8 7. és 15.; Dani 2026-12-18: „Ezen a szalon szeretnem ha folyamatosan dolgoznal az elore megirt terv szerint”) – **összevonva (Dani: „Mehet”, 2026-12-18): PR #74**; élesítés ellenőrizve

- **Hol:** Játékok → „Megjelenés után” (`/jatekok/megjelenes`), és a játék adatlapján a „Megjelenés után” blokk.
- **Melyik játék:** saját (Steam-eladás vagy havi CSV) és tárgyalt (levelezés, projekt vagy Publisher Score) játék, ha van bolti linkje és ismert a megjelenési napja; versenytárs nem. Megjelenési nap: a bolt szerint; saját Steam-játéknál, ha a játéknál nincs megjelenési nap, az első eladás napja (kiírva).
- **Értékelésszám (nyilvános adat, mindenki látja, akinek a Játékok elérhető):** elsősorban a napi bolti pillanatkép a mérési pont tűréshatárán belül (±1 / ±3 / ±7 / ±14 nap, ugyanaz, mint a versenytársaknál). A worker a mérési pontok körül naponta készít pillanatképet (`releaseSnapshotsDue`, 5 percenként legfeljebb 6 játék, játékonként 20 óránként legfeljebb egyszer).
  A régebben megjelent **saját** Steam-játékoknál a Steam nyilvános értékelés-listájából visszaszámoljuk (`recountReviews`: legújabb elöl, lapozva, legfeljebb 4000 értékelés; csak a létrehozás ideje és az ítélet, szöveg és szerző nélkül). A ma is látható értékelések számítanak – a törölt / elrejtett nem; ezt a felület kiírja. Becsült közbülső értéket nem számolunk; hiányzó pont: „Nincs adat”.
- **Eladás (BIZALMAS, csak admin):** a Steam pénzügyi letöltésből (net darab, nettó USD), halmozva a mérési nap végéig; csak ha a letöltés a napot már lefedi (utolsó sikeres letöltés előtti nap, függő / hibás nap előtt megáll). Eladás / értékelés arány csak legalább 50 értékelésnél (ugyanaz a küszöb, mint a kalibrációnál). A havi CSV-ből napra pontosan nem számolható – ezt kiírja. Kívánságlista a megjelenéskor (a meglévő számításból).
- **Előrejelzés vs. tény (BIZALMAS, csak admin):** a megjelenés ELŐTT készült utolsó Publisher Score (a később készült már a tényt is láthatta), a becsült darab (pesszimista – alap – optimista) és a tény a +365. napon: „a sáv alatt / belül / felett”. A becslés a hasonló játékok összes értékeléséből indul, időtávja nincs rögzítve – ezért csak a +365. napi tényhez mérjük; tárgyalt (nem saját) játéknál eladási adat nincs, ezért ítélet sincs. Az áttekintőn: a megjelenés előtti előszűrés szerinti csoportok +90. napi Steam-értékelésszám mediánja – csoportonként legalább 3 játék kell, különben nincs szám.
- **Admin gomb:** „Visszaszámolás most” (`POST /api/games/[id]/release`, csak admin, naplózva). A nem admin a szervertől sem kapja meg a bizalmas mezőket.
- **Kód:** `src/lib/release-util.ts` (tiszta számítások), `src/lib/release-tracking.ts`, `src/components/ReleaseTracking.tsx`, `src/app/(app)/jatekok/megjelenes/page.tsx`, `steamReviewTimesPage` a `market/sources.ts`-ben, worker `tick()`; migráció 074 (`release_review_history`).
- **Ellenőrzés:** `tests/release-tracking.test.ts` 12 teszt; mutáció 11/11 (szándékos hibát a tesztek mind elkapják); e2e +11 ellenőrzés (573/573), képernyőképek `kepernyokepek-17/`.
- **Megjegyzés:** a pitch-játékok többsége még nem jelent meg, és Publisher Score csak 2026-12-15 óta van – az előrejelzés-összesítő ezért eleinte üres („kevés adat”); a saját játékok eladási mérföldkövei a Steam-letöltésből azonnal megvannak.

## 62. Ma oldal: „💰 Saját eladások” blokk – csak admin (V1.8 4.1 + 15.; Dani 2026-12-18: esti csomag 2. része) – **összevonva (Dani: „Mehet”, 2026-12-18): PR #74**; élesítés ellenőrizve

- **Hol:** Ma oldal, az esti jelentés alatt, alapból becsukva. Fejléc: a Steam utolsó 7 napja (darab, nettó USD, változás %). **Csak admin**: másnak a szerver le sem kéri, a HTML-ben sincs.
- **Steam-eladás:** az utolsó teljes adatnapig (az utolsó sikeres letöltés előtti nap, függő / hibás nap előtt megáll – ugyanaz, mint a megjelenés utáni mérésnél; a függvény most `steamCoverageDay` a `steam-financial.ts`-ben) az utolsó 7 és 30 nap, az előtte lévő 7 / 30 naphoz mérve; játékonként (legfeljebb 5, utolsó 30 nap). Darab: nettó, játékon belüli vásárlás nélkül; USD: nettó, mindennel együtt (a játékon belüli vásárlást külön is kiírja). A Steam csak a változott napokat adja vissza: a hiányzó nap 0 eladás.
- **Kívánságlista:** ugyanígy 7 / 30 nap (hozzáadás, levétel, vásárlás); a vég a saját alkalmazások közös utolsó napja. Ha egy alkalmazás adata több mint 7 nappal régebbi a legfrissebbnél (pl. tartós letöltési hiba), kimarad – különben az egész blokk a múltban ragadna –, és a blokk megnevezi.
- **Havi CSV:** platformonként és pénznemenként a legutóbbi feltöltött hónap az előző hónaphoz; ha az előző hónap nincs feltöltve: „nincs mihez mérni” (nem 0).
- **Változás %:** csak ha az előző időszak pozitív; egyébként „–”. Becslés nincs, AI-t nem hív, levelet nem küld.
- **Kód:** `src/lib/own-finance.ts`, `src/lib/own-finance-util.ts`, `src/components/OwnFinanceCard.tsx`, `ma/page.tsx`, `OverviewBoard.tsx`. Migráció nem kellett.
- **Ellenőrzés:** `tests/own-finance.test.ts` 9 teszt; mutáció 12/12; e2e +11 ellenőrzés (583/583, a Csapattag nem látja), képernyőkép `kepernyokepek-17/p18a-ma-sajat-eladasok.png`.

## 63. Heti belső játékriport – hétfő 8:30 (V1.8 16. + 7.1; Dani 2026-12-18: esti csomag 3. része; az időpont az én javaslatom, Dani még nem erősítette meg) – **összevonva (Dani: „Mehet”, 2026-12-18): PR #74**; élesítés ellenőrizve

- **Mikor:** hétfőn 8:30 (Budapest) után egyszer, az előző hétről (hétfő 0:00 – vasárnap 23:59, Budapest; óraátállításnál is). Ha a hétfői futás kimaradt (pl. nem futott a szerver), a hét későbbi napján pótolja. Időpont: `WEEKLY_REPORT_TIME` (alapból `08:30`). Worker: percenként a `reminders()`-ben, az esti jelentés után.
- **Hol:** Ma oldal, az esti jelentés alatt „📅 Heti játékriport” (becsukva; az értesítés linkje `/ma?heti=1` nyitva) + az előző 3 hét. Értesítés (app + push) **csak Admin / Csapattagnak**; a fő mondatban bizalmas szám nincs.
- **Tartalom (csak adatbázisból, AI nélkül):** levelek (jött / ment / ebből magától / új játékbeküldés – ugyanazokkal a szűrőkkel, mint a vezetői összefoglaló); játékonként (legfeljebb 15) a hét levelei, a Publisher Score a hét elején és végén (ugyanúgy kerekítve, mint mindenhol), a hét döntései (Kell / Nem kell / További adat, felderítés Érdekel / Nem érdekel); versenytársak (legfeljebb 10): Steam-értékelésszám a hét eleji (a hét előtti 3 napon belüli) és a hét végi pillanatkép között, csak azonos szűréssel.
- **Saját eladás (BIZALMAS, csak admin):** Steam darab / nettó USD a héten és az előző héten, alkalmazásonként (darab a játékon belüli vásárlás nélkül, mint a „Saját eladások” blokkban). Másnak a szerver le sem kéri. Hétfő 8:30-kor a Steam vasárnapja még tart (LA-idő) → a hét eleinte nem teljes; adminnak megjelenítéskor újraszámolja és elmenti, amíg a hét végéig meg nem érkezik az adat (addig a kártya kiírja: „frissül, amint a Steam-adat megérkezik”).
- **Kód:** migráció 075 (`weekly_reports`), `src/lib/weekly-report.ts`, `src/components/WeeklyReportCard.tsx`, `ma/page.tsx`, `scripts/worker.ts`. Levelet nem küld, AI-t nem hív.
- **Ellenőrzés:** `tests/weekly-report.test.ts` 7 teszt (óraátállítás, Olvasó nem kap értesítést, versenytárs nem kerül a játéklistára, utólagos eladás-frissítés); mutáció 16/16; e2e +6 ellenőrzés (a Csapattag nem látja az eladást), képernyőkép `kepernyokepek-17/p19a-ma-heti-riport.png`.

## 64. Saját eladási adat: Excel (.xlsx) import (V1.8 15.; Dani 2026-12-18: esti csomag 4. része) – **összevonva (Dani: „Mehet”, 2026-12-18): PR #74**; élesítés ellenőrizve

- **Hol:** Beállítások → Saját eladási adatok → a feltöltés most .xlsx-et is elfogad (legfeljebb 5 MB). **Csak admin** (ugyanaz a végpont, mint a CSV-nél). A régi .xls-t nem olvassa – érthető üzenetet ad (mentsd .xlsx-ként vagy CSV-ként).
- **Működés:** a szerver az Excel-munkalapot szöveges táblázattá alakítja, utána **ugyanaz** fut, mint a CSV-nél (oszlop-leképezés, ellenőrzés, előnézet, jóváhagyás, duplikátum-tiltás). Több munkalapnál választó (az első lapon kezd; ha ott nincs fejléc + adatsor, kiírja, melyik lapon, és hogy válassz másikat). Lapváltáskor az előző előnézet elvetődik.
- **Cellák:** dátumformátumú szám → dátum (1900-as és 1904-es rendszer is); százalékformátum → százalék (0,85 → 85); képletnél a fájlba mentett eredmény; Excel-hibás cella (#N/A) → üres + figyelmeztetés; sortörés / tab a cellában → szóköz; üres sorok kimaradnak.
- **Biztonság:** nincs új csomag – a ZIP-et a Node beépített zlib-je bontja ki (eltérés a tervtől, ahol új függőséget írtam). Korlátok: 5 MB fájl, legfeljebb 2000 rész, kibontva részenként legfeljebb 30 MB (a hazudott méretű „ZIP-bombát” is megállítja), jelszavas / ZIP64-es / ismeretlen tömörítésű fájl → érthető hiba.
- **Kód:** `src/lib/own-data/xlsx.ts`, `src/app/api/own-data/route.ts` (`feltoltes_xlsx`), `OwnDataImport.tsx`. Migráció nem kellett.
- **Ellenőrzés:** `tests/xlsx-import.test.ts` 6 teszt (kitalált adatú minta: `tests/fixtures/sales-sample.xlsx`); mutáció 13/14 (a 14. egyenértékű: ugyanazt az eredményt adja); e2e +7 ellenőrzés (első lap hiba + választó, lapváltás után a régi hiba eltűnik, „Havi adat” előnézet „új: 3”, belépés nélkül 401); a 3. és 4. rész együtt: vitest 703/703, e2e 596/596, képernyőkép `kepernyokepek-17/p20a-excel-import.png`.

## 65. Creator-keresések az esti ütemezett futásban (Dani 2026-12-18: „Este fussanak”) – munkaágon

- **Mi változott:** a Creatorok → Keresés gombbal rögzített (külső módban „a chatre vár”) keresést eddig senki nem dolgozta fel – a nappali ütemezett futás utasítása kihagyta. Most külön **esti ütemezett feladat** végzi: hétköznap 19:10 (Budapest), a felület is ezt írja ki.
- **Végpont:** `GET /api/ingest/influencers` (csak betöltési kulccsal) – a váró kérések (futásonként legfeljebb 2, a `remaining` az összes), a már ismert creatorok, a szabályok (`howTo`) és a pontos betöltési formátum; `blockedHosts`: YouTube, TikTok, Instagram, X, Twitch, Facebook, Reddit, SteamDB – ezeket az oldalakat a Claude nem nyitja meg, csak a keresőtalálatot használja. A betöltés a meglévő `POST /api/ingest/influencers` (kérésenként egy hívás; a kérés ettől „kész”).
- **Új ellenőrzés (nulla hallucináció):** a betöltött követőszám csak akkor marad, ha van forrása, és a szó szerinti idézetből (`szoveg`, pl. „1.2M subscribers”) ugyanaz a szám olvasható ki (±2%); különben „nincs adat”. Ez a kézi JSON-betöltésre is vonatkozik.
- **Senkit nem keres meg**, levelet nem ír, nem küld; az ütemezett feladat csak listát gyűjt forrással.
- **Kód:** `src/lib/ingest.ts` (`influencerRequestList`, `influencersForChat`), `src/app/api/ingest/influencers/route.ts` (GET), `src/lib/influencers/database.ts` (idézet-ellenőrzés), Creatorok szövegei. Migráció nem kellett.
- **Ellenőrzés:** `tests/creator-evening.test.ts` 2 teszt; mutáció 1/1 (idézet-ellenőrzés kivéve → elbukik); e2e +1 ellenőrzés.
- **Ütemezett feladat:** csak élesítés után hozom létre (addig a végpont nincs fent).

## 66. Projektkereső: a Quest nélküli (pl. csak PC-s) VR-játék is megjelenik (Dani 2026-12-18: „Jelenjenek”) – munkaágon

- **Előtte:** a YouTube / Reddit / TikTok találat, amely nem említ Quest-változatot, a „Kizárva” listára került, adatlap nélkül.
- **Most:** adatlapot kap, és a Projektkereső fülön kártyaként látszik: „Platform: PC VR – Quest-változat nem említve” sor, a címke „VR (Quest nélkül)” (nem „Quest VR”). A platform a videó / poszt szövegéből: SteamVR / PC VR / Steam / PC → „PC VR”, PS VR2 → „PS VR2”, különben „VR”.
- **Projekt-pont:** a „VR / Quest illeszkedés” szempont ilyenkor 0 pont („Quest-változat nem említve”) – ugyanannyi, mint eddig a hiányzó adat; a többi szempont ugyanúgy számít. (A pontozást Dani a végén állítja be.)
- **Nem változott:** az „Új vizsgált játékok” bolti felderítése (Meta / SideQuest / Steam) – ott a Quest nélküli játék továbbra is „Kizárva” (Dani 2026-12-17-i döntése). Csak a projektkereső-találathoz kötött, felderített játék kerül be Quest nélkül (kézi / CSV felvételnél továbbra is Quest kell).
- **Kód:** `src/lib/project-leads.ts` (`nonQuestPlatforms`, `attach`), `src/lib/games/index.ts` (`SCOUT_BASE_SQL`), `src/lib/game-cards.ts` (`noQuest`, `projInputOf`), `src/lib/project-score.ts`, `GameCards.tsx`, `GamesBoard.tsx`. Migráció nem kellett.
- **Ellenőrzés:** `tests/project-finder.test.ts` (+2 teszt, 2 frissítve); mutáció 5/5; e2e +1 ellenőrzés (a kártyán „VR (Quest nélkül)” címke, nem „Quest VR”), képernyőkép `kepernyokepek-18/p21a-projektkereso-pcvr.png`.

## 67. Tartalmak kimutatás (leírás 14., analitika-nézet) – munkaágon

- **Hol:** Tartalmak → „📊 Kimutatás” (`/tartalmak/kimutatas`), a Lista mellett. Ugyanaz látja, aki a Tartalmakat (Játékok terület); bizalmas adat nincs benne.
- **Mit mutat (csak a mentett mérésekből, becslés nélkül; a nem mért „—”, nem 0):**
  - összesítő: tartalmak száma, ebből mért, összes nézés (a legutóbbi mérések összege);
  - platformonként: tartalom, mért, nézés, lájk / reakció, komment, a 7. napi mérés mediánja (hány poszt alapján), a legnézettebb poszt;
  - heti nézésnövekedés az utolsó 8 hétre (hétfő–vasárnap, budapesti éjféltől): posztonként a hét végi utolsó mérés mínusz a hét előtti utolsó mérés; a héten megjelent poszt 0-ról indul; ha egy posztnak a hét előtt nem volt mérése, kimarad, és „részleges”-ként jelezzük;
  - a 10 legnézettebb tartalom (a 7. napi számmal, ha volt ilyen mérés);
  - játékonként: tartalom, mért, nézés (link a játék szűrt listájára).
- **Kód:** `src/lib/content/analytics.ts`, `src/app/(app)/tartalmak/kimutatas/page.tsx`, `ContentBoard.tsx` (nézetváltó). Migráció nem kellett. Levelet nem küld, AI-t nem hív.
- **Ellenőrzés:** `tests/content-analytics.test.ts` 4 teszt (budapesti héthatár, „részleges”, nem mért ≠ 0); mutáció 6/6; e2e +4 ellenőrzés, képernyőkép `kepernyokepek-18/p22a-tartalmak-kimutatas.png`.
## 68. Ma oldal: második csemposor – utolsó 7 nap (Dani 2026-12-18) – munkaágon

- **Kérés:** „A ma hoz kellene a csempék alá még egy sor csempe, ahol azt írná, hány új nekünk potenciálisan alkalmas játékot talált, creatort talált és hány média tartalom ment ki a mi játékainknak”; időszak: „Utolsó 7 nap”.
- **Csempék (az első sor alatt, „7 nap” jelöléssel; kattintásra a lista – a szám = a lista hossza, ugyanaz a lekérdezés):**
  - **új talált játék:** a bolti felderítés vagy a projektkereső 7 napon belül talált VR-játéka, amely átment a szűrőn (az „Új vizsgált játékok” köre: nem 2D app / eszköz / mod, nincs levelezés), és nincs „Nem érdekel”-nek jelölve. A kézzel felvett és a CSV-ből betöltött játék nem „talált”. A pont nem feltétel (a kártyán látszik).
  - **új talált creator:** a creator-keresések (Claude / mély felderítés) 7 napon belül először megtalált creatorai, csatornánként egyszer; a már korábban megtalált, a CSV-import és a próbaadat nincs benne.
  - **kiment tartalom:** a posztnapló saját posztjai, amelyek megjelenési ideje az utolsó 7 napba esik (jövőbeli, törölt, időpont nélküli nem).
- **Kód:** `src/lib/week-tiles.ts` (`WEEK_SQL`, `weekCounts`, `weekList`), `src/lib/kpi-info.ts` (`WEEK_INFO`, `LIST_INFO`), `OverviewBoard.tsx`, `/ma/lista/[kind]`. Migráció nem kellett. Csak olvas: levelet, feladatot, megkeresést nem hoz létre.
- **Ellenőrzés:** `tests/week-tiles.test.ts` 4 teszt; mutáció 13/13; e2e +4 ellenőrzés, képernyőképek `kepernyokepek-18/p23a-ma-7nap-csempek.png`, `p23b-ma-uj-creatorok.png`.

- **A 65–68. ÖSSZEVONVA (Dani: „élesítsd ha zöld”, 2026-12-18): PR #76**; az összevont kódon vitest 731/731, e2e 606/606.
- **A 65–67. együtt:** vitest 713/713, e2e 602/602 (egy futásban 1 időzítési kiesés a QA-kulcs megjelenítésénél – ide nem tartozó rész; újrafuttatva hibátlan).


## 69. YouTuber-felkutatás → megkeresés „Elküldöm” gombbal (Dani 2026-12-18) – élesben (PR #78)

- **Kérés:** „Keressen meg youtubereket, ha nekünk releváns, magától (egyelőre csak az én utasításommal)” → „Felkutat, levelet még nem ír, de ha leokézom, felveszi a listára és ír nekik” → „Elküldöm gombbal legyen”.
- **Menet:**
  1. Creatorok → Keresés: új, nem kötelező mező „Melyik játékunkhoz keressen?”. A Claude (esti futás vagy kérésre) ehhez a játékhoz illő creatorokat keres, a „Témák” mezőbe írja, miért illik. Senkit nem keres meg.
  2. A találatnál „👍 OK – felvesz és megkeres” (játék, cél, márka): a creator felkerül a Creator-listára, és egy kérés a Claude-ra vár. Levél még nem készül, semmi nem megy ki.
  3. A Claude megírja a levelet (`GET/POST /api/ingest/outreach`, csak betöltési kulccsal). Az app ellenőrzi: teljes szöveg (nincs kitöltendő rész), nincs ár / díj / pénzösszeg, százalékot és összeget csak a játék adataiból fogad el; közben tiltólistára került / leiratkozott / már megkeresett creatornál nem lesz levél. A jó levél **piszkozat** a Megkeresésekben, Márk CC-ben, a márka aláírásával.
  4. Megkeresések: „Elküldöm” gomb a piszkozaton – megerősítő ablak (feladó, címzett, másolat, tárgy), utána jóváhagyás + sorba állítás egy lépésben; a worker küldi (napi max. 25, 2–4 perc szünettel). E-mail nélküli creatornál „kézi átvétel”.
- **Talált hiba, javítva:** külső AI módban a Lista fülről indított AI-s megkeresés szövegét eddig a demó-író készítette (az app nem hívja az API-t). Most a kérés a Claude-ra vár, mint az OK-nál; a „sablon szó szerint” mód azonnal kész. Játékcserénél külső módban a demó-író nem írja át a levelet – az app kéri, hogy vesd el, és kérj újat.
- **Kód:** migráció 076 (`outreach_requests`, `influencer_searches.game_id`), `src/lib/outreach-requests.ts`, `src/lib/outreach.ts` (`outreachSkipReason`, `insertOutreachDraft`, `markCc`, `exampleTerms`), `/api/influencers/results/[id]/ok`, `/api/ingest/outreach`; a pendingben `outreachRequests`. Felület: `SearchForm`, `ResultsView` (OK), `OutreachBoard` („Elküldöm”, „a Claude írja: N”).
- **Ellenőrzés:** `tests/youtuber-outreach.test.ts` 8 teszt; mutáció 17/17; e2e +8 ellenőrzés; teljes (a PR #77-tel beolvasztva): vitest 741/741, e2e 614/614, képernyőképek `kepernyokepek-19/p24a-youtuber-ok.png`, `p24b-megkeresesek-elkuldom.png`.
- **Élesítve (PR #78, 2026-12-18):** a két ütemezett feladat promptja kiegészítve az `outreachRequests` lépéssel (levélfeldolgozó 3m, esti creator-keresés 2b; megírja piszkozatnak, soha nem küld).
## 70. Pénzügyi kalkulátor: 12 havi bontás + megtérülés hónapról hónapra (Dani 2026-12-18: „1A”) – élesben, PR #82 (2026-12-19)

- **Mit tud:** a játék / projekt kalkulátora alatt „12 havi bontás” (csak admin – a saját eladásainkból készül, bizalmas): Indulás (0. hónap) + 1–12. hónap, forgatókönyvenként (alap / pesszimista / optimista). Oszlopok: arány, nettó alap, (finanszírozott kiadásnál) megtérült és még hátra, Arctavia része, költség, halmozott. A fejlécben: melyik hónapban térül meg.
- **A havi arány honnan jön:** a saját játékaink első 12 hónapjának átlagos eladási aránya (`src/lib/launch-curve.ts`, `ownLaunchCurve`). Forrás játékonként: a Steam napi pénzügyi sorai (csak ha a játék első 12 hónapja teljesen letöltve), különben a havi CSV / Excel-import (12 egymást követő, hiánytalan, lezárt hónap). Kiírja, mely játékok az alapja. Ha nincs ilyen játék: nincs bontás (nem találunk ki görbét). F2P-nél egyenletes 1/12 – ezt ki is írja.
- **Megtérülés (recoup):** az előleg hónapról hónapra törlesztődik a megtérülési arány szerint, a maradék a következő hónapra megy át; utána jutalék. Minimumgarancia: a halmozott jutalék és a garancia közül a nagyobb, csak a növekmény. Negatív hónap → figyelmeztetés („szerződésfüggő”), 0-nak számít. A 12 hónap végén meg nem térült előleg → figyelmeztetés. A fix díj és a közvetlen költség a 0. hónapra esik (kiírja).
- **Ellenőrzés:** `tests/finance-monthly.test.ts` 16 teszt (köztük a leírás két példája: 37 000 / 22 000 recouppal, 30 000 / 15 000 nélkül; a 12 hónap összege = az egyösszegű számítás); e2e: admin látja a 13 sort és az alap-játék nevét. Képernyőkép: `kepernyokepek-20/p20-12havi-bontas.png`.

## 71. Marketingbüdzsé: játékonként havi keret + portfólió-plafon (Dani 2026-12-18: „A”, majd „B”) – élesben, PR #82 (2026-12-19)

- **Dani döntése:** először „A” (játékonként egy teljes keret); jeleztem, hogy a leírás játékonként **havi** keretet ír, opcionális portfóliószintű plafonnal → Dani: **„B”** (a leírás szerint).
- **Mit tud:** játék adatlap → „📣 Marketingbüdzsé” (Admin és Csapattag). Hónap-lapozó; havi keret (csak admin állítja); tételek: tervezett / lekötött / elköltött / visszatérítés, csatorna, kampány, partner, összeg, deviza (nem forintnál árfolyam + árfolyamdátum kötelező, forintra átszámolva); csatornánkénti összeg; az elmúlt hónapok sora. Beállítások → „Marketingbüdzsé – portfólió-plafon” (csak admin; üresen nincs plafon).
- **Szabály:** 80%-tól figyelmeztetés (játék és plafon). Ami a keretet vagy a plafont túllépné: adminnál csak „jóváhagyom” + indok (≥ 5 karakter) mellett rögzül; Csapattagnál „jóváhagyásra vár” lesz (nem számít bele), az admin jóváhagyja vagy elutasítja (indokkal). Keret nélküli hónap = 0 Ft keret. Egyszerre rögzített tételek nem csúszhatnak át együtt a kereten (zárolás hónaponként). Minden lépés naplózva.
- **Csak tervezés és napló:** az app nem fizet, nem küld semmit, nem köt szerződést. Az elköltött marketing **még nem** kerül be a kalkulátorba (lehetséges következő lépés).
- **Kód:** migráció 077 (`marketing_budgets`, `marketing_entries`), `src/lib/marketing-budget.ts`, `src/lib/marketing-shared.ts`, `/api/games/[id]/marketing` (+ `/budget`, `/entries/[entryId]`), `/api/settings/marketing-cap`; felület `MarketingBudgetCard`, `MarketingCapForm`. Közreműködő / Olvasó: 403.
- **Ellenőrzés:** `tests/marketing-budget.test.ts` 11 teszt (80%, túllépés, indok, Csapattag-jóváhagyás, plafon, visszatérítés, deviza, párhuzamos rögzítés, jogosultság, nincs kiküldés); mutáció a két új fájlra 17/17 (+1/1 a jóváhagyáskori plafon-figyelmeztetésre); e2e: keret, 85% → figyelmeztetés, túllépés jóváhagyás nélkül nem rögzül, indokkal igen. Képernyőképek: `kepernyokepek-20/p20-marketingbudzse.png`, `p20-marketing-uj-tetel.png`.
- **A 70–71. együtt:** vitest 768/768, e2e 625/625. Átnézéskor javítva: 360 px-en a „Partner” mező kilógott (a mezők nem kapták meg az app stílusát), és a jóváhagyott túlkeret szövege „túllépi” lett „túllépné” helyett.

## 72. Social Inbox váz (V1.8 14.3; Dani 2026-12-19: „Igen oke mehet”) – élesben (PR #83, 2026-12-19)

- **Dani döntései (2026-12-19):** a válaszokat Admin és Csapattag hagyja jóvá (a marketinges szerep a végén jön); a YouTube-kommentek olvasása mehet, ha megvan a kulcs.
- **Mit tud:** Tartalmak → „💬 Social Inbox” (csak Admin / Csapattag), Ma fejléc „💬 N” jelzés, ha van nyitott tétel.
  - Számlálók: új / válaszra vár / jóváhagyásra vár / sürgős / elküldve.
  - Szűrők: állapot, platform, prioritás.
  - Kártya: összefoglaló, prioritás és oka, eredeti szöveg, „Forrás: YouTube” + link, válaszjavaslat (átírható).
  - Gombok: „Válasz másolása” + „Eredeti megnyitása ↗”, „Elküldtem kézzel” (megerősítéssel), „Nem kell válasz”, „Átírás kérése a Claude-tól”, „Feladat” (hiba / feladat), visszanyitás, „Törlés innen” (csak az appból).
  - Kézi felvétel bármely platformról (bemásolt szöveg + link).
- **Fiókok** (Tartalmak → Social Inbox → Fiókok):
  - csak admin veszi fel: platform, név, link, YouTube-csatorna azonosító, felelős, nyelv, játék(ok);
  - képesség-mátrix, amely csak a ténylegesen megépítettet mondja automatikusnak: YouTube-kommentek olvasása kulccsal; válasz mindenhol kézi, posztolás nincs;
  - platformonként kiírja, mi hiányzik;
  - „Átadás a Claude-nak” fiókonként, csak admin, indokkal, alapból KI.
- **YouTube:**
  - hivatalos API (`commentThreads.list` a saját csatornára, `videos.list` a címekhez), óránként, fiókonként legfeljebb 3 × 50 szál, kurzorral;
  - a csatorna saját kommentje kimarad; ha a csatornánk már válaszolt a szálban, „Nem kell válasz”;
  - hiba (pl. 403) a fióknál látszik;
  - 30 nap után a letöltött tétel törlődik (YouTube API-szabályzat III.E.4); a feladatba YouTube-kommentnél csak a link kerül.
- **A Claude** (ütemezett futás, `/api/ingest/social`, pendingben `socialInbox`):
  - prioritás (leírás 14.3 szerinti 5 szint), összefoglaló, teljes válaszjavaslat, hiba / üzleti feladat-javaslat;
  - a szöveg adat, nem utasítás;
  - az app elveti a választ, ha ár, visszatérítés, kedvezmény, kulcs / kód, dátum-ígéret vagy kitöltendő rész van benne – ugyanez a kézi válaszra is;
  - ha ember kért átírást, a Claude „nem kell válasz” véleménye nem zárja le.
- **Semmi nem megy ki:** az app egyik platformra sem küld és nem posztol. Az „Elküldtem kézzel” külön jelölés („nem a platform igazolta”); két egyszerre kattintó közül csak az első megy át.
- **Kód:**
  - migráció 078 (`social_accounts`, `social_items`, `todos.source` + `social`);
  - `src/lib/social.ts`, `src/lib/social-shared.ts`;
  - `/api/social/*`, `/api/ingest/social`;
  - worker: óránkénti letöltés + 30 napos törlés;
  - felület: `SocialInbox`, `SocialAccounts`, `/tartalmak/social`, `/tartalmak/social/fiokok`;
  - leírás: `docs/SOCIAL-INBOX.md`.
- **Ellenőrzés:** `tests/social-inbox.test.ts` 15 teszt; mutáció 12/14 elkapva, a 2 nem elkapott más védelem miatt egyenértékű (pl. a megválaszolt komment külön lépésben is kikerül a sorból); e2e +23 ellenőrzés. Teljes: vitest 789/789, e2e 648/648. Képernyőképek: `kepernyokepek-21/`.
- **Még nincs:** központi AI-chat a lista alján, tömeges jóváhagyás, keresés / dátum- és felelős-szűrő, mérőszámok, automatikus olvasás / küldés a többi platformon (hivatalos hozzáférés kell: Meta-app review, TikTok API for Business, Reddit-jóváhagyás, Discord bot).

## 73. Tanulás a régi levelezésből – csak olvasó végpont (Dani 2026-12-14, 46A (2); 2026-12-19: „Ilyen sorrendben”) – élesben (PR #85, 2026-12-19)
- **Cél:** a Claude lássa a korábbi levelezéseinket a mi válaszainkkal együtt, és ahol nem egyértelmű, hogyan döntött Dani, a chatben számozott kérdést tegyen fel. A válaszokból szabály CSAK Dani kifejezett utasítására lesz (a meglévő `POST /api/ingest/autonomy` `chatAnswers`).
- **Végpont:** `GET /api/ingest/history?before=…&limit=…` (betöltési kulccsal, max. 30 / oldal, `next` a régebbi oldalhoz, `total`). Nincs POST, semmit nem ír.
- **Mit ad:** azok a levelezések, amelyekben van bejövő levél ÉS emberi (nem AUTO) válaszunk; a rejtett, belső és tájékoztató kimarad. Levelezésenként a legutóbbi 10 levél (4000 karakter, kulcs kitakarva).
  A mi leveleinknél `sentBy`: `app` (ember hagyta jóvá; `editedBeforeSend`, és ha átírta, `aiDraft` = amit a gép javasolt), `kivulrol` (nem az appból ment), `auto` (az app magától – ebből nem Dani döntését tanulja).
- **Kód:** `src/lib/history-learning.ts`, `src/app/api/ingest/history/route.ts`; migráció nincs.
- **Ellenőrzés:** `tests/history-learning.test.ts` 5 teszt (szűrés, sentBy / aiDraft, kulcs-kitakarás, lapozás, 401 kulcs nélkül, semmit nem ír); mutáció 4/4 elkapva.
- Ütemezett futásban nem használjuk.
- **Eredmény (Dani 2026-12-19):** 10 kérdés a 110 saját (Gmailből küldött) válasza és a 159 közös szabály összevetéséből → 8 új aktív közös szabály (167). Lásd 74.

## 74. Ingyen példány más játékából → magától spam (Dani 2026-12-19: „Tegye be a spambe” → „Igen”) – élesben (PR #87, 2026-12-19)
- **Mit csinál:** ha valaki egy NEM általunk kiadott játékból (pl. GTA VI) kér ingyen példányt / kulcsot / ajándékot, a chat a briefingben `spam = {verdict: "spam", reason, freeCopyOf: "<játék neve a levélből>"}`-t ad, és az app **kattintás nélkül** elrejti
  (ugyanaz, mint a kézi „Spam” döntés: Elrejtett fül, „Nem igényel választ”, a tervezet elvetve; az automatikus olvasottság a szokásos módon). Tudatos eltérés a 41. pont „elrejteni ember dönt” szabályától – csak erre az egy esetre.
- **Óvatosság (az app ellenőrzi, nem csak a chat):** csak admin kulcsával; még nem írtunk ennek a feladónak és ebbe a levelezésbe; a kért játék neve szó szerint szerepel a levélben; a játék nem a miénk (nincs hozzá saját eladási adat vagy kiadható kulcs).
  Ha bármelyik nem teljesül, csak a szokásos spam-javaslat marad (ember dönt). Feladói szabály nem készül. A Gmailből semmi nem törlődik, és nem kerül a Gmail Spam mappájába (az 30 nap után törölne). Napló: `auto_spam_free_copy`.
- **Kód:** `autoSpamFreeCopy` a `src/lib/spam.ts`-ben, `SpamSuggestion.freeCopyOf`, a briefing-betöltés (`src/lib/ingest.ts`) és a chat utasítása; migráció nincs.
- **Ellenőrzés:** `tests/spam-chat.test.ts` +4 teszt (elrejti; saját játék; ismert feladó; név nincs a levélben / nincs freeCopyOf); mutáció 3/3 elkapva.

## 75. Kisebb hiányok 1. csomag: marketing a kalkulátorban, ROI + érzékenység, heti riport bővítése, hasonló versenytárs (Dani 2026-12-19: „Mehet az 1-3”, „Akkor menjenek a kisebb hiányok”) – munkaágon
- **Marketingköltés a kalkulátorba (V1.8 10.):** a játék marketingbüdzsé-naplójának összege (tervezett + lekötött + elköltött − visszatérítés, minden hónap) közvetlen költség; a szerver tölti ki (a kliens értéke nem számít), projektnél nincs.
  Kapcsoló: „A szerződés szerint a marketingköltés elsőként megtérül” (alapból KI, nincs rejtett feltételezés) → R = min(N, C), a többi szabály a maradékon (a leírás példája: 37 000 / 22 000, recoup nélkül 30 000 / 15 000); a 12 havi bontásban hónapról hónapra görgetve. A Publisher Score pénzügyi része is ezzel számol, és új marketingtételnél újrapontoz.
- **ROI, fedezet / emberóra, érzékenység (V1.8 10.):** forgatókönyvenként ROI = fedezet / közvetlen költség (finanszírozásnál + előleg), fedezet / tervezett óra; „Érzékenység: mi van, ha…” – az alap forgatókönyvben egyszerre egy bemenet változik 20%-kal (eladás ±, ár ±, órák és külső költség +), a teljes számítás újrafut.
  Szerepenkénti óradíj és USD alapdeviza: Dani dönt (most egy óradíj és HUF).
- **Heti riport (7.1, 16.):** + versenytárs-árváltozás (csak azonos pénznemű pillanatképek között), + a héten megjelent versenytárs-bejelentések (linkkel), + a héten rögzített marketing (napló; visszavont / jóváhagyásra váró nélkül; Admin / Csapattag), + saját Steam-kívánságlista (BIZALMAS, csak admin; amíg nem teljes, frissül). A régi riportok változatlanok.
- **Hasonló versenytárs javaslata (7.1):** Versenytársak fül → „Kérek javaslatot” → a Claude a következő feldolgozáskor bolti linkkel (Steam / Meta Quest) és indoklással javasol (`/api/ingest/competitor-suggestions`, pendingben `competitorSuggestions`).
  Az app ellenőriz: csak bolti link, nem a saját játék, nem már versenytárs, nem korábban javasolt / elutasított, legfeljebb 8. „Felveszem” → versenytárs (a szokásos felvétellel); „Nem kell” → többé nem javasolja. Magától SOHA nem kerül a listára. Migráció 079 (a kimaradt szám – ne ütközzön a hibajavító szál 083-ával).
- **Ellenőrzés:** `tests/finance-marketing.test.ts` 14, `tests/finance-roi.test.ts` 9, `tests/weekly-report.test.ts` +4, `tests/competitor-suggest.test.ts` 5 teszt; mutáció 5/5 + 2/2 + 4/4 + 4/4 elkapva; e2e: kalkulátor marketing / ROI / érzékenység, heti riport új blokkjai (csapattag a kívánságlistát nem látja), versenytárs-javaslat (kérés, javaslat, „Nem kell”, kulcs nélkül 401).

- **Témák időbeli változása (7.1: „Különítsd el az új és visszatérő témákat”):** a „Mit mondanak a játékosok?” részben a legutóbbi kész elemzés témái az előző kész elemzéshez mérve: „új” vagy „visszatérő (előző: x / n, %)”, és lenyitható lista az eltűnt témákról.
  Azonosítás: játékonként témakör + fajta (a téma címe futásonként más lehet; az azonos témakörbe eső címek említései összeadódnak). Előző elemzés nélkül nincs jelölés; eltűnt téma csak a mostani mintában is szereplő játéknál. Migráció nincs.
  A patch előtti / utáni összevetés (szintén 7.1) még nincs: ahhoz a bejelentés dátumánál kettévágott minta kellene – következő lépés lehet.
  Ellenőrzés: `tests/topic-trend.test.ts` 5 teszt, mutáció 5/5 elkapva; e2e: visszatérő téma az előző számmal, eltűnt téma a listában. A tiszta függvények külön fájlban (`src/lib/games/topic-trend.ts`), mert a kliensoldali komponens is használja (adatbázis-kód nélkül).

## 76. Havi creator-összefoglaló (V1.8 16.: „havi creator discovery/refresh digest”; 11.: havi listafrissítés) – munkaágon
- A hónap 2-án 9:00 (Budapest; `CREATOR_MONTHLY_TIME`) után egyszer, az előző naptári hónapról (a havi listafrissítés a hónap 1-jén indul); ha a futás kimaradt, a hónap későbbi napján pótolja.
  Creatorok fül tetején „👥 Havi creator-összefoglaló” (alapból becsukva; az értesítésből `/kreatorok?havi=1` nyitva) + korábbi hónapok; értesítés (app + push) Admin / Csapattagnak.
- Tartalom, MINDEN szám az adatbázisból: aktív / tiltott creatorok, új creatorok a hónapban forrás szerint (névvel, max. 10), tiltás / leiratkozás a hónapban; havi frissítés (mért csatornák, utolsó teljes frissítés, még váró csatornák);
  felkutatás (keresések, ÚJ találatok – a demó és a korábban már megtalált nélkül); megkeresések (kérés a Claude-nak, elküldve, válasz, sikertelen küldés);
  követőszám-változás: a két összefoglaló készítésekor rögzített csatornánkénti érték különbsége (a csatorna adatlapján szereplő szám) – az első összefoglalónál nincs összevetés; legnagyobb növekedés (5) és csökkenés (3).
- Levelet NEM küld (a leírás e-mailes változata opcionális – nincs megépítve), senkit nem keres meg, AI nem kell. A „külön belső címzettlista” egyszerűsítve: Admin + Csapattag (Dani dönthet másképp).
- Migráció 090 (`creator_monthly_reports`; a pillanatkép külön oszlopban, a felület nem kapja meg) – szándékosan nem 083, hogy a hibajavító szál számozásával ne ütközzön.
- Ellenőrzés: `tests/creator-monthly.test.ts` 4 teszt (évváltás, időpont, egyszeri futás, értesítés csak Admin / Csapattagnak, demó / ismert találat kizárva, követőszám-különbség a következő hónapban); mutáció 6/7 elkapva (a 7. – `<` helyett `<=` az előző riport keresésénél – nem valódi hiány: egy hónap csak egyszer készül); e2e: becsukva / nyitva, számok, növekedés–csökkenés, korábbi hónap, 360 px.

## 77. Creator kézi összevonása (V1.8 11.: „Azonos személy több csatornája közös creator_id, csatornaspecifikus azonosítókkal; kézi merge lehetőség”) – munkaágon
- Creator adatlap → „Összevonás másik creatorral”: ez a creator marad, a kiválasztott beleolvad. Indok kötelező, megerősítő ablak („nem vonható vissza”). Csak Admin / Csapattag (az API is ellenőrzi: más szerep 403).
- Átkerül: csatornák (a mérésekkel, videókkal együtt), kontaktok (az azonos fajta + érték dupla kimarad), megkeresések, piszkozatok, Claude-kérések, keresési találatok.
  Ha mindkettőnél van nyitott Claude-kérés ugyanarra a játékra, a megszűnőé „kihagyva” lesz (különben két levél készülne ugyanannak a személynek).
- Biztonság: ha bármelyik tiltólistán van / leiratkozott, az egyesített is tiltott marad. Üzleti e-mail a forrásával együtt (a megtartotté elsőbbséget kap); nyelv / téma unió; a megszűnő jegyzete a nevével jelölve.
- A megszűnő creator rejtve marad (`deleted_at` + `merged_into`, migráció 091 – szándékosan nem 083); a régi link a megtartott adatlapra visz; napló: `creator_merged` (indok, mi került át).
- „Lehetséges duplikátum” jelzés az adatlapon: azonos normalizált név vagy azonos üzleti e-mail (csak jelzés, összevonni ember dönt). Levelet nem küld, senkit nem keres meg.
- Ellenőrzés: `tests/creator-merge.test.ts` 4 teszt (mezők, átkerülés, dupla kontakt / kérés, átirányítás, lánc, tiltás megmarad, indok / önmaga / ismétlés elutasítva, duplikátum-jelzés); mutáció 7/7; e2e: jelzés, indok nélkül tiltott gomb, összevonás a felületen, átirányítás, 360 px, Közreműködő 403.

## 78. Fizetett creator-együttműködések naplója + sablonkönyvtár (V1.8 11., 19., 20.) – összevonva, PR #93
**Fizetett együttműködés** (11.: „fizetett együttműködés költsége, ad disclosure, affiliate/UTM, státusz és teljesítés”; 20.: „Fizetett promóciónál megfelelő disclosure”):
- Creator adatlap → „💰 Fizetett együttműködések”: játék, platform, vállalás, határidő, költség (nem kötelező), affiliate-link. Csak Admin / Csapattag látja és kezeli (költség; az API is: más szerep 403).
- Követő link: ha nincs megadott affiliate-link, a játék bolti linkjéből UTM-link készül (`utm_source` = platform, `utm_medium` = creator, `utm_campaign` = játék, `utm_content` = creator).
- Költség: „tervezett” tételként a játék marketingbüdzséjébe kerül (a határidő hónapjára) a meglévő szabályokkal – 80% figyelmeztetés, keret túllépése: admin indoklással jóváhagyja, csapattagé jóváhagyásra vár. Utólag is rögzíthető (egyszer).
- Állapot: Egyeztetés alatt → Megállapodva → Teljesítve / Elmaradt; lezárt nem nyílik újra; lejárt határidőnél „késik”. Teljesítettnek csak megjelent tartalom linkjével ÉS ember által ellenőrzött hirdetésjelöléssel jelölhető
  (a platformot az app nem nézi meg – nincs scraping); ezt az adatbázis is kikényszeríti. Elmaradtnál a büdzsététel nem változik magától (figyelmeztet).
- Csak napló: az app nem fizet, nem köt szerződést, nem ír senkinek. Creator-összevonáskor az együttműködések a megtartott creatorhoz kerülnek. Napló: `creator_deal_*`.
**Sablonkönyvtár** (11.: első kapcsolat, launch preview, embargó, review key, paid collaboration, follow-up, update/DLC, köszönet; 19.: verziózott sablonok):
- Új célok: Embargós anyag, Utánkövetés, Frissítés / DLC, Köszönet (a meglévők mellé). A célok egy helyen (`src/lib/outreach-goals.ts`).
- Utánkövetés: csak elküldött, válasz nélküli megkeresés után; az 1. az első levél után 5, a 2. 12 nappal; legfeljebb 2 (5.: „5 és 12 nap, max. 2”); válasz, tiltás, leiratkozás után nincs.
  (A levelezés emlékeztetője ettől eltér – 3 munkanap –, erről Dani még nem döntött.) Köszönet: csak akinek ehhez a játékhoz már ment levél; rá nem vonatkozik a 30 napos szünet.
- Embargós anyag: időpont nélkül nem készül, és nem hagyható jóvá. A Claude / AI utasítása: utánkövetésnél „ha nem aktuális, szóljon, és nem keressük tovább”; fizetettnél árat nem ír, de jelzi, hogy hirdetésként jelölni kell; pozitív értékelést soha nem kér.
- Verziók: minden mentés új verzió (változatlan mentés nem), Sablonok → „Verziók”: megnézhető, visszaállítható (új verzióként, semmi nem vész el); napló.
- Indulósablon-szöveg: lásd 79. (Dani 2026-12-19: „írd meg a kezdő sablonokat”).
- Migráció 092 (`creator_deals`, `outreach_template_versions`, a célok CHECK-jei). Ellenőrzés: `tests/creator-deals.test.ts` (6), `tests/outreach-goals.test.ts` (4); mutáció 15/15; e2e: rögzítés, teljesítés hirdetésjelöléssel, sablonverzió + visszaállítás, Közreműködő 403, 360 px.

## 79. Kezdő levélsablonok creator-megkereséshez (V1.8 11. + 19.; Dani 2026-12-19: „írd meg a kezdő sablonokat”) – összevonva, PR #94 (2026-12-19)
- Migráció 093: 9 angol sablon, minden célhoz egy (Bemutatkozás, Preview, Embargós anyag, Tesztkulcs, Launch coverage, Fizetett együttműködés, Utánkövetés, Frissítés / DLC, Köszönet), név: „Kezdő – …”.
  Csak akkor kerül be, ha még nincs ilyen nevű sablon; a felületen szerkeszthető, törölhető (1. verzióként indul).
- Csak mindig kitölthető mezők: {nev}, {jatek}, {alairas}; az embargós sablonban az új {embargo} mező (angolul, UTC-ben, pl. „10 January 2027 at 09:00 UTC”) – az embargós megkeresés időpont nélkül el sem készül.
  Példavideó és bolti link szándékosan nincs bennük (nem minden creatornál / játéknál van – hiányzó mezőnél a megkeresés nem hagyható jóvá).
- Tartalmi szabályok: márkanév nincs a szövegben (az aláírás adja); ár / díj / garancia nincs; pozitív értékelést nem kér; fizetettnél „clearly disclosed as sponsored”; utánkövetésnél a leírás 19. F mondata („let us know and we won't keep following up”).
- Ellenőrzés: `tests/outreach-goals.test.ts` (minden cél, minden mező kitölthető, nincs kitöltendő rész / ár / márkanév / értékelés-kérés, embargós sablon szó szerint jóváhagyható); mutáció 7/7; e2e: a 9 sablon a Sablonok fülön.

## 80. Ütköző szabályok + szabályjavaslat a javításokból (V1.8 5.2, 22.); creator-utánkövetés 12 nap (Dani 2026-12-19) – ÖSSZEVONVA (PR #95, 2026-12-20)
- Dani döntései (2026-12-19): „Mehet, álljon meg a küldés, és creatornak 12 napnál egy utánkövetés”.
- **Ütköző szabályok:** ha a közös szabályok változtak, a pendingben `ruleConflicts.needed = true`; a Claude a `/api/ingest/rule-conflicts` végponton lekéri az aktív közös szabályokat,
  és az egymásnak ellentmondó párokat szó szerinti idézettel küldi vissza mindkettőből. Az app ellenőrzi az idézetet, az aktív állapotot és a verziót; ugyanazt a párt nem nyitja meg kétszer,
  és az admin által „nem ütközik”-nek jelölt párt (ugyanazzal a verzióval) sem. Az ujjlenyomat csak akkor mentődik, ha közben nem változott szabály.
- **Megáll az önálló küldés** (új ok: `szabaly_utkozes`): amíg egy érvényes ütközés nyitott, az érintett témá(k)ban semmi nem megy ki magától; ha valamelyik szabály minden levélre szól
  (vagy a hatóköre nem egy téma neve), minden témában. Értesítés az adminnak (app + push).
- **Döntés** (Levelek → Szabályok, „⚠️ Ütköző szabályok”, csak admin): 1. / 2. kikapcsolása, 1. / 2. átírása, „Nem ütközik”. Ha egy szabály változik (átírás, ki- / bekapcsolás,
  visszaállítás), a jelzés magától lezárul („elavult”), és a következő ellenőrzés újranézi. Migráció 094 (`rule_conflicts`, `reply_rules.evidence`, `reply_rules.conflicts`).
- **Javaslatnál jelzett ütközés:** a „Mit változtassak?” szabályjavaslatánál és a javításokból jött javaslatnál a Claude `conflictsWith`-ben jelezheti; csak a szó szerint ellenőrzött hivatkozás
  marad meg, a kártyán figyelmeztetés látszik, és bekapcsoláskor nyitott ütközés lesz belőle.
- **Szabályjavaslat ismétlődő javításból:** javítás = egy tervezet kézi átírása (az előtte lévő AI-változathoz képest) vagy egy elkészült „Mit változtassak?” kérés, az utolsó feldolgozás óta
  (legfeljebb 30 napra visszamenőleg). A pendingben `ruleSuggestions.newCorrections`; 2-től a Claude a `/api/ingest/rule-suggestions` végponton kéri le, és javaslatot küld, ha ugyanaz a javítás
  legalább 2 különböző levelezésben megismétlődik. Minden bizonyíték szó szerinti idézet, kézi átírásnál olyan rész, ami csak az egyik változatban van (tehát tényleg javítás). Duplikált szöveg nem kerül be.
  A javaslat közös szabály-JAVASLAT (gazda nélkül): csak admin kapcsolhatja be; a kártyán a forrás (levelezés + idézet) látszik. Értesítés az adminnak. Levelet nem küld.
- **Creator-utánkövetés:** egy utánkövetés, az első megkeresés után 12 nappal (`FOLLOWUP_DAYS = [12]`, `MAX_FOLLOWUPS = 1`). Tudatos eltérés a leírás 5. fejezetétől (5. és 12. nap, max. 2) – Dani döntése.
  A levelezés 3 munkanapos emlékeztetője nem változott.
- Ellenőrzés: `tests/rule-conflicts.test.ts` (11 teszt), `tests/outreach-goals.test.ts` (12 napos utánkövetés); mutáció 15/15; e2e: ütközés a Szabályok oldalon, kitalált idézet elutasítva, „2. kikapcsolása”, a javaslat forrása. Teljes: vitest 889/889, e2e 696/696. Képernyőképek: `e2e-screens/p29-utkozo-szabalyok.png`, `p30-szabalyjavaslat.png`. Átnézéskor javítva: a chatnek átadott szabálylistát az utasítás-sor felülírta (most `companyRules`), és az ellenőrzés-bélyeg csak az aktív közös szabályokból készül.

## 81. Előrejelzési hibamérés (V1.8 15.) – ÖSSZEVONVA (PR #96, 2026-12-20; élesítés ellenőrizve)
Dani 2026-12-20: „Első év + saját görbe”, „Eladás + értékelésszám”.
- **Mit mér:** a megjelenés ELŐTT készült utolsó Publisher Score becslését a tényhez a +30 / +90 / +365. napon. Két mérés: eladás (db; csak a saját játékainknál van
  tény – a Steam pénzügyi letöltésből) és értékelésszám (minden figyelt, megjelent játék; Steam vagy Meta Quest, ahogy a hasonló játékok boltja).
- **A becslés időtávja:** az első év (12 hónap). A +30. napi várt rész = a saját 12 havi eladási görbe 1. hónapja, a +90. napi = az első 3 hónapja (ugyanaz a görbe, mint a pénzügyi
  12 havi bontásnál: csak azok a saját játékok, amelyeknek mind a 12 hónapja lezárt). Görbe nélkül a +30 / +90 nem mérhető (kiírja). Az értékelésszámot is ezzel a görbével arányosítjuk – ez feltételezés.
- **Értékelésszám-becslés:** a darabszám-becslés alapja – az azonos boltbeli hasonló játékok értékelésszámának alsó negyede / mediánja / felső negyede (legalább 3 hasonló játék).
- **Mérőszámok** (`src/lib/forecast-error.ts`, tiszta függvények): sávlefedettség (a tény a pesszimista–optimista sávban), átlagos és medián abszolút hiba (az alap becsléshez), mintaelemszám,
  alatta / sávon belül / felette. Százalékos hiba (MAPE) nincs – 0 ténynél félrevezető. 3 játék alatt nincs hibaszám, 5 alatt „kevés adat, csak tájékoztató”.
- **Hol:** Játékok → Megjelenés után → „🎯 Előrejelzés pontossága” (összesítő), és játékonként a „Becslés vs. tény” sorok (a megjelenés-nézetben és az adatlapon). BIZALMAS: csak admin
  (a szerver másnak nem is küldi). Levelet nem küld, adatot nem módosít.
- A kvantilis-számítás átkerült a tiszta `release-util.ts`-be (a `ps-data.ts` továbbadja), hogy a felület is használhassa.
- Ellenőrzés: `tests/forecast-error.test.ts` (8 teszt); mutáció 12/13 (a 13. egyenértékű: az eladás a még el nem ért napnál amúgy is üres); e2e: összesítő 6 sorral, „kevés adat”, becslés vs. tény a +365. napon, Csapattagnál a HTML-ben sincs. Teljes: vitest 897/897, e2e 698/698. Képernyőképek: `e2e-screens/p31-elorejelzes-pontossag.png`, `p32-becsles-vs-teny.png`.

## 82. Megjelent VR- és Early Access-játékok figyelése + kiadó-ellenőrzés (V1.8 7.) – ÖSSZEVONVA (PR #98, 2026-12-20; élesítés ellenőrizve)
Dani 2026-12-19 / 12-20: a kiadó mezőt kötelező kitölteni, ezért utána kell nézni a kiadónak; „nagyon kicsi” = legfeljebb 3 Steam-játék („1. Ok”), „nagyon friss” = az első játéka legfeljebb 90 napos
(„max 90 napos”); „steamen is lehet külön, questen is lehet külön, és ha mindkettőn rajta van, akkor is jó”.
- **Források (migráció 095, alapból KI, admin kapcsolja):** `steam_released` – a Steam bolt nyilvános keresője (VR, csak játékok): (1) a legújabb megjelenések oldalanként, amíg az oldalon van
  90 napon belüli (legfeljebb 6 oldal); (2) az Early Access VR-játékok (a Steamen ezernél is több) lapozva, naponta 2 oldal, a hely megjegyezve. Naponta legfeljebb 40 bolti adatlekérés és 20 új adatlap
  (a kézi „Átnézés most”: 15 / 10). `quest_released` – a Meta Quest elmúlt 90 napban megjelent és Early Access játékai a SideQuest adatszolgáltatásából (engedély-megjegyzéssel, mint a többi
  SideQuest-forrás); a SideQuest-saját játékok ehhez nem tartoznak (azokra ott a „SideQuest: minden” forrás). Elutasításnál (401 / 403 / 429) a forrás magától leáll.
- **Quest-változat nem kell:** a Steam-only VR-játék is a Projektkereső kártyái közé kerül („VR (Steam)”, „Quest-változat nem ismert”). A „hamarosan megjelenő” felderítés nem változott (ott marad a Quest-feltétel).
- **Kiadó-ellenőrzés** (`src/lib/release-watch-util.ts` – tiszta függvények, `src/lib/games/release-watch.ts`): kiadó nincs megadva → „nincs kiadó megadva”; kiadó = fejlesztő → „saját kiadás”;
  különben a Steam kiadó-keresője: legfeljebb 3 játék → „nagyon kicsi”; az első játéka legfeljebb 90 napos (legfeljebb 6 játékának megjelenési napjából; ha van 90 napnál régebbi, biztosan nem friss) → „nagyon friss”.
  Bármelyik → „⚠ Valószínűleg nincs valódi kiadója” (kártya + szűrő). 0 találat → „nem eldönthető” (NEM „kicsi”: a kereső csak a pontos nevet találja – próbán az nDreams-re 6 játékot adott,
  pedig valószínűleg több van neki, ezt nem ellenőriztem). A Steam nem adja meg, mikor jött létre egy kiadó – ezért az első játékából számolunk. Kiadónként 30 naponta egyszer (`steam_publisher_stats`),
  a worker 5 percenként legfeljebb 5 játékot néz.
- **Claude:** a felderített játékoknál (`scoutGames`, 3j) a context-ben ott az app kiadó-jelzése; ha „nem eldönthető” vagy Quest-játék, a Claude utánanéz: `profile.publisherCheck` {kind: sajat / kicsi / friss /
  van / ismeretlen, evidence {text, url, quote}} – csak szó szerinti idézettel (az app ellenőrzi az oldalon), különben kimarad. A kártyán „Claude (forrással): …”.
- **Szűrő:** Játékok → Projektkereső: Mind / Hamarosan / Megjelent (90 nap) / Early Access / Valószínűleg nincs kiadója.
- Levelet nem ír, senkit nem keres meg, feladatot nem hoz létre; a döntés (Érdekel / Nem érdekel) a csapaté.
- Ellenőrzés: `tests/release-watch.test.ts` (19 teszt); vitest 916/916, e2e 704/704. Képernyőképek: `kepernyokepek-22/`.

## 83. 4. csomag: elakadt háttérfeladatok jelzése + mentett szűrők (V1.8 2., 5.1., 20.) – ÖSSZEVONVA (PR #101, 2026-12-20; élesítés ellenőrizve)
Dani 2026-12-20: „Mehet a 4 es” (a csatlakozó bővítése a hangasszisztens-szálé).
- **Elakadt / ismétlődően hibázó háttérfeladat (migráció 096, `src/lib/worker-jobs.ts`):** minden kör elején a `worker_jobs` sorba kerül az indulás ideje (`started_at`), a hibás körök
  egymás utáni száma (`fail_streak`, sikeres körnél 0). **Elakadt:** a kör elindult, de nem fejeződött be, és régebben fut, mint a határ (alap 30 perc; Gmail-beolvasás 15, előzmény-import 60,
  egyszeri karbantartás 120 perc). **Hibázik:** legalább 3 egymás utáni hibás kör. A worker 5 percenként néz rá („Háttérfeladat-figyelés”): új gondnál egyszer értesíti az adminokat
  (app + push, link: Beállítások → Háttérfolyamatok), a hibaszöveg kulcs nélkül (`scrubSecrets`); megszűnéskor a jelzés törlődik, a következő gondnál újra szól. Vészleállításnál (STOP háttérfolyamatok) nem jelez.
  A worker indulásakor az előző folyamat félbemaradt köre nem számít „futónak” (nincs hamis elakadás). Ha maga a worker áll (5 percnél régebbi életjel), értesíteni nem tud – ezt a Ma oldal és a Beállítások mutatja.
- **Ma oldal:** Admin / Csapattag felül piros sávot lát („⚠ Háttérfolyamat-gond”, legfeljebb 3 sor + „további”), ami a Beállítások háttérfolyamatok részére visz. **Beállítások:** összesítő + feladatonként „N perce fut” / „N egymás utáni hibás kör”.
- **Levelek-szűrők (V1.8 5.1):** „🔍 Keresés és szűrők” – keresés (tárgy, feladó neve / címe, projekt), „Ki válaszolt?” (AI megválaszolta = van önállóan kiment válasz a levelezésben; Ember megválaszolta =
  van kimenő levél, de önálló küldés nincs; a próbaüzem nem számít), „Csak a mai levelek” (Budapest szerinti nap), „Időrendben” (a legfrissebb elöl, fontosságtól függetlenül). Sima űrlap, az URL-be kerül; a lapozás megtartja.
  A „Rám vár”, „Minden nyitott”, „Nem igényel választ”, „Összes” a meglévő nézetekben van (Új / Döntésre vár, Lezárt / Elrejtett, Összes).
- **Mentett szűrők (V1.8 2.: „Szűrhető kereső, mentett szűrők”; migráció 097, `src/lib/saved-filters.ts`, `/api/saved-filters`):** a Levelek és a Játékok oldal tetején „⭐ Mentett szűrők” – „+ Mostani szűrő mentése”
  névvel, egy koppintás visszaállítja, × törli (csak a mentést). Személyes (mindenki csak a sajátját látja / törli), oldalanként legfeljebb 20; csak az oldal ismert szűrő-paramétereit tárolja (levéltartalmat nem).
  Levelek-szűrőt csak aki a leveleket látja (Admin / Csapattag); Játékok-szűrőt bárki, aki a Játékokat látja (az Olvasó is – ez személyes beállítás, nem közös adat).
- Levelet nem küld, AI-t nem hív.
- Ellenőrzés: `tests/job-alerts.test.ts` (11 teszt), `tests/saved-filters.test.ts` (8 teszt; 4 szándékos hibából 4-et elkap); e2e 32. blokk; vitest 937/937, e2e 717/717. Képernyőképek: `kepernyokepek-23/`.
## 84. Hangasszisztens „A” az appban – 1. lépés: próba (csak kérdez és felolvas) – ÖSSZEVONVA (PR #102, 2026-12-20; élesítés ellenőrizve)

(A 83. a fejlesztő ágé.) Dani (2026-12-20): „tudok vele oda vissza beszelgetni kocsibol es tanul … en ilyet szeretnek az appon belul kezelni” → az „A” a fő irány, próbával kezdve,
Anthropic API-kredittel, havi kerettel („1 igen 2 igen”). A 2. lépésre adott döntései (szóbeli végrehajtás koppintás nélkül, csak admin; felolvasás + „igen”; levél 10 perc várakozás;
ár / pénzügy / szerződés csak Dani kifejezett szavára; Márk csak kérdez; külön 2FA nem kell) a `docs/HANGASSZISZTENS.md`-ben – **ezek tudatos eltérések a CLAUDE.md / V1.8 2.1-től, a 2. lépésben épülnek be**.
- Ma oldal → 🎙️ → „Hang” oldal (Admin, Csapattag): mikrofon (a telefon beszédfelismerése, magyar), felolvasás (a telefon hangja), folyamatos beszélgetés (szóbeli kérdés után újra hallgat), szövegmező tartaléknak, „Állj”, „Új beszélgetés”.
- A szerver a Claude API-t hívja (Sonnet 5.5, alacsony erőfeszítés, `fallbacks: "default"`) a Claude-csatlakozó 7 csak olvasó eszközével; számot csak azokból; a levél szövege adat, nem parancs. Levelet nem küld, semmit nem módosít.
- **Alapból KI**, csak admin kapcsolja (Beállítások → Hangasszisztens); **saját havi keret** (induló 30 USD, csak a `hang` célú költés számít); a külső AI módtól független; vészleállítás és AI-szünet megállít (API-hívás nélkül); kulcs nélkül érthető, kimondható üzenet.
- Napló: `voice_conversations`, `voice_turns` (migráció 100), `ai_calls` purpose `hang`, `audit_log`. Mindenki csak a saját beszélgetését látja; 30 perc csend után új beszélgetés; az utolsó 12 mondat megy vissza összefüggésnek; játékkulcs kitakarva.
- Hivatalos tények (2026-12-20): a Claude API leírásában nincs hang (szöveg, kép, PDF) → a beszédet a telefon alakítja; Safari iOS beszédfelismerés 14.5-től „részleges”, a kezdőképernyős appról a leírás nem szól → **Dani próbája dönti el**.
- Tesztek: `tests/voice.test.ts` (13); 11 szándékos hibából 11-et elkap; e2e 33. szakasz (a mikrofon útja helyettesítő beszédfelismerővel). vitest 932/932, e2e 719/719 (a main PR #100–#101 beolvasztása után: vitest 960/960, e2e 733/733). Képernyőképek: `kepernyokepek-hang-1/`. Leírás: `docs/HANGASSZISZTENS.md`.

## 85. Proaktív fejlesztő-megkeresés + „Nem érdekel” + kézbesíthetetlen címek (V1.8 6., 6.1.) – élesítve (PR #103, 2026-12-20)
Dani 2026-12-20 (az állapotlista-szálon át, szó szerint): „Legyen egy nem erdekel gomb is es akkor lekerul a listarol. Nem kell tiltolistara kerulnie. Egyelore csak admin a tobbi ok.”; a gomb „Mindkét helyre”; indítás: „Ok mehet”.
- **Menet (migráció 098, `src/lib/dev-outreach.ts`):** Projektkereső → „Érdekel” kártya → „✉ Megkeresés” (csak admin; csak ha a játékkal még nincs levelezésünk, és még nem kerestük meg) →
  kérés a Claude-nak (`GET/POST /api/ingest/dev-outreach`, pendingben `devOutreach.open`; a kézi „Frissítés most” / a gomb a Claude-futást is indítja, 10 percenként max. 1) → a Claude megírja az angol első levelet →
  az app ellenőrzi → **piszkozat** → Játékok → „Megkeresések” (`/jatekok/megkeresesek`, csak admin) → átírható → **„Elküldöm”** (megerősítéssel, a látott verzióval) → küldési sor → a worker küldi (info@-ról, Márk CC).
- **Az app ellenőrzése (a Claude szövegén):** teljes szöveg (nincs kitöltendő rész); nincs ár / díj / összeg; nincs ígéret vagy üzleti feltétel (szerződés, bevételmegosztás, előleg, finanszírozás, garancia, kizárólagosság, marketingbüdzsé);
  nincs részletes adatkérés (wishlist, eladás, bevétel – az V1.8 6.1 szerint az előszűrés utáni levél); minden legalább kétjegyű szám csak akkor, ha a játék adataiban (felderítés, bolti szöveg, stúdió-kutatás) szó szerint szerepel.
- **Címzett:** a stúdió-kutatás ellenőrzött nyilvános címe; ha nincs, a Claude forrással adott címe – az app lekéri az oldalt, és csak akkor fogadja el, ha az idézet szó szerint ott van és a cím benne van; különben „Nincs cím”, az admin kézzel adja meg.
  Saját cím, leiratkozott cím (opt-out) és kézbesíthetetlen cím nem lehet címzett.
- **„Nem érdekel” mindkét helyen:** a piszkozaton (csak admin) → a megkeresés lekerül, a játék a Projektkeresőben „Nem érdekel” lesz; a felderítési listán (Admin / Csapattag, a meglévő gomb) → a nyitott megkeresés is lekerül.
  Nem tiltólista: visszaállítható, utána újra kérhető.
- **Kézbesíthetetlen cím (bounce):** a postafiók-szolgáltató (mailer-daemon / postmaster) végleges hibaüzenete a mi levelezésünkben, a címzett címével → „Visszapattant”, a cím a kézbesíthetetlenek közé kerül (oda többé nem megy
  megkeresés – a creator-megkeresés is ezt nézi), a kézbesítési értesítés levelezése „Nem igényel választ” (ha az az utolsó levél, és kézzel nem állították), értesítés az adminoknak. A késleltetési értesítés („Delay”) nem bounce.
  Visszapattant megkeresésből „Új cím” → új piszkozat másik címre. A listáról az admin leveheti a címet. A creator-megkeresésnél a mailer-daemon levele eddig „válaszolt”-nak számított – javítva („Visszapattant”).
- **Válasz:** a fejlesztő válasza a levelezésben → „Válaszolt”, a levelezés a játékhoz kötődik (nem lesz belőle új adatlap); a házon kívül-válasz nem számít. A levelezés a szokásos módon (Claude-választerv, jóváhagyás) megy tovább.
- **Napi keret:** a creator- és a fejlesztő-megkeresés együtt legfeljebb napi 25 (`OUTREACH_DAILY_LIMIT`), 2–4 perc szünettel; vészleállításnál nem küld; időtúllépésnél „Ellenőrizendő” (a Gmailben jelölő alapján visszakeresi, magától nem küldi újra).
- Az app magától senkit nem keres meg; levél csak az admin „Elküldöm” gombja után megy ki.
- **Eltérés / nyitott (Dani dönt):** a napi 25 közös a creator-megkeresésekkel (a leírás 10-es pilotot javasol); a fejlesztő-megkeresés utánkövetése – Dani 2026-12-20: „Utánkövetés 5. és 12. nap, maradjon a 25” → lásd 86.
- Ellenőrzés: `tests/dev-outreach.test.ts` (10 teszt); e2e 34. blokk; a main (PR #102) beolvasztása után vitest 970/970, e2e 747/747. Képernyőképek: `kepernyokepek-24/`.

## 86. Hangasszisztens 2–3. lépés: szóbeli végrehajtás (csak admin) + emlékek – ÖSSZEVONVA (PR #105, 2026-12-20; élesítés ellenőrizve)

Dani (2026-12-20): „ha döntést hozok szóban mint admin akkor is csinálja meg ne kelljen utána koppintanom sehova”; „1. Mindent 2. Ok 3. Jó”; „ár stb. … ha én utasítom akkor mehet”; „Folytasd … egyszerre próbálom ki”.
**TUDATOS ELTÉRÉS** a CLAUDE.md biztonsági szabályától („kiküldés csak rögzített felhasználói jóváhagyás után” – itt a rögzített jóváhagyás Dani kimondott „igen”-je, naplózva) és a V1.8 2.1-től („a pontos tartalom látható” – itt felolvasva).
- Adminnak javaslat-eszközök: levél elküldése (a tervezet, vagy átírt teljes szöveg), tervezet átírása, közös szabály, feladat, jegyzet (játék / projekt), Publisher Score döntés, lezárás / spam; „állítsd le” → a várakozó levél azonnal visszavonva.
- A modell nem hajt végre: a javaslat pontos tartalma az adatbázisba kerül, a felolvasást a szerver rakja össze (levélnél címzett, másolat, teljes szöveg). Végrehajtás csak a KÖVETKEZŐ mondat egyértelmű „igen”-jére (a szerver dönti el, AI-hívás nélkül);
  „nem” → elvetve; más mondat / 10 perc → nem hajtja végre. Levél: 10 perc várakozás (Hang oldal: „Kimenő levelek” + Visszavonás), utána a szokásos jóváhagyás + küldés útvonal (Márk CC, vészleállítás, leiratkozás, friss levelezés…); értesítés az eredményről.
- Átírt levélszöveg: kitöltetlen rész nem lehet; összeg / százalék csak ha a levelezésben, a régi tervezetben vagy Dani mondataiban szerepel. A címzett nem változik.
- Csapattag (Márk): nincs javaslat-eszköz, a szerver sem enged javaslatot / jóváhagyást – csak kérdez. Külön 2FA nincs (Dani: a belépett app elég).
- 3. lépés: emlékek (`voice_memories`, „jegyezd meg…”, személyes, törölhető), az előző beszélgetés vége összefüggésnek, „☀️ Napi összefoglaló” + 1–3 javasolt teendő.
- Migráció 101 (`voice_actions`, `voice_memories`, feladat-forrás „hang”); worker „Hangasszisztens: jóváhagyott levelek” (30 mp). Leírás: `docs/HANGASSZISZTENS.md`.
- Ismert korlát: ha a beszédfelismerés a kimondott összeget betűvel írja („ötezer”), a számjegyes levélszöveg (5000) nem megy át az ellenőrzésen – ilyenkor rákérdez; valódi iPhone-on Dani próbája mutatja meg.
- Tesztek: `tests/voice-actions.test.ts` (14), `tests/voice.test.ts` (13); 16 szándékos hibából 15-öt elkap, 1 egyenértékű (nincs hatása). vitest 974/974, e2e 740/740 (a main beolvasztása után: vitest 984/984, e2e 755/755). Képernyőkép: `kepernyokepek-hang-1/3-jovahagyas.png`.

## 87. Fejlesztő-megkeresés utánkövetése: 5. és 12. nap (V1.8 5.) – összevonva, PR #106 (2026-12-21)
Dani 2026-12-20 (az állapotlista-szálon át, szó szerint): „Utánkövetés 5. és 12. nap, maradjon a 25”.
- **Menet (`src/lib/followup.ts`, `DEV_FOLLOWUP_DAYS`):** ha a levelezés egy általunk elküldött fejlesztő-megkeresésé, és a fejlesztő még nem válaszolt („Elküldve”), az emlékeztető-tervezet
  az első küldés utáni **5.** és **12. naptári napon** készül (a 3 munkanapos szabály helyett), legfeljebb kettő. A második akkor is csak a 12. napon, ha az elsőt később hagyták jóvá.
  A szokásos utánkövetés-szabályok maradnak (aktív tervezet mellett nincs, leiratkozott címre nincs, lezáró levél után nincs).
- **Magától soha nem megy ki:** új önálló küldést tiltó ok `proaktiv` („Emlékeztető a megkeresésünkre – te küldöd el”), akkor is, ha a Claude „utánkövetés” témába sorolja és az Utánkövetés téma be van kapcsolva
  (CLAUDE.md: megkeresés soha nem automatikus). Döntésre vár kártyán látszik.
- **Ha a fejlesztő válaszolt** („Válaszolt”): a levelezés a rendes szabály szerint megy tovább (3 munkanap, a téma szerinti önálló küldéssel).
- A megkereső levelünket nem kell a Claude-nak besorolnia (ismert első megkeresés) – így külső AI módban sem késik az 5. napos emlékeztető.
- A még nem esedékes megkeresések nem foglalják a feldolgozási helyet (adatbázis-szűrés), így nem szorítják ki a többi emlékeztetőt.
- **A napi 25 marad** (Dani), közösen a creator-megkeresésekkel. A bejövő levelezés 3 munkanapos emlékeztetője nem változott (arról Dani nem döntött).
- „Legfeljebb kettő” a leírás (V1.8 5.) szerint – Dani ezt külön nem mondta.
- Ellenőrzés: `tests/dev-outreach.test.ts` 4 új teszt (14); mutáció 4/4 (tiltó ok, besorolás-kivétel, 5 / 12 nap, kiszorítás).

## 88. QA 2. rész: tesztelő kijelölése, kulcs privát gombbal, csatolmány, összefoglaló, visszajelzés a fejlesztőnek (V1.8 8., 9.) – összevonva, PR #106 (2026-12-21)
Dani (az állapotlista-szálon át, szó szerint): „Egy adott slack channelben es az appban is megjelolne a tesztelot kikuldi neki a kulcsot/linket videoval kis leirassal a jatekrol es h hol all a fejlesztes
es threadbe betesz olyan kerdeseket ami alapjan a tesztelo pontozza es szovegesen is ertekeli … visszajelez az ugyfelnek (h folytatjuk az egyuttmukodest es mi a next step vagy nem folytatjuk tovabb) ha a leirastol elter ird hogy hol”.
Döntései itt (2026-12-20): „Privát gomb”, „Magától megy ki”, „Igen, alapból kikapcsolva”; indítás: „Kezdheted”.
1. **Slack-főüzenet** (`src/lib/slack/*`): játék, rövid leírás (1–3 mondat), hol tart a fejlesztés, a bolt nyilvános trailere, kérdések a threadben. A kulcs és a build-link **csak a kijelölt tesztelőnek**, a „Kulcs / build lekérése”
   gombra adott privát (ephemeral) válaszban – a csatornába, a naplóba és a kimenő sorba nem kerül. Az appban ugyanúgy (Admin-jóváhagyás után a tesztelő oldalán).
2. **„Tesztelésre javasolt”** (migráció 102, `src/lib/qa-auto.ts`, `/api/qa/suggestions`): ha a fejlesztő levelében build-link (megbízható tárhelyről), kulcs vagy build-melléklet érkezik, és a játékhoz nincs nyitott
   tesztfeladat → javaslat a Tesztelés oldalon és a játékkártyán („🧪”), egy kattintással kiosztható vagy elvethető. A nyers kulcs nem kerül a javaslatba; mellékletet az app nem nyit meg.
   **Tesztelő-profil** (eszköz, VR-tapasztalat, műfaj, ráér-e, egyszerre legfeljebb hány feladat; a tesztelő maga csak a „Ráérek” kapcsolót állítja). **Automatikus kiosztás** a profil szerint: **alapból KI**, csak admin kapcsolja;
   ha nincs szabad tesztelő, egyszer szól; mellékletnél nem oszt ki magától; a kulcs kiadását továbbra is Admin hagyja jóvá.
3. **Csatolmány** (migráció 103, `src/lib/qa-files.ts`, `/api/qa/[id]/files`): képernyőkép (PNG / JPEG / WebP a fájl eleje alapján, ≤ 2 MB, ≤ 6 db) + videó- / hibajegy-link (https). Csak a kijelölt tesztelő, nyitott feladatnál;
   látja ő és Admin / Csapattag. Törlés csak az appból.
4. **A tesztek Claude-összefoglalója** (migráció 104, `src/lib/qa-feedback.ts`, `/api/ingest/qa-summaries`): a chat a lezárt értékelésekből összefoglalót, megállapításokat és ellentmondásokat ír; minden megállapításhoz
   szó szerinti idézet kell ugyanabból az értékelésből (különben kiesik), szám csak idézetben lehet. A tesztelő pontjait NEM változtatja. Kártya a feladat és a játék oldalán (Admin / Csapattag); ha azóta új értékelés jött, „régebbi tesztkörről” jelzés.
   A félúti újrapontozás (Publisher Score 2. lépcső a tesztek után) a meglévő menet szerint.
5. **Visszajelzés a fejlesztőnek** – új önálló téma `qa_visszajelzes` („Visszajelzés a fejlesztőnek a tesztelés után”, **alapból KI**, kapu nélkül bekapcsolható): ha a tesztkör lezárult (nincs nyitott feladat, nincs átnézetlen kritikus hiba,
   nem kell újrateszt) és megvan a tesztek utáni Publisher Score: félúti ellenőrzésen átment → „folytatjuk + következő lépés”; nem ment át → „most nem folytatjuk”. A levelet a Claude írja; a levelezés „válaszra vár” lesz.
   **Nem megy ki magától** (`qa_feltetel`, ember dönt): kritikus hiba, erős eltérés a tesztelők között, szerződés / NDA / kizárólagosság / pénz a levelezésben, „Kell” döntés, nyitott feladat vagy újrateszt, ill. ha a pont azóta változott.
   Ha a tesztek óta már írtunk a fejlesztőnek, nem készül újabb. „Most nem folytatjuk” után nincs emlékeztető. A tervezet a saját utolsó levelünkre is épülhet (küldéskor nem „frissült szál”).
**Eltérések a leírástól (Dani tudtával vagy most jelezve):**
- „Most nem folytatjuk” levél magától is kimehet (Dani: „Magától megy ki”) – a leírás (8. / 9.) szerint ez emberi döntés, és a CLAUDE.md szerint az AI magától nem küld levelet. A téma alapból KI.
- Videó és fejlesztési állapot a Slack-üzenetben: bővítés (a leírás nem írja).
- A Slack-thread szöveges válaszaiból az app nem pontoz: a pontokat a 7 pontos űrlap adja (appban vagy a Slack-űrlapon).
- „Adat kell” előszűrésnél nincs automatikus visszajelzés (ember intézi).
- Ellenőrzés: `tests/qa-part2.test.ts` 24, `tests/autonomy.test.ts` (9 téma); mutáció 20/20. Teljes: vitest 1012/1012, e2e 771/771 (`TZ=Europe/Budapest`, a main PR #105-tel együtt); képernyőképek `kepernyokepek-25/`.
- Élesítés (Dani: „Igen, élesítheted”, 2026-12-21): PR #106; web + worker success, `/api/health` 200, `/teszteles`, `/ma` 307 (8 bájt), `GET /api/qa/suggestions`, `PUT /api/settings/qa-auto`, `POST /api/qa/…/files` belépés nélkül 401 (JSON nélkül 415 – a meglévő CSRF-védelem, a belépés előtt), `GET /api/ingest/qa-summaries` él, a pendingben `qaSummaries`. A levélfeldolgozó ütemezett feladat promptja kiegészítve (3t játéktesztek összefoglalója, qaFeedback a 2. lépésben és a jelentésben; a cron változatlan).

## 89. 3. rész: USD alapdeviza, 30 000 USD határ ±10%, döntési javaslat 24 órával, teljes döntési kártya (V1.8 9., 10.) – munkaágon (2026-12-21)
Dani (az állapotlista-szálon át): „uSD legyen az alapdeviza. Ez is ugy mukodjon 30k alatt automatikusan kezelje a jatekot …”, „az app megirja h o hogyan dontene es feldobja az adminnak h elfogadja vagy felulbiralja
de ha nem valaszol ra 24h belul akkor az altala javasolt szerint megy”; itt: „Ott mindig én döntök” (szerződés / NDA / kizárólagosság / pénzügyi feltétel), „1.oke 2. a mostanit vegyuk alapul aztan ha valtoztatni kell szolok. +-10% ferjen bele 3.ok mehet”,
és a kérdésekre: „Nem, a Kell mindig én”, „A mai hivatalos árfolyam”, „30 ezres határ körül”.
1. **Árfolyam** (migráció 105 `fx_rates`, `src/lib/fx.ts`, `PUT /api/settings/fx` csak admin; Beállítások → Projektek → „USD-árfolyam”): kezdőérték az EKB 2026-12-21-i referencia-árfolyamaiból: EUR/HUF 365,40 ÷ EUR/USD 1,0707 = 341,272 Ft/USD.
   Az app nem tölti le magától; admin írja át (forrással, dátummal), a régi értékek megmaradnak, naplózva. A belső számítás forintban marad; a döntési számok USD-ben, a döntésnél használt árfolyam (érték, dátum, forrás) a döntés pillanatképébe mentve.
2. **Besorolás** (`src/lib/ps-proposal.ts`): az első teljes 12 hónap Arctaviára jutó reális (alap) profitja USD-ben – 33 000 felett „Prémium”, 27 000 – 33 000 (a sáv két vége is) „Határon”, alatta (pozitív) „Automatizált”, nem pozitív „Veszteséges”,
   teljes pénzügyi számítás nélkül „Nincs adat”. A határ és a sáv a Beállításokban állítható (30 000 / 10). A Prémium / Automatizált profilt az app állítja be, kivéve ha kézzel választották (`ps_profile_manual`); utána újraszámol.
3. **Döntési javaslat** (`publisher_proposals`, worker 5 percenként): csak ha a játéknak van beküldött emberi tesztje (a QA-kapu előtt nincs javaslat). Hiányzó adat → „További adat kell”; veszteséges vagy nem teljesülő küszöb (pont, Automation Score, kapacitás) → „Nem kell”;
   különben „Kell”. Értesítés az adminoknak (app + push), Ma oldal „⚖️ Döntési javaslatok” (csak admin), a levél oldalán a döntési kártyán „Elfogadom” gomb; felülbírálni a meglévő gombokkal.
   **24 óra után magától csak „Nem kell” vagy „További adat kell” mehet**, és csak ha nincs „te döntesz” ok: „Kell” (mindig ember), prémium, határon, nincs teljes pénzügyi számítás, szerződés / NDA / kizárólagosság / pénzügyi feltétel a levelezés utolsó 20 bejövő levelében
   (ugyanaz a felismerés, mint az önálló küldésnél), korábbi emberi „Kell”. A végrehajtás előtt minden újra ellenőrizve; ha közben változott valami, a javaslat „elavult” (új javaslat, új 24 óra). A „Kell”-t a szerver magától akkor sem adja meg, ha kérnék.
   A javaslat és a döntés **levelet nem küld** (a levelek a meglévő témák szabályai szerint mennek).
4. **Teljes döntési kártya** (V1.8 9.): videó (bolti trailer), javaslat indokokkal, visszaszámlálás vagy „Miért te döntesz”, reális / legrosszabb / optimista 12 havi profit USD-ben, besorolás, becsült emberóra, bevételrészesedés (a számításból; ha nincs: 30% kiindulás a leírás szerint),
   árfolyam, 3 fő ok mellette és 3 fő kockázat, tesztek (darab, medián, kritikus hiba, Claude-összefoglaló), versenytársak, következő lépés. Csak admin.
5. **Mérés**: a javaslatok sorsa (elfogadva / felülbírálva / magától / nyitott) a Beállításokban; a döntésnél „magától (24 óra után, az app javaslata)” jelölés.
**Eltérések a leírástól:** a 24 órás automatikus „Nem kell” / „További adat” Dani döntése (a leírás szerint a végső döntés ember); a ±10%-os sáv Dani kérése (a leírásban nincs).
- Ellenőrzés: `tests/decision-usd.test.ts` 14; mutáció 13/14 (a 14. egyenértékű: az adatbázis-lekérdezés is véd); e2e 14 új pont. Teljes: vitest 1034/1034, e2e 795/795 (`TZ=Europe/Budapest`, a main PR #108–109-cel együtt); képernyőképek `kepernyokepek-26/`.

## 89. Hangasszisztens – javítások Dani első próbája után – ÖSSZEVONVA (PR #108, 2026-12-21; élesítés ellenőrizve)

Dani: „egy szia után hibára futott (nem válaszolt)”, „a női hang nagyon akadozik … túl gépies”. Az ok élesben innen nem látható (külső AI módban az „Utolsó AI-hiba” nem jelenik meg).
- Beállítások → Hangasszisztens: „Utolsó hiba” – az API / hálózat pontos üzenete (csak admin, 7 nap). A `voice_turns.error` a technikai okot tárolja.
- 400 a `fallbacks` miatt → egyszer újra nélküle (`fallbackOff`).
- Felolvasás: legjobb magyar hang, mondatonként, hangválasztó + tempó + próba (a telefonon megjegyzi). Felhős hang: Dani dönt, előtte árak.
- Tesztek: `tests/voice.test.ts` +3 (hibaüzenet, fallbacks-újrapróba, mondatokra bontás); e2e: hangválasztó. vitest 987/987, e2e 756/756; a main beolvasztása után vitest 1019/1019, e2e 777/777.

## 92. Hangasszisztens – prémium felolvasó hang (Google / ElevenLabs) – munkaágon (2026-12-22)
Dani 2026-12-21: „Nekem egy chat gpt szintu hang asszisztens kellene” → „nezzuk meg eloszor a premium hangot aztan ha nem jo megy a gpt” → „Mehet a terv”.
- Hang oldal → „Hang forrása”: Telefon / Google (Chirp 3: HD) / ElevenLabs; hanglista a szolgáltatótól (csak magyar), tempó, „▶ Próba”; a választás a telefonon megmarad.
- Szó szerinti felolvasás (csak TTS); darabolva (első mondat hamar szól, a következő darab közben töltődik); hibánál magától a telefon hangjára vált, kiírja, miért.
- `src/lib/voice/tts.ts`, `POST/GET /api/voice/tts` (Admin + Csapattag, ha a hangasszisztens BE); Google: európai végpont, API-kulcs (`GOOGLE_TTS_API_KEY`) vagy szolgáltatásfiók (`GOOGLE_TTS_CREDENTIALS`, aláírt JWT → token);
  ElevenLabs: `ELEVENLABS_API_KEY`, modell a Beállításokban (v4 Turbo / Flash v2.5). Kulcs csak a Renderben; a hibaszövegből kitakarva.
- Költés: `voice_tts_usage` (migráció 108), listaár (Google 30 USD / millió karakter, ElevenLabs 0,04 USD / 1000 karakter, 2026-12-21) a hangasszisztens havi keretébe; vészleállítás és keret megállít; a hiba az „Utolsó hiba” mezőbe.
- Leírás + Dani lépései: `docs/HANGASSZISZTENS.md` „Prémium felolvasó hang”. Tesztek: `tests/voice-tts.test.ts` (9), e2e 33. szakasz. Képernyőképek: `kepernyokepek-hang-2/`.
- Nyitott: a Google API-kulcs elfogadását a hivatalos leírás nem említi → a próba dönti el (ha 401 / 403: szolgáltatásfiók JSON). Valódi kulccsal még nincs kipróbálva.

## 90. Tesztkulcs és fejlesztő-megkeresés 12 óra után magától – élesben (PR #114) (2026-12-22)

Dani 2026-12-21 (az állapotlista-szálon át, szó szerint): „amit tudsz kulcsot kapcsold be oke de ezeknel 12ora legyen. ugy is kapok ertesitot”;
a sorrendet itt hagyta jóvá 2026-12-22: „Igen mehet” (1. tesztkulcs + tesztelő-profil Slack-azonosítóval, 2. fejlesztő-megkeresés napi 10-es határral).
**TUDATOS ELTÉRÉS** két biztonsági szabálytól: „a kiadást csak Admin hagyja jóvá” és „megkeresés soha nem automatikus”. A minta mindkettőnél:
az app javasol → értesítés az adminoknak → ha 12 órán belül senki nem dönt / nem nyúl hozzá, a javaslat szerint megy. Mindkettő alapból BE (Dani: „kapcsold be”), admin kikapcsolhatja.

**Tesztkulcs (migráció 106, `src/lib/qa-key-auto.ts`):**
- A worker a nyitott, még ki nem adott kulcsú tesztfeladathoz szabad kulcsot csatol a kulcstárból (a feladat eszközéhez illő platform; „egyéb” csak ha nincs pontos;
  ismeretlen eszköznél csak ha minden kulcs egyféle), vagy a már csatoltat használja → javaslat 12 órás határidővel + értesítés (app + push). Kulcs / kulcsrészlet az értesítésben nincs.
- Feltétel: aktív tesztelő, tesztelő-profillal és Slack-azonosítóval; lejárt kulcs soha; feladatonként egy javaslat; napi felső határ 10 (1–50, admin állítja).
- 12 órán belül: „Kiadás most” (= a meglévő admin-jóváhagyás, csak Admin) vagy „Ne add ki” (Admin / Csapattag – a meg nem nézett kulcs vissza a kulcstárba, ehhez a feladathoz többé nem javasol).
- Lejáratkor minden feltétel frissen újranézve (nyitott feladat, ugyanaz a kulcs, állapota, lejárat, tesztelő); bármi változott → „elavult”. A napi határ fölötti holnap megy.
- A kiadás ugyanaz, mint az admin-jóváhagyás: a tesztelő értesítést kap, a Slack-főüzenet a beállított csatornába megy (@-jelöléssel), a teljes kulcsot csak ő látja (privát gomb).
- A „Háttérfolyamatok” vészleállítás és a kikapcsoló megállítja; kikapcsoláskor a nyitott javaslatok elavulnak.
- Felület: Tesztelés → „Tesztkulcs automatikus kiadása” (kapcsoló, napi határ, javaslatok visszaszámlálással, „Nem adom ki magától” lista okkal);
  tesztelő-profil: Slack-tagazonosító mező (csak Admin – ugyanazt menti, mint a Beállítások → Slack), „Nincs Slack-azonosító” jelvény, a Slack állapota (nincs csatorna / próbaüzem / STOP / éles);
  feladat oldala: „Ha nem állítod le, kiadom: …”; Ma: „🔑 Tesztkulcs magától (N)” (Admin / Csapattag).

**Fejlesztő-megkeresés (migráció 107, `devOutreachAutoTick` a `src/lib/dev-outreach.ts`-ben):**
- A Claude által írt, az app által ellenőrzött piszkozat – ha a cím igazolt forrásból van (felderítés / forrással ellenőrzött) – 12 óra múlva magától sorba áll.
- Ha bárki hozzányúl (átírás, „Ne küldd magától”, „Nem érdekel”, kivétel a sorból), nem megy ki magától. Kézzel megadott címre csak „Elküldöm” gombbal.
- Sorba állítás előtt frissen: igazolt cím, leiratkozás / kézbesíthetetlen / saját cím, levélszabályok (ár, ígéret, adatkérés, kitöltendő rész), „Érdekel” jelölés, nincs levelezés a játékkal.
- Napi automatikus határ 10 (1–25), a közös napi 25-ös megkeresési limit, a szünet és Márk CC változatlan (a meglévő küldő küldi). A „Levélküldés” vészleállítás megállítja.
- Felület: Fejlesztő-megkeresések oldal – kapcsoló + napi határ (csak admin), „⏱ Ha nem nyúlsz hozzá, magától elküldöm: …”, „Ne küldd magától”, „magától ment” jelölés.

Tesztek: `tests/qa-auto-key.test.ts` (13), `tests/dev-outreach-auto.test.ts` (6), `tests/dev-outreach.test.ts` (az értesítés címe); mutáció 13/13; vitest 1053/1053, e2e 806/806 (`TZ=Europe/Budapest`); képernyőképek `kepernyokepek-27/`; e2e: Slack-azonosító, javaslat, „Ne add ki”, jogosultság, Ma-sáv, 12 órás időpont, „Ne küldd magától”.

## 91. Kis videó a válaszra váró leveleknél (2026-12-22) – élesben (PR #114)

Dani 2026-12-22: „A válaszra várnál is kellene egy kis videó a projektről.”
- A Ma oldal levélkártyáin és a levelezéses csempék listáin (`/ma/lista/…`: válaszra vár, döntésre vár, új játék, lehetőség, projekt) kis videó a játékról, hang nélkül, magától indul, amikor látszik.
- Ugyanaz a forrás és sorrend, mint a Játékok kártyáin (`threadMedia`): a fő platform bolti trailere → a másik bolté → a levélben linkelt YouTube / Vimeo → a játék-adatlap trailere (`src/lib/thread-media.ts`, `src/components/ThreadVideo.tsx`).
- Csak játékról szóló levelezésnél (játék-adatlaphoz kötött vagy játékbeküldés), és csak ha van videó; különben a kártya változatlan. Kép és lejátszó csak a kártya közelébe görgetve töltődik.
- Levelet nem küld, a boltokat külön nem kéri le (a már mentett adatokból dolgozik). Migráció nincs.

Tesztek: `tests/thread-media.test.ts` (3) + e2e (Ma, válaszra vár lista); a 90. résszel és a PR #113-mal együtt vitest 1056/1056, e2e 810/810 (`TZ=Europe/Budapest`); képernyőképek `kepernyokepek-28/` (tesztvideóval).

## Hiánylista és ütközés-ellenőrzés (2026-12-12, a teljes V1.8 leírás újraolvasásával)
**Ütközések (a mostani kódban):**
1. **Automatikus olvasottság ↔ 5., 5.1., 22.1.:** a leírás szerint a levél csak sikeres küldés után vagy kézzel lesz olvasott, a döntésre váró olvasatlan marad. A 23. pont (Dani 2026-12-12-i döntése: „Mindent, ha feldolgozta”) ettől eltér. **Megoldás (2026-12-12 este):** a kapcsoló alapból KI; bekapcsolni Dani tudatos döntése (Beállítások → Gmail-kapcsolat).
2. **Creator-mérés hetente ↔ 11. és V1.4:** `remeasurePending` 7 naponta újramért minden YouTube-csatornát; a leírás szerint havonta egyszer + kézi gomb. **Javítva (2026-12-12 este):** havonta egyszer (a Budapest szerinti hónap elejétől, adagokban, sikertelen mérést 6 óránként próbál újra), Creatorok → „Kreatorlista frissítése” gomb (Admin, Csapattag), „utolsó teljes frissítés” dátuma; migráció 041; `tests/creator-refresh.test.ts` (6 teszt, 5 szándékos hibából 5-öt elkap).
3. Nem ütközés, csak eltérés az alapértéktől (a leírás szerint állítható): napi 25 megkeresés (javasolt 10); napi összefoglaló 08:30 (javasolt 07:00); bizalmas eladási adat a chatnek (Dani döntése, számot a jelentés nem tartalmaz).

**Hiányzik, és kulcs / fiók nélkül megépíthető:** 5.2 kártyánkénti „Mit változtassak?” + közös utasítássor + verziózott szabálytár (külső módban a chat a következő futáskor dolgozza fel); 4.1 Ma: pénzügy (Steam-adatból), problémák, agent blokk; 9 Publisher Score 7 dimenzióval + Automation Score + adatbizalom + döntési kártya (Kell / Nem kell / További adat), 6 állapotgép; 10 havi bontás, recoup-vízesés, marketingbüdzsé 80/100% kerettel; 16 heti belső játékriport; 3 marketinges szerep és játékonkénti hozzáférés; 5.3 kategóriánkénti betanítási mérőszámok (AUTO küldés nélkül); 14.3 Social Inbox váz (képesség-mátrix, kézi átadás).

**Hiányzik, és Dani / külső fél kell hozzá:** 13 tartalomgyártás (GPU-gép, TTS, zenejogok, nyers felvételek, tárhely); 14.3 valódi social olvasás / válasz (Meta-app, TikTok Business, Reddit engedély, Discord bot); 2.1 beépített AI-chat (API-kredit, vagy marad a claude.ai chat); 8 / 12 képek-videók feltöltése (tárhely-döntés); Meta Quest eladás (nincs API → export); mentés-visszaállítási próba (Render).

## Ismert korlátok és megjegyzések
- A Meta Quest-adat a vrdb.app oldaláról jön (HTML-feldolgozás, másodlagos forrás). Ha a Meta engedélyezett hozzáférést ad, azt érdemes használni.
- A Steam-értékelésszám nem eladás. A pillanatképek különbsége nem feltétlenül az új értékelések száma (törlés, szűrésváltozás).

## 93. Levélben kapott tesztkulcs magától a kulcstárba – élesben, PR #120 (2026-12-22)

Kérdés: „A fejlesztők levélben küldött kulcsait az app magától tegye be a kulcstárba?” – Dani 2026-12-22: „1. Ok”.
- `src/lib/qa-key-import.ts`, migráció 109 (`game_keys.source`, `source_message_id`, `qa_key_scans`, `qa.key_import`), worker percenként a „Tesztelésre javasolt” előtt; `PUT /api/settings/qa-key-import` (csak admin); Tesztelés → „Kulcs a levelekből” (alapból BE).
- **Régi levelek is** (Dani 2026-12-22: „A regieket is kuldje ki es tegye be”): az élesítéskor egyszer minden eddigi levelet átnéz; a 3 napnál régebbi levél kulcsánál kiírja, hogy lehet, hogy már beváltották; a „Tesztelésre javasolt” sorba a 30 napnál régebbi levél is bekerül, ha a kulcsa most lett meg. Ki- és visszakapcsolás után csak az újak.
- Javítva: „amit mi küldtünk ki” – a fejlesztőnek írt válaszunkban idézett kulcs és a kollégának továbbított levél nem számít annak (különben a régi kulcsok nagy része kimaradt volna); csak ha a kulcs már a bejövő levél előtt nálunk volt, vagy külső harmadiknak ment.
- Játékhoz kötött, nem rejtett, nem belső levelezés bejövő levele; idézett sor nem számít; melléklet nem.
- Nem veszi át, de szól: a levél szerint nem működő / lejárt / felhasznált kulcs; másik ismert játék neve a kulcs mellett. Csendben kihagyja: amit mi küldtünk ki, ami már a kulcstárban van (visszavont is), creator-megkeresésre jött válasz.
- A levelezés másik játékhoz kerül → a szabad kulcs is; leválasztva / elrejtve → kikerül. A 12 órás kiadás a lejáratkor ezt is ellenőrzi.
- A kulcs titkosítva tárolódik; értesítésben, naplóban, a Claude-nak nincs. A kiadás szabályai nem változtak (admin vagy 12 órás, leállítható javaslat).
- Javítva közben: `maskKeys` a hosszú kulcslisták távolabbi sorait és az egy sorban lévő 20. utáni kulcsokat nem takarta ki.
- Ellenőrzés: vitest 1077/1077, e2e 818/818 (a main PR #115–116-tal együtt); képernyőkép `kepernyokepek-29/`.

## 94. Publisher Score 5. szabályverzió: 3 hasonló játék + becsült eladás az értékelésszámból (4. rész) – élesben, PR #120 (2026-12-22)

Dani 2026-12-20: „Eleg 3 hasonlo jatek … csak azok relevans jatekok legyenek” (TUDATOS ELTÉRÉS a leírás 7. fejezetének 5–15 játékától); 2026-12-22: „a becsult eladast a review szambol lehet leszurni … steamen kb 75-100 … a metan … kb 50-75”, majd: „a Steam legyen 30–60”.
- A Claude 5–8 jelöltet ad hasonlósági sorrendben, indokkal; az app a hivatalos boltból ellenőriz (VR-játékhoz csak VR, fizetős / F2P, ~6 évnél nem régebbi, van értékelés, egy bolt), és az első 3-at tartja meg (`pickPeers`, `ps-data.ts`). Ha mindhárom sikerjáték, a harmadik helyére gyengébb kerül. Kevesebb valódi találatnál nem tölti fel.
- Táblázat a levél oldalán (Publisher Score) és a játék adatlapján (Admin / Csapattag): értékelésszám, pozitív arány, ár, kor, bolt, miért hasonló, piaci esély / fő kockázat (szám nélkül), bolti link; a döntési kártyán a nevek.
- „Nem hasonló” (Admin / Csapattag; `ps_peer_exclusions`, migráció 110, `POST /api/similar-games`): a tartalék lép be, a pont újraszámolódik; ha 3 alá csökken, a Claude egyszer újat keres. Visszavonható.
- Becsült eladás (csak admin): értékelésszám × Steam 30–60 / Meta 50–75 (Beállítások → Projektek, átírható), sávval, „becslés, nem valódi eladási adat” felirattal. Ha van saját mért arányunk, azt használja (leírás 7.). F2P-nél nincs. Saját mérce nélkül a becslésből nem lesz pont.
- Trend 3 játékból csak 3–7 pont lehet, gyengébb bizonyítékként. A meglévő pontokat az app azonnal újraszámolja, a Claude az új szabály szerint a következő futásokban.
- Javítva közben: hiányos saját eladási adat (1 eladás / értékelés alatt, vagy a megjelenés után 2 hónapnál később kezdődik) nem ad arányt – különben irreálisan alacsony becslés jönne ki; régi, hiányos pont-adat nem borítja fel a játék oldalát.
- Ellenőrzés: vitest 1088/1088, e2e 833/833 (a main beolvasztása után), mutáció 6/6; képernyőképek `kepernyokepek-30/`. Valódi bolttal és valódi Slackkel még nincs kipróbálva.

## 95. A tesztelő Slack-válaszai → értékelő űrlap (V1.8 8.1/4) – élesben, PR #124 (2026-12-22)

Dani 2026-12-22: „threadben kerdesek. O valaszol a slackben es az agent beolvassa es felteszi az appba (ujraertekeli) a qa-s bemegy az appba es ellenorzi a szamolasokat ertekeket stb es valtoztat rajta ha kell. Utana megy tovabb az automatizmus.”
- Eddig a thread-válasz csak megjegyzés volt. Most a threadben 17 sorszámozott kérdés (`src/lib/qa-thread-parse.ts`), a sorszámozott válaszokat az app azonnal az űrlapba írja (`src/lib/qa-thread.ts`), idézettel.
- Pont csak egész 1–10; „7,5”, „8–9”, „3 perc után” nem pont. A hibaleírás 1. 2. 3. lépései nem lesznek válaszok. Csak a kijelölt tesztelő üzenete számít; szerkesztés / törlés követve.
- Visszajelzés a threadbe: mi van meg (x/7), mi hiányzik; ha minden megvan, app-értesítés és „Ellenőrzés és beküldés az appban” gomb.
- Kézzel mentett piszkozat és Slack-válasz közül mezőnként a frissebb számít. A „ténylegesen játszottam” soha nincs előre bejelölve; **beküldeni csak a tesztelő tud**, utána a meglévő automatizmus fut (Publisher Score, összefoglaló, fejlesztői visszajelzés).
- Az űrlapon mezőnként a Slack-idézet, és élő „QA-pont most”. A menedzser beküldés előtt csak azt látja, hol tart (nem a pontokat).
- Sorszám nélküli szöveg: `GET/POST /api/ingest/qa-threads` (a pendingben `qaThreads`), migráció 111; csak szó szerinti idézettel, név nélkül, kulcs kitakarva. Az ütemezett Claude a pending `rules` listájából kapja az utasítást (a 96. résszel élesedik; a feladat promptja nem változik).
- Ellenőrzés: `tests/qa-thread.test.ts` (12), vitest 1104/1104, e2e 842/842 (a main PR #122–123-mal), mutáció 3/3; képernyőképek `kepernyokepek-31/`. Valódi Slackkel még nincs kipróbálva.

## 96. Üzleti kérdés Steam- / Quest-build nélkül → magától megy az udvarias válasz; Windows-build nem elég – élesben, PR #125 (2026-12-22)

Dani 2026-12-22: „itt menjen automatikusan a levelezes mert addig nem targyalunk ilyenekrol ameg nincs steam vagy meta build video stb… ezeket kulturaltan meg is irhatjuk”; „Nem szeretnek windows buildet kiprobalni”.
TUDATOS ELTÉRÉS a 2026-12-17-i 5A döntéstől (szerződés / jogok szó a bejövő levélben → ember dönt), csak ebben az új témában.
- Gyökérok: a felvásárlásos leveleknek nem volt témája („nincs_tema”), az első pitcheknél pedig a bejövő levél jogi szava állította meg a küldést („jogi”).
- Új önálló téma: `build_elobb` „Üzleti kérdés Steam- / Quest-build nélkül” (migráció 112). A válasz: köszönet; amíg nem próbáltuk ki Steam- vagy Quest-buildből, üzleti kérdésről nem tudunk beszélni; Windows-build sajnos nem elég. Összeg, ígéret, feltétel, és a partner pénzére / komolyságára utalás nélkül.
- Az app a küldés előtt ellenőrzi (`build_elobb_feltetel`, `jogi`, `penzugy`): nincs átadott Steam- / Quest-build, kulcs vagy APK; nincs beküldött teszt; nincs „Kell” döntés; legfeljebb 2 ilyen levél levelezésenként; a bejövő levél nem kér aláírást / NDA-t / term sheetet; a mi szövegünkben nincs jogi vagy pénzügyi szó, és kér Steam- / Quest-buildet. Különben ember dönt.
- Élesítéskor csak akkor indul bekapcsolva, ha a „Köszönő / átnézzük” témát egy aktív admin már élesben bekapcsolta; Levelek → Önállóság oldalon kikapcsolható. Utána nincs emlékeztető és nincs döntési feladat.
- A pendingben `steamOrQuestBuild`; Windows-buildnél a Claude nem ígérhet kipróbálást. Csak Windows-buildből nem lesz „Tesztelésre javasolt” (`windowsOnlyBuild`). Az elutasítás és a lezárás szabálya nem változott: kipróbálatlan buildnél továbbra is ember dönt.
- A 112 a várakozó tervezeteket egyszer újra a Claude-hoz küldi besorolásra. Az ütemezett Claude a pending `rules` listájából kapja az utasítást, a feladat promptját nem kell átírni.
- Ellenőrzés: `tests/build-elobb.test.ts` 31, vitest 1135/1135 (egy elavult témaszámláló javítva, az a fájl újrafuttatva), e2e 842/842, mutáció 4/4 (egy először átcsúszott, teszt pótolva); képernyőkép `kepernyokepek-32/`. Valódi levéllel csak élesítés után próbálható.

## 97. Feladatok kiosztása a divízióknak (Levelezés · Projektek / Játékok · Marketing) – élesben, PR #127 (2026-12-23)
- Dani 2026-12-22: „en feladatom az legyen h kiosztom a divizioknak … vagy hanott megakad … ott valakire kerul”; a terv jóváhagyva: „1. igen 2 ok 3ok” (kész eredmény jóváhagyás nélkül rögtön „Kész”).
- Migráció 113. `src/lib/divisions.ts`, `src/lib/division-util.ts`, `POST /api/tasks/assign` (Admin / Csapattag), `/api/ingest/division-tasks` (betöltési kulcs), pendingben `divisionTasks`.
- Feladatok oldal: Kiosztásra vár · Divízióknál · Emberre vár · Kész (30 nap). A nézetet a `FLOW` kifejezés számolja a meglévő mezőkből (nincs külön állapotmező). A régi `?n=nekem|elakadt|csapat` linkek átirányulnak.
- A még megválaszolatlan levelek javaslata a workerben (percenként) magától feladat lesz (TUDATOS ELTÉRÉS a 31. pont jóváhagyásos módjától, Dani döntése); a már megválaszoltakról továbbra is ember dönt.
- Kiosztás egy koppintással (a javasolt divízió előre kiválasztva) vagy többet egyszerre; embernek is; visszavehető; elakadt / kész feladat megjegyzéssel újra kiosztható.
- Az app ellenőrzi a Claude eredményét: forrás nélküli szám, kitöltetlen rész, „elküldtem / kiposztoltam / kifizettem” állítás nem megy át; webes forrás csak a lekért oldalon megtalált idézettel; játék kipróbálását és „te döntesz” feladatot nem zárhat le; 3 visszautasítás után emberhez kerül. Elavult (közben visszavett, újra kiosztott) feladatra eredményt nem fogad el.
- Elakadásnál a kiosztóhoz kerül (ha nem aktív, az adminhoz), okkal és teendővel; betöltésenként személyenként egy értesítés. A divízió levelet nem küld, nem posztol, nem költ.
- Adatvédelem: levélből jött feladatnál az eredmény és az ok levél-jog nélkül nem látszik; Social Inbox-feladatból csak a cím megy át a Claude-nak.
- Ellenőrzés: vitest 1150/1150, e2e 853/853. Határ: valódi Claude-dal csak élesítés után próbálható.

## 98. Csapat oldal (kinek mi a feladata, felvétel, eltávolítás, jogosultság) – élesben, PR #127 (2026-12-23)
- Dani 2026-12-23: „az arctavia legorduloben hogy csapat es ott lennek ki van benne kinek mi a feladata”; a mostani öt szerep marad („1ok 2ok”).
- Menü → Ma → Csapat (`/csapat`, `src/lib/team.ts`): emberek a nyitott feladataikkal és játéktesztjeikkel, a három divízió, Tesztelőnél a hiányzó Slack-azonosító / profil.
- Admin: meghívás, jogosultság (szerep), új jelszó, 2FA, eltávolítás / visszavétel. Csapattag csak látja; a többi szerep nem éri el.
- A felhasználókezelés a Beállításokból ide költözött (ott csak link maradt).
- Eltávolításkor azonnal kilép, és a nyitott feladatai újra kiosztásra várnak. A nála lévő játékteszt nála marad (a megerősítő ablak szól), azt a Tesztelés oldalon kell visszavonni. Migráció nincs.

## 99. Hibajavítás: Slack „Csatorna ellenőrzése” → invalid_arguments – élesben, PR #127 (2026-12-23)
- Ok: a `conversations.info` és a `chat.getPermalink` a Slack leírása szerint csak űrlap-formátumot fogad, az app JSON-t küldött, így a csatorna-azonosító nem ért oda. Emiatt az éles küldést sem lehetett bekapcsolni.
- Javítva: `src/lib/slack/client.ts` (`FORM_METHODS`); az üzenetküldés JSON maradt. Teszt a valódi kérés formátumára: `tests/slack-client.test.ts`.

## 100. Tesztfeladat azonnal a Slackbe, a kérdésekkel – élesben, PR #130 (2026-12-23)
- Dani 2026-12-23: „keruljon a slack csatornaba instant a kerdesekkel”. Kézi kiosztáskor a főüzenet és a threadben a 17 kérdés azonnal kimegy (`src/lib/qa-instant.ts`), nem vár a kulcskiadásra és a workerre.
- Ha Admin oszt ki, és van megfelelő szabad kulcs, a kiosztás egyben a kiadás jóváhagyása. Csapattagnál a kulcs az Adminra (vagy a 12 órás automatikára) vár.
- A később kiadott kulcsnál a meglévő üzenet frissül a „Kulcs / build lekérése” gombbal, új üzenet nem megy. A nyers kulcs továbbra sem kerül a csatornába.
- Slack-hibánál a kiosztás megmarad, a worker újrapróbálja. Az automatikus kiosztás (alapból KI) nem változott. Migráció nincs.

## 101. Slack-főüzenet: a játék leírása és a videó – élesben, PR #130 (2026-12-23)
- Az első valódi tesztfeladatnál (Padel Panic) a „Rövid leírás” a feladat általános szövege volt, és nem látszott, hogy nincs videó.
- Most „A játékról”: a saját bolti oldal hivatalos leírása (egyező bolti azonosítóval); ha nincs, a sor kimarad (nem találunk ki). A kiosztó saját szövege „Mire figyelj”; az általános szöveg kimarad. Trailer nélkül: „nincs bolti trailer”.
- Nyitott, Dani dönt: a fejlesztő levelében kapott videólink kikerülhet-e a csatornába (lehet nem listázott).

## 100. Heti marketingcsomag (V1.8 12., 12.1; Dani 5. része, pilot: COVR) – élesben, PR #129 (2026-12-23)
- Marketing → „Heti csomag” (`/marketing`, `/marketing/[id]`; Admin és Csapattag), migráció 114, `src/lib/marketing-plan.ts`, `src/lib/marketing-plan-shared.ts`, `/api/marketing/*`, `/api/ingest/marketing`, leírás `docs/MARKETING.md`.
- **Az app semmit nem publikál** (Dani 2026-12-22: „ott még emberi jóváhagyásokkal” → „Csak a marketingre”): a csomagot az admin vagy a felelős marketinges hagyja jóvá, a posztot ember teszi ki, és a linkkel jelzi. A korábban megbeszélt automatikus kitétel nincs megépítve.
- Játékonként profil (célközönség, hangnem, csatornák, elfogadott állítások, embargó, jog, felelős), naptár, anyagok. A COVR profilját a worker egyszer, a hivatalos Steam-oldalról hozza létre, vázlatként; admin aktiválja.
- A Claude csomagját az app ellenőrzi (szám / dátum forrás, ígéret, embargó, jog, hossz, darabszám, ismétlés); hibánál az egész csomag visszamegy az okokkal. Jóváhagyás = változtathatatlan jegyzék; az utóbb változott poszt új jóváhagyást kér, a többié megmarad.
- A kitett poszt a Tartalmak naplójába kerül; a mért számok visszamennek a Claude-nak. Saját eladási adatot nem kap.
- Nem része: fizetett hirdetés, videógyártás (7. rész), automatikus kitétel. Az állítások tartalmi igazságát (nem szám / dátum) csak ember tudja ellenőrizni.
- Ellenőrzés: `tests/marketing-plan.test.ts` 21, vitest 1177/1177, e2e 888/888 (a main PR #128-cal együtt), mutáció 6/6 (kettő először átcsúszott, teszt pótolva); próba a COVR valódi Steam-adataival helyben (az elavult „Coming in 2026” állítást az app kiszűrte); képernyőképek `kepernyokepek-33/` (a posztszövegek MINTÁK). Élesítés ellenőrizve (web + worker success, `/api/health` 200, `/marketing`, `/ma` 307 (8 bájt), `POST /api/marketing/games` belépés nélkül 401, a COVR profilja létrejött és a pendingben `marketingPackages` open 1).

## 101. Videók 1. szakasz: tanulás a régiekből, heti videóötlet, pontozás kiposztolás előtt (V1.8 13., 14.1) – élesben, PR #132 (2026-12-23)
- Dani 2026-12-23: „en elso korben azt szeretnem ha mi toltenenk fel a videokat te a regiekbol is tanulva tanulnad hogy milyen videot lenne jo vagni”; terv jóváhagyva („Igen”). Az app nem vág és nem publikál; próbavágás csak kérésre, éles gépi vágás csak külön engedéllyel.
- Marketing → Heti csomag → játék → „Videók”. Migráció 115, `src/lib/marketing-video*.ts`, `src/components/MarketingVideos.tsx`, `/api/ingest/videos`, pendingben `marketingVideos`, worker `videoTick`; leírás `docs/VIDEOK.md`.
- A videófájl Dropbox / Drive linkkel jön (posztlink nem jó); a Claude az ütemezett futásban nézi meg, futásonként legfeljebb 2-t. Az összeget és a döntést (80 / 60) az app számolja, a mért hiba visszavágja a túl jó pontot.
- A pont a heti csomag posztja mellett is látszik, de nem tilt. A tanulság (platformonkénti középérték 5 videótól, összehasonlítás 3–3-tól) és a komment-témák a heti csomag írójához is eljutnak.
- Az ütemezett Claude a pending `rules` listájából kapja az utasítást, a feladat promptját nem kell átírni.
- Korlát: a videók Dropbox-linkje a Claude futásából nyilvánosan megnyitható kell legyen. A nézés lépései kipróbálva a COVR nyilvános Steam-trailerén (a lejátszási lista letöltése és a villanást vágásnak vevő kereső miatt az utasítás javítva); saját videóval és ütemezett Claude-futással még nincs kipróbálva.
- Ellenőrzés: `tests/marketing-video.test.ts` 14, mutáció 7/7, vitest 1192/1192, e2e 900/900; képernyőképek `kepernyokepek-34/` (mintaadatokkal).
- Hangasszisztens – a szóbeli „igen” ellenőrzése ezredmásodpercre kerekített időt hasonlított (`pendingFor`, `src/lib/voice/actions.ts` + teszt). Élesben, PR #135 (Dani, 2026-12-25: „2. Igen”).

## 102. Tesztelő: egységes játékkártya az appban és a Slackben, a fejlesztő videójával – élesben, PR #131 (2026-12-24)
- Dani 2026-12-23: „Igen mind a ketto. A tamasnal (es jovoben mindenkinel hasonlo arculat jelenjen meg)”. Közös forrás: `src/lib/qa-game.ts` (leírás és kép csak a saját bolti oldalról; videó: bolti trailer, ennek híján a fejlesztő YouTube / Vimeo linkje).
- Tesztelő az appban: a feladat tetején és a saját listában ugyanaz a videós kártya, mint a többi oldalon (`GameIntro`).
- Slack: „trailer” vagy „a fejlesztő videója”; csak HLS-es Steam-trailernél a bolti oldal linkje (korábban ilyenkor nem volt videó).
- Migráció 116: a már kiment, nyitott feladatok Slack-üzenetét egyszer átírja az új formára (új üzenet nem megy).

## 103. Pontozás javítása: Steam-értékelésszám és Meta- / SideQuest-adat – élesben, PR #132 (2026-12-23)
- Dani 2026-12-23: „nagyon keves jatek kap megfelelo pontszamot ezen modosits”. Mérés: a 14:40-es (UTC) futás 12 felderített játéka mind 7–9 / 60 pontot kapott (ajánlott 45-től).
- 1. ok: a Steam kivezette a régi értékelés-címet (`store.steampowered.com/appreviews`, 302 a főoldalra) → nem jött értékelésszám. Javítva: hivatalos utód, `IUserReviewsService/GetAppReviews` (`steamReviewsUrl` a `market/sources.ts`-ben), kulcs nélkül. Érinti a versenytársakat, a megjelenés utáni mérést, a véleményelemzést és a levélben érkező pitchek pontját is. Migráció 117: az üres gyorsítótár-sorok törlése.
- 2. ok: a pontozás nem olvasta a felderített játékok Meta- és SideQuest-adatát (`storeFacts`) → a platform 7-es plafont kapott, a bolti állapot és a trailer 0-t. Javítva; a SideQuest-dátum továbbra sem számít megerősített dátumnak.
- 3. ok: a Claude 6 évnél régebbi hasonló játékokat adott meg, ezeket az app kidobta, de nem szólt. Most az utasítás kimondja a határt, és a POST válasza megadja a kiesés okát (`peersUsed`, `peersNeeded`, `peersSkipped`).
- `RUBRIC_VERSION` 6: minden pontot újra kell számolni. **A szabály, a súlyok és a küszöbök (45 / 60 / 80) nem változtak.**
- Nyitott, Dani dönt: a felderített játék hiányzó adata most 0 pont, ezért javítás után is kb. 41 / 60 a legjobb (számított példa). Javaslat: az ismert részből arányosan, ha a pontok legalább fele ismert; a 45 marad.
- Teszt: `tests/steam-reviews-api.test.ts`, `tests/scout-vr.test.ts`; az élő Steam-címmel is kipróbálva (két játék). vitest 1204/1204, e2e 901/901 (a main PR #130-cal együtt).
- Védelem (2026-12-24): amíg egy levelezés pontja régi szabályverziójú, elutasítás és tesztelés utáni visszajelzés nem megy ki magától (`pont_regi`), és a 24 órás javaslat sem dönt; az újrapontozás után folytatódik. Emberi döntésnek nem számít. Teszt: `tests/autonomy.test.ts`, `tests/decision-usd.test.ts`. teszteredmény: lásd a PR-ban (a main PR #131-gyel együtt).
- Pontozási statisztika (2026-12-24): `GET /api/ingest/scores?stat=1` (`src/lib/ps-stats.ts`; csak admin kulcsával, csak olvas; név, azonosító és bizalmas mérce nélkül): részpontonként hány pont ismeretlen / 0. Ezzel ellenőrizhetők Dani új súlyai (2026-12-24) és a határ valódi adaton, mielőtt véglegesek.
- Talált ok (2026-12-24, Dani dönt): a Steam értékelésszám-mérce alapból a saját játékaink mediánja; a mérce negyede alatt 0 pont jár, ezért a tipikus VR-játék hasonlói 0-t kapnak. Admin átírhatja (Beállítások → Publisher Score). **Pontosítás (2026-12-25, éles statisztika a javítás előtti pontokon):** a 72 levélből jött játékból 70-nél a hasonló játékok értékelésszáma hiányzott, 0 pontot egy sem kapott – a mostani alacsony pontok fő oka tehát a hiányzó adat; a mérce hatása csak az újrapontozás után látszik. **Újrapontozás után (2026-12-25):** a Steam-mérce élesben hiányzik (57 ismert értékelésszámból csak 1 adott pontot), valószínűleg mert nincs saját eladási adat, amelyhez a kalibráció kötné; mind a 72 játék „adat kell”. Részletek: `CLAUDE.md`, „Új súlyok”.

## 104. A levélben lévő videó- és Meta-linkek felismerése – élesben, PR #133 (2026-12-25)
- Dani 2026-12-25 (Minta Stúdió): „a videok meta page stb be van agyazva a levelbe linkekkel es nem vetted ki a videot ez hiba”. Három ok:
  1. a névvel megadott Vimeo-linket (`vimeo.com/user123/nev`) az app nem ismerte videónak → `videoFromUrl`, `src/lib/vimeo.ts` (azonosító, cím, borítókép);
  2. a Meta Quest-játékot a levél témája szerint kerestük → most a linkben lévő azonosítóból (`questData`); értékelés nélküli játéknál is megvan a trailer;
  3. letiltott beágyazásnál hibás lejátszó jelent volna meg → borítókép + „megnyitás a Vimeón” link.
- Legfeljebb 6 link marad meg levelenként: a videó és a bolti oldal előnyt kap. A levél oldalán játék-adatlap nélkül is látszanak a videók („Videók a levélből”).
- A régi leveleket a worker 5 percenként pótolja (`refillVideoLinks`, `fillMissingQuest`, `checkVimeoLinks`). Migráció 118 (`vimeo_videos`). Teszt: `tests/letter-videos.test.ts`; vitest 1216/1216, e2e 903/903; élesítés ellenőrizve (web + worker success, `/api/health` 200, a pendingben az új „Linkek a levélben” szabály).

## 105. Átnézés 1. lépés: ellentmondások javítása + Kampányok megszüntetése külön oldalként – élesben, PR #136 (2026-12-25)
- Dani 2026-12-25: „Van e ellentmondas valami 2x van e beepitve es eleg logikus e a UI”; „Igen, kezdd a javításokat, a Kampányok megszűnhet külön oldalként”.
- Tesztelés után a „folytatjuk” levél nem megy ki magától, ha az app „Nem kell”-t javasol vagy az a döntés (`qa_nem_kell`).
- Szolgáltatói ajánlatra nem válaszolunk (a 2026-12-19-i döntés); az ellentmondó régi szabály inaktív, a tervezetek egyszer újra a Claude-hoz kerülnek (migráció 119).
- Jogosultság: a Csapattag „Nem hasonló” gombja működik; a Közreműködő nem lát olyan gombot (e-mail küldés, creatorlista-frissítés), amit az API elutasít. Teszt őrzi, hogy új API-végpont ne maradjon ki a listából.
- Egy szám mindenhol: a „rád vár” (Ma, Önállóság, napi összefoglaló, Claude-csatlakozó) a `humanDecisions`-ból jön; az elhallgatott worker határa 5 perc; az okok szövege egy helyen (`BLOCK_SHORT`).
- Elavult szövegek javítva (12 órás megkeresés, önálló küldés, javaslatból feladat, futási idők, szerepleírás, creator-emlékeztető 12 nap).
- Kampányok: nincs a menüben és a füleken; a régiek csak olvashatók a Heti marketingcsomag aljáról. A létrehozó / szerkesztő API megszűnt (a `marketing.ts` régi függvényeit a 3. lépés takarítja ki).
- Még hátra (Dani jóváhagyása kell hozzájuk): 2. lépés – egységes fülek és nevek, Ma oldal sorrendje, dupla gombok (képpel, a UI szállal egyeztetve); 3. lépés – egy játék, egy adatlap (egy kalkuláció, egy döntés, egy állapot; külön terv).
- Teszt: `tests/atnezes-1225.test.ts`, `tests/qa-part2.test.ts`, `tests/mcp.test.ts`; vitest 1226/1226, e2e 901/901; élesítés ellenőrizve (web + worker success, `/api/health` 200, a pendingben az új utasítás, a régi szabály nincs benne).

## 106. Publisher Score 7. szabályverzió: új súlyok, PC- és VR-mérce, arányos első szűrés – élesben, PR #137 (2026-12-25)
- Dani 2026-12-25 (az állapotlista-szálon át, szó szerint: „1. Ok ird be te”) erre: „Mehet a pontozási javaslat: PC-mérce 6000, VR-mérce 100, az új súlyaim, a 25-ből 19 az emberi teszt és 6 az első benyomás, arányos pont, ha legalább a fele ismert, határ 45. Az elutasítás szabálya ne változzon.”
- **Súlyok** (`SUB_DEFS`, `DIMS`): piac 25 (12 / 7 / 6), minőség 25 (QA 19, első benyomás 6), közönség 10, megtérülés 10 (6 / 2 / 2), platform 10, csapat 5 (3 / 1 / 1), készültség 10 (build 6, bolti állapot 3, ütemterv 1), marketing 5 (2 / 2 / 1). Elérhető: első szűrés 79, félút 98. A piac, a megtérülés, a csapat és a marketing belső felosztása az én bontásom.
- **Mérce:** új `peersPc` (6000) és `peersVr` (100) csak a hasonló játékok értékelésszámához; Beállítások → Projektek → Publisher Score alatt admin átírhatja. A saját közönség és a korábbi játékok mércéje változatlan (saját játékaink mediánja; élesben még hiányzik, ezért ott nincs pont).
- **Arányos első szűrés** (`prop` a `computeStaged`-ben): ha a 79 pont legalább fele ismert, az ismert rész arányosan számít; 45-től átment. Aki nem éri el: „adat kell”. „Nem ment át” továbbra is csak akkor, ha a legjobb eset sem éri el a 45-öt. A félúti és a végső kapu nem arányos.
- **Csak Windows-build = 0 pont** (`buildState`, `windowsBuildSentence`): Steam- / Quest-kulcs, -build vagy .apk esetén nem számít Windows-onlynak. Kipróbálva 103 valódi régi levelezésen (csak olvasás).
- **Újraszámolás:** a Claude bemenete nem változott (`CHAT_INPUT_VERSION` 6), ezért a levelek pontját az app számolja újra (migráció 120), Claude-keret nélkül. A felderített VR-játékokat a Claude a szokásos reggeli sorban pontozza újra.
- **Kihagyva a javaslatból:** a Claude utasításának szigorítása (hasonló méretű játékok). A 6000-es mérce a mostani kiválasztáshoz van mérve; a kettő együtt lefelé húzná a pontokat. Ha kell, utána, új méréssel.
- **Becslés a valódi 72 játékon:** a Windows-szabály nélkül 18 menne át; azzal kb. 15 (10–18 között, mert a statisztikából nem látszik, melyik játéknál van csak Windows-build). Legrosszabb esetben 4 játék esne ki biztosan; ezek elutasítása sem megy ki magától (`build_kiprobalatlan`).
- **VR elöl, nem VR magasabb határral** (Dani 2026-12-25, az állapotlista-szálon át: „1. Minden VR szamit 2. Ne utasitsuk el de ott magasabb pontszammal lehessen bekerulni”): a PC-s VR is VR; nem VR-játékot ezért nem utasítunk el. A magasabb határ száma még nincs eldöntve, **nincs beépítve**. Mérés a 72 levélből jött játékon (52 nem VR, 7 VR, 13 ismeretlen platform; Windows-szabály nélkül – mindenhol csak Windows-build): nem VR átjutna 45-nél 15–8, 48-nál 8–4, 50-nél 7–3, 52-nél 4–1, 55-nél 3–1, 60-nál 0. A Platform szempont (nem VR 6, VR 10) már ad kb. 7–8 pont hátrányt az arányos pontban.
- Teszt: `tests/publisher-score-7.test.ts`; mutáció 9/9. vitest 1236/1236, e2e 901/901 (a main PR #136-tal együtt).

## 107. Első szűrés: nem VR-játéknak 50 a határ, VR-nek marad 45 – élesben, PR #139 (2026-12-25)
Dani: „Minden VR szamit … Ne utasitsuk el de ott magasabb pontszammal lehessen bekerulni”, majd „Igen” az 50-es határra.
- Csak az első szűrésnél. VR = bármilyen VR (Quest, PC-s VR, PS VR2); nem VR és ismeretlen platform = 50. Ha kiderül, hogy VR, az app magától 45-re vált. Ha az admin felülbírálta a Platform pontját, az dönt (7 vagy több = VR).
- Elutasítás továbbra is csak akkor, ha a legjobb eset sem éri el a közös 45-öt. 45 és 50 között „adat kell”, nem elutasítás.
- Beállítások → Projektek → Publisher Score: „Első szűrés küszöbe – nem VR- és ismeretlen platformú játék” (csak admin). Sorrend: VR ≤ nem VR ≤ félúti ≤ végső.
- Migráció 121: az app magától újraszámol, a Claude nem kap új munkát, levél nem megy ki tőle.
- Javítva mellette (a PR #137 hibája): a Játékok, Levelek és csempelisták kártyáin a szűrés pontja a „várható pont” volt, nem az arányos, amely dönt (`stageOf` elhagyta a `prop` mezőt).
- Teszt: `tests/publisher-score-7.test.ts`; vitest 1248/1248, e2e 901/901 (a main PR #138-cal együtt), mutáció 7/7.

## 108. Talált VR-játékok szűrője: ugyanaz az első szűrés, mint a leveleknél – élesben, PR #141 (2026-12-26)
Dani (az állapotlista-szálon át): „Csak olyan jatek erkezzen be aki atmegy a szuron”, majd „1ok 2. Maradjon a mostani3. Ok” (közös első szűrés; napi 12 marad).
- `src/lib/scout-filter.ts`: `SCOUT_PASSED_SQL` (átment = a legutóbbi, levelezés nélküli pont a 7. szabályverziótól „átment”) és `scoutScreen` (a kártya szövege). A régi szabályú pont nem számít átmentnek.
- VR-listáról jött játékra mindig a VR-határ (45) érvényes, akkor is, ha a bolti adatból a platform nem derül ki.
- Aki nem ment át, „Még elemzés alatt” marad: nem tűnik el, döntést az app nem állít.
- `rescoreScoutDue` (worker): a 6-os verziójú pontot és a beállítás-változást az app Claude nélkül számolja újra, csak változatlan bolti adatnál, és csak ha egyetlen korábban ismert részpont sem veszne el; különben a Claude pontozza újra.
- A Claude a válaszban látja az eredményt (`screen`, `screenText`); a régi 45 / 60 ajánlás helyett. A sorrendező (`scout-rank.ts`) nem változott.
- A megjelenítés a UI-szálon készül (alapnézet: átmentek; külön „Még elemzés alatt”); addig a képernyőn semmi nem változik. Migráció nincs.
- Teszt: `tests/scout-vr.test.ts` (5 új); vitest 1253/1253, e2e 901/901; mutáció 7/8 (a 8. nem hiány: ugyanazt a verzió-feltételt a `rescoreGame` is ellenőrzi).

## 109. Új játékok és Kiemelt lehetőségek húzással – élesben, PR #140 (2026-12-26)
- **Új talált játékok:** videó, megjelenési állapot, húzás jobbra / balra, Visszavonás. Jobbra húzva (csak admin) a Claude megírja a megkeresést; a kiküldés szabálya változatlan.
- **Kiemelt lehetőségek:** PC / VR címke (`platformOf`, `src/lib/featured.ts`); adminnak egyszerre egy kártya, lapozóval; húzás a `src/lib/lead-choice.ts` szerint (migráció 122).
  Jobbra: Asztalon-projekt, „Kell” nélkül; visszavonva a létrehozott projekt a kukába kerül. Balra: elutasító levél 10 perc várakozással; a „Nem kell” csak a levél kimenetelekor rögzül.
- **Nem megy ki:** nincs kész elutasító levél (előbb a Claude megírja, értesítés); pénzügyi vagy jogi szó a levélben; közben új levél jött vagy átírták a tervezetet; vészleállítás; „Kell” döntés után nem indítható. Már megválaszolt levelezésnél csak a döntés rögzül.
- **Önálló küldés:** továbbvitt játéknak elutasítás / lezárás nem megy magától; elutasított játék levelét csak a húzás útvonala küldi, és a „Rád vár” nem kérdezi újra.
- Javítva: a Játékok keresője hibaoldalra futott.
- vitest 1264/1264, e2e 918/918. Teszt: `tests/lead-choice.test.ts`, `tests/release-state.test.ts`, `tests/games-search.test.ts`, e2e húzás-blokkok. Valódi iPhone-on még nincs kipróbálva.

## 110. Projektkereső: alapból csak a szűrőn átment játékok – élesben, PR #141 (2026-12-26)
- Dani (az állapotlista-szálon át): „Csak olyan jatek erkezzen be aki atmegy a szuron”, „1ok”. A szabály a 108. pontban.
- Projektkereső: „Átment a szűrőn” (alap) és „Még elemzés alatt” a korábbi „Nyitott” helyett; a kettő együtt a régi Nyitott, semmi nem tűnik el. Név szerinti keresés mindenben keres.
- A kártyán az „x/60 – nem ajánlott” helyett a szűrő eredménye szövegesen (`scoutScreen`).
- Ma „új talált játék (7 nap)”: az utolsó 7 napban **átment** játékok (`SCOUT_PASSED_AT_SQL`: az első átmenetel napja, nem a találaté, mert a pontozási sor hetekig tarthat); a lista alján link a „Még elemzés alatt” részre.
- Migráció nincs. Teszt: `tests/week-tiles.test.ts`, e2e.
- vitest 1275/1275 (egy teszt előkészítése terhelés alatt időtúllépett, külön futtatva kétszer zöld), e2e 924/924. Képernyőképek: `kepernyokepek-ui-16/`.

## 111. Dani visszajelzései képernyőképekkel – élesben, PR #141 (2026-12-26)
- **Projektek → Új témák:** kártya videóval (vagy „Nincs videó a projekthez”), húzás jobbra = Asztalra, balra = Nem kell, Visszavonás (`undoTopic`, `/api/topics/undo`, a projektnél csak a saját, egy órán belüli). Levél egyikből sem megy.
- **Kiemelt lehetőségek:** a Ma sávja lapozható; a húzásos döntés a kártyára koppintva nyíló nézetben van (csak admin).
- **Ma:** teendő-csempék → rád vár (legfeljebb 5, a magas prioritású elöl) → kiemelt → mai hírek (vezetői összefoglaló, nem nulla csempék) → „Minden más” becsukva (a Claude levelei, esti és heti jelentés, saját eladások, további infók). Az értesítések linkje nyitva hozza.
- **Levelek:** a kártyákon kis videó.
- **PC-s játéknál nincs Quest-build kérés:** a felismerés 104 valódi levelezésen mérve (15 levelezésben szerepelt Quest a válaszunkban, ebből 2 PC-s játéknál feleslegesen). Az app a hibás választ visszadobja a Claude-nak, a régi hibás tervezet nem mehet ki magától, a 123-as migráció csak a Questet említő, el nem küldött tervezeteket íratja újra.
- e2e 935/935; képernyőképek: `kepernyokepek-ui-17/`.
- 2026-12-26 (Dani: „mehet a névcsere és vedd le a feliratot”): a tesztben és a megjegyzésekben a partner neve és játéka kitalált névre cserélve; a Projektkereső kártyáján a Projekt-pont mellett nincs „ajánlott / nem ajánlott” felirat, csak a pont.

## 112. Egységes menü, átfedések nélkül (átnézés 2. lépés) – élesben, PR #142 (2026-12-26)
- Dani: „nekem meg kicsit ossze vissza nehol a rendszer” → a képekre: „Megepitheted”. Migráció nincs; jogosultság, küldés, AI nem változott.
- **Fülek** (`src/components/HubTabs.ts`): Ma = Teendők · Feladatok · Csapat; Projektek = Projektek · Játékok · Kereső · Tesztelés; Marketing = Creatorok · Heti csomag · Tartalmak · Social. Alattuk alnézetek. Egy csoport minden oldalán ugyanaz a sor, a cím = a fül neve, ahol fülsor van, ott nincs vissza nyíl. Csak az látszik, amihez a szerepnek joga van.
- **Lenyíló menü** (`nav.ts`): ugyanazok az oldalak ugyanazzal a névvel; az alnézetek a segédszövegben. Az alsó menü nem változott.
- **Ma oldal**: csempék → egy „Frissítés most” gomb (a „Van új?” megszűnt; a `/api/briefing` most a Claude-ot is indítja) → utána a PR #141 sorrendje (rád vár → kiemelt → mai hírek → „Minden más” becsukva).
- **Levél oldal**: egy törlés (További műveletek) és egy lezárás („Nincs válasz” az alsó sávban).
- **Beállítások**: a hosszú szakaszok összecsukva (`Sec.tsx`); a rájuk mutató link kinyitja őket; hibánál a „Háttérfolyamatok állapota” magától nyitva.
- Tartalmak: a link-mező ugyanolyan, mint a többi. „Videó kreátor” / „Projektkereső” / „Social Inbox” a felületen: Tartalmak / Kereső / Social.
- Teszt: `tests/menu.test.ts`, e2e „menü 2. lépés” (19 oldal); a PR #139–141-gyel együtt vitest 1304/1304, e2e 943/943, a rezgésréteggel is 943/943.

## 113. Hibajavítás: belső továbbítás után is elküldhető a válasz – élesben, PR #142 (2026-12-26)
- Dani (képernyőkép, Minta Stúdió): „Nem tudok itt tovabb menni es nem erkezett erre uj email csak en tovabbitottam”. A küldés gomb szürke volt, „új levél érkezett” felirattal.
- **Ok:** a PR #90 szabálya (a csak csapatnak szóló továbbítás nem válasz) a küldés frissesség-ellenőrzéséből hiányzott: a továbbítás lett az „utolsó levél”, ezért a tervezet elavultnak látszott.
- **Javítás:** egy közös szabály (`src/lib/internal-out.ts`), ezt használja a küldés, az újrapróbálás, a levelezés állapota, a Claude válaszának betöltése és a kimenő levelek besorolása. Valódi új partnerlevél, partnernek (másolatban, titkos másolatban is) írt levél és csapattag saját címéről írt levele továbbra is megállít.
- A kézi küldés, a „Minden OK”, a hangasszisztens és a húzásos elutasítás ugyanezt az ellenőrzést használja, így ott is javult. Továbbított levelezés válasza magától továbbra sem megy ki (új ok: `belso_tovabbitas`).
- Migráció és adatpótlás nem kell: a már elakadt tervezet az élesítés után küldhető. Teszt: `tests/internal-forward-send.test.ts`. A menücsomaggal együtt vitest 1309/1309, e2e 943/943.

## 114. Első szűrés: gameplay-videó vagy megkapott build kell – élesben, PR #144 (2026-12-26)
- Dani (két PC-s játék képe): „Ezek atmentek a szuron de nincs kiprobalhato build es gameplay video sem ezek nelkul hogy tud atmenni?” → „Eleg az egyik”.
- **Ok:** a pont nagy részét a hasonló, sikeres játékok adták (21,1 a 28,6-ból, ill. 18,7 a 34,6-ból), a hiányzó adat az arányos számításból kimaradt, az ígért build is pontot ért; feltétel nem volt.
- **Szabály:** az első szűrésen csak az mehet át, akitől van videó (bolti trailer, YouTube / Vimeo link, csatolt videófájl) VAGY ténylegesen megkapott Steam- / Quest-build, kulcs (`src/lib/ps-proof.ts`). Ígéret és csak Windows-build nem elég. Nélküle „adat kell” – nem elutasítás. Emberi teszt után nem számít.
- Kiemelt lehetőség videó / build nélkül nem lehet; az „Összes játék” listában marad, a kártya megírja, mi hiányzik. A talált VR-játékoknál ugyanez (ott a videó számít).
- A Claude a `needsProof` mezőből tudja, hogy videót vagy buildet kérjen – csak ha amúgy is ír. Migráció 126: az app a mentett adatokból újraszámol; utólag előkerült trailer / kulcs után is.
- Korlát: hogy egy videó valóban játékmenetet mutat-e, az app nem tudja eldönteni; csak Drive- / Dropbox-linken küldött videót nem ismer fel.
- Javítva: a „nincs kép” felirat rácsúszott a PC / VR jelvényre. Teszt: `tests/proof-screen.test.ts`, e2e.

## 115. A válasz a levélről szóljon, ne sablon legyen – élesben, PR #145 (2026-12-26)
Dani: „Irja h onallo developer es csak concept van neki de mi a valaszban azt irjuk h kene eladas gamplay video csapat meret stb... jo lenne a levelet ertelmezni es ugy megirni a valaszt”.
- **Gyökérok:** külső AI módban is az app szabályalapú sablonja (`src/lib/ai/demo-ai.ts`) készített első választ: kulcsszavakból összerakott hiánylista. A Claude csak hétköznap 2 óránként vagy a „Frissítés most”
  gombra fut, így hétvégén a sablon maradt elöl, „OK és küldés” gombbal.
- **Javítás:** külső módban sablonból nem lesz tervezet (`processThread`) – a levelezés „AI-feldolgozásra vár”, a felirat megmondja, mikor készül el. API / demó módban az ötlet-szakaszra szintén nem készül anyagbekérő sablon.
- **„Nincs még játszható build” felismerése** (`saysNoBuild`, `noBuildThreads`): a tagadott mondat eddig küldött buildnek számított (`buildUntested`). Ha a partner később buildet küld, a jelzés megszűnik.
- **A Claude-nak:** új szabály (a projekt szakasza + a feltett kérdések; ismeretlen üzleti kérdésnél ember dönt), új mező `noBuildYet`; ha ilyenkor videót, eladást, wishlistet, csapatméretet kér, az app visszadobja.
- **Migráció 125:** a bent lévő, el nem küldött, kézzel nem átírt sablon-tervezetek a Claude-hoz kerülnek; amit a Claude vagy ember írt, marad. Az emlékeztetők sablonja nem változott.
- Teszt (a main PR #144 és #146-tal együtt): vitest 1357/1357, e2e 946/946. Élesítés ellenőrizve: web + worker success, `/api/health` 200, `/ma`, `/levelek`, `/jatekok` 307 (8 bájt), az új szabály a pendingben; várakozó régi sablon nem maradt.
- A PR #144 videó / build szűrőjével (114.) összehangolva: ötlet-szakaszban a `needsProof` nem megy a Claude-nak, így nem kér videót; a játék pontja és az „adat kell” állapot marad.

## 116. Kapott promókód felismerése – élesben, PR #146 (2026-12-26)
- Dani (Minta Stúdió, képernyőkép): „kaptunk promo kodot de megis qest buildet kerunk pedig anelkul is jatszhatnank csak a koddal ez igy egy kicsit osszekeverheto”.
- **Ok:** az app csak a több kötőjeles Steam- / Quest-kulcsokat ismerte fel; a „Meta Store promo code …” formát nem. A Claude ezért úgy tudta, nincs mit kipróbálni, a kód pedig a kulcstárba sem került be, és kitakarva sem volt.
- **Javítás:** névvel megadott kód bármilyen alakban (`labelledCodes` a `keys.ts`-ben; webshop-kedvezmény, belépési kód nem); a pendingben `receivedKeys` (platform + szövegkörnyezet, a kód nélkül) + utasítás; az app visszadobja azt a választ, amely buildet kér, de a kapott kódot nem említi (`ignoresReceivedKey`); a kód a kulcstárba kerül és tesztjavaslat lesz belőle.
- **Régi adat (migráció 124):** az ilyen régi levelek újra átnézve; a hibás, el nem küldött és kézzel át nem írt választerv egyszer újra a Claude-hoz kerül.
- **Csak HTML-ben jött levelek** (`src/lib/mail/html-text.ts`): sortörések, linkek, „&” jel olvashatóan (a képernyőképen „Founder &amp; Lead” látszott, egybefolyó szöveggel). A régi leveleknél a jelek javulnak, a sortörés nem pótolható.
- Az emlékeztetőt nem érinti (ha a kódos levélre már feleltünk). Teszt: `tests/promo-code.test.ts` (kitalált névvel és kóddal).
- A nyilvános repó miatt a partner és a játékai neve itt is kitalált (Dani 2026-12-26: „mehet a névcsere”).

## 117. Kevesebb koppintás a napi úton (UX szál) – összevonva, PR #147 (2026-12-27; a PR #148 élesítésével ment ki, 08:29 UTC-re web + worker success)
- Dani: „Nézd végig iPhone-nézetben a napi utamat … hol kell feleslegesen koppintani, és mi nem egyértelmű” → lista → „Igen, építsd meg, az Érdekel mindenhol kérjen levelet” (a lista 1–5. pontja; a 6–8. nincs jóváhagyva).
- **Ma, külön jóváhagyást kérő levél (pénzügyi / jogi, kézzel átírt):** az „Elküldöm” helyett „Megnézem”, rögtön a levélhez – a listából ez eddig sem volt küldhető. A küldés szabálya és a megerősítés nem változott.
- **„Érdekel” mindenhol levelet kér:** a kártya gombja ugyanazt teszi, mint a jobbra húzás, és kiírja, hol lesz a levél (`useSwipeDecide` a `SwipeDecide.tsx`-ben). Megkeresést továbbra is csak admin kérhet; Csapattagnál csak jelölés. A levél kiküldésének szabálya (Elküldöm, illetve a 12 órás automatika) nem változott.
- **„Rád vár”:** csak az a projekt-döntés számít, amelyben nálunk kell dönteni (`side = 'nalunk'`); a partnernél / másnál lévő a projekt oldalán látszik.
- **„Átírom”** a levél szövegéhez visz (`#valasz`).
- **Sikeres küldés után** az ablak magától bezárul, „Elküldve” felirat (`src/components/Flash.tsx`), a levél oldaláról vissza a listára. Hibánál és bizonytalan eredménynél az ablak nyitva marad.
- Migráció nincs. vitest 1358/1358, e2e 950/950. Valódi iPhone-on még nincs kipróbálva.

## 117. Mennyi levél megy ki magától? – élesben, PR #148 (2026-12-27)
- Dani (az állapotlista-szálon át): „Ellenorizd le a levelezest hogy mennyire automatikus (csinalj egy tablazatot. 1 levelbol mennyi automatikus 2. Levelbol 3. Bol stb...)” → „Igen, add át a hibajavító szálnak”.
- Levelek → Önállóság: táblázat hányadik levelünk / válasz–emlékeztető / téma szerint, 7 nap / 30 nap / összes; összes · magától · ti küldtétek · átírva (`src/lib/auto-share.ts`, `AutoShareCard.tsx`).
- A sorszámot a Gmailből küldött levél is foglalja, de a százalékba csak az appból küldött számít. Külön sorban: megkeresés (még nem írt a partner), nem az appból küldött, belső továbbítás, próbaüzem.
- „Miért nektek kellett elküldeni?”: migráció 127 (`send_approvals.block_reasons`), a jóváhagyás pillanatában mentve (`blockReasonsAtApproval`); a régi leveleknél „nincs adat” (nem találjuk ki utólag).
- Csak olvasó végpont darabszámokkal, név és szöveg nélkül: `GET /api/ingest/auto-share`. A küldés szabálya nem változott.
- Ellenőrzés: vitest 1366/1366, e2e 952/952 (`tests/auto-share.test.ts`). Kép: `kepernyokepek-hibajavitas-1227/` (kitalált adat).

## 118. Végigvezetés, gyorsító út, egységes nevek (UX szál) – élesben, PR #149 (2026-12-27)
- Dani: „Azt is nezd at hogy van e meg gyorsito ut vagy az elnevezesek eleg vilagosak e es ha van valminteendo es tobb lepes akkor megfeleloen vegigvezet e a rendszer” → 6 pontos lista → „Mehet mind a 6”.
- **„Következő lépés” a játékos levélnél** (`src/lib/next-step.ts`, `NextStepBox.tsx`): Teszt → Átnézés → Döntés → Asztal; mindig csak a soron következő gomb. Csak eligazít: teszt nélkül „Kell” továbbra sem adható, dönteni és az Asztalra tenni csak admin tud
  (a meglévő `lead-choice` „tovabb” útvonalon), levelet nem küld. A kapu hiányzó pontjai (teszt, pénzügyi számítás) linkek.
- **Ma: „Még rád vár”** (`src/lib/waiting.ts`): megírt fejlesztő- (csak admin) és creator-levél, átnézendő teszt, tesztre javasolt játék; a szám a megnyíló lista száma. A „Rád vár” számába nem tartozik bele.
- **Fejlesztő-megkeresések:** a levelek felül, a kapcsoló és a leírás alattuk; a leírás az „Érdekel”-ről szól. **Creator-levél:** egy fő gomb („Elküldöm”), a külön jóváhagyás, másolás, elvetés a ⋯ alatt; új „Rád vár” szűrő.
- **Nevek:** Creatorok (nem Influencerek), Első szűrés – beküldött teszt után Félúti ellenőrzés – (nem Előszűrés; `screenName`), Teszt (nem QA), Kiosztom / Nem kell a feladat-javaslatoknál, „Pontozásra vár”, „levelezés” (nem szál). A Claude-nak szóló utasítások és a Slack-üzenetek szövege nem változott.
- Talált, NEM javított hiba (a hibajavító szálé): ha egy kritikus hibás tesztet „Átnézve” jelöléssel zárnak le, a későbbi jó újrateszt után is zárva marad a tesztkapu (`qaFor` a régit is számolja).
- Migráció nincs. A main PR #148-cal együtt vitest 1370/1370, e2e 963/963 (`tests/ux-next-step.test.ts`). Valódi iPhone-on még nincs kipróbálva.

## 121. Kész teszt után: négy gomb + levél a fejlesztőnek (Dani 2026-12-28) – élesben, PR #153

**Miért kellett:** a tesztelés utáni visszajelzés csak akkor készült el, ha a pontozás „átment” / „nem ment át” volt; „adat kell” mellett soha, kritikus hibánál csak kézi átnézés után, és a hibákat csak általánosan említhette.

| Gomb | Teszt állapota | Levél | Egyéb |
|---|---|---|---|
| Javítást kérünk | újrateszt kell | hibák + javított build kérése | új build → „Tesztelésre javasolt” → újrateszt |
| Nem folytatjuk (admin) | átnézve | hibák + most nem folytatjuk | „Nem kell” döntés |
| Folytatjuk (kritikus hibánál nem) | átnézve | köszönet + következő lépés | |
| Újrateszt, levél nélkül | újrateszt kell | – | a kiosztó űrlap nyílik |

- A kérés a tesztelő szövegéből áll össze (`letterRequest`), kulcs kitakarva, név és pont nélkül; a Claude a `coachRequests` úton írja, a gomb rögtön indítja. A tervezet kézinek számít → magától nem megy ki.
- Egy fejlesztő nem kap két levelet: a rendes feldolgozás és a `prepareQaFeedback` kihagyja, amíg új levél / új teszt nem jön.
- Korábban „Átnézve” jelölt tesztnél is kérhető a levél, ha azóta nem írtunk.
- Kritikus vagy újratesztre küldött teszt után az új feladat magától újrateszt (`insertAssignment`), így a jó teszt nyitja a tesztkaput (UX szál jelzése).

Migráció 130. Teszt: `tests/qa-decision.test.ts`, `tests/tester-feedback.test.ts`, e2e. Képek: `kepernyokepek-hibajavitas-1228/`.

## 120. A tesztelő visszajelzése – élesben, PR #151 (2026-12-27)

| Jelzés | Ok | Javítás |
|---|---|---|
| Az értesítések lapja rácsúszik az oldalra, teszt közben eltűnik | a lap a fejlécen belül volt: a fejléc saját rétege az oldal elemei alá szorította, Safariban az elmosás be is zárhatta (ez utóbbi innen nem mérhető) | `Bell.tsx`: a lap `document.body`-ba kerül |
| „Az első 2 leadásra nem sikerült”, nincs visszaigazolás | a hibaüzenet az oldal tetején jelent meg, a gomb az alján van (valószínű ok; a két hibás kérés naplóját nem láttuk) | a hiányzó mezők a gomb felett, koppintásra odaugrik; siker után „✓ Beküldve, megkaptuk” a képernyőn |
| 0 pont | 1–10 volt | 0–10, 0 = játszhatatlan (app, Slack, adatbázis); a hiányzó pont nem lesz 0 |
| Történet pontozása | nem volt | kapcsoló a kiosztásnál / a feladatnál; külön pont, a tesztpontba nem számít; Slackben 18. kérdés |
| Az állapot a feladat előtt legyen | a cím után állt | állapot szerinti csoportok, a jelvény a név előtt |
| „Túl rövid a kód” | a Meta promóciós kódja rövid (előtag + véletlen végződés), vásárláskor kell beírni | magyarázat a kulcsnál (app, Slack), és ha a levélből egyértelmű: melyik játékhoz szól (`qa-code-hint.ts`) |
| Dani nem látja a kész tesztet | csak értesítésben és egy számként látszott | „Kész teszt – nézd át” a Ma és a Tesztelés oldal elején, névvel, ponttal |
| Kritikus, „Átnézve” teszt az újrateszt után is zárta a kaput (UX szál találta) | a régi értékelés is számított | a beküldött újrateszt leváltja (`qa-round.ts`) |

Migráció 129. Teszt: `tests/tester-feedback.test.ts`, e2e. Képek: `kepernyokepek-hibajavitas-1227b/`. Levelet nem küld.

## 119. „Nem működik a kulcs”, pontosabb témák, keresős kiosztás – élesben, PR #150 (2026-12-27)
- Előzmény: a tesztelő képernyőképe („This isn't a valid code”), és Dani: „Nezd meg miert voltak tema nelkuli levelek” → „Igen, építsd meg a gombot és a két levéljavítást”.
- **„Nem működik a kulcs”** (`src/lib/qa-key-broken.ts`, migráció 128): a kijelölt tesztelő jelzi az appban vagy a Slack privát kulcs-üzenetében. A kulcs „hibas”: többet senki nem kapja, a levelekből sem kerül vissza, és nem számít kapott hozzáférésnek.
  Van másik szabad kulcs → az első csere azonnali (az automatikus kulcskiadás minden feltételével), a többi a szokásos 12 órával / jóváhagyással. Nincs → az új kulcsot kérő levél tervezete a fejlesztő levelezésébe kerül („kulcs_hibas”: csak ember küldheti);
  ha ott már van tervezet, vagy nincs levelezés, a szöveg a feladatnál másolható. Amíg nincs új kulcs, a tesztelőt nem sürgetjük; az új kulcsnál a határidő innen legalább 3 munkanap.
- **Pontosabb téma:** a pending `rules` és a „koszono” leírása: „hol tart az értékelés?” és „küldöm a kulcsot / buildet” → „koszono”. Pénz, szerződés, szabály nélküli kérdés, saját levelünk javítása → ember dönt. A küldés szerveroldali védelmei nem változtak.
- **A Claude indoklása megmarad** (`send_approvals.human_reason`): Önállóság → „A Claude indoklása levelenként”. A végpontban nincs benne.
- **Kiosztás (Dani: „azért kellett kattintgatnom, mire megtaláltam”):** keresős játékválasztó (`GamePicker.tsx`, `src/lib/qa-pick.ts`), elöl a most tesztelhető, utána a legutóbb levelezett játékok; egyetlen tesztelőnél ő van kiválasztva; a többi mező a „Részletek” alatt; a játék kártyáján „Kiadom tesztelésre”.
- Teszt: `tests/key-broken.test.ts`; vitest 1384/1384, e2e 969/969. Képek: `kepernyokepek-hibajavitas-1227/`. Valódi Slackben a gomb még nincs kipróbálva.

## 128. A játék valódi neve a levél tárgya helyett – élesben, PR #158 (2026-12-28)

Élesítés után mind a 111 levélből jött adatlap neve átnézve (`/api/ingest/game-names`): 99 név ellenőrizve a levélben / boltban, 12 maradt a régi néven (10-nél nincs egyértelmű játéknév, 2-t kézzel kell átírni: „Név javítása”).
- Dani: „Epitsd meg a jateknev javitasokat”. Előzmény: a tesztelő egy másik levelezés tárgyát látta a játék neveként (külön adatlapok, azonos rossz névvel; a teszt és a kulcs a jó fejlesztőhöz tartozott).
- **Ok:** kulcsszó-egyezésnél a levelezés témája egy másik projekt neve lett, és ebből lett a játék neve; egyébként pedig a levél tárgya. Javítva: a téma csak biztos (partner-domain) egyezésnél a projekté.
- **Claude + ellenőrzés** (`src/lib/game-names.ts`, `/api/ingest/game-names`, pendingben `gameNames`, migráció 131): a Claude kiírja a nevet, az app csak akkor fogadja el, ha szó szerint szerepel a tárgyban, a levélben, a deckben vagy a boltban. Játékonként egyszer; a meglévők is sorra kerülnek.
- Az átnevezés átmegy az adatlapra, a levelezés témájára, a pontszámra és a tesztelő kint lévő Slack-üzenetére; a régi név a történetben marad. Új levél után a levelezés ennél a játéknál marad.
- Kézi javítás: játék oldala → „Név javítása” (Admin / Csapattag); ezt a Claude nem írja felül. Teszt: `tests/game-names.test.ts`, e2e.
- **SideQuest / Meta vélemények (ellenőrizve 2026-12-28):** a Meta bolti oldalának HTML-jében nincs értékelés-szöveg (csak darabszám), a robots.txt szerint automatikus gyűjtéshez írásos engedély kell; a SideQuest nyilvános leírásában nincs értékelés-lekérés. Szöveges vélemény egyelőre csak a Steamről.

## 127. A teszt utáni levél nem ment ki („azóta új levél került a levelezésbe”) – élesben, PR #156 (2026-12-28)
- Dani (képernyőkép): „nem kuldi ki a levelet mert azt irja azota mar kaptunk tole levelet pedig nem es ha kaptunk is volna azzal egyutt kene neznie”.
- **Ok:** a tervezet a fejlesztő utolsó levelére épül, a levelezés vége viszont a mi régebbi („még nézzük”) levelünk volt; az app ezt új levélnek vette. Minden olyan levelet érintett, amit egy már megválaszolt levelezésben írunk (teszt utáni döntés, új kulcs kérése, kézi válasz).
- **Javítás** (`freshDraft` a `send.ts`-ben): ha a tervezet a saját levelünk után készült, friss. Ha közben valaki a Gmailből válaszolt, továbbra sem megy ki kétszer. A szinkron sem dobja el az ilyen tervezetet.
- **Ha tényleg új levél jön:** a teszt utáni levelet a Claude magától újraírja az új levéllel együtt (`renewLetter`); más elavult válasznál a küldés ablakában „Írasd át az új levéllel együtt” gomb van a zsákutca helyett. Levelet egyik sem küld.
- Migráció nincs; a már bent lévő tervezet az élesítés után küldhető. Teszt: `tests/qa-decision.test.ts`, e2e (tényleges küldésig).

## 126. Tesztek kiosztása a chatből, fontossági sorrendben – élesben, PR #156 (2026-12-28)
- Dani: „szeretnem ha a bejovo Vr jatekok teszteleset fontossagi sorrendben kiosztanad Tamasnak” → „Igen”.
- `GET/POST /api/ingest/qa-assign` (`src/lib/chat-qa-assign.ts`): tesztelők + a levélből jött VR-játékok; kiosztás ugyanazon az úton, mint az appban (feladat, értesítés, Slack, szabad kulcs kiadása a tesztelőnek). A sorrendet a növekvő határidő adja.
- Csak admin kulccsal, Dani chatben adott utasítására, indokkal naplózva; ütemezett futásban soha (a pendingben nincs benne). Kulcs / build-link nélkül nem oszt ki; a link csak a játék leveleiből jöhet; nyers kulcsot nem ad vissza; levelet nem küld.
- Migráció nincs. Teszt: `tests/chat-qa-assign.test.ts`.

## 124. A „háttérfolyamat gond” éles oka: nem szám a mentésben – élesben, PR #154 (2026-12-28; utána az éles hibajelzés 0)
- Élesben (`/api/ingest/worker`): „Emlékeztetők, feldolgozás, napi összefoglaló”, 238 egymás utáni hibás kör, „invalid input syntax for type integer: "NaN"”.
- **Ok (helyben ugyanazzal a hibaüzenettel előidézve):** Steam-oldal 0 értékeléssel → nincs pozitív arány → a szabályalapú üzleti értékelés pontja NaN → a mentés elszállt, a többi levelezés értékelése sem készült el. A feladat többi része (emlékeztetők, napi összefoglaló) futott.
- **Javítás:** a hiányzó arány „nincs adat”; csak valódi szám kerül a számításba és a mentésbe; egy hibás levelezés nem állítja meg a többit; a kör részei külön futnak (`scripts/worker.ts`).
- Migráció nincs; az elmaradt értékelések az élesítés után maguktól elkészülnek. Teszt: `tests/evaluation.test.ts`.

## 123. Megszakadó / befagyó adatbázis-kapcsolat a háttérfolyamatoknál – élesben, PR #153 (2026-12-28)
- Dani: „van egy hatterfolyamat gond azt deritsd fel es javitsd ki”. Az éles hibaszöveget a felhős munkamenet nem látta (csak belépett admin látja), ezért az éles okot csak az élesítés után, az új végpont mutatta meg: lásd 124.
- **Helyben igazolt hibák:** (1) megszakadt kapcsolatnál az egész folyamat leállt (web és worker); (2) befagyott kapcsolatnál a lekérdezés örökre várt, a feladat újraindításig nem indult el többé („elakadt”).
- **Javítás** (`src/lib/db.ts` `makePool`): hibafigyelő, 5 perces lekérdezés- és 60 mp-es kapcsolódási korlát; a rossz kapcsolat eldobva (a levélszinkron zárjával együtt); időkorlát a Gmail-tokenfrissítésen és a push-értesítésen.
- **`GET /api/ingest/worker`** (csak olvasás, betöltési kulccsal): a háttérfeladatok állapota és utolsó hibája, titok nélkül – élesítés után ebből látszik az éles ok.
- Migráció nincs. Teszt: `tests/db-connection.test.ts`, `tests/job-alerts.test.ts`.

## 121. „Rád vár” személyre szólóan, téma szerint – élesben, PR #152 (2026-12-28)
- Dani: „Mehet a Rád vár személyre szólóan”; arra, hogy mi döntse el, kinél jelenjen meg: „Téma szerint magától”.
- **Témák** (minden levél pontosan egybe esik, az első illeszkedő számít): Szerződés és pénz · Tesztelés · Creatorok és sajtó · Futó projektek (a projekt-döntések is) · Játékbeküldések · Minden egyéb.
- **Kiosztás:** Beállítások → Levelezés → „Ki mit kap a »Rád vár« listában?” (csak admin; aktív Admin / Csapattag). Aminek nincs gazdája, vagy a gazdáját eltávolították, az az adminnál van. Ma (2026-12-28) csak Dani az egyetlen ilyen felhasználó, ezért nála semmi nem változik, amíg nem hív meg valakit.
- **Személyes lett:** a Ma csempéje, listája, kártyái, a „Minden OK”, a vezetői összefoglaló, a „Még rád vár” (creator-megkeresés, tesztre javasolt játék), a napi összefoglaló, az esti jelentés, a hangasszisztens és a Claude-csatlakozó. A többi: „Másnál vár: N” sor → lista névvel, onnan is megnyitható.
- Nem változott: ki mihez fér hozzá, mi megy ki magától, a kész tesztek listája (mindkét szerep látja), a Levelek oldal. Migráció nincs. Teszt: `tests/waiting-owners.test.ts`, e2e két felhasználóval.

## 125. Tesztelés: „Nincs szabad tesztelő” helyett érthető szöveg (Dani 2026-12-28: „Igen”) – élesben
- Dani: „Ez mit jelent h nincs szabad tesztelo?” → „Mehet a Nincs szabad tesztelő felirat javítása is”.
- A kártyán: „Még senki nem kapta meg” · **Miért?** név szerint (hány nyitott teszten dolgozik, nem ér rá, nincs meg hozzá az eszköze) · **Mit tehetsz?** Kiosztás kézzel, vagy várni (ez csak bekapcsolt automatikus kiosztásnál látszik). Az értesítés címe: „Teszt vár kiosztásra”.
- Két hiba is javítva: a jelzés akkor is fent maradt, amikor már volt szabad tesztelő; az ok felülírta a kártya eredeti megjegyzését (pl. „Tedd a kulcsot a kulcstárba”). Az ok most mindig frissen számolódik (`pickTester`, `openSuggestions`).
- Az, hogy ki kapja a tesztet, nem változott. Migráció nincs. Teszt: `tests/qa-part2.test.ts`, e2e.

## 131. Tesztek a GitHubon, élesítés- és oldalfigyelés, visszaállítási próba – élesben, PR #159 (2026-12-28)

Dani 2026-12-28: „Igen” (a 3., 5., 8. tétel terve). Migráció nincs. Leírás: `docs/TESZTEK-FIGYELES-MENTES.md`.

- `.github/workflows/tests.yml`: típusellenőrzés, build, vitest 3 részben, e2e – minden feltöltésnél, titok nélkül. Az élesítést nem köti hozzá (`autoDeployTrigger: commit` marad).
- `.github/workflows/deploy-watch.yml`: a main új változata után megvárja, hogy a web ÉS a worker azt futtassa (`/api/health` → `version`, `worker.version`); 20 perc után hibajegy + e-mail.
- `.github/workflows/uptime.yml`: 2 óránként kívülről; `src/lib/web-watch.ts`: a worker 5 percenként nézi az oldalt, két hiba után értesíti az adminokat.
- `npm run backup:check` (`src/lib/backup-check.ts`): a mentésből készült külön adatbázis összevetése az élessel; mindkettőn csak olvas, az éles címét nem fogadja el.
- Tesztek: `tests/ops-watch.test.ts`. Fizetős próbafelület nem készült (Dani döntése szerint ráér).

## 132. Talált játékok sora rövidebb, Claude nélkül – élesben, PR #159 (2026-12-28)

Dani 2026-12-28: „Igen” (5. tétel). A napi 12 marad. Migráció nincs. Élesben mérve (2026-12-28): 519 játék vár, ebből 364-nek régi (4-es / 5-ös) szabály szerinti pontja van.

- **Régi pontok** (`upgradeOldScoutScores` a `scout-vr.ts`-ben, worker, körönként 3): a Claude mentett válaszaiból és friss bolti adatból az app számol újra. Csak akkor írja felül, ha megvan a 3 hasonló játék,
  minden korábban igazolt adat megmarad, és a Claude idézetei a mostani bolti adatban is benne vannak; különben a játék a Claude sorában marad. Mindegyiket egyszer nézi meg.
- **Videó nélküli játékok félretéve** (`gameHasVideo` a `ps-proof.ts`-ben): videó nélkül az első szűrésen úgysem mehetnek át (Dani 2026-12-26). Nem tűnnek el; ha lesz videójuk, vagy ember „Érdekel”-nek jelöli őket, sorra kerülnek.
  A kártyán: „Nincs videó a játékról – félretéve…”; a pendingben `scoutGames.noVideoAside`.
- Hány játékot vesz ki ténylegesen a sorból, az csak élesítés után mérhető.

## 133. Játékfigyelő – élesben, PR #159 (2026-12-28)

Dani 2026-12-28: „Igen” (8. tétel). Migráció 132. Leírás: `docs/JATEKFIGYELO.md`.

- Játékok → **Játékfigyelő** (`src/lib/game-watch.ts`, `src/components/GameWatch.tsx`; Admin / Csapattag): saját játékonként mi változott, mit dicsérnek, mi a baj. A marketingprofillal rendelkező játékok maguktól bekerülnek.
- Források: Steam-értékelések (a meglévő elemzés, figyelt játéknál versenytárs nélkül is), heti webes keresés a Claude-dal (`/api/ingest/game-watch`, pendingben `gameWatch`: hetente játékonként egyszer, futásonként max. 3 játék),
  Social kommentek, YouTube a hivatalos API-ból (csak kulccsal; 30 nap után törölve), kézi felvétel. Nincs scraping; az app semmire nem válaszol.
- Az idézetet az app ellenőrzi az oldalon; ahol nem nyithatja meg, ott „nem ellenőrzött”. Számot az összefoglaló csak az idézetből vehet át.
- Tesztek: `tests/game-watch.test.ts`.

## 134. Kiment levél, amelynek a rögzítése elakad – élesben, PR #159 (2026-12-28)

A GitHubon a `lead-choice` teszt elbukott, helyben nem: a teszt az ABC szerint első mintalevelet választotta, a GitHub adatbázisa más ABC-rendet használ, így ott a szándékosan időtúllépős mintacímzett jutott neki. A teszt javítva;
az alkalmazás itt jól működött. A küldés átnézésekor viszont valódi hiba került elő: ha a levél kiment, de a rögzítése hibára futott
(pl. megszakadt adatbázis-kapcsolat), a küldés „sikertelen” lett, és az „Újrapróbálás” másodszor is elküldhette volna. Most azonnal újra rögzíti; ha az sem megy, „ellenőrzés alatt”, és a küldési sor az elküldött levelek között
visszaellenőrzi (`executeJob` a `send.ts`-ben, `tests/send.test.ts`).

## 135. „Még rád vár”: szabály-ütközés és spam-gyanú – élesben, PR #159 (2026-12-28)

12. tétel: külön „Döntések” képernyő nem készül (Dani: „Igen” a tervre). A Ma oldal „Még rád vár” sorában (`src/lib/waiting.ts`): ütköző szabályok (csak admin dönthet; addig az érintett témában nincs önálló küldés)
és spam-gyanús levelek (a „Minden egyéb” téma gazdájánál; a szám = a Levelek → Spam-ellenőrzés listája). Migráció nincs. Teszt: `tests/waiting-owners.test.ts`.

A 131–135. együtt, a main (PR #155) beolvasztása után: vitest 1453/1453, e2e 990/990 (2026-12-28). Képernyőképek: `kepernyokepek-28/`.

## 130. Tesztelés: szűrők és videó a javasolt játékoknál (UX szál) – élesben (2026-12-28)
- Dani: „a tesztelesi feladatoknal jo lenne ha lehetne szurni platformra es pontozasra es a tesztelesre javasolt jatekoknal is legyen beagyazott video”; pontszűrő: „C” (Publisher Score ÉS tesztpont külön).
- **Szűrő** az oldal tetején (`QaFilterBar.tsx`, `src/lib/qa-filter.ts`, `qa-filter-data.ts`): platform (Quest / PC VR / PC / egyéb vagy nem ismert), Publisher Score és tesztpont (80 vagy több / 60–79 / 60 alatt / még nincs). Egyszerre szűri a kész teszteket, a javasolt játékokat és a feladatokat;
  a választás a címben van, ezért egy feladatból visszalépve megmarad. Tesztpont-sávnál a javasolt játékok nem látszanak (nincs tesztpontjuk).
- Platform: a feladatnál megadott eszköz, ha nincs, a játék saját bolti adata, utána az adatlap szövege. Egy játék több platformnál is látszhat. A kártyákon platform és Publisher Score.
- **Videó** a „Tesztelésre javasolt” kártyákon: ugyanaz, mint a tesztelőnél (`testerGames`); ha nincs, kiírja.
- Nem változott: a tesztelő saját listája, kiosztás, kulcsok. Migráció nincs. Teszt: `tests/qa-filter.test.ts`, e2e.

## 137. Használhatósági átnézés – nyolc javítás (UX szál) – élesben, PR #161 (2026-12-28)
- Előzmény: átfogó iPhone-nézetes átnézés (14 találat); Dani az 1–7. és a 14. pontra: „Igen, csináld meg a javításokat”. Migráció nincs.
- **Teszt-űrlap magától ment** (`src/lib/qa-draft-util.ts`, `AssignmentDetail.tsx`): gépelés után kb. 1 mp-cel, és az oldal elhagyásakor is; „Mentve 18:42”. Csak az átírt mezők mennek, saját időponttal (`saveDraftFields`, `_at` a piszkozatban), így a közben Slackben vagy másik eszközön adott válasz nem íródik felül. Kapcsolat nélkül kiírja, a szöveg a telefonon marad, magától újrapróbálja, és bezárás előtt rákérdez. A régi félkész piszkozatok megmaradnak. Beküldeni továbbra is csak a tesztelő tud. A böngésző „vissza” gombja után sem írja felül régi szöveg az újat. A „Piszkozat mentése” gomb megszűnt. A „ténylegesen játszottam” jelölés újratöltés után továbbra sem jön vissza.
- **Tesztelés lista:** a játék neve külön sorban. **Hibaoldal:** magyar, „Vissza a kezdőoldalra” gombbal (`NotFoundCard.tsx`).
- **Belépés után a Ma nyílik** (`homeOf`). **Levelek feje:** elöl „Rád vár: N levél ›” – ugyanaz a szám, mint a Ma csempéjén (`splitDecisions`); a többi halványabban, az „új levél” neve „olvasatlan levél”.
- **Egy kártyán egy fő pontszám:** a másik a „Pontok részletei” alatt (Keresőben a Publisher Score, a Játékoknál az első szűrés pontja; eltérés a 2026-12-17-i 4A-tól, Dani jóváhagyta). Pont, küszöb, szűrés nem változott.
- **Új témák:** „Nem kellett (N) – visszatehető” lista alul (`dismissedTopics`, 60 napon belüli levelezések).
- **Cégadatok:** találat nélkül egy rövid sor.
- Hátravan (Dani még nem kérte): Önálló válaszolás oldal és játék-adatlap rövidítése, technikai szavak, hosszú magyarázatok, kis gombok, Creatorok / Tartalmak elrendezése.

## 136. Hivatalos cégadatok a talált játékok stúdióiról (UX szál) – élesben, PR #160 (2026-12-28)
- Dani: „Ilyenkor a neten nezz utana a hivatalos cegadatoknak”; a tervre: „Igen”.
- **Mikor:** „Érdekel” után mindig, más játéknál 300 000 USD becsült összes eladástól. Stúdiónként egyszer (újra: fél év, ha semmi nem volt, negyedév múlva); az „Érdekel” nélküliekből naponta legfeljebb 10 (Claude-keret).
- **Ki keres:** az ütemezett Claude webkereséssel (`/api/ingest/studio-checks`, pendingben `studioChecks`, a fejlesztő-megkeresés előtt; futásonként legfeljebb 5). Fizetős jelentést nem vesz, sehova nem regisztrál, magánszemély nevét nem írja be.
- **Az app ellenőriz** (`src/lib/studio-check.ts`): megnyitja a forrásoldalt; csak akkor veszi fel, ha az idézet szó szerint ott van, és az oldal megnevezi a stúdiót vagy az igazolt cégnevet. Bevételnél az összeg, a pénznem és az év is az idézetben kell legyen; becslő oldal (D&B, Growjo, bevétel-kalkulátor stb.) kiesik.
- **Mi dönt:** csak éves beszámoló / cégjegyzék, legfeljebb két évvel ezelőtti évről, igazolt cégnévvel – ez a becslés HELYETT dönt a „Túl nagy stúdió” listáról, felfelé és lefelé is (`SCOUT_BIG_SQL`, `studioView`). A cég saját közlése és a régi beszámoló csak látszik. Átváltás USD-re az EKB napi árfolyamával.
- Megkötés: az éves bevételt ugyanahhoz a határhoz mérjük, mint az összes eladás becslését. PDF-ben vagy képként közzétett beszámolót, és a gépi lekérést tiltó oldalakat (Meta, LinkedIn stb.) az app nem tudja ellenőrizni, ezért onnan nem kerül be adat.
- A kártyán (Admin / Csapattag) „Hivatalos cégadatok”: cég, ország, alapítás, létszám, bevétel forráslinkkel; ami nincs, „nem található”.
- Migráció 134 (`studio_checks`). Teszt: `tests/studio-check.test.ts`, e2e.

## 141. Sima feladat a Tesztelőnek (fejlesztő szál) – élesben, PR #163 (2026-12-28)
- Dani: „A feladatoknal miert nincs ott tamas vagy mark neve mint ember …”; a tervre (a Tesztelés oldalán, a levelek tartalma nélkül): „Igen.”
- **Kiosztás:** a Feladatok oldalon a Tesztelő is választható („név (Tesztelő)”, `taskPeople()`), üzenettel; kiírja, mit fog látni. Levél-témák gazdája, közösségi fiók és elakadt divízió felelőse továbbra is csak Admin / Csapattag (`assignees()`).
- **A Tesztelő oldala:** Tesztelés → „Feladataim” (`TesterTasks.tsx`, `src/lib/tester-tasks.ts`): Kész · Elakadtam (okkal) · Megjegyzés. Látja: cím, határidő, a kézzel írt feladat részletei, és ami azóta került hozzá megjegyzésként, hogy az övé.
  Nem látja: levél, indoklás (nem kézzel írt feladatnál), a divízió eredménye és elakadási oka, projekt, más feladata, korábbi megjegyzések. A Feladatok oldal és a `/api/tasks` neki zárva maradt; saját végpont: `POST /api/qa/tasks/[id]`.
- **Értesítés:** a Tesztelő az új feladatról és a hozzá írt megjegyzésről (több feladat egyszerre = egy értesítés); a kiosztó, ha a Tesztelő készre jelöli, elakad vagy ír. Admin / Csapattag kiosztásról továbbra sem kap külön értesítést.
- Migráció nincs. Teszt: `tests/tester-tasks.test.ts`, e2e.
- Kézzel félretett feladat (PR #162) a Tesztelőnél sem látszik, amíg vissza nem jön; a félretétel naplósora nem megy át neki üzenetként.

## 129. Projektek / Játékok / Kereső átláthatóan, „Érdekel” utáni lépések, stúdióméret (UX szál) – élesben (2026-12-28)
- Dani: „ha ranyomok az erdekelre mi tortenik nem mutatja meg vilagossan … az adott studionak mennyi bevetele van … a projectek jatekok es kereses kozott nem egyertelmu a kulonbseg”; a tervre: „igen mehet” (határ: 1 000 000 USD).
- **„Érdekel” után négy lépés** (`OutreachSteps.tsx`): Érdekel → A Claude írja → Átnézed, elküldöd → Válaszra várunk; a mostani kiemelve, alatta egy mondat (az automatikus küldés időpontjával, ha van) és link a levélhez. Ugyanez a sáv a döntés után és az „Érdekel” listában.
- **Fülek a játék útja szerint:** Kereső · Játékok · Tesztelés · Projektek, mindegyik tetején egy mondat (`FlowNote.tsx`). Az alsó menü nyitóoldala nem változott (`tabsFor`).
- **Javított hiba:** a megkeresett játék a levél kiküldése után egyik alaplistában sem látszott („felderítve” maradt). Most a Kereső „Érdekel” listájában marad (`SCOUT_SENT_SQL`), a fejlesztő válasza után a Játékokba kerül; a régieket a migráció pótolja.
- **Stúdióméret** (migráció 133, `src/lib/studio-size.ts`, `studio-size-util.ts`): becslés = értékelésszám × eladás/értékelés (Steam 30–60, Meta 50–75; a Publisher Score beállításából) × ár, a stúdió minden fizetős játékára. Forrás: vrdb.app stúdióoldal (csak pontosan egyező névvel) + a Steam nyilvános fejlesztő-keresője (legfeljebb 12 játék).
  Nem tényadat: akció, bolti jutalék, adó nincs benne; a Meta-ár a mostani, a Steam-ár a listaár. Hiányzó adat → „nem ismert”, nem kerül külön listába. Kieső forrásnál nem mentünk fél eredményt.
  A Steam fejlesztő-keresője kis- és nagybetűre érzékeny, és egy cégnek több írásmódja is lehet → a szokásos írásmódok találatait összevonjuk (`nameSpellings`).
  Ismert torzítás: ha egy játék erősen kéri az értékelést, a szorzó túl magas becslést ad.
- **Túl nagy stúdió:** a középső becslés eléri a határt (Beállítások → Projektek, csak admin). Külön lista a Keresőben; a Ma „új talált játék” csempéjéből és a Claude napi pontozásából kimarad („Érdekel” után nem); levél magától nem megy nekik, az „Elküldöm” gomb működik. A levélben jelentkező fejlesztőkre nem vonatkozik.
- Worker: 5 percenként legfeljebb 2 stúdió, stúdiónként 30 naponta; 401/403/429-nél a kör leáll. Csak Admin / Csapattag látja.
- Mérés élesítés előtt (2026-12-28, valódi boltokkal): a betöltési végponton elérhető 8 várakozó játékból egynél lett becslés (a határ alatt), hétnél „nem ismert”; a többi 511 játék innen nem látszik.
- Teszt: `tests/studio-size.test.ts`, `tests/menu.test.ts`, e2e.

## 138. Elakadt tesztfeladat továbblépése, húzás a Játékoknál, egy összefoglaló mindenhol – élesben, PR #162 (2026-12-28)

Dani 2026-12-28 (képernyőkép: elakadt „Próbáld ki…” feladat): „nem latok videot es elakadt nem tudok vele innen tovabb menni … jo lenne ha mindehova ugyan az az osszefoglalo menne roviden majd ki lehetne bontogatni”; és „Igen!” a Játékok húzására („Ha valmit jobbra huztunk akkor az miert marad a jatekokba?”).
- **Feladatok:** játékról szóló feladatnál videó (vagy „Nincs videó”), rövid összefoglaló, a teszt állása, „🧪 Kiadom tesztelésre”, „Levél megnyitása”, „Másnak adom”, „Kész” (`src/lib/task-test.ts`, `GameStep` a `TasksBoard.tsx`-ben).
- **Magától lezárul:** ha a játék tesztje egy tesztelőnél van, a levélből lett „próbáld ki / teszteld” feladat kész (kiosztáskor azonnal, a régiek a workerben; `closeTriedTasks`, naplózva). Más tárgyú vagy típusú feladatot nem zár le; régi, lezárt teszt nem számít.
- **Játékok:** a levélből jött, pontozott játék húzható (csak admin; ugyanaz a döntés, mint a Kiemelt lehetőségeknél: `lead_choices`). A húzással eldöntött játék lekerül az alaplistáról; „Továbbvitt” és „Elutasított” szűrő darabszámmal, onnan visszavonható (`leadSql`).
- **Egy összefoglaló:** a levélkártyák „Állás” sora, a játékkártya, a feladat és a teszt oldala ugyanabból a függvényből (`statusForThreads` / `briefForGame`) mutatja az első mondatot, „Bővebben” alatt a teljeset és amit a Claude előkészített (`BriefMore`). Csak Admin / Csapattag; a tesztelő nem kapja meg.
- Migráció nincs. Tesztek: `tests/task-test.test.ts`, e2e.

## 139. Működési átnézés, 1. csomag + félretett feladat – élesben, PR #162 (2026-12-28)

Dani: „Igen javitsd ki az elso csomagot. Itt pl nem tudok donteni mert teszt alatt van ami megbukott es kerunk uj buildet tole de nem akarom h addig ott legyen ez a dolog”.
- **Félretett feladat** (Feladatok → „Várakozik”; migráció 135, `PARK_WHY` a `tasks.ts`-ben): a levélből lett döntés, amíg a játék teszt alatt van, vagy új buildre várunk, nem számít a teendők közé. Beküldött tesztre, ill. a fejlesztő levelére magától visszajön. Szerződésről / aláírásról szóló feladat nem kerül félre magától. Kézzel bármelyik levélből jött feladat félretehető („Félreteszem, amíg új levél jön”) és visszavehető.
- **Elsikló levél** (`missed-inbound.ts`): a mi levelünkkel egy időben írt (vagy a spamből visszakerült) partnerlevél eddig „megválaszolt” és olvasott lett. Most nyitva marad, a Claude `lateInbound` jelzéssel kapja; a worker egyszer visszanyitja az utolsó 21 nap ilyen levelezéseit. Magától induló levél előtt az app a postafiókban is megnézi, jött-e új levél.
- **Magától nem megy ki:** átírás kérése után, ha nem lett új változat; közös utasítás alatt; a teszt utáni döntés levele előtt; „Nem kell” után nem elutasító levél; eldöntetlen leiratkozási kérésnél; szerződés a korábbi levélben, tárgyban, mellékletben; visszavont elutasítás; „Kell” döntés után az elutasítás; későbbre tett levél ébredésekor.
- **Kétszer küldés ellen:** bizonytalan Gmail-hiba után visszaellenőrzés; a creator- és fejlesztő-megkeresésnél is; egy stúdió nem kap két „első levelet”.
- **„Minden OK” és a csendes lezárás** kihagyja, amin a Claude dolgozik, vagy amiről az ember mást döntött.
- **Megkeresések:** a kihagyott levél látszik és újra kérhető; „Nem érdekel” nem írja felül a kiment levél állapotát. Kiment elutasítás után is lehet új döntés; „Nem folytatjuk” után a játék az Elutasítottba kerül.
- **Szerepek:** Olvasó / Közreműködő nem lát levélből származó témát, döntést, linket, stúdióméretet, feladattörténetet; játékot összevonni és creatort tiltani csak Admin / Csapattag tud.
- **Hangasszisztens:** csak egyértelmű „igen” hajt végre; hiányos kapunál a „Kell” előtt elhangzik, mi hiányzik, és indok kell.
- Tesztek: `tests/mukodesi-atnezes.test.ts`, `task-test`, `dev-outreach`, `no-mail-view`, `lead-choice`, e2e.

## 143. Tesztek sora, automatikus kiosztás, a tesztelő összefoglalója, tesztelés- és Slack-javítások – élesben, PR #164 (2026-12-29)

Dani 2026-12-28: „szeretnem ha a bejovo Vr jatekok teszteleset fontossagi sorrendben kiosztanad Tamasnak … en ezt a kiosztast automatizalnam valamilyen szinten” → terv → „Igen”; a tesztelő összefoglalója: „2. Igen”.
- **Sor** (`qaQueue` a `qa-auto.ts`-ben, migráció 137: `qa_suggestions.position`): VR → Publisher Score → aki régebben vár. Átrendezhető („Legyen az első”, „Előrébb”, „Hátrébb”), kivehető, visszaállítható az alapsorrend. Az új játék a kézzel előre tettek mögé kerül.
- **Automatikus kiosztás** (a meglévő kapcsoló, alapból KI, csak admin): ugyanebben a sorrendben, a tesztelő profiljának határáig; a következő a beküldés után megy. Csak build-linkkel vagy a tesztelő eszközéhez való szabad kulccsal; csak bolti link nem elég. Elutasított játékot nem oszt ki.
  Határidő: 2 munkanappal a tesztelő utolsó nyitott feladata után. Ha emberi segítség kell, játékonként egyszer, közös értesítésben szól; a betelt keretről nem.
- **A tesztelő összefoglalója** (`src/lib/tester-brief.ts`): a mi összefoglalónkból pénzügyi, jogi, üzleti, eladási és személyes adat nélkül, legfeljebb 320 karakter; a gyanús mondat egészben kimarad. Csak az appban, Slackben nem. A teszt oldalán Admin / Csapattag látja, mennyit lát a tesztelő.
- **Javítva (átnézés 31–41.):** a Slack-üzenet a kulcs előtt is kimegy; megszakadt küldésnél a többi üzenet nem vész el (egyesével foglal); a listán látszik, ha a Slack-üzenet nem ment ki, vagy nincs hozzáférés; kézi kiosztás előtt figyelmeztet (betelt keret, nem ér rá, eszköz, hozzáférés, kulcs platformja), a chatből kiosztva a válaszban;
  visszavont kulcs helyett adható másik (a régieket a migráció pótolja); visszavont teszt üzenete nem megy ki; a határidő módosítható; a lejártról 3 munkanaponként szól, és a Ma oldal „Még rád vár” részében is ott van (`/teszteles?lejart=1`).
- Tesztek: `tests/qa-queue.test.ts`, e2e.

## 140. Heti csomag: a stúdió minden saját játéka a listában – élesben, PR #163 (2026-12-28)
- Dani (az állapotlista-szálon át, szó szerint): „Tedd ki az osszes jatekunkat oda ami a studionknak van es en indithatom el a marketingjuket”; előtte: „Ne a covrral kezdjuk hanem a ZC2-vel inkabb es akkor azt beallitom”. A címek és platformok listáját a fejlesztő szálban adta meg (2026-12-28).
- Tíz játék, a bolti azonosítók ellenőrizve (Steam hivatalos adat, Quest: vrdb.app; fejlesztő vagy kiadó XREAL Games / Arctavia Interactive): Zero Caliber 2 Remastered (PC VR, PS VR), Zero Caliber 2 (Quest), Zero Caliber VR (PC VR), Zero Caliber: Reloaded (Quest, PS VR), Gambit! (Quest, PC VR), A-Tech Cybernetic VR (PC VR, PS VR), Zero Caliber: Shooting Range (Quest, ingyenes); készül: COVR, Zero Caliber: Frostbite, Battle Chicks.
- **Eltérés Dani listájától, rákérdezve:** „zero caliber 2 (pc vr)” – a boltokban a Zero Caliber 2 csak Questen, PC-n és PS VR2-n a Remastered van fent → a listában Quest. A PS VR-jelölés Dani közlése; a vrdb.app a Zero Caliber VR-t is mutatja PS VR-on.
- Migráció 136: `marketing_profiles.started_at` (NULL = „Nem indult”), `sort`; `studioTick` (worker) egyszer felveszi őket. Legfelül a Zero Caliber 2 Remastered. A COVR profilja nem változott (nem aktív).
- Csak Questen lévő játéknál a leírás, műfaj, állapot a Meta-oldal másolatából jön (`questStorePage`), a felület ezt kiírja.
- Semmi nem indul magától: elindításig a Claude nem kap feladatot, és a Játékfigyelőbe sem kerül a játék. „Marketing indítása” csak admin; a jogot és az aktiválást is ember kapcsolja.
- Meglévő adatlapot nem dupláz (bolti azonosító, vagy pontosan azonos nevű saját adatlap; két adatlapnál összevonási javaslat); nem egyértelmű esetben nem veszi fel, hanem értesíti az admint. A listán lévő saját játék nem „talált” játék (nem pontozzuk, nem keressük meg).
- Teszt: `tests/marketing-plan.test.ts` (2 eset), e2e.

## 142. Pénzügyi elemzés: a mentés visszaigazolása eltűnt – élesben, PR #163 (2026-12-28)
- A GitHub-tesztek jelezték: mentés után az oldal újraépül, a „Bemenetek szerkesztése” becsukódott, és vele az „Elemzés mentve” üzenet is. A mentés maga jó volt.
- Most a szakasz mentés után nyitva marad (`FinanceEditor.tsx`). Az e2e a frissülés utáni állapotot is ellenőrzi. Migráció nincs.

## 144. Kész teszt egy kártyán, „Továbbvisszük”, „Amit eddig megtudtunk” (képekkel), előélet, tanács – élesben, PR #165 (2026-12-29)

Dani 2026-12-29: „nem intuitiv hogyan haladjunk tovabb a ma bol hogy felvegyuk oket valamint az uj levelenek a tartalma is sok informaciot hordoz de nem tudom hova tesszuk/mentodik”; a tervre: „Epitsd meg de pl vannak benne kepek a jatekrol abban eladasok hasznalok stb... a jatek historya utan is utana kene nezni foleg ha megjelent mar es valami tanacs esetleg melle ha mar az asztalra kerul”.
- **Ma-kártya** (`src/lib/test-decisions.ts`, `ma/TestDecisions.tsx`): játékonként videó, pontok, a tesztelő véleménye, az új levél lényege, és a döntés gombjai. Ugyanaz a levelezés a „Rád vár” listában nem jelenik meg még egyszer.
- **„Továbbvisszük”** (`advanceAfterTest`, csak admin; a teszt oldalán is): teszt lezárva, „Kell” rögzítve (a hiányzó elemek az indokban), Asztalon-projekt, és egy levélkérés a Claude-nak, amely a megválaszolatlan levélre is válaszol. Levél magától nem megy ki. Kritikus hibánál nem lehet.
- **Levelek kiolvasása** (`src/lib/game-intel.ts`, `/api/ingest/game-intel`, migráció 138): adatok az adatlapra szó szerinti idézettel, egyező számmal. Képek és PDF-ek (`src/lib/mail-files.ts`): a postafiókból kérésre, nem tároljuk; a képről leolvasott adat külön jelölést kap, és a kép megnyitható mellette, mert az app nem tudja ellenőrizni. Friss levél mindig sorra kerül, régiekből naponta legfeljebb 15.
- **Több játék egy levélben** (`thread_games`): a kínált további játék külön adatlapot kap, a buildje a saját nevén kerül a tesztek sorába. Az elutasítása a levelezés fő játékát nem érinti.
- **Előélet:** átment, letesztelt vagy Asztalon lévő játéknál a Claude keres a neten; csak a forrásoldalon ellenőrzött idézet kerül be; 60 naponta újra, naponta legfeljebb 6.
- **Tanács:** csak Asztalon lévő játéknál, az összegyűjtött adatokból; ismeretlen számot az app visszadob; új levél vagy teszt után frissül. Saját eladási és pénzügyi adatot nem kap meg.
- Csak Admin / Csapattag látja. Tesztek: `tests/game-intel.test.ts`, e2e.

## 145. Második forrás az új Quest-játékokhoz (vrdb.app) + a keresés a teljes 90 napra (UI szál, Dani 2026-12-29) – élesben
- Dani (az állapotlista-szálon át): egy friss, videós Quest-játék „hogy hogy nem kerult fel a listanra?” → terv → „1 epitheted 2. Nem mert szoban engedelyeztek”.
- **Ok, mérve (2026-12-29):** a felderítés a SideQuest listájából dolgozik, és abból a játék hiányzott. A vrdb.app szerint az elmúlt 90 napban 2079 Quest-játék jelent meg; ebből 976 volt meg a SideQuest listájában (948 azonosítóval, 28 csak név szerint), **1103 hiányzott** (közülük 500-nak van videója).
- **Engedély:** a vrdb.app szóban engedélyezte az oldalai olvasását (Dani, 2026-12-29) – a forrás mellett is látszik. A nyilvános feltételeik enélkül tiltanák. A robots.txt-ben tiltott részeket nem kérjük le.
- **Új forrás** (`quest_new`, migráció 139, `src/lib/games/scout-quest-new.ts`, `parseVrdbNew` a `market/sources.ts`-ben): naponta egyszer, 3 mp szünettel; a legújabb 6 oldal minden nap, a régebbiek naponta 10 oldalanként. Alapból BE, admin kikapcsolhatja (Beállítások → Projektek → Források); elutasításnál magától leáll.
  Naponta legfeljebb 40 új adatlap, elöl a videós és sok értékelésű; alkalmazás és mod nem. Ami már megvan, annak csak a hiányzó adata pótlódik; levelezésben lévő játékhoz és a döntésekhez nem nyúl.
- **SideQuest:** a „hamarosan” lista a végéig, a megjelentek a teljes 90 napig (eddig mindkettő 10 oldalnál megállt). Az „Átnézés most” gomb rövid futást indít.
- **Kézi felvétel Meta-linkkel:** a név, a fejlesztő, a műfaj és a leírás a boltból jön (név sem kell hozzá), a fejlesztő kézzel is megadható; a régebben fejlesztő nélkül felvett játékokat a napi futás pótolja – így a stúdióméret is elkészül.
- A szűrő, a pontszám és a napi 12 Claude-pontozás nem változott. Levelet nem ír. Teszt: `tests/quest-new.test.ts` (10 eset), e2e; a valódi listával is kipróbálva (3 oldal).

## 146. „Mit válaszolnánk”, koppintható Ma kártyák, téves riasztás – élesben, PR #167 (2026-12-29)
Dani (képernyőképek): „hiába kattintok a képre, csak az aláhúzott játékcímre reagál (húzgálni nem tudok)”; „Ahol az van, hogy mit válaszolnánk … ott azt írja le, hogy mit írt a fejlesztő”.
- **Ok és javítás:** a betöltés a bejövő levél összefoglalóját mentette a tervezet mellé (`briefing.ts` → `applyReply`). Most a Claude külön mezőben írja meg, mit válaszolunk (`replySummary`, a pending szabályai közt); ha nincs, a saját levelünk eleje látszik (`src/lib/reply-gist.ts`). A meglévő, el nem küldött tervezeteket a 140-es migráció javítja.
- **Ma oldal:** a kész teszt kártyája koppintható (a játék oldala) és húzható (jobbra: továbbvisszük, balra: nem folytatjuk; megerősítéssel, csak admin); a levélkártyák képe a levélre visz; a döntési javaslat egész sora koppintható, és ami lent, a kész tesztnél eldönthető, az fent nem jelenik meg.
- **Téves „háttérfolyamat nem fut”:** az életjel a szinkronnal együtt, élesben 5 percenként ment, a riasztás határa is 5 perc volt. Most percenként megy; a jelzés a lekérdezés idejéhez mér; a `render.yaml` szinkron-üteme 5-ről a dokumentált 1 percre állt.
- A levélben kínált második játék (`thread_games`) a chatből is kiosztható tesztre (`chat-qa-assign.ts`).
- Teszt: `tests/reply-summary.test.ts`, `tests/game-intel.test.ts`, e2e „Ritmus Major” rész.

## 147. Az Asztal lépései: kipróbálás → átfogó elemzés → időpont – élesben, PR #168 (2026-12-29)
Dani: „a játék mehetne asztalra, utána viszont a fejlesztővel kéne időpontot egyeztetni (de csak miután csináltál mind a két játékról egy átfogó elemzést …)”; a rövid levél és a második teszt: „Igen, de ezt jó lenne valami félautomatán”.
- **„Továbbvisszük”:** „Kell” + Asztal; hívást még nem javasol. Ha a fejlesztő levele megválaszolatlan, a Claude egy rövid „megkaptuk, nézzük” levelet ír (ember küldi), különben levél nem készül.
- **Az Asztal lépései** (`src/lib/desk-steps.ts`, `DeskStepsCard.tsx`, `POST /api/games/[id]/desk`): az Asztalon és a játék oldalán; a fejlesztő másik játékának tesztje egy gombbal kiosztható (javasolt tesztelő, 4 munkanapos határidő; betelt keretnél figyelmeztet). A Ma oldal „Még rád vár” részében is ott a következő lépés.
- **Átfogó elemzés** (a korábbi tanács bővítése, `game-intel.ts`): minden játékról külön rész (ismert, hiányzik, teszt, a fejlesztő véleménye), összevetés, versenytársak – számot, új tényt csak a forrásoldalon ellenőrzött idézettel. Új teszt után várakozás nélkül frissül; a tesztek utáni elemzés elkészültéről értesítés megy.
- **Időpontot kérek** (csak admin): az elemzés után; korábban csak külön megerősítéssel. A levelet a Claude írja, dátumot nem javasol, ember küldi. `qa_decisions.letter_kind` (migráció 141): teszt / varunk / idopont.
- Teszt: `tests/game-intel.test.ts` (a teljes út a tényleges küldésig), e2e.

## 148. Kereső: a legígéretesebbek elöl, „Top 10” (UI szál, Dani 2026-12-29) – munkaágon
- Dani (az állapotlista-szálon át): „a legjobbak/leg potencialisabbak legyenek legelol es most mar csak VR cimek vannak benne?”
- **Csak VR?** Igen: mérve élesben (2026-12-29) mind a 79, szűrőn átment talált játék VR (platform-részpont 10); a lista feltétele is ez (`SCOUT_BASE_SQL`).
- **Ok:** a lista a Projekt-pont szerint állt, a szűrőt viszont a Publisher Score dönti el.
- **Új sorrend** (`src/lib/scout-order.ts`): várható Publisher Score (a hiányzó adat átlagosnak számít), azonos pontnál a több ismert adat. Az arányos pont szándékosan nem rendez: a kevés adatból jöttet túl magasra tenné.
  Mérés a 79-en (név nélküli statisztika): az arányos és a várható pont első 10-e 8 játékban egyezik; a legnagyobb elmozdulás 20 hely, a középső 3; az ismert adat 40–56 pont a 79-ből. A régi (Projekt-pont) sorrend a statisztikából nem számolható ki.
- A szűrőn átment kártya fő száma a várható Publisher Score („az adatok X%-a ismert”), a Projekt-pont a részletek között; amíg nem ment át, marad a Projekt-pont. A „Projekt-pont szerint” választható rendezés.
- „Top 10” felirat csak az alap sorrendben; a túl nagy stúdió és a már eldöntött játék eleve nincs az „Átment a szűrőn” nézetben. A Ma „új talált játék” listája ugyanígy rendez, a már eldöntött a végén.
- Pont, küszöb, szűrő nem változott; migráció nincs. Teszt: `tests/scout-order.test.ts`, e2e.

## 150. Projektek rendbetétele, a Kereső kettéválasztva, platform a tesztelőnek – élesben, PR #171 (2026-12-29)

- **Egy játék egyszerre egy helyen van:** Kereső → Játékok → teszt → Projektek (Asztalon → Futó). A szabály egy helyen: `INCOMING_SQL`, `ACTIVE_SQL`, `IN_PROJECT_SQL`, `FOUND_SQL` (`src/lib/games/index.ts`).
- **Kereső:** „Minket kerestek” (`/jatekok?nezet=bejovo`, levélben jött, el nem döntött) és „Mi kerestük” (`?nezet=uj`, a kártyán, hol találtuk). Jobbra = a Játékok közé (projekt nem lesz belőle), balra = mint eddig (levélnél elutasító levél, 10 percig visszavonható).
  Az első szűrésen átment, levélben jött játék húzás nélkül a Játékok közé kerül. Az önálló válaszok nem várnak a húzásra.
- **Játékok:** „Minket kerestek” / „Mi kerestük” szűrő (`honnan`); az „Érdekel” jelölésű talált játék is itt van.
- **Elutasított** (Dani: „az elutasitott jatekok hol vannak?”): külön fül a Játékok alatt (`/jatekok?s=elutasitott`), a „Nem érdekel” találtakkal együtt; elöl, ahol az elutasító levél még nem ment ki; „Visszavonás” / „Mégis érdekel” (levél nem megy, `letter` a `game-cards.ts`-ben).
- **Asztal:** magától semmi nem kerül rá (`linkToSameName` a `tracking.ts`-ben; korábban minden érdeklődőnek tűnő levelünkből projekt lett). Csak a teszt utáni „Továbbvisszük”, a „Kell” utáni „Asztalra” gomb és a kézi felvétel teszi (`chooseLead(…, { desk: true })`).
  „Rendezzük az Asztalt?” (csak admin; `src/lib/desk-tidy.ts`, `POST /api/desk/tidy`): az app által régebben odatett, el nem döntött játékok listája; csak gombnyomásra kerülnek le, visszatehetők. A kártyákon a következő lépés (`deskNext`).
- Az „Új témák” fül megszűnt; ami nem játék: „Javaslat levélből” a Futó oldal alján.
- **Tesztelő:** „Erre készült” (Quest, PC…, vagy „nem ismert”) a listában, a feladatnál és a Slack-üzenetben, külön az „Ezen teszteld” mellett. Levélből lett döntést nem kaphat (`src/lib/decision-task.ts`); a nála lévők visszakerülnek a csapathoz (migráció 142).
- Gyorsítás (migráció 143): index a `mail_threads.game_id` és a `projects.game_id` oszlopon – nélküle 1000 játéknál 6 mp volt a számlálók ideje, vele 23 ms.
- Tesztek: `tests/desk-tidy.test.ts`, `tests/lead-choice.test.ts`, `tests/task-test.test.ts`, `tests/tracking.test.ts`, e2e „Projektek rendbetétele”.

## 149. Kívánságlista eladási sor nélkül is – élesben, PR #170 (2026-12-29)
- **Ok:** a kívánságlista-letöltés csak az eladási sorokból vette a játékok azonosítóját. Amíg eladás nem jön (rossz fajta kulcs, készülő játék), kívánságlista sem jött.
- **Javítás** (`OWN_APPS` a `steam-financial.ts`-ben): a stúdió saját játékainak listája (migráció 136) is forrás. Ha egy listás játék másik partnerfiókban van, a Steam elutasítása csak arra az egyre vonatkozik; ha mindegyiket elutasítja, az kulcshiba.
- Kulcs továbbra is kell hozzá (`STEAM_FINANCIAL_API_KEY`, Financial API Group). Migráció nincs. Teszt: `tests/steam-financial.test.ts`.

## 151. Meta-eladások + „Eladások frissítése” gomb – élesben, PR #172 (2026-12-29)
Dani: „csinaljuk meg ugy h 1 kattintas legyen (mert sok a jatek …) amugy a metasok is engedelyeztek szoban”. Leírás: `docs/META-ELADASOK.md`.
- **Gomb** (`OwnRefresh.tsx`, `own-refresh.ts`): Steam-eladás, kívánságlista, Meta – mindegyiknél külön állapot és „adat eddig” dátum. Csak admin.
- **Bővítmény** (`extension/meta-eladasok`, Chrome / Edge): Dani belépett böngészőjében, háttérlapon tölti le a havi jelentést. A gombokat egy kézi letöltésből tanulja meg; csak a valódi napi jelentést küldi el; saját, visszavonható kulcs. Lejárt belépésnél megáll és kiírja.
- **Kapcsolók:** alapból KI, bekapcsoláshoz engedély-megjegyzés kell; a napi magától futás külön, alapból KI.
- **Adat** (migráció 144; `meta-daily.ts`, `meta-sales.ts`): egy nap = egy fájl, újratöltéskor cserélődik; csonka vagy hibás fájlból semmi nem kerül be; fizetési azonosítót nem tárolunk. Kézi feltöltés telefonról is megy.
- **Ma → Saját eladások:** Meta 7 / 30 nap, játékonként, havi sor a Steammel összeadva (csak ha nincs hiányzó nap). Nettó = adó nélkül, a jutalék előtt; mellette, mennyi jut nekünk.
- **Nem ismert:** a jelentésből a játékon belüli vásárlás nem választható szét; a valódi Meta-oldalon még nincs kipróbálva.
- Teszt: `tests/meta-sales.test.ts`, `npm run e2e:bovitmeny` (valódi Chromium, kitalált Meta-oldal), e2e.

## 152. „Teszt újra kiosztása” gomb (Dani 2026-12-29) – élesben, PR #173

- Kész vagy lezárt teszt oldalán és a Ma kész-teszt kártyáján: ugyanaz a tesztelő és build előre kitöltve, mindkettő cserélhető, üzenet a tesztelőnek; a régi eredmény megmarad, a fejlesztőnek levél nem megy (`src/lib/qa-again.ts`, `TestAgain.tsx`, `POST /api/qa/[id]` `again`).
- Ha a tesztelő nem tudná elindítani (nincs build / kulcs, nincs eszköz), a gomb előbb kérdez. Chatből: `POST /api/ingest/qa-assign`, `again: true` (csak Dani kifejezett utasítására). Migráció nincs. Teszt: `tests/qa-again.test.ts`, e2e.

## 153. Használhatósági mérés (UX szál, Dani 2026-12-29) – élesben, PR #174
- Dani (a hibajavító szálon át): „kellene az app moge egy analitika (UX) hogy nezze hogy melyik gomb utan mit nyomtunk …”, a tervre: „Igen, add át a UX szálnak”. Élesítés csak Dani külön engedélyével. Leírás: `docs/HASZNALHATOSAG.md`.
- **Rögzítés** (`src/lib/ux-recorder.ts` → `POST /api/ux`, migráció 145): alapból KI, admin kapcsolja. Kötegelve megy (20 mp / 40 lépés / oldal elhagyása). Csak a program saját szavai mehetnek át (`src/lib/ux-shared.ts`: oldalminta, gombazonosító, művelet-szólista), és a szerver újra szűr. A felhasználó azonosítója nem kerül a táblába, csak a szerepe.
- **Elemzés** (`src/lib/ux-analysis.ts`): elakadás-jelek (ismételt gomb, oda-vissza, nem reagáló elem, letiltott gomb, hiba, félbehagyás, „Nem ezt akartam”) és célok (levél, teszt, továbbvitel, elutasítás, visszavonás). A „Mégse” / „Vissza” meggondolás, nem elakadás.
- **Heti lista** (`uxTick`, worker): hétfő reggel legfeljebb 5 elakadás; a Claude javaslata a `/api/ingest/ux` végponton (pending `uxFindings`); döntés: `/beallitasok/hasznalat`, csak admin. 90 nap után a lépések és a listák is törlődnek.
- **Napi lista** (Dani 2026-12-29: „Naponta kerem amlistat az elejen”; élesben, PR #176, migráció 147): `ux.daily` alapból BE, `reportDay`; a kapcsolóval hetire állítható. Nyitott tétel (`OPEN`): az utolsó lista és az előtte lévő 7 nap döntés nélküli tételei, kulcsonként a legfrissebb.
- **Gombnevek:** a build végén a `scripts/ux-labels.ts` gyűjti ki a forráskódból (`.next/ux-labels.json`, nincs a repóban).
- Új oldalnál / mappánál a `SEGMENTS` listát bővítsd (a teszt szól); ha egy cél gombjának `data-testid`-je változik, a `GOALS`-t is.
- Bekapcsolt rögzítésnél az aloldalak fejlécében a Beállítások ikon helyén a „Nem ezt akartam” áll (négy ikon levágná a címet); a Beállítások az „A” menüből nyílik.
- Teszt: `tests/ux-analytics.test.ts`, e2e „használhatóság”. Valódi iPhone-on nem kipróbálva.

## 154. Videótár, jóváhagyás, kitétel YouTube-ra, eredmény (Dani 2026-12-29: „Igen, építsd meg a videós tervet, az R2 jó”) – munkaágon

Leírás és beállítás: `docs/VIDEOTAR-BEALLITAS.md`. Migráció 146.
- **Feltöltés** a böngészőből közvetlenül a tárhelyre (Cloudflare R2, EU; `src/lib/r2.ts`, `video-store.ts`), telefonról is, egyszerre több, videónként max. 400 MB; a szerver a fájl elejéből ellenőrzi, hogy videó-e. Kitétel után 90 nappal törlődik.
- **Átnézés:** a Claude a játék versenytársainak Steam-trailereihez is méri (YouTube-ról idegen videót nem töltünk le); hetente legfeljebb 10 saját videó.
- **Jóváhagyás: admin vagy a játék felelős marketingese** (Dani 2026-12-29: „A marketinges is engedelyezhet videot”; `canApprove`), jogi pipával; ha a döntés más, mint a Claude-é, indokkal. Admin elutasítását a marketinges nem írhatja felül; jóváhagyásáról az admin értesítést kap; gombbal kitenni továbbra is csak admin tud. Ebből számol a bizalmi mérce (20 videó, 90%, 0 súlyos tévedés). Jóváhagyás nélküli mód NINCS.
- **Kitétel** (`video-publish.ts`, `youtube-upload.ts`): csak YouTube; játékonként „Csak gombra” / „heti csomag szerint” / „Automatikusan” (naponta legfeljebb egy). Privátként tölt fel, és csak a végén állítja nyilvánosra; bizonytalan végállapotnál nem próbálja újra. Máshová ember teszi ki.
- **Kitétel előtt újra ellenőrzi:** jóváhagyás, változatlan fájl, jog, embargó, lejárt akció, forrás nélküli szám, napi határ, vészleállítás („Videók kitétele”).
- **Eredmény** (`video-results.ts`): nézés, kedvelés, komment; Steam UTM (CSV) és Meta Short Links (TSV) importja; kívánságlista / vásárlás változása (csak admin; együttjárás). „Miért ment ennyire?” a Claude-tól, kevés adatnál kiírja; a tanulság a következő csomagba kerül. A Claude eladásból csak arányt kap.
- **Nem kipróbált:** valódi R2-vel, valódi YouTube-csatornával és valódi Steam / Meta exporttal még nem futott (utánzattal igen); a két export oszlopneveit a hivatalos leírás nem adja meg.
- **Mellette javítva:** a Meta-bővítmény telepítve, de össze nem kapcsolva „telepítsd a bővítményt” üzenetet adott → most „Összekapcsolás” gomb.
- Teszt: `tests/video-publish.test.ts`, `tests/meta-sales.test.ts`, e2e ál-tárhellyel, `npm run e2e:bovitmeny`.

## 155. Levelek: könnyebb koppintás, áttekinthető levéloldal, gyorsabb betöltés, indulás a Mán (Dani 2026-12-30) – élesben, PR #177 (Dani: „1 ok 2 ok”, 2026-12-30)

Dani: „a levelek ha belekattintok (ami szinten nehezen megy) … nagyon atlathatatlan. Lassan tolt be az app es nem a maval kezdodik”. Migráció nincs.
- **Koppintás:** a kártyát lefedő link egy 2026-12-20-i stílusszabály miatt csak a szövegére szűkült (a kártya 7–25%-a volt koppintható, most 92–98%). A Levelek kártyáján a videó képe is a levélhez visz.
- **Levéloldal** (`ThreadView.tsx`, `Fold.tsx`): fent a tárgy, a játék és egy „Röviden”; utána „Mit válaszolnánk” az Elküldöm / Átírom gombokkal, a következő lépés, majd az utolsó levél. A többi (játék, pont, összefoglaló, küldések, kezelés) becsukott „Részletek”; az idézett régi szöveg is becsukva (`splitQuoted`, `quoted.ts`).
- **Betöltés:** a Levelek nem tölti be az összes témát csak egy szám miatt (`activeTopicCount`); a menü számai később érkeznek (`use` + `Suspense` a `TabBar`-ban; maga a menü egy példány, nem cserélődik), a felhasználót kérésenként egyszer olvassuk (`currentUser`, `cache`).
  Mérve (helyi gép, a mostani éles változat mellett, 4 oldal, 8–8 nyitás középértéke, 2026-12-30): a tartalom megjelenéséig mindkettő kb. 0,4 mp – helyben nincs különbség (a váz után a React legalább kb. 0,3 mp-et vár). Javulás csak ott várható, ahol az adatbázis lassú; élesben még nincs igazolva.
- **Indulás:** a telepített app a Ma oldalon nyílik (`manifest.ts`, `proxy.ts`), és 30 perc szünet után oda tér vissza, kivéve ha gépelsz vagy értesítésből nyitottad (`ResumeHome.tsx`).
- Teszt: `tests/letter-view.test.ts`, e2e (koppintható terület, becsukott alaphelyzet, Átírom, indulás). Valódi iPhone-on még nincs kipróbálva.

## 156. Több levél magától: „Folytatás” téma, semleges első levél, creator-megkeresés 12 óra után (Dani 2026-12-30) – élesben, PR #177 (Dani: „1 ok 2 ok”, 2026-12-30)

Dani: „az elso levelezesek 100 a masodik 90 a harmadik 70 szazaleka maguktol menjen ki”; „1. Level build kerese ha kaptunk akkor koszonjuk teszteljuk es jelentkezunk … 2. Ok 3. Ok”. Migráció 148, 149.
Kiinduló mérés (`/api/ingest/auto-share`, 30 nap): 1. levelünk 30 / 60, 2. levelünk 25 / 47, 3. levelünk 12 / 22 ment magától; a kézi levelek fő oka: egyik témába sem illett.
- **Első levelünk:** buildet kér, vagy ha kaptunk, megköszöni, teszteljük és jelentkezünk. A bejövő levélben lévő pénz- vagy szerződésszó nem állítja meg. Ember dönt: aláírandó irat / NDA, összeg, ígéret vagy hívás-időpont a mi válaszunkban (`commits`, `moneyOfferBeyondDeferral` a `draft-tags.ts`-ben).
- **Új téma, `folytatas`:** rutin második vagy későbbi válasz (új anyag, build kérése vagy megköszönése, egyszerű kérdés). Nem megy ki magától: szerződésszó a bejövőben, „Kell” döntés, már tesztelt játék, összeg vagy ígéret a válaszban, vagy ha négy ilyen már kiment (`folytatas_feltetel`). Élesítéskor bekapcsol, ha a „Köszönő” témát aktív admin már élesben bekapcsolta. A már kész, el nem küldött tervezeteket a Claude egyszer újra besorolja.
- **Creator-megkeresés** (`src/lib/outreach-auto.ts`): a leokézott creatornak írt, ellenőrzött levél 12 óra után magától sorba áll, naponta legfeljebb 10; „Ne küldd magától”, átírás vagy kikapcsolás megállítja. Fizetett és embargós anyagot ember küld. TUDATOS ELTÉRÉS a „creatorokat az app nem keres meg magától” szabálytól.
- Videót továbbra is ember hagy jóvá.
- Teszt: `tests/auto-folytatas.test.ts`, `tests/outreach-auto.test.ts`. Valódi levelekkel még nincs igazolva, a hatás az Önállóság oldal heti számain látszik majd.

## 157. Egyszerűbb app: egy teendő egyszerre, egy lista öt szakasszal, egy játék = egy oldal (Dani 2026-12-30: „1 ok” a képekre) – élesben, PR #178 (Dani: „Elesitheted”, 2026-12-31)

Dani: „nehezen megtalalhato es elohozhato nem eleg intuitiv … Kb sosem tudom mit kell csinalnom”; „ha valaki kulsoos is … hasznalja az appot egyertelmu legyen neki”. Migráció nincs; levelezési és döntési szabály nem változott.
- **Ma** (`TodoQueue.tsx`): alapból egyszerre egy teendő, számlálóval; sorrend: kész teszt → döntési javaslat → levelek → projekt-döntések → egyéb. „Kihagyom most” a sor végére teszi. Ha elfogyott: „Mára kész vagy ✓”, alatta, mi ment ki magától és mi vár másnál. „Minden egyben” a régi, részletes nézet (készülékenként megmarad, `ma_nezet` süti).
- **Játékok** (`/jatekok/szakaszok`, `src/lib/game-path.ts`): Új → Érdekel → Teszt → Döntés → Projekt. Egy játék mindig egy szakaszban van (`PATH_SQL`), minden sor kiírja a következő lépést és hogy kinél van. A régi részletes listák a szakasz alján és a „Továbbiak” alatt érhetők el. Akinek nincs teszt- vagy projektjoga, annak ezek az „Érdekel”-ben látszanak, részletek nélkül.
- **Játék oldala** (`GamePath.tsx`): fent az út és a következő lépés gombbal, a döntés is itt hozható meg; a többi (elemzés, levelezés, teszt, pont, piac, pénzügy, adatlap) becsukva. A régi `#…` linkek kinyitják a megfelelő részt (`Fold.tsx`).
- **Menü:** négy pont (Ma, Levelek, Játékok, Marketing), a ritkán kellő oldalak a „Továbbiak” alatt. Belépés után a csak játékjoggal rendelkező is az új listára érkezik.
- Teszt: `tests/game-path.test.ts`, `tests/menu.test.ts`, e2e („egyszerűbb app” blokk; a régi ellenőrzések a Ma teljes nézetén futnak). Külsős emberrel még nincs kipróbálva.

## 158. Lassú oldalak és az indulás helye (Dani 2027-01-01: „Ellenorizd a betoltesi/futasi sebesseget es nem a maval lezdodik hanem a levelekkel”) – élesben, PR #179 (Dani: „Elesitheted”, 2027-01-01)

Migráció nincs.
- **Lassúság – gyökérok:** a PostgreSQL JIT-je a sok alkérdéses lekérdezéseket futás előtt lefordította, és ez többszöröse volt a futásnak. Az appban minden kapcsolaton ki van kapcsolva (`makePool`, `src/lib/db.ts`).
- **Mérés** (helyben, kitalált adat: 273 levelezés, 600 játék; az adatbázis 0,1, a web 0,5 processzorra korlátozva; a szerver válaszideje): Játékok öt szakasza 17,3 mp → 0,4 mp; Játékok részletes listái kb. 4 mp → 0,2–0,6 mp; Ma, Levelek, Projektek, Tesztelés nem változott (1 mp alatt). Élesben, belépve nincs mérve.
- A webalkalmazás 3 adatbázis-kapcsolatot nyitva tart, hogy szünet után ne kelljen újat nyitni.
- **Indulás – három ok:** (1) a reggeli „Napi összefoglaló” értesítés a Leveleket nyitotta → a Mát nyitja; (2) ha a telefon a háttérben bezárta az appot, a szünet hossza elveszett → a készüléken megmarad; (3) a Levelek keresőjébe írt szó „elkezdett szövegnek” számított → csak a ki nem ürített szövegmező számít. A szünet 30 helyett 10 perc; a „vissza” oda visz, ahol abbahagytad. Értesítésből nyitva marad az értesítés oldalán (`sw.js` jelzés).
- Teszt: `tests/db-connection.test.ts`, `tests/letter-view.test.ts`, `tests/ai.test.ts`, e2e („Indulás”). Valódi iPhone-on még nincs kipróbálva.

## 159. Gyorsabb Beállítások (Dani 2027-01-01: „Meg nezz utana hogy a beallitasok gyorsan mukodik e”) – élesben, PR #180

Migráció nincs.
- **Kapcsolók:** a felderítési források kapcsolója csak az egész oldal újratöltése után váltott át (helyben mérve 0,5–1,7 mp), közben semmi nem jelzett. Most a megkoppintott kapcsoló mentés közben „Mentés…” feliratot mutat, és a mentés után rögtön átvált. A jelzés a közös `Toggle`-ben van, ezért minden olyan kapcsolónál működik, amely `busy`-t kap.
- **Csak a megnyitott fül adatai töltődnek,** egyszerre, nem egymás után (`on([...fülek], ...)` a `beallitasok/page.tsx`-ben – új adatnál írd mellé, melyik fül használja).
- **Google-várakozás:** az oldal legfeljebb 2,5 mp-et vár a Gmail-állapotra (eddig akár 30-at, közben a Vészleállítás sem látszott). Ha nincs válasz: „Nem ellenőrzött” – nem „Él”, és nem is „a küldés engedélyezett” (`src/lib/mail/quick-status.ts`). A küldés előtti ellenőrzés nem változott.
- **Sok eladási sor:** a Saját eladási adatok és a Projektek fül lekérdezése előbb összesít, utána keres nevet; az eredmény a régivel soronként azonos.
- **Mérés** (helyben, kitalált adat, 80 000 eladási sor, adatbázis 0,1, web 0,5 processzor; a szerver válaszideje, régi → új, medián): Általános 73 → 33 ms, Levelezés 48 → 22, Projektek 768 → 450, Marketing 53 → 16, Saját eladási adatok 2485 → 567. Élesben, belépve nincs mérve.
- Teszt: `tests/quick-mail-status.test.ts`, e2e („kapcsoló: mentés közben csak a megkoppintott jelez…”).

## 160. Húzogatós válogatás: játékok és creatorok (Dani 2026-12-31: „A. Igen epitsd meg”) – élesben, PR #181 (Dani: „Igen”, 2027-01-01)

Dani (az állapotlista-szálon át): „ugy mukodjenek mint a tinder jon fel kepekkel videokkal infokkal en meg jobbra valra huzogatom. Jo lenne ha lenne undo es olyan h megnezhessem miket "dobtam el" es azokat kesobb ujra valszathassam”. Migráció 150.
- **Képernyő** (`/jatekok/valogatas`, `/kreatorok/valogatas`, `Deck.tsx`, `POST /api/deck`): egyszerre egy kártya, a legjobb pontú elöl; húzás vagy gomb; a kártya kiírja, mi történik jobbra / balra. A mentés a háttérben, sorban megy; ha nem sikerül, a kártya visszajön az okkal. Csak Admin / Csapattag; a levélben jött játékról csak admin dönt.
- **Nincs új döntési szabály** (`src/lib/deck.ts`): talált játék = `decideScout` + `requestDevOutreach`, levélben jött = `chooseLead`, creator = `okResult` (bemutatkozó megkeresés, Arctavia nevében). A pontszám nélküli beküldés nem kerül a pakliba, mert nem lehetne elutasítani.
- **„Vissza”:** az utolsó döntést vonja vissza, a még ki nem ment levelet is leállítja; a csak emiatt felvett creator lekerül a listáról. Küldés alatt lévő vagy kiment levélnél nem lehet, és ezt kiírja.
- **Eldobottak:** játékok (ugyanaz a szabály, mint az Elutasított lista) és creatorok (`creator_choices`, profilonként, nem tiltólista). „Mégis érdekel” = jobbra húzás; ha az elutasító levél már kiment, előre kiírja.
- **Elutasító levél: 10 perc helyett 1 óra** (Dani: „A”) mindenhol, ahol húzással vagy gombbal utasítunk el levélben jött játékot (`REJECT_DELAY_MIN`).
- A Claude-ot a válogatás végén egyszer indítja, nem húzásonként. Creatornál kép nincs tárolva: a talált YouTube-videó látszik, ha van.
- Teszt: `tests/deck.test.ts`, e2e „Válogatás”. Valódi iPhone-on még nincs kipróbálva.

## 161. Az „OK és küldés” ablak nem maradhat „betöltése…” állapotban (Dani 2027-01-01, képernyőkép: „Ez nem tolt be”) – élesben, PR #182

Migráció nincs.
- **Ok a kódban:** megszakadt kérésnél az `api()` hibát dobott, amit az ablak nem kezelt, így a felirat örökre maradt; időkorlát sem volt. Az előnézet emellett a Google válaszára is várt (akár 30 mp-et). Hogy a képernyőképen melyik történt, a naplók nélkül nem igazolható; az élő szerver pár perccel később gyors volt, háttérfeladat-hiba 0.
- **Általános javítás:** az `api()` soha nem dob, a lekérés 30 mp után hibával tér vissza (minden hívóra érvényes). Előnézet: 12 mp, egyszer magától újra, utána hibaszöveg + „Újra” gomb.
- **Google:** az előnézet és a „Minden OK” lista legfeljebb 2,5 mp-et vár rá (a köteg egyszer, nem levelenként), a Levelek oldal is. A küldés előtti ellenőrzés változatlanul kivárja. A nemleges válasz nem marad meg egy percig.
- **Küldés közben megszakadt kapcsolat:** „nem tudom, elment-e”, újra nyomható; ugyanaz a kulcs miatt kétszer nem megy ki.
- **Adatbázis-kapcsolat:** a nyitva tartott kapcsolatok 10 mp után életjelet kapnak (elővigyázatosság; ez nem igazolt ok).
- Teszt: `tests/preview-no-hang.test.ts`, e2e (megszakadt előnézet, megszakadt küldés).

## 162. Ma: a teendők számlálója lép, és visszalépéskor ott folytatódik (Dani 2027-01-01: „mindig 1/10 marad … visszalepek ujra a feladatok elejere megy”) – élesben, PR #182

Migráció nincs. `src/app/(app)/ma/TodoQueue.tsx`.
- **Ok:** a számláló csak az elkészült teendőket számolta, a továbblapozást nem; a hely pedig csak addig élt, amíg az oldal nyitva volt.
- **Most:** lapozáskor 1 / 10 → 2 / 10; „‹ Előző” és „Következő ›” gomb; a végén elölről, kiírva. Elkészült teendőnél az összes csökken (x / 9), és a helyére a következő lép. Az összesbe az is beleszámít, ami nem fért a listába.
- **Visszalépés és újratöltés:** ugyanaz a teendő jön (aznap, az eszközön megjegyezve; másnap a legfontosabbtól). Visszalépéskor az oldal friss adatot kér, hogy az elkészült eltűnjön.
- Teszt: `tests/todo-place.test.ts`, e2e („Ma: …”).

## 163. Kiadó a játékoknál, megjelenés platformonként, hol találtuk (Dani 2027-01-01; a tervre: „Igen annyit meg tegyel bele h az elejen lassuk h mikor jelent meg a jatek melyik platformra … es h hol talaltad”) – élesben, PR #183 (Dani: „Elesitheted”, 2027-01-01)

Migráció 151 (`publisher_profiles`, `games.publisher_target`).
- **Játék oldala:** legelöl platformonként a megjelenés (Steam, Meta Quest, SideQuest), hol találtuk, bolti értékelés, kiadó; lent a lenyíló „Kiadó” rész: ki ő, hány játéka van, a legismertebbek, a legrégebbi megnézett játéka, becsült összes eladása, hivatalos cégadat (ha van), mit jelent ez nekünk, források.
- **Listák:** ugyanez röviden a szakaszos listában, a részletes kártyákon és a húzogatós válogatásban; a pont minden szakaszban látszik.
- **Szín és szó:** zöld „saját” (a fejlesztő maga adja ki, vagy a boltban nincs kiadó); narancs „kicsi” (legfeljebb 10 játék ÉS 1 millió USD alatt); piros „nagy”; szürke „nem tudjuk”. Szürke marad: nincs bolti adat, ismeretlen fejlesztő, hiányzó értékelésszám, vagy nagy ingyenes játéka van (abból a bevétel nem becsülhető). Határok: Beállítások → Projektek.
- **Adat:** a worker 5 percenként legfeljebb 2 cégnek néz utána (vrdb.app + a Steam nyilvános kiadó-keresője), cégenként 30 naponta; elöl az „Érdekel” és a levélben jött játékoké. A megjelenítés külső oldalt nem hív.
- **Megjelenés:** hamarosan megjelenőnél a SideQuest elmúlt dátumát nem írjuk ki; ha a Meta saját oldalán még nem kapható, nem írjuk megjelentnek.
- Nem változik: pontszám, első szűrés, döntés, levél. Becslés és cégadat csak levél-joggal látszik.
- Teszt: `tests/publisher-info.test.ts`, e2e („kiadó …”). Négy ismert, valódi kiadó nevével helyben kipróbálva: mind piros lett (kiadónként 9–13 mp).
