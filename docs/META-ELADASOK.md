# Meta Quest-eladások: egy kattintás az appban

**Csak admin látja.** Az app Meta-jelszót nem kér és nem lát. A letöltést a te gépeden, a te belépett böngésződben futó bővítmény végzi.

## Egyszeri beállítás (Windows, Chrome vagy Edge)
1. A gépeden, a szokásos böngésződben nyisd meg: Arctavia Desk → Beállítások → Saját eladási adatok → „Meta Quest-eladások (napi)”.
2. Írd be röviden, kitől és mire kaptatok engedélyt a Metától, majd kapcsold be az „Meta-letöltés a gépemről” kapcsolót.
3. „Töltsd le a bővítményt” → a letöltött fájlon jobb gomb → „Az összes kibontása”. A kibontott mappát később ne töröld.
4. Új lapon nyisd meg: `chrome://extensions` (Edge: `edge://extensions`). Jobb felül kapcsold be a „Fejlesztői módot”, majd „Kicsomagolt bővítmény betöltése”, és válaszd ki a kibontott mappát.
5. Az Arctavia oldalát töltsd újra, és nyomd meg az „Összekapcsolás” gombot.
6. Nyisd meg a Meta fejlesztői oldalát → Organization → Financial Reports. Frissítsd az oldalt, majd töltsd le egyszer a legfelső (folyó havi) „Monthly Report (.csv)” jelentést. A bővítmény ebből megtanulja, és a fájlt rögtön be is küldi.

## Utána
- Az „↻ Eladások frissítése” gomb (Ma → Saját eladások, vagy Saját eladási adatok) a Steamet és a Metát is lehozza. Telefonról is jó, ha a géped és rajta a böngésző fut.
- Alapból csak a gombra fut. Ha szeretnéd, a „Naponta egyszer magától is” kapcsolóval 10 óra után gombnyomás nélkül is lefut.
- Egy fájlban a cég összes játéka benne van, nem kell játékonként letölteni.
- Régebbi hónapok: a havi ZIP-et kézzel is feltöltheted („Meta-fájl feltöltése kézzel”). Ugyanaz a nap nem duplázódik.

## Ha nem megy
- **„A Meta újra belépést kér”**: lépj be a Meta oldalán, majd nyomd meg újra. A bővítmény belépést vagy ellenőrző kódot nem kerül meg.
- **„Nem találtam a letöltés gombot”**: megváltozott a Meta oldala. Töltsd le ott egyszer kézzel, abból újra megtanulja.
- **„A gépedre vár”**: a gép vagy a böngésző nincs elindítva.

## Mit jelentenek a számok
- **Nettó**: adó nélkül, a Meta jutaléka előtt – így vethető össze a Steam nettójával. Mellette látszik, mennyi jut nektek a jutalék után.
- A darabban a játékon belüli vásárlás is benne van: a Meta jelentése nem választja szét.
- A jelentésben név nincs, csak azonosító. Ha az app nem ismeri fel, egyszer ki kell választani a játékot.

## Biztonság
- A bővítmény csak az Arctavia oldalához, a `developers.meta.com`-hoz és a Meta letöltési címeihez fér hozzá. Sütit, jelszót, beírt szöveget nem olvas.
- Csak azt a fájlt küldi el, amelyik tényleg a Meta napi pénzügyi jelentése. Módosító gombot (törlés, mentés, fizetés stb.) nem tanul meg.
- A kulcsa csak feltöltésre jó, és a „Leválasztás” gombbal bármikor visszavonható. Fizetési azonosítót az app nem tárol.
- Fejlesztőnek: `extension/meta-eladasok`, `src/lib/meta-sales.ts`, `src/lib/own-data/meta-daily.ts`; próba: `npm run e2e:bovitmeny`.
