# Videótár és YouTube-kitétel beállítása

Két dolgot kell egyszer bekötni: a **tárhelyet** (ide kerülnek a feltöltött videók) és a **YouTube-csatornát** (ide teszi ki az app).
Kulcsot soha ne írj chatbe, levélbe vagy a kódba: csak a Renderbe.

## 1. Tárhely (Cloudflare R2)

1. Belépés: dash.cloudflare.com → bal oldalt **R2** → fizess elő rá (10 GB-ig ingyenes; fölötte 0,0185 USD / GB / hó – a letöltés ingyenes – 2026-12-29-i állapot).
2. **Create bucket** → név: `arctavia-videok` → Location: **Specify jurisdiction → European Union (EU)** → Create. (A helyet később nem lehet átállítani.)
3. Vissza az R2 főoldalára → **Account Details** → *API Tokens* mellett **Manage** → **Create Account API token**
   → jog: **Object Read & Write** → csak az `arctavia-videok` vödörre → Create. Itt látod az **Access Key ID** és a **Secret Access Key** értéket (a titkos kulcsot csak most!).
4. Render → `arctavia-desk` (web) → **Environment** → vedd fel ezt a négyet, majd ugyanezt az `arctavia-desk-worker` szolgáltatásnál is:

   | Név | Érték |
   |---|---|
   | `R2_ACCOUNT_ID` | a Cloudflare-fiók azonosítója (Account ID, 32 jel) |
   | `R2_ACCESS_KEY_ID` | Access Key ID |
   | `R2_SECRET_ACCESS_KEY` | Secret Access Key |
   | `R2_BUCKET` | `arctavia-videok` |

5. App → **Beállítások → Marketing → Videótár** → „Engedély a böngészős feltöltéshez (CORS)” → **Másolás**.
   Cloudflare → R2 → a vödör → **Settings → CORS Policy → Add CORS policy → JSON** fül → beillesztés → **Save**.
6. Az appban: **Kapcsolat ellenőrzése**. Ha „Működik”, kész.

## 2. YouTube-csatorna

1. console.cloud.google.com → az a projekt, amelyet a Gmailhez használunk → **APIs & Services → Library** → „YouTube Data API v3” → **Enable**.
2. **Credentials** → a meglévő OAuth-kliens → *Authorized redirect URIs* → **Add URI** → az a cím, amelyet az app kiír (Beállítások → Marketing → YouTube-csatorna) → Save.
3. **OAuth consent screen / Audience**: az állapot legyen **In production**. „Testing” állapotban a kapcsolat 7 naponta lejár.
4. App → Beállítások → Marketing → YouTube-csatorna → **Összekapcsolom** → azzal a Google-fiókkal, amelyiké a csatorna → **mindkét jogot** pipáld be.

Az app így feltölteni tud, és a csatorna adatait olvassa. Törölni, átírni, kommentelni ezzel a joggal nem tud.

## Hogyan működik?

- **Feltöltés:** Marketing → a játék → Videók → „Videók feltöltése”. Telefonról is, egyszerre több, videónként legfeljebb 400 MB.
- **Átnézés:** a Claude az ütemezett futásaiban nézi meg, hetente legfeljebb 10 saját videót; a többi sorban vár. A játék versenytársainak Steam-trailereihez is hozzáméri.
- **Jóváhagyás:** az admin vagy a játék felelős marketingese (Marketing → a játék → Profil → „Felelős marketinges”; csak admin állítja). E nélkül semmilyen módban nem megy ki videó. Amit az admin elutasított, azt csak ő engedheti ki. Ha a marketinges jóváhagy valamit, az admin értesítést kap; gombbal kitenni csak admin tud, de a „heti csomag szerint” és az „Automatikusan” módban a marketinges jóváhagyása után is magától kimegy. Ha a döntés más, mint a Claude-é, indokot kér: ebből látszik, mennyire bízhatunk az ítéletében (mérce: 20 videó, 90%, egyetlen súlyos tévedés sem).
- **Kitétel módja játékonként:** „Csak gombra” (alap) · „A jóváhagyott heti csomag szerint” · „Automatikusan” (naponta legfeljebb egy, a bekapcsolás után jóváhagyott videó).
- **Az app csak YouTube-ra tesz ki.** Más helyre (Instagram, TikTok, Reddit, X, Discord, Facebook) előkészíti a szöveget és a linket, ember teszi ki, és bemásolja a poszt linkjét.
- **Közvetlenül kitétel előtt** újra ellenőrzi: jóváhagyás, változatlan fájl, jogok, embargó, lejárt akció, forrás nélküli szám, napi határ, vészleállítás.
- **Ha megszakad**, ugyanott folytatja. Ha nem tudni, hogy kint van-e, nem próbálja újra magától (kétszer menne ki), hanem megkér, hogy nézd meg.
- **Vészleállítás:** Beállítások → Vészleállítás → „Videók kitétele”.
- **Törlés:** a videófájl a kitétel után 90 nappal, a listáról levett videóé 30 nap után törlődik a tárhelyről. A YouTube-on lévőt az app nem törli.

## Eredmény

- Nézés, kedvelés, komment: a Tartalmak méréseiből (YouTube-hoz `YOUTUBE_API_KEY` kell, lásd `TARTALOM-BEALLITAS.md`).
- **Steam:** Steamworks → UTM Analytics → CSV letöltése (a teljes időszakra) → a Videók fülön feltöltés. A poszt linkjében egyedi jel van (`utm_content`), ebből tudjuk, melyik videó hozta.
- **Meta:** Developer Dashboard → az app → Growth → Short Links: készíts egy rövid linket, és a „Kiteszem” űrlapon add meg. Később a táblázat (TSV) exportja ugyanott feltölthető.
- A letöltött fájlok oszlopneveit egyik hivatalos leírás sem adja meg. Ha az app nem ismeri fel, kiírja, mit látott; akkor igazítani kell a beolvasót (`src/lib/video-results.ts`).
- „A kitétel utáni 3 napban…” – a napi kívánságlista / eladás változása. Együttjárás, nem bizonyíték.
- A bolti és eladási számokat csak admin látja. A Claude ezekből csak arányt kap, darabszámot és összeget nem.
