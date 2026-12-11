# Mély creator-felderítés – beállítás és működés

Hol: **Creatorok → Keresés → „Mély felderítés – hivatalos API, ingyenes”** (Admin és Csapattag indíthatja).

## Mit csinál
- **YouTube:** a megadott kulcsszavakra keres videókat (utolsó 90 nap). Jelölt csak az a csatorna lehet, amelynek videócíme a célhardverre utal
  (pl. „Quest”, „VR”, „PSVR2”). Ez a videó lesz a „releváns tartalom”, linkkel és dátummal.
  Utána a hivatalos API-ból jön a feliratkozószám és a legutóbbi videók nézettsége.
- **Twitch:** a megadott játékkategóriák elmúlt havi legnézettebb VOD-jait és az éppen futó élő adásokat nézi.
  A kategória nevének pontosan egyeznie kell. Amelyik nem létezik, azt kihagyja, és jelzi.
- **Cél csatornánként (Dani döntése):** VR 100 / PS VR2 50 / PC 100. A cél kétszereséig gyűjt, ebből a pontozás szerinti legjobbak kerülnek
  az Influencer-adatbázisba. A pontozás ugyanaz, mint a többi találatnál (relevancia, elérés, aktivitás, nyelv).
- **Senkit nem keres meg**, AI-t nem használ, nem kerül pénzbe.
- **YouTube-kereszthivatkozás:** a TikTok-, Instagram- és X-profiloknál megkeresi az azonos felhasználónevű YouTube-csatornát.
  - **Megerősített** csak akkor lesz, ha a YouTube-csatorna leírása a profil linkjére hivatkozik (pl. `tiktok.com/@nev`).
    Ekkor a YouTube-számok is megjelennek.
  - Ha csak a név egyezik: „nem megerősített”, szám nélkül.
  - Ha nincs ilyen csatorna: „nem találtunk”.
  - 30 naponként újraellenőriz.

## YouTube-keret (hivatalos: developers.google.com/youtube/v3/determine_quota_cost, ellenőrizve 2026-12-11)
- Alap napi keret: **100 keresés** (külön keret), és **10 000 egység** minden más hívásra. A csatorna-, a lejátszási lista- és a videólekérés 1-1 egység.
- A keret **csendes-óceáni éjfélkor** áll vissza (Budapesten reggel 9-kor; csak az óraátállítás körüli 1–3 hétben, amikor az USA és Európa még nem egyszerre állít, 8-kor).
- Az app ebből alapból ennyit használ:

  | Mire | Alapérték | Átírható (Render env, web + worker) |
  |---|---|---|
  | Felderítés: keresés | napi 80 | `YOUTUBE_DISCOVERY_DAILY_SEARCHES` (0–100) |
  | Felderítés: mérés | napi 4000 egység | `YOUTUBE_DISCOVERY_DAILY_UNITS` (0–9000) |
  | Kereszthivatkozás | napi 1000 egység | `YOUTUBE_XREF_DAILY_UNITS` (0–5000) |

- A maradék a Tartalmak fül és a Creatorok mérése. Ha a keret elfogy, a felderítés megáll, és másnap magától folytatja.
  Nagy célnál (100 csatorna) ez 1–2 napig is eltarthat.

## Kulcsok
### YouTube
`YOUTUBE_API_KEY` – ugyanaz a kulcs, mint a Tartalmak fülnél. Lépések: `docs/TARTALOM-BEALLITAS.md`, 1. pont.

### Twitch (hivatalos: dev.twitch.tv/docs/authentication/register-app, ellenőrizve 2026-12-11)
1. Lépj be a https://dev.twitch.tv/console oldalra a Twitch-fiókoddal.
   Kell hozzá ellenőrzött e-mail cím és **kétlépcsős azonosítás (2FA)**: https://www.twitch.tv/settings/security.
   A bekapcsolás után frissítsd a konzolt.
2. **Applications** fül → **Register Your Application**.
3. Töltsd ki az űrlapot:
   - **Name:** egyedi név, pl. „Arctavia Desk”.
   - **OAuth Redirect URLs:** `http://localhost:3000`, majd **Add**. Az app nem használ bejelentkezést, a mező csak kötelező.
   - **Category:** válassz egyet.
   - Ha az űrlap kéri a **Client Type**-ot, válaszd ezt: **Confidential**. A szerveroldali kulcskéréshez ez kell.
4. **I'm not a robot** → **Create**.
5. Az **Applications** fülön az app mellett: **Manage**. Másold ki a **Client ID**-t, majd **New Secret** → másold ki a titkot.
   Ha később új titkot kérsz, a régi érvénytelen lesz.
6. Renderben (web + worker szolgáltatás, Environment) add hozzá ezt a kettőt: `TWITCH_CLIENT_ID` és `TWITCH_CLIENT_SECRET`.
   A titok **soha** nem kerül a repóba.

Az app a Twitch szerverek közötti kulcskérését használja (client credentials): felhasználói bejelentkezés nem kell.
A követőszámot a Twitch esetleg nem adja ki ilyen kulccsal (a leírás erről nem szól egyértelműen). Ekkor a követőszám „nem ismert” marad,
a VOD-nézettség viszont megjelenik.

## Kulcsszavak és kategóriák
Az alapértékek csak javaslatok, indítás előtt átírhatók.

| Célhardver | YouTube-kulcsszavak (alap) | Twitch-kategóriák (alap) |
|---|---|---|
| VR | Meta Quest 3 gameplay, new VR games, VR game review, VR shooter gameplay, PCVR gameplay, SteamVR new games | Beat Saber, Gorilla Tag, Half-Life: Alyx, Blade & Sorcery, Pavlov, Hot Dogs, Horseshoes & Hand Grenades |
| PS VR2 | PSVR2 gameplay, PS VR2 review, PSVR2 new games, PlayStation VR2 games | Horizon Call of the Mountain |
| PC | indie game review, new Steam games, PC indie gameplay, Steam Next Fest demo, hidden gem indie games | – (túl tág; ha kell, írj be hasonló játékokat) |
