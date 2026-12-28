# Slack bekötése a játékteszteléshez (8. fejezet, D2)

Csak akkor kezdd el, ha a D1 + D2 már élesben van (összevonás a `main`-be), mert a Slack az élő címeket ellenőrzi.
Titok (token, aláíró titok) **soha** nem kerül a repóba, chatbe vagy az appba – csak a Render beállításaiba.

## 1. A Slack-alkalmazás létrehozása (kb. 5 perc, számítógépen)
1. Nyisd meg: https://api.slack.com/apps?new_app=1
2. Válaszd a leírófájlból (manifest) létrehozást („by pasting a manifest”).
3. Válaszd ki az Arctavia Slack-workspace-t.
4. Másold be a `docs/slack-app-manifest.json` teljes tartalmát → **Next** → ellenőrizd az összefoglalót → **Create**.
5. Telepítsd az alkalmazást a workspace-be (Install App / Install to Workspace) és engedélyezd.

Az alkalmazás jogai: üzenet küldése (`chat:write`), csatorna adatainak olvasása (`channels:read`, `groups:read`),
a privát QA-csatorna üzeneteinek olvasása (`groups:history`). Mást nem kér.

## 2. A két titok a Renderbe
A Slack-alkalmazás oldalán:
- **Bot-token** (xoxb-… kezdetű): OAuth & Permissions oldalon, a telepítés után.
- **Aláíró titok** (Signing Secret): Basic Information → App Credentials.

A Renderen **mindkét** szolgáltatásnál (`arctavia-desk` és `arctavia-desk-worker`) → Environment → új változó:
- `SLACK_BOT_TOKEN` = a bot-token
- `SLACK_SIGNING_SECRET` = az aláíró titok

Mentés után a Render újraindítja a szolgáltatásokat.

## 3. A címek megerősítése a Slackben
A Slack-dokumentáció szerint a leírófájlban megadott eseménycímet kézzel meg kell erősíteni: a Slack-alkalmazás oldalán
(App Manifest vagy Event Subscriptions) kattints a cím ellenőrzésére. Ez csak a 2. lépés után sikerül.

## 4. QA-csatorna
1. Hozz létre **privát** csatornát (pl. `#qa-jatekteszt`). Külső szervezettel megosztott csatornát az app elutasít.
2. A csatornában írd be: `/invite @Arctavia Desk`
3. Csatorna neve → csatorna adatai → legalul a csatorna-azonosító (C… vagy G… kezdetű) → másold ki.

## 5. Az appban (Beállítások → Slack (játéktesztelés))
1. Csatorna-azonosító → **Mentés** → **Csatorna ellenőrzése**. Zöld „A csatorna rendben” kell.
2. „Kik ők Slackben?”: minden tesztelőnél és nálad add meg a Slack-tagazonosítót (profil → ⋮ → tagazonosító másolása, U… kezdetű) → Mentés.
3. **Próbaüzenet** (próbaüzemben még nem megy ki – a listában látod, mit küldene).
4. Ha minden jó: **Éles küldés bekapcsolása**, majd még egy **Próbaüzenet** – ez már megjelenik a csatornában.
5. Ha valami gond van: **STOP** – minden Slack-küldés azonnal szünetel, az app tovább működik.

Próbaüzemben elkészült (ki nem ment) főüzenetet élesítés után a feladat oldalán vagy a Slack-oldal listájában az
**Újraküldés** gombbal küldheted ki.

## 6. Hogyan válaszol a tesztelő (2026-12-22)
0. A kiosztás pillanatában kimegy a főüzenet és a threadben a kérdések (2026-12-23). Ha Admin oszt ki, és van szabad kulcs, a tesztelő rögtön le is kérheti.
1. A kiosztás után a threadben 17 sorszámozott kérdés jön: 1–7 pont (0–10, egész szám; 0 = játszhatatlan), 8–12 szöveg, 13–17 a tesztről. Ha a kiosztásnál be van kapcsolva a történet, 18. kérdésként az is.
2. A tesztelő a threadben válaszol, a sorszámmal, új sorokban – több üzenetben is:
   ```
   1. 8
   2. 7
   8. Jó a mozgás és a hangok.
   14. 40 perc
   ```
   Egy sorban is jó: `1: 8, 2: 7`. Szerkesztett üzenetnél az új szöveg számít, törölt üzenetből nem marad adat.
3. Az app beírja a válaszokat az értékelő űrlapba, és visszaírja a threadbe, mi hiányzik. Pontot nem talál ki.
4. A sorszám nélkül írt szöveget a következő levélfeldolgozáskor a Claude nézi át; csak szó szerinti idézettel tölthet ki mezőt.
5. Ha minden megvan, a tesztelő értesítést kap: az appban ellenőrzi, javítja, és **ő küldi be**. Addig nem végleges.
6. A teljes kulcs továbbra sem kerül a csatornába: a tesztelő a „Kulcs / build lekérése” gombbal kéri le, csak ő látja.
