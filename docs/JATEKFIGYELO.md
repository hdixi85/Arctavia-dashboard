# Játékfigyelő

Hol: **Játékok → Játékfigyelő** (Admin és Csapattag). Játékonként egy kártya: mi változott, mit dicsérnek, mi a baj.

## Honnan jönnek az adatok
| Forrás | Mikor | Kell hozzá |
|---|---|---|
| Steam-értékelések (a Claude elemzi, idézettel) | hetente | semmi |
| Webes említések (a Claude keres, az app ellenőriz) | hetente | semmi |
| Social oldal kommentjei | ahogy bekerülnek | – |
| YouTube-videók a játékról | hetente 1 keresés játékonként | `YOUTUBE_API_KEY` a Renderben (web + worker) |
| TikTok, Reddit, Meta bolti értékelés | kézzel, bemásolva | – |

## Szabályok
- Idézet csak akkor kerül be ellenőrzöttként, ha az app az oldalon szó szerint megtalálta, és az oldal megnevezi a játékot.
- Amit az app nem nyithat meg (pl. Reddit, YouTube, TikTok találat), az „keresőből, nem ellenőrzött” jelölést kap.
- Bolti, saját és statisztikai oldal nem számít véleménynek. Az összefoglalóban nem lehet olyan szám, amely az idézetben nincs.
- „Nem rólunk szól”: eltűnik, és nem jön vissza.
- A YouTube-ról jött adat 30 nap után törlődik (YouTube-szabályzat).
- Az app semmire nem válaszol, és nem posztol.

## Melyik játékot figyeli
A marketingprofillal rendelkező játékok maguktól bekerülnek. Másikat: „+ Másik játékunk figyelése”. Leállítás a kártya alján; a leállított magától nem jön vissza.
