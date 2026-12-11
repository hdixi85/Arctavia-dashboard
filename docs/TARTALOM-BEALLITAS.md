# Kiment tartalmak – automatikus számok beállítása

A **Játékok → Tartalmak** fülön minden kiment poszt felvehető linkkel. A számokat (nézés, lájk, komment…)
az app csak a platform **hivatalos** felületéről tölti le, vagy kézzel lehet beírni. Nincs scraping, nincs megkerülés.
Amit nem tudunk, az „—” marad, nem 0.

Titok (kulcs, token) **soha** nem kerül a repóba vagy a chatbe: csak a Render **Environment** fülére.

| Platform | Most | Mi kell az automatikus számokhoz |
|---|---|---|
| YouTube | automatikus, ha van kulcs | Google API-kulcs (lent, 1. pont) |
| TikTok | kézi | TikTok for Business fiók + jelentkezés az Accounts API-ra (2–3 munkanap bírálat) |
| Instagram | kézi | Üzleti/creator fiók, Facebook-oldalhoz kötve + céges Meta-app |
| Facebook | kézi | Ugyanaz a Meta-app (oldal-kulcs) |
| Reddit | kézi | A Reddit 2026-10-31 óta nem ad új API-hozzáférést → kézi vagy Reddit Pro export |
| X | kézi | Fizetős fejlesztői fiók (saját poszt olvasása 0,001 $ / poszt) |
| Discord | kézi | Saját bot a saját szerveren (nézettséget a Discord nem ad) |

A TikTok, Meta, X és Discord automatikus letöltése **még nincs megírva**. Akkor építem meg, ha a hozzáférés megvan.

---

## 1. YouTube API-kulcs (kb. 5 perc)

A kulcs ingyenes. A napi keret 10 000 egység; egy letöltés 50 videónként 1 egység, így bőven elég.
Ugyanez a kulcs kell majd a creator-kereséshez is.

1. Nyisd meg: https://console.cloud.google.com/ (a céges Google-fiókkal).
2. Felül a projektválasztóban: **New project** → név: `arctavia-desk` → **Create**.
3. Bal menü: **APIs & Services → Library** → keresd: `YouTube Data API v3` → **Enable**.
4. **APIs & Services → Credentials → + Create credentials → API key**. Másold ki a kulcsot (a chatbe ne írd be).
5. A kulcsnál: **Edit API key → API restrictions → Restrict key** → csak a `YouTube Data API v3` legyen bejelölve → **Save**.
6. Render → `arctavia-desk` (web) → **Environment** → **Add** → név: `YOUTUBE_API_KEY`, érték: a kulcs → **Save**.
7. Ugyanez a **`arctavia-desk-worker`** szolgáltatásnál is: a letöltés a workerben fut.

**Ellenőrzés:** Tartalmak fül → „Automatikus számok platformonként” → a YouTube-nál ez áll: **automatikus**.
Másnap reggelre a felvett YouTube-videóknál megjelennek a számok.

**Saját csatorna (nem kötelező):** ugyanott írd be a csatornát (`@nev` formában) → **Csatornák mentése**.
Ezután az új feltöltések naponta maguktól bekerülnek a listába. A játékot ember választja ki hozzájuk.

---

## 2. Instagram + Facebook (Meta) – amit előre el lehet intézni

A hivatalos leírás szerint ez kell:
- az Instagram-fiók legyen **üzleti** (Business) vagy **creator** fiók, és legyen összekötve az Arctavia Facebook-oldalával;
- egy **céges Meta-app** (developers.facebook.com). Ha csak a saját céges fiókjainkat olvassuk, App Review nem kell;
  céges ellenőrzés (Business Verification) kellhet;
- egy **nem lejáró kulcs** (System User token) a Meta Business Suite-ban.

Ha ezek megvannak, szólj, és együtt beállítjuk; utána megírom a letöltést.

## 3. TikTok

A hivatalos leírás szerint ez kell:
- egy **TikTok for Business** fiók;
- jelentkezés a **TikTok API for Business – Accounts API** hozzáférésre. Céges e-mail kell, a bírálat 2–3 munkanap.
  Belső használatra kifejezetten engedélyezett;
- a fiók tulajdonosának egyszeri jóváhagyása (belépés). A kulcs naponta, a frissítő kulcs évente újul. Ezt az app intézi majd.

## 4. X (Twitter)

Fizetős, használat szerint: a saját poszt számainak olvasása 0,001 $ / poszt. Döntés kérdése, kell-e.

## 5. Discord

Egy saját bot a saját szerveren: reakciók és válaszok száma. Nézettséget a Discord nem ad.

## 6. Reddit

A Reddit 2026-10-31 óta nem fogad új API-kérelmet (a hozzáférést 2027 márciusától szűkíti).
A számok kézzel vagy a Reddit Pro exportjából vihetők fel. Ezt a forrást csak keresési kivonatból láttam, ezért bizonytalanabb.

---

## Havi elemzés

**Saját eladási adatok → Havi elemzés.** Bizalmas, csak admin látja.

- Az app kiszámolja a hónap tényeit: Steam-eladás, kívánságlista, kiment tartalmak.
- A szöveget a chat (Claude) írja meg.
- Az app ellenőrzi, hogy a szövegben minden szám a tényekből jön; ami nem onnan jön, azt elutasítja.
- **Próba-elemzés** bármikor kérhető.
- A **hivatalos havi elemzés** minden hónap 2-án (ha hétvége, az utána következő hétfőn) reggel (6 óra után) készül az előző hónapról, értesítéssel.
- Ok-okozatot nem állít: a tartalom és az eladás együttmozgása nem bizonyítja, hogy a tartalom okozta.
