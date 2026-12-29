# Videók: heti ötlet, pontozás kiposztolás előtt, tanulás

**A videót ti készítitek és ti töltitek fel.** Az app nem vág videót, és csak azt teszi ki (YouTube-ra), amit az admin vagy a játék felelős marketingese jóváhagyott. A feltöltés, a kitétel és az eredmény leírása: `VIDEOTAR-BEALLITAS.md`.
(Dani döntése, 2026-12-23: először a csapat készíti a videókat, a Claude a régiekből tanul. Próbavágás csak külön kérésre, éles gépi vágás csak külön engedéllyel.)

Hol: Marketing → **Heti csomag** → a játék → **Videók**. Csak Admin és Csapattag látja.

## 1. Régi videók (ebből tanul)
1. Tegyétek a videófájlt Dropboxba (vagy Google Drive-ra, „Bárki, akinél megvan a link”).
2. „Régi videó felvétele”: név, a **fájl** linkje, a kitett poszt linkje, dátum, mai számok. Amit nem tudtok, maradjon üres.
3. Platformonként **legalább 5** videó kell, jól és gyengén sikerült is. Ennél kevesebbnél az app nem von le következtetést.
4. Kommenteket csak admin másolhat be (név nélkül). Az átnézés után törlődnek, legkésőbb 30 nap múlva.

A posztlink önmagában nem elég: a TikTok- vagy YouTube-oldalról az app nem tölt le videót.

## 2. Heti videóötlet
Csütörtök 7:00-tól az app kér egyet a következő hétre (gombbal hamarabb is). Benne van: mit vegyetek fel, hogyan kezdődjön, milyen hosszú legyen, jelenetek.
Kiírja, hogy a saját számaitokra épül-e, vagy még csak általános elvre. Gombok: Felvesszük · Másikat kérek · Nem kell.

## 3. Pontozás kiposztolás előtt
„Videók feltöltése” (vagy „Új videó pontozása” → fájl linkje) + platform. A Claude a következő munkanapi futásában megnézi (futásonként legfeljebb 2 videó).

| Szempont | Pont |
|---|---|
| Első 2 másodperc | 15 |
| Rögtön érthető, mitől más a játék | 15 |
| Vágás és ritmus | 15 |
| Valódi, hihető játékmenet | 15 |
| Telefonon jól látható | 10 |
| Hang, felirat, cím | 10 |
| Érzelmet vagy beszélgetést vált ki | 10 |
| Illik a platformhoz, van felszólítás | 10 |

80-tól **Mehet**, 60–79 **Javítás után mehet**, 60 alatt vagy súlyos hibánál **Még ne menjen ki**. Mellé időkódos javítási lista jár.
Ez tanács: a posztot így is, úgy is ember hagyja jóvá, az app nem tiltja le. „Kész a javított változat” → az újat az előzőhöz méri.

## 4. Mi működött eddig?
- Platformonként külön; a középső videó nézettsége az alap. Összehasonlítás csak akkor, ha mindkét oldalon van legalább 3 videó.
- 7 napos számból dolgozik, ha van elég; különben a legalább 28 napos videók mai állásából. A kettőt nem keveri.
- Ez **együttjárás, nem bizonyíték**.

## Műszaki
Migráció 115; `src/lib/marketing-video-shared.ts` (szabályok), `src/lib/marketing-video.ts`, `src/lib/marketing-video-data.ts`, `/api/marketing/games/[id]/videos|ideas`,
`/api/marketing/videos/[id]`, `/api/marketing/ideas/[id]`, `/api/ingest/videos`, pendingben `marketingVideos`, worker `videoTick`. A linkkel megadott fájlt az app nem tárolja; a feltöltött videó a videótárba (R2) kerül.
Az app ellenőrzi: időkód a videón belül, mérések egyezése, pontkeret, szám / ígéret / tiltott téma forrása, szó szerinti komment-idézet; három hibás átnézés után ember elé kerül.
