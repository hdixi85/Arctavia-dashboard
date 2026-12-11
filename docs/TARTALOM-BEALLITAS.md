# Kiment tartalmak – automatikus számok beállítása

A **Játékok → Tartalmak** fülön minden kiment poszt felvehető linkkel. A számokat (nézés, lájk, komment…)
az app csak a platform **hivatalos** felületéről tölti le, vagy kézzel lehet beírni. Nincs scraping, nincs megkerülés.
Amit nem tudunk, az „—” marad, nem 0.

Titok (kulcs, token) **soha** nem kerül a repóba vagy a chatbe: csak a Render **Environment** fülére.

| Platform | Automatikus letöltés | Mi kell hozzá (Render → Environment, web + worker) |
|---|---|---|
| YouTube | kész | `YOUTUBE_API_KEY` (1. pont) |
| Facebook | kész, a kulcsra vár | `META_ACCESS_TOKEN` + `META_PAGE_ID` (2. pont) |
| Instagram | kész, a kulcsra vár | ugyanaz a Meta-kulcs; üzleti Instagram a Facebook-oldalhoz kötve (2. pont) |
| Discord | kész, a kulcsra vár | `DISCORD_BOT_TOKEN` (4. pont) |
| X | kész, a kulcsra vár | `X_BEARER_TOKEN` – fizetős (5. pont) |
| TikTok | még nincs | TikTok for Business + Accounts API jelentkezés (3. pont) |
| Reddit | nem lehet | a Reddit 2026-10-31 óta nem ad új API-hozzáférést → kézi |

Amíg egy platformnak nincs kulcsa, ott a számokat kézzel lehet beírni.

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

## 2. Facebook + Instagram (Meta)

Mit tölt le (Graph API v27.0, hivatalos leírás alapján):
- **Facebook-bejegyzés:** nézés (`post_media_view`), egyedi nézők, reakciók, kommentek (válaszokkal együtt), megosztások.
- **Instagram-poszt / reel:** nézés, elérés, lájk, komment, megosztás, mentés.
  Albumnál a nézés/elérés nem elérhető → ott csak a lájk és a komment jön.

Ami kell:
1. Az Instagram-fiók legyen **üzleti** (vagy creator) fiók, és legyen összekötve az Arctavia Facebook-oldalával.
2. Egy **céges Meta-app** (developers.facebook.com), a saját oldalunkhoz. Ha csak a saját céges fiókjainkat olvassuk, App Review nem kell;
   céges ellenőrzés (Business Verification) kellhet.
3. Egy kulcs ezekkel a jogokkal: `pages_show_list`, `pages_read_engagement`, `read_insights`, `instagram_basic`, `instagram_manage_insights`.
4. A Facebook-oldal azonosítója (szám).

Render (web + worker): `META_ACCESS_TOKEN` = a kulcs, `META_PAGE_ID` = az oldal azonosítója.
Ha az Instagramhoz külön kulcs kell: `META_IG_ACCESS_TOKEN` (nem kötelező).

**Ellenőrzés:** Tartalmak → „Automatikus számok platformonként” → **Meta-kapcsolat ellenőrzése**. Lépésenként megmutatja, mi működik.
A Meta leírása nem dönti el egyértelműen, hogy az Instagramhoz melyik kulcstípus kell (felhasználói vagy oldal-kulcs).
Ezt az első ellenőrzés mutatja meg; ha valami piros, együtt megnézzük.

## 3. TikTok

A hivatalos leírás szerint ez kell:
- egy **TikTok for Business** fiók;
- jelentkezés a **TikTok API for Business – Accounts API** hozzáférésre. Céges e-mail kell, a bírálat 2–3 munkanap.
  Belső használatra kifejezetten engedélyezett;
- a fiók tulajdonosának egyszeri jóváhagyása (belépés).

A letöltést akkor írom meg, ha a hozzáférés megvan.

## 4. Discord (ingyenes)

Mit tölt le: reakciók száma, és ha az üzenetből szál nyílt, a szál válaszainak száma. Nézettséget a Discord nem ad.

1. https://discord.com/developers/applications → **New Application** → név: `Arctavia Desk`.
2. **Bot** fül → **Reset Token** → másold ki (a chatbe ne írd be).
3. **OAuth2 → URL Generator**: Scopes: `bot`; Bot Permissions: **View Channels** és **Read Message History**.
   A kapott linkkel add hozzá a botot az Arctavia szerveréhez.
4. Render (web + worker): `DISCORD_BOT_TOKEN` = a kulcs.

A Tartalmak fülön a Discord-üzenet linkje kell (üzenet → … → „Üzenet linkjének másolása”).

## 5. X (fizetős)

A hivatalos árlista szerint az X használat alapján számláz: egy poszt lekérése **0,005 $**
(egy UTC-napon belül ugyanaz a poszt csak egyszer számít). Az árak változhatnak.

Költségkorlát az appban:
- naponta legfeljebb **50 poszt**, és csak a 90 napnál fiatalabbak;
- így legfeljebb kb. 0,25 $ / nap (kb. 7,5 $ / hónap);
- a keret állítható: `X_DAILY_MAX_POSTS`.

Mit tölt le: megjelenítések, lájk, válasz, újraposztolás, könyvjelző (`public_metrics`).

Render (web + worker): `X_BEARER_TOKEN` = az X fejlesztői app „Bearer Token”-je.
Előtte döntés kell, hogy megéri-e.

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
