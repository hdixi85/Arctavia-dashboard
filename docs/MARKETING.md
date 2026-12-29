# Heti marketingcsomag

**A posztokat ember teszi ki – egy kivétellel.** A csomagot a Claude írja, ember hagyja jóvá. Csak YouTube-videó mehet ki magától, és az is csak akkor, ha az admin vagy a felelős marketinges a videót külön jóváhagyta, és annál a játéknál bekapcsolta (Videók → „Kitétel módja”). Részletek: `VIDEOTAR-BEALLITAS.md`.
(Dani döntése, 2026-12-22: az első játéknál, a COVR-nál minden poszt emberi jóváhagyással és kézi kitétellel megy. Automatikus kitétel csak új, külön döntés után.)
(Dani új döntése, 2026-12-29: „Igen, csak az általam jóváhagyott videó mehessen ki”. Utána: „A marketinges is engedelyezhet videot”. A megvalósítás leírása: `VIDEOTAR-BEALLITAS.md`.)

Hol: alsó menü → Marketing → **Heti csomag**. Csak Admin és Csapattag látja.

## Egyszeri beállítás játékonként
1. **Profil**: célközönség, hangnem, miért egyedi, csatornák, heti darabszám. Az üres mezőkhöz a Claude javaslatot ír a bolti oldal (Steam, vagy csak Questen lévő játéknál a Meta-oldal másolata) alapján.
2. **Elfogadott állítások**: szám, dátum és ajánlat (akció, kulcs stb.) csak innen – vagy nyilvánosnak jelölt naptári eseményből – kerülhet posztba. A Claude javaslata magától soha nem lesz elfogadva.
3. **„Jogunk van a játékot reklámozni”**: csak admin kapcsolja.
4. **Anyagok**: videó / kép linkje; a „Felhasználhatjuk” kapcsoló nélkül nem használható. YouTube- és TikTok-poszt videó nélkül nem hagyható jóvá. A fájlt az app nem tárolja.
5. **Aktiválom**.

## Saját játékaink a listában
A stúdió játékai maguktól a listába kerülnek „Nem indult” állapotban. Amíg admin meg nem nyomja a **Marketing indítása** gombot, a Claude nem dolgozik rajtuk.
Indítás után a Claude javaslatot ír a profil üres mezőibe; a jogot, az állításokat és az **Aktiválom** gombot továbbra is ember kezeli.

## Heti menet
| Mikor | Mi történik |
|---|---|
| csütörtök 7:00-tól | az app kéri a következő heti csomagot; a Claude a következő munkanapi futásában megírja (gombbal hamarabb is kérhető) |
| ha kész | értesítés a felelősnek (ha nincs felelős: az adminoknak), Ma oldal 📣 |
| jóváhagyás | egy gomb az egész csomagra; posztonként: Átírom, Javítást kérek, Kihagyom |
| vasárnap 18:00 után | egy emlékeztető, ha még nincs jóváhagyva |
| a poszt idejében | „Ki kell tenni” értesítés → Szöveg másolása → kitétel → **Kitettem** + a poszt linkje |
| 48 óra után | a ki nem tett poszt „Elmaradt” (a link utólag is rögzíthető) |
| 1 / 3 / 7 / 14 / 30 nap | a poszt számai a Tartalmak naplóból; a következő csomaghoz a Claude megkapja őket |

Jóváhagyni az admin és a játék felelős marketingese tud.

## Amit az app ellenőriz
- szám, évszám, negyedév, hónap forrása; a bolti leírásból szám átvehető, dátum nem (elavult lehet);
- ígéret / ajánlat, tiltott szavak, embargó, kitöltetlen rész, szöveghossz, cím, közösség (Reddit);
- heti darabszám, csatornánként naponta legfeljebb egy poszt, ismételt szöveg;
- publikálási jog, anyag joga, aktív profil, időpont.

A **tartalmi igazságot** (pl. egy játékmechanika leírását) szó szerint nem tudja ellenőrizni – ezért kell az emberi jóváhagyás.
Ha a Claude csomagja szabályt sért, az egész csomag visszamegy hozzá az okokkal.

Minden jóváhagyásról változtathatatlan jegyzék készül (posztok pontos szövege, ideje, linkje, anyaga, ujjlenyomattal). Ha egy jóváhagyott poszt
megváltozik, azt az egyet újra jóvá kell hagyni. Ha a jóváhagyás óta gond lett (embargó, visszavont jog, szüneteltetett profil), az app „Ne tedd ki” jelzést ad.

## Műszaki
Migráció 114; `src/lib/marketing-plan-shared.ts` (szabályok), `src/lib/marketing-plan.ts`, `/api/marketing/*`, `/api/ingest/marketing`, pendingben `marketingPackages`,
worker `pilotTick` / `marketingTick`. A saját eladási adat (bizalmas) nem kerül a Claude marketing-feladatába.
