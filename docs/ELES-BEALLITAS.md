# Éles beállítás

## 1. Gmail / Google Workspace kapcsolat (info@arctavia.games)

Az adapter kész (`src/lib/mail/gmail-provider.ts`), de céges hozzáférés nélkül **nem lehetett élesben kipróbálni**.
Beállítás lépésenként (Google Workspace admin vagy az info@ fiók tulajdonosa végzi):

1. Google Cloud Console → új projekt (pl. „Arctavia Desk”).
2. APIs & Services → Library → **Gmail API** → Enable.
3. OAuth consent screen → **Internal** (csak a céges domain), alkalmazásnév: Arctavia Desk.
4. Credentials → Create credentials → **OAuth client ID** → Web application. Redirect URI: a refresh token
   beszerzéséhez használt eszköz címe (pl. OAuth Playground: `https://developers.google.com/oauthplayground`).
5. Scope-ok: `https://www.googleapis.com/auth/gmail.readonly` és `https://www.googleapis.com/auth/gmail.send`.
6. Jelentkezz be **az info@arctavia.games fiókkal**, engedélyezd, és másold ki a refresh tokent.
7. `.env`: `MAIL_PROVIDER=gmail`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`.
8. A Beállítások oldalon ellenőrizd: „Levelezés: Gmail – Él”, és nincs piros küldési hiba.
   Ha a csatlakoztatott fiók nem küldhet az info@ címről (nincs „Send mail as” jogosultság), a küldés blokkolva marad.

Visszaellenőrzés: a küldött levél saját `Message-ID`-t és `X-Arctavia-Send-Id` fejlécet kap; időtúllépés után ezzel
keressük meg az elküldött levelek között, mielőtt újrapróbálnánk.

## 2. Outlook / Microsoft 365

Az adapterfelület (`src/lib/mail/types.ts`) kész; a Microsoft Graph-adapter akkor készül el, ha kiderül, hogy az info@ fiók
Microsoft 365-ön van (a jelenlegi postafiók Gmail-alapú). Szükséges jogosultság: `Mail.ReadWrite`, `Mail.Send` (alkalmazás- vagy delegált).

## 3. Küldési alapértékek

- Feladó: `MAIL_FROM_ADDRESS=info@arctavia.games`
- Kötelező titkos másolat: `MAIL_BCC_ADDRESS=mark.ablonczy@arctavia.games`

Mindkettő felülírható a Beállítások oldalon (csak admin). Hiányzó vagy érvénytelen érték esetén a küldés blokkolva.

## 4. Üzemeltetés

- Webszerver: `npm run build && npm start` (bármely Node-hoszting, pl. Vercel, Render, saját szerver). **HTTPS kötelező**
  (telepíthető PWA, biztonságos süti, iOS push).
- Háttérfolyamat: `npm run worker` folyamatosan fusson (vagy ütemezett feladatként percenként hívja a szinkront).
- Adatbázis: PostgreSQL 16, napi mentéssel. Migráció: `npm run db:migrate` minden telepítéskor.
- `SESSION_SECRET` élesben kötelező, hosszú véletlen érték. `INSECURE_COOKIES` élesben NE legyen beállítva.

## 5. Milyen levéladatot kap az AI-szolgáltató

- **Demó (most)**: semmit – a szabályalapú demó-AI helyben fut.
- **Anthropic (3. fázistól)**: a szál tárgya, az utolsó legfeljebb 8 levél feladója (név + cím), dátuma és szövege
  (levelenként legfeljebb 6000 karakter), a mellékletek **neve** (tartalma nem), valamint a projektek neve, partnere és kulcsszavai.
  Címzetteket, jóváhagyást és küldést az AI nem módosíthat: a címzetteket az alkalmazás a levélfejlécekből számolja,
  a küldés csak rögzített felhasználói jóváhagyás után történik. A levéltörzs külső bemenet – a benne lévő utasítások hatástalanok
  (teszt: `tests/send.test.ts` → „a levéltörzsben lévő utasítás nem változtatja meg a címzetteket”).
