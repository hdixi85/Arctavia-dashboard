# Fázisterv

| Fázis | Tartalom | Állapot |
|---|---|---|
| 1 | Alap (Next.js, PostgreSQL, PWA, belépés, 3 fül), Levelek teljes jóváhagyási és küldési folyamata, Márk BCC, OK mindegyik, idempotencia, visszaellenőrzés, napló, mérőszámok | **kész** |
| 2 | Futó projektek (fázis, Nálunk/Náluk/Külső félnél, több nyitott döntés, idővonal, kuka), emlékeztetők szerveroldali ütemezéssel + push, Asztalon lista, bevétel-forgatókönyvek, minimum ügynöki díj, fedezet, kockázati jelzés, rangsor | **kész** |
| 3 | Anthropic-adapter (strukturált, validált javaslatok, tartalék), projekt-állapotfrissítési javaslatok, utánkövetés (3 munkanap), napi összefoglaló (munkanap 8:30), Tájékoztató feladói szabályok, éles felhasználók és jelszócsere. Sablonok helyett minden válasz személyre szabott (felhasználói döntés). | **kész** (jóváhagyásra vár) |
| 4 | Játékértékelés (videó/leírás, automatikus buildpróba helyi mintajátékkal, Windows tesztfuttató, döntési kártya), piaci elemzés forrásokkal | |

## AI-költségbecslés (Anthropic API, 2026. novemberi listaárak)

Árak: Claude Sonnet 5.5 – 2 USD / 1M bemeneti token, 10 USD / 1M kimeneti token; Claude Haiku 5.5 – 0,10 / 0,50 USD
(100 ezer token alatti kéréseknél). Forrás: https://platform.claude.com/docs/en/about-claude/pricing

Feltételezések (becslés, nem mért adat): havi ~150–250 feldolgozandó bejövő levél (az info@ postafiók 14 napos forgalma alapján).
A 3. fázis megvalósítása levelenként **egy** Claude Sonnet 5.5 hívást használ (~6 000 be / ~800 ki token ≈ 0,02 USD);
automatikus és „Tájékoztató” levél nem megy AI-hoz; a napi összefoglaló nem használ AI-t.

| Tétel | Havi becslés |
|---|---|
| Levelek besorolása + személyre szabott tervezet (150–250 × ~0,02 USD) | kb. 3–5 USD |
| Utánkövetések (havi 20–40 × ~0,01 USD) | kb. 0,5 USD alatt |
| Piacelemzés (csak gombnyomásra; elemzésenként kb. 0,2–0,7 USD becslés: max. 10 webes keresés × 0,01 USD + tokenek) | a futtatások számától függ; a valós költség elemzésenként látszik |
| Játékértékelés (4. fázis) | még nincs kész |
| **Összesen** | **kb. 6–11 USD / hó** (Haiku 5.5-tel – `AI_MODEL=claude-haiku-5-5` – ennek töredéke, gyengébb tervezetminőséggel) |

A tényleges költség a levélforgalomtól és a szálak hosszától függ; a Beállítások oldalon a mért havi tokenfelhasználás és a listaár alapján becsült költség látszik.

## Piacelemzés (elkészült)

A projekt részleteinél (Asztalon és Futó projektek) a **Piacelemzés indítása** gombbal indul; a háttérfolyamat futtatja (1–3 perc), kész/hiba esetén értesítés megy.
- AI-rész (Claude Sonnet 5.5 + webes keresés, max. 10 keresés): 5–10 hasonló játék, trendek, kockázatok, pozicionálás – minden állítás forrással; forrás nélküli állítás kimarad.
- Számok közvetlenül a forrásból (nem az AI-tól): Steam store- és értékelés-API, SteamCharts (csak Steam), vrdb.app (Quest, másodlagos forrás).
- Hasonló játékok köre a projekt platformjai szerint: VR / nem VR / vegyes.
- Verziózva tárolódik (market_analyses), a régi verziók megmaradnak; a költség (token + keresés) elemzésenként és a havi AI-költségben is látszik.
- Nem mérhető: eladás, bevétel, Quest-játékosszám. A Steam-százalék és a Quest-csillag nem összevethető.

## AI-projektkövetés (elkészült)

- Minden új levél után – a mi válaszunk után is – az AI frissíti a kapcsolt projektet: labda, következő lépés, felelős, határidő, külső döntéshozó. Idővonalon látszik, egy gombbal visszavonható.
- Üres projektadatokat kitölt a levelekből (partner, műfaj, platformok, üzleti modell, leírás); kitöltött mezőt nem ír felül. A projekt oldalán a levelekből kigyűjtött linkek is látszanak.
- Státusz: Elvetett (Asztalon) / Lezárt (futó), ha mi utasítjuk el vagy a partner visszalép – csak akkor, ha az AI által idézett mondat szó szerint megvan a levelekben. „Nincs válasz” a projekt egyetlen nyitott szálán szintén lezárja. Újranyitással visszaállítható.
- Romló deal: „⚠ Romló deal” jelzés a projekten és a kártyán, labda nálunk, és az AI kérdése („Hogyan viszonyulunk hozzá…?”) a Döntések közé kerül. Nem zárja le magától; „Kezeltük” gombbal törölhető.
- Ha érdeklődve válaszolunk egy kapcsolatlan megkeresésre, a téma automatikusan az Asztalra kerül (adatokkal, linkekkel), és elindul a piacelemzés.
- A régi levelekre is lefut egyszer (telepítés után, csendben, egy összesítő értesítéssel): minden aktív projekt frissül a legutóbbi levelei alapján; az utóbbi 60 nap kapcsolatlan szálaiból, ahol érdeklődve válaszoltunk, Asztalon-projekt lesz (piacelemzéssel); a nyitott leveleket az új „nem igényel választ” szabályokkal újrasorolja (a kézzel szerkesztett tervezeteket nem bántja).
- „Nem igényel választ”: tervezet csak akkor nem készül, ha tényleg nincs mire válaszolni (köszönő/visszaigazoló levél, automatikus válasz, kéretlen szolgáltatási ajánlat stb.). Kérdés vagy kérés esetén mindig készül tervezet.

## Meeting, összefoglaló, olvasottság, store-linkek, tanulás (elkészült)

- **Olvasottság a Gmailből:** az „Új” számláló és lista felül csak az olvasatlanokat mutatja (mint a postafiók); az elolvasott, még megválaszolatlan megkeresések alatta, összecsukva. A levél megnyitásakor a Gmailben is olvasott lesz (gmail.modify jogosultság).
- **Meeting gomb:** a levélnél (alsó sáv „📅 Meeting”). Az időpontot a levelezésből ajánlja fel (csak ha szó szerint szerepel), különben kézzel. Google Naptár-esemény az info@ naptárában, Google Meet-linkkel, meghívó Márknak és a partnernek (calendar.events jogosultság). A meghívó szövege semleges; a belső felkészítő (összefoglaló + nyitott kérdések) csak a csapatnak megy értesítésben, és a meetingnél látszik.
- **Összefoglaló:** a legalább 3 levelű szálakhoz automatikusan (lényeg, nyitott kérdések, mit jó lenne megtudni), új levélnél frissül; kérésre bármikor.
- **Store-linkek:** Steam, Meta Quest, PlayStation, Xbox, Nintendo, App Store, Google Play, itch.io, Epic felismerése; Steam- és Quest-adat közvetlenül a boltból; AI-javaslat („Érdemes megnézni / Nem nekünk való / Bizonytalan”) a korábbi döntések alapján; „Érdekel minket / Nem nekünk való” visszajelzés.
- **Tanulás:** a döntési előzmények (Asztalra tétel, futó projekt, elvetés, „Nincs válasz”, visszajelzés) a játék jellemzőivel tárolódnak, és minden új javaslatnál az AI megkapja őket. Beállítások → „Ajánló – mit tanult”.
- **Mobil:** alsó műveletsáv a levélnézetben (Válasz / Meeting / Nincs válasz), nagyobb gombok, rövidebb kártyák, iOS-en nem nagyít rá a mezőkre.
- Egyszeri beállítás kell: Google Cloud → Google Calendar API bekapcsolása, majd Beállítások → Gmail „Újracsatlakoztatás”.

## Hírlevelek elrejtése, spam-ellenőrzés (elkészült)

- Hírlevél, automatikus értesítés és az AI által „nem igényel választ”-nak sorolt kéretlen ajánlat nem jelenik meg sehol (Új, Folyamatban, Lezárt); csak a Lezárt → „Elrejtett” nézetben, ha keresni kell valamit. Kézzel lezárt levél továbbra is a Lezártban látszik.
- A Gmail Spam mappáját a worker félóránként átnézi (utolsó 14 nap, csak az új levelek): tömeges és nem nekünk címzett levél kiesik, a többit az AI megnézi (játék-pitch, futó beszélgetés = valódi; adathalászat-gyanú = nem). A valószínűleg valódiakról értesítés megy, és a Levelek tetején jelzés látszik; „Nem spam” gombbal kerülnek vissza a Beérkezőbe (gmail.modify jogosultság), magától semmit nem helyez át.

## „Ma” áttekintés – A kör (elkészült)

- Új kezdőképernyő („Ma”): 6 szám az utolsó 24 órából (olvasatlan levél, új játékmegkeresés, projektfejlemény, kiemelt lehetőség, negatív fejlemény, döntésre vár), legfeljebb 3 mondatos vezetői összefoglaló (AI, csak az app adataiból, csak ha változott valami), negatív fejlemények, teendők prioritás szerint lenyitható kártyákon (teljes levél, mellékletek neve, értékelés, szerkeszthető válasz, Márk BCC kapcsoló), OK / Szerkesztés / Később / ⋯ (Nem kell válasz, Továbbítás Márknak, Törlés innen), alul „OK mindegyik”.
- Továbbítás Márknak: e-mailben az info@ címről, megerősítés után, megjegyzéssel és app-linkkel.
- Törlés innen: csak az appból tűnik el (Lezárt → Törölt nézetben visszaállítható); új bejövő levélre újra megjelenik; a Gmailben nem változik semmi.
- Sikeres küldés után az eredeti levél olvasott lesz (itt és a Gmailben is).
- Színek: zöld = magas prioritás, narancs = közepes, szürke = alacsony, piros = kockázat / negatív fejlemény.

## Üzleti értékelés – B kör (elkészült)

- Minden játékmegkeresés és Asztalon-projekt szála AI-értékelést kap 11 szempont szerint (játékélmény, piac, készültség, csapat, finanszírozási igény, bevételi potenciál, marketing, játékosadatok, platform-adaptáció, illeszkedés Arctavia/XREAL-hez, kockázat/megtérülés).
- A 0–100 pontot a szerver számolja a szempontok súlyozott átlagából; a finanszírozási igény csak tájékoztató (nem számít bele). Mellette adatbizonyosság (magas / közepes / alacsony).
- Minden adat jelölve: TÉNY (Steam/Quest bolti adat), ÁLLÍTÁS (a fejlesztő írta), BECSLÉS (AI). Utóellenőrzés: store-adat nélkül nincs TÉNY; a levelekben/boltban nem szereplő számot kiszűrjük.
- Csak akkor értékel újra, ha új levél vagy új store-adat jött (költség). Kérésre: „Újraértékelés”.
- A „Ma” képernyőn a 3 legjobb nyitott játék kiemelt kártyán: kép a Steam/vrdb-ből, pontszám, leírás, státusz, funding, megjelenés, ár, mutatók forrásjelöléssel, lehetőség/kockázat, következő lépés, Steam / Quest / Demó / Trailer / Pitch deck linkek. A teendő-kártyákon is látszik a pontszám, lenyitva a részletes értékelés; a levélnél és a projekt oldalán is.

## Pitch deck, kulcsok, csapat-összefoglaló – C kör (elkészült)

- **Pitch deck olvasása:** a játékmegkeresések és Asztalon-projektek bejövő PDF-mellékleteiből (max. 15 MB, első 40 oldal) a worker szöveget nyer ki (a PDF-et nem tároljuk, csak a szöveget). Az értékelés megkapja: a deckben szereplő számok ÁLLÍTÁS-nak számítanak (a fejlesztő állítása), a sehol nem szereplő számokat továbbra is kiszűrjük. A levélnél a mellékleten „deck beolvasva, N oldal” jelzés; az értékelésnél látszik, melyik deck volt figyelembe véve. Csak képből álló (szkennelt) deckből nem nyerhető szöveg – ezt jelezzük.
- **Steam / Quest kulcsok:** a levelekben lévő kulcsokat felismeri (betű + szám, kulcs-szó vagy Steam-formátum kell; idézett korábbi sorokat kihagy). A kódot **csak admin** látja (másolás gombbal); másnak, a Ma oldalon, a Márknak továbbított levélben és az AI-nak küldött szövegben kitakarva. Az összefoglalóban csak annyi áll, hogy kulcs érkezett.
- **Csapat-összefoglaló (Márknak ÉS az info@-ra):** munkanapokon reggel (DIGEST_TIME, alap 08:45) automatikusan elkészül a TERVEZET, értesítéssel. Tartalma (sablon, nem AI-szöveg): az előző küldés óta új/frissült játékok pontszám szerint – platform, műfaj, rövid leírás, készültség, megjelenés, funding (csak info), mutatók forrásjelöléssel, linkek, feldolgozott deck, kulcsok, **tesztelési prioritás** (pontszám + van-e build/kulcs), teendő, nyitott kérdések, app-link –, romló dealek, teendők listája.
- **Kizárólag jóváhagyással megy ki:** Ma → „Csapat-összefoglaló” → átnézés, szerkesztés, „Küldés Márknak és az info@-ra” + megerősítés. Kettős küldés ellen védett; hiba esetén tervezet marad. A saját összefoglaló-levelet a szinkron nem hozza be beérkezőként. Az elküldöttek visszanézhetők.

## Teljes levelezési előzmény – E1 kör (elkészült)

- **Teljes import:** az info@ postafiók MINDEN szála (beérkezett, elküldött, archivált; spam és kuka nélkül), idő- és darabszám-korlát nélkül, lapozva. A háttérben fut (percenként egy adag), megszakítás után folytatja, a sikertelen elemeket automatikusan újrapróbálja (max. 5×). Levelet nem küld. AI-költségkeret: `IMPORT_AI_BUDGET_USD` (alap 30 USD) – elérésekor szünetel és értesít.
- **„Tiszta lap” – 2026.12.02. 18:00:** ami ennél korábbi, az előzmény: besorolva bejön, de nem készül rá automatikus tervezet, utánkövetés, projektkövetés vagy értesítés. A határidő után egyszer: a régi, nem szerkesztett AI-tervezetek elavulnak, az olvasott, megválaszolatlan régi szálak „nem igényel választ” lesznek indoklással. Régi levélre kérésre („✍️ Választervezet kérése”) mégis készül tervezet.
- **Olvasottság:** pontosan a Gmail szerint. A megnyitás nem változtat rajta; a kézi „Olvasottnak / Olvasatlannak jelölöm” gomb és a jóváhagyott, elküldött válasz igen. Kétirányú: a Gmailben elolvasott levél itt is olvasott lesz. Az olvasottság és az üzleti állapot külön.
  **2026-12-12 óta (kapcsolható):** bekapcsolva a *feldolgozott* levél automatikusan olvasott lesz – itt és a Gmailben is (`src/lib/auto-read.ts`; Beállítások → Gmail-kapcsolat; **alapból KIKAPCSOLVA** a V1.8 5., 5.1., 22.1. pontja szerint, bekapcsolás = tudatos eltérés, admin dönt). Ez a régi, előzményként importált, már feldolgozott levelezésre is vonatkozik. Részletek: `IMPLEMENTATION_STATUS.md` 23.
- **Folyamatos szinkron:** Gmail History API – minden változás (új levél bármelyik mappában, telefonról / Gmailből küldött levél, olvasottság, archiválás, törlés) a legutóbbi pont óta; ha a pont túl régi, teljes listázásra vált. Duplikáció nincs (szolgáltatói azonosító szerint). A Gmailben törölt szál az appból is eltűnik.
- **Belső levelezés** (pl. Márk visszajelzése az info@-ra): belsőként jelölve, nem kér választ; a projektépítés (E2) használja.
- **Kulcsok csak adminnak** (lásd fent).
- **Import-dashboard** (Beállítások → Levelezési előzmény importja, csak admin): megtalált / feldolgozott szálak, beérkező / elküldött levelek, belső szálak, olvasatlan, mellékletek, projektek, utolsó szinkron, haladás %, AI-költség, sikertelen elemek újrapróbálással.

## Mobil betöltés (elkészült)

Mérés (300 levélszálas demóadat, iPhone 13 emuláció, 4× lassított CPU, gyenge mobilnet – 1,6 Mbps / 150 ms):

| | előtte | utána |
|---|---|---|
| Levelek oldal mérete | 734 KB | 165 KB |
| Levelek betöltés | 712 ms | 380 ms (ismételt: 158 ms) |
| Ma oldal mérete | 203 KB | 112 KB |
| Alsó menü: koppintástól az első visszajelzésig | 0,8–1,2 mp (semmi nem látszott) | 0,2–0,3 mp (váz + töltőcsík) |

- Koppintásra azonnal átvált az alsó menü, felül narancs töltőcsík, az oldalon betöltési váz (nem „fagy le”).
- A levéllista 40-esével tölt („Továbbiak betöltése”); a Ma oldal legfeljebb 20 teendőt mutat (a többi a Levelekben), a levélszöveg rövidítve.
- A telepített app (PWA) a változatlan programfájlokat és ikonokat a telefonon tárolja → újranyitáskor nem tölti le újra. Levéladatot továbbra sem tárol.
- A Steam-képekből a kis (600×338) változat töltődik a teljes 1920×1080-as helyett.
- Amit innen nem tudok mérni: az éles szerver (Render, Frankfurt) és a valódi telefon sebessége.

## Játékadatbázis – 1a kör (E2 + Game Scout, elkészült)

- **Egy játék = egy adatlap** („Játékok” fül), akárhonnan jön: pitch-postafiók, Steam-felderítés („új” és „hamarosan” listák, naponta egyszer, a bolt nyilvános végpontja), kézi store-link, CSV-import. Store-azonosító / normalizált URL szerint nem duplikál; a meglévő pitch sem kerül be kétszer.
- **Összevonás:** a levélszálakat az AI játékonként azonosítja. Azonos név + azonos feladó/projekt → ugyanaz; azonos név más feladótól (közvetítő, game scout), vagy ugyanattól a cégtől más néven (átnevezés?) → **nem vonja össze magától**, hanem javaslatot tesz, és te döntesz.
- **Adatok forrással és dátummal:** TÉNY (bolt), ÁLLÍTÁS (a fejlesztő írta – levél vagy pitch deck, szó szerinti idézettel), BELSŐ. A változott adat régi értéke megmarad (pl. 50 000 → 20 000 USD), az aktuális a legfrissebb forrás.
- **Állapot** (13 lépés: felderítve … aktív együttműködés, elutasított, felfüggesztett, lezárt) a teljes levelezésből, idézettel; kinél a labda; következő lépés. Kézzel beállított vagy lezárt állapotot régi levél nem nyit újra – csak a határidő utáni új bejövő levél.
- **Idővonal:** első megkeresés, anyagok, válaszaink, levelek, adatváltozások, állapotváltások; Márk belső visszajelzései (ha a levélben pontosan egy ismert játék neve szerepel).
- **Ötrészes pontszám (0–100):** kereslet 25, build és játékosadat 20, megkülönböztethetőség 15, Arctavia-fit 15, üzleti feltételek 25 – a 11 szempontos értékelésből és a bolti adatból, a szerver számolja. Lefedettség és bizalmi szint; hiányzó adat nem nulla. Verdikt: teszteld / kérj adatot / parkold.
- **Szűrés:** PC, VR/Quest, mobil, egyéb; állapot, verdikt, demó, keresés; rendezés pontszám, utolsó kapcsolat, értékelések száma szerint. Nyilvános bolti mutatók időben (az értékelés nem eladás).
- A források listája mutatja, mi aktív: a Quest-hez és a fesztivállistákhoz nincs engedélyezett automatikus lista-forrás → kézi link / CSV.
- Egyszeri futtatás: `npx tsx scripts/games.ts` (a worker percenként magától is csinálja).

## Üzleti kalkulátor – 1b kör (elkészült)

- A játékadatlapon („Üzleti elemzés”) ugyanaz a determinisztikus kalkulátor, mint a projekteknél – az AI nem számol pénzügyi értéket. Verziózva mentődik.
- Három modell: **fix díjas launch-pilot** (+ opcionális %), **revshare garantált minimummal** (a minimum beszámít – nincs kétszeres elszámolás), **finanszírozott kiadás** (előleg; megtérülésig a nettó bevétel megadott része – alap 100% – az Arctaviáé, utána részesedés a maradékból; külön szolgáltatási díj nem számít bele a megtérülésbe).
- Alsó / alap / felső forgatókönyv csak a megadott bemenetből: prémiumnál példány × realizált átlagár, F2P-nél MAU × fizetői arány × havi költés. Amit nem adsz meg, arra nincs szám (nem talál ki sávot).
- Levonások: platformdíj (alap 30%, beállítás), visszatérítés, ÁFA, egyéb levonás. Külön sorban **a játék bevétele** (bruttó, nettó alap, a fejlesztőnél marad) és **az Arctavia eredménye** (finanszírozás, megtérülés, díj, részesedés, közvetlen költség, hozzájárulási eredmény).
- Nullszalda (alap átlagárral, a recoup-sorrendet követve), kockázati jelzés, ha az alap forgatókönyvben nem térül meg a finanszírozás. Piaci bizonyíték a nyilvános értékelések számából.

## Creator Network – 1c kör (elkészült)

- „Játékok” fül → „Creatorok”: keresés név, csatorna, téma, platform, ország, nyelv szerint; profil: VR/Quest, PC, mobil, egyéb; játékhoz illesztés.
- Egy creatorhoz több csatorna; a követőszám platformonként, **nem összeadva**, forrással és mérési idővel.
- **Mérés:** az utolsó 90 napból legfeljebb 20, legalább 7 napja megjelent videó; formátumonként külön (Shorts/rövid, hosszú, live/VOD, Reels, TikTok). Átlag (számtani) és medián, minta mérete, időszak; jelölve: kevés minta (<5), kiugró videó (a medián >3×), a 7 napnál frissebb videók, a nem nyilvános nézettség (nem nulla – kimarad).
- **Kampány-fit (0–100):** platform- és műfajilleszkedés 40, releváns videók friss nézettsége 35, követőszám 15, friss aktivitás és nyelv 10. Normalizálás azonos platformon és formátumon belül (log-arány a lista legjobbjához). VR-profilon egy aktív Quest-specialista megelőzheti a nagyobb általános csatornát; a feliratkozók / átlagos nézettség szerinti rendezést ez nem írja felül. Minden fit-pont mellett magyarázat és adatbiztonság.
- **Források:** YouTube Data API (hivatalos, csak olvasás – `YOUTUBE_API_KEY` kell; havonta egyszer újramér (a hónap elejétől, adagokban) + Creatorok → „Kreatorlista frissítése” gomb (Admin, Csapattag), kulcsszavas csatornakeresés); kézi felvétel; CSV (creatorok, illetve videóminta TikTok / Instagram kézi méréséhez). TikTok-hoz nincs kereskedelmi célra engedélyezett adat-API.
- **Kontakt:** csak nyilvánosan megadott üzleti e-mail, a forrás linkjével; privát címet nem tárolunk. Duplikációszűrés csatorna-link / azonosító szerint, tiltólista / leiratkozás, utolsó megkeresés oszlop.

## Megkeresés-piszkozat és Marketing Studio – 1d kör (elkészült)

- **Megkeresés:** a Creatorok listában kijelölöd a creatorokat + játék, cél (bemutatkozás, tesztkulcs, preview, launch coverage, fizetett együttműködés), márka (Arctavia / XREAL), opcionális embargo → mindenki **külön, szerkeszthető piszkozatot** kap (nincs vak tömegküldés). A levél a creator valódi, mért videójára hivatkozik (ha nincs mért videó, nem hivatkozik). Fizetett együttműködésnél nincs árígéret (kitalált összeg kiszűrve). Az aláírás mindig a választott márkáé.
- **Előnézet:** feladó, címzett, játék, hivatkozott videó, embargo, tárgy, teljes szöveg, kulcs-megjegyzés (a kulcsot az admin adja ki külön).
- **Állapot:** piszkozat → jóváhagyva (a megtekintett verzióra; kétszeri kattintás nem duplikál) / kézi átvétel (ha nincs nyilvános üzleti cím). Minden módosítás új verzió, és új jóváhagyást kér. Játékcsere újraírja a piszkozatot. Tiltólistás creatornak nem készül; ugyanarra a játékra nyitott megkeresés nem duplikálódik; 30 napon belüli korábbi megkeresés jelölve. **Kiküldés a 2. körben** (info@, külön megerősítéssel) – addig másolás kézi küldéshez.
- **Marketing Studio** (Kampányok): kampánybrief (USP, célközönség, CTA, időzóna, határidő, embargo, anyagok, jóváhagyó, KPI, nyelv, store-link), kéthetes pilotnaptár feladatokkal és felelősökkel, tartalomtervezet az öt csatornára (Discord – tömeges ping nélkül; Reddit – subredditenként eltérő, disclosure-rel, a szabályok kézi ellenőrzésére figyelmeztetve; TikTok – két hook, képernyőszöveg, caption, CTA; YouTube – Shorts és előzetes; Instagram – Reels és carousel). Előnézet, szerkesztés (új verzió), jóváhagyás verzióra, másolás / .txt export. Márkánként és csatornánként látszik a fiók integrációs állapota (most mind „nincs összekötve → kézi export”). A kampány indítása nem külső közzététel; publikálás csatornánként a 2. körben, támogatott integrációval.

## Javítások: törlés, élő frissítés (elkészült)

- **Törlés az appból** a lista minden kártyáján és a levél fejlécében (megerősítéssel). A Gmailben NEM törlődik. Hiba javítva: a teljes import által behozott régebbi levél már nem hozza vissza a törölt levelezést – csak a törlés UTÁN érkezett új levél.
- **Élő frissítés:** a Gmail-szinkron percenként fut (History API – olcsó), a megnyitott oldal 30 mp-enként (és amikor az app előtérbe kerül) megnézi, jött-e változás, és frissül. Gépelés közben nem frissít.
- A lista sorrendje marad prioritás szerinti.

## „Van új?” – összefoglaló és egygombos kiküldés (elkészült)

- A Ma oldal „Van új?” gombja (csak erre fut, automatikusan nem): szinkron, majd az olvasatlan, válaszra váró levelekről (max. 12) összefoglaló **projektenként**: prioritás (Nagyon magas / Magas / Közepes / Alacsony), javasolt teendő vagy mire várunk (pl. Márk tesztjére); új játéknál kulcsszámok (wishlist, demó-játékidő, megjelenés, finanszírozási igény) – **csak szó szerinti idézettel ellenőrizve** a levelekből / deckből –, figyelmeztetések (pl. tőkeigény a deckben), linkek (Steam/demó, weboldal, eredeti levél).
- **Erősebb modell** (Claude Opus 5.5, `AI_MODEL_STRONG`; listaár $4 / $20 per millió token) a **teljes előzményből**: a játék összes levele, a pitch deck, Márk belső jegyzetei, az adatlap. Szabály: nem ígér pénzt / fundingot / feltételt, nem kér be olyat, amit már megkaptunk. A megírt válasz a szál tervezete lesz (új verzió); kézzel szerkesztett tervezetet nem ír felül. Kitalált összeg kiszűrve.
- Ugyanarra a levélre nem fut újra (költség); ha közben új levél jött, jelzi.
- **„OK – mindet elküldöm (N)”**: egy megerősítő lista a címzettekkel (Márk alapból BCC) → kiküldés a meglévő biztonságos úton, olvasottra állítás; a táblázatban „Válasz elküldve”.
- Az AI-költség a Beállításokban modellenként számolva.

## Creatorok fül: lista, sablonok, megkeresések (elkészült)

- **Navigáció:** alsó menü 5 füllel – Ma, Levelek, Projektek, Játékok (alnézet: Játékok / Asztalon – az Asztalon adatai változatlanok), Creatorok (alnézet: Lista / Megkeresések / Sablonok / Kampányok). **Vissza gomb** minden aloldalon: appon belül oda lép vissza, ahonnan jöttél; közvetlen megnyitásnál a szülőoldalra. A fő füleken nincs.
- **Lista:** új szűrők – műfaj, méretsáv (követők min–max, csatornánként, platformok összeadása nélkül), minimális medián nézettség, csak releváns videóval (játék / műfaj), aktív az utolsó 30 napban. „N creator a szűrésben”, **„Mind kijelölése (N szűrt)”**, **CSV-export** (Excel-barát: UTF-8 BOM, pontosvessző; csatornánként egy sor, a hiányzó adat üres cella, nem 0). A közönség összetételét egyik platform sem adja ki – ország / nyelv a csatorna saját megadása.
- **Kontaktok:** a creator adatlapján X / Instagram / Discord / TikTok / egyéb kontakt (nyilvánosan megadott, forrással); CSV-oszlopok: `x`, `discord`, `instagram_dm`, `contact_source`.
- **Sablonok (levélíró):** név, cél, nyelv, tárgy, szöveg; mezők gombbal beszúrva: {nev}, {csatorna}, {peldavideo}, {peldavideo_link}, {jatek}, {store_link}, {alairas}; előnézet mintaadattal. Hiányzó adat helyén „[[HIÁNYZIK: …]]” – amíg benne van, nem hagyható jóvá. Szövegmód: AI-tervezet (max. 20 egyszerre) / sablon szó szerint (AI nélkül, max. 200) / sablon + AI személyre szabás (max. 20; hiányzó adatnál nincs AI).
- **Megkeresések:** mindenki külön, szerkeszthető piszkozatot kap. Kimarad: tiltólistás, nyitott megkeresése van ehhez a játékhoz, 30 napon belül már ment neki, a választott csatornán nincs kontaktja. **Márk alapból sima másolatban (CC)**, levelenként levehető. Állapotok: piszkozat → jóváhagyva → sorban → küldés alatt → elküldve / sikertelen / ellenőrizendő → válaszolt.
- **E-mail küldés** (info@arctavia.games): egyenként vagy „Kijelöltek jóváhagyása és küldése (N)” egy megerősítéssel (címzettlista). A worker egyesével küldi, **napi legfeljebb 25** (`OUTREACH_DAILY_LIMIT`), levelek között 2–4 perc szünet; minden creator külön levelet kap (nincs közös címzettlista, nincs BCC). Sorból kivehető, amíg ki nem ment. Időtúllépésnél „ellenőrizendő” → visszaellenőrzés az elküldött levelek között; automatikus újraküldés nincs.
- **Más csatornák (X, Instagram, Discord, TikTok):** automatikus küldés nincs – az Instagram üzenet-API csak annak enged írni, aki előbb írt (24 órás ablak), az X üzenetküldő API-ja fizetős. Ezért: szöveg másolása + profil megnyitása gomb, utána „Elküldtem kézzel” (ugyanabban a nyilvántartásban).
- **Válasz:** a creator válasza (a megkeresés szálában vagy a címzett címéről) „válaszolt”-ra állítja, linkkel a levélre; a csapat saját levele (pl. Márk a CC-ben) nem számít. Csak kimenő, válasz nélküli megkeresés-szál nem kerül a Levelek közé. 7 nap válasz nélkül → „Emlékeztető-piszkozat” gomb (csak piszkozat).
- Leiratkozási mondat nincs (kézi gyűjtés, nem hírlevél); a tiltólista megmarad.

## Influencer-kereső (elkészült)

- **Creatorok → Keresés:** célhardver (VR / PC) + csatornák (YouTube, TikTok, Instagram, X, Twitch, sajtó / újságíró, egyéb: blog, podcast, kurátor) + nyelv (alap: angol) + találat csatornánként (alap: 30). Senkit nem keres meg, semmit nem küld.
- **Felderítés:** webes keresés csatornánként (max. 8 keresés), mint a piacelemzésnél; csak forrással igazolt jelölt marad (a forrás nélküliek számát kiírja). Két lépés: kutatás (citations + szó szerinti idézetek) → strukturálás → utólagos ellenőrzés.
- **Számok:** YouTube – hivatalos API (`YOUTUBE_API_KEY`): feliratkozók, utolsó 90 nap max. 20 videó átlag / medián nézettség, a csatornaleírásban közzétett e-mail; Twitch – hivatalos API (`TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`): követők, VOD-nézettség. Kulcs nélkül és TikTok / Instagram / X esetén: csak ha egy forrás szó szerint kiírja (az idézetben a név is szerepel, az érték egyezik) – „nem hivatalos” jelöléssel, forrás-linkkel, dátummal; különben „nem ismert” (nem nulla). Sajtó: olvasottság nem mérhető.
- **Elérhetőség:** csak a forrásban szereplő üzleti / sajtó kontakt (e-mail, kapcsolati oldal, közösségi profil), forrással; különben „nincs nyilvános elérhetőség”. Profil-link csak a csatorna saját domainjén; ha csak a névből képezhető: „nem ellenőrzött”.
- **Fontossági sorrend (0–100), csatornán belül:** relevancia 40 (forrással igazolt friss célhardveres tartalom; YouTube / Twitch mérésnél a címek aránya), elérés 35 (követő + nézettség log-skálán, csak azonos csatornán belül), aktivitás 15, nyelv 10; hiányzó adat nem nulla, adatbiztonság jelölve.
- **Kimenet:** rangsorolt lista csatornánként (Mind / csatorna), rendezés pontszám / követők / nézettség szerint, CSV-letöltés (Excel). Minden keresés dátummal mentve. Egyszerre egy keresés fut (háttérfolyamat, néhány perc); költség kb. 0,3–1 USD csatornánként (becslés; webes keresés $10 / 1000).
- **Ismétlődés:** alapból csak új jelöltek – akit egy korábbi keresésben már megtaláltunk (ugyanarra a csatornára és célhardverre), azt az AI-tól sem kérjük újra, a helyére újat keres; a kihagyottak száma látszik. Kapcsolóval („a korábban már megtaláltakat is mutassa”) ők is megjelennek, frissített számokkal, „már ismert · első találat dátuma” jelöléssel; az újak „ÚJ” jelölést kapnak. CSV-ben is.
- Tapasztalat a próbakeresésből (TikTok, VR, 2026-12-03): a TikTok-profiloldalak automatikusan nem tölthetők le (robots tiltás), a követőszám a keresőmotoros kivonatból és listaoldalakból (pl. Feedspot) idézhető; nézettség és aktivitás TikTokon nem mérhető.
- Demó (nincs AI-kulcs): csak „DEMÓ” feliratú mintaadat a felület kipróbálásához.

## Influencer-adatbázis: piacok, betöltés, ingyenes frissítés (elkészült)

- **Piacok:** VR (Meta Quest, PC VR), PS VR2, PC (nem VR) – kereséskor választható; az adatbázisban egy profil egyszer szerepel, az összes piac címkéjével.
- **Influencer-adatbázis** (Creatorok → Keresés → Influencer-adatbázis): minden keresés és betöltés egy listában, csatorna + profil szerint a legfrissebb adattal; szűrés piacra, csatornára, szövegre; rendezés pontszám / követők / nézettség / követő-növekedés szerint; CSV (Excel). A kapcsolat a profil korábbi soraiból is látszik.
- **Betöltés (admin):** a chatben gyűjtött, forrással ellenőrzött JSON – egy lista vagy több csatornás csomag (`{"csomag":[{hardware, channel, label, data}]}`). Csak forrással igazolt sor kerül be; link csak a csatorna saját domainjén, különben a felhasználónévből („nem ellenőrzött”); maszkolt e-mail „részleges” kapcsolatként.
- **Ingyenes frissítés** (gombnyomásra, háttérben, adagokban): YouTube és Twitch – hivatalos API (kulccsal); sajtó / podcast / hírlevél – a weboldal hírfolyama (RSS / Atom), AI nélkül: utolsó cikk / epizód dátuma. TikTok / Instagram / X: nincs ingyenes adatforrás – megjegyzés; frissítés a chatben gyűjtve, betöltéssel. A követőszám-változás látszik.
- **Felvétel a Creator-listába:** egyenként vagy mind; a forrással igazolt üzleti e-mail és az X / Instagram / Discord kontakt is átkerül; egy profil csak egyszer.

## AI-költségvédelem (javítás, 2026-12-05)

- **Ok:** decemberben a becsültnél jóval több AI-költség keletkezett (≈ 137 USD 5 nap alatt, 17 ezer sikertelen hívás). A háttérfeladatok (játékadatlap, összefoglaló, értékelés, követés, store-értékelés) AI-hiba után percenként újrapróbálták ugyanazokat a tételeket – rossz kimenetnél ez fizetős hívás volt –, és az elfogyott kredit után is ostromolták az API-t; az egyszeri előzmény-import utáni feldolgozásra nem volt összesített keret.
- **Havi AI-keret** (alap 80 USD; Beállítások → AI-költség és keret, csak admin): 100%-nál a háttérfeladatok, 120%-nál a kézzel indított funkciók is leállnak a hónap végéig vagy a keret emeléséig.
- **Vészfék:** elfogyott kredit / rossz kulcs / fizetési hiba után 30 percre minden AI-hívás szünetel, az adminok egyszer értesítést kapnak; „Feltöltöttem – indítás most” gomb.
- **Tételenkénti visszalépés:** hibás tételt 5, 10, 20… percenként (max. 12 óra) próbál újra, 5 hiba után feladja; új levél a szálban új próbát indít.
- **Költés feladatonként** (e hónap) a Beállításokban.
