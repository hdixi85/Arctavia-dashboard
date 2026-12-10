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
