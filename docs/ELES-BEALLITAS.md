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

- **Demó**: semmit – a szabályalapú demó-AI helyben fut.
- **Anthropic** (`AI_PROVIDER=anthropic`): a szál tárgya, az utolsó legfeljebb 8 levél feladója (név + cím), dátuma és szövege
  (levelenként legfeljebb 6000 karakter), a mellékletek **neve** (tartalma nem), a projektek neve, partnere, partner-domainje és kulcsszavai,
  kapcsolt projektnél annak labdája, következő lépése, határideje és külső döntéshozója.
  **Nem kerül AI-hoz:** automatikus levél (hírlevél, értesítés) és a „Tájékoztató” feladói szabály alá eső levél.
  Címzetteket, jóváhagyást és küldést az AI nem módosíthat: a címzetteket az alkalmazás a levélfejlécekből számolja,
  a küldés csak rögzített felhasználói jóváhagyás után történik. A levéltörzs külső bemenet – a benne lévő utasítások hatástalanok
  (tesztek: `tests/send.test.ts`, `tests/ai.test.ts`). A tervezetben a levelekben nem szereplő összeg/százalék kitöltendő jelölésre cserélődik.
  Ha az AI nem elérhető vagy érvénytelen választ ad, a szabályalapú tartalék készít tervezetet, és a levélnézet ezt jelzi.

## 6. Anthropic API-kulcs (a 3. fázistól)

1. Lépj be: https://platform.claude.com → **Settings → API keys** (közvetlen link: https://platform.claude.com/settings/keys).
2. **Create key** → név: `arctavia-desk`, lejárat: tetszőleges (ajánlott: 1 év, naptárba beírni a cserét), Linked account: saját magad.
3. A kulcsot **ne küldd el senkinek, ne tedd a repóba**: a tárhely (Render) titkos beállításai közé kerül `ANTHROPIC_API_KEY` néven,
   mellé `AI_PROVIDER=anthropic`. Ha a kulcs egy munkaterülethez (workspace) van kötve, más nem kell.
4. A havi felhasználás és a becsült költség a Beállítások → Kapcsolatok alatt látszik; a Console-ban költéskorlát is beállítható.

Forrás: https://platform.claude.com/docs/en/get-api-key

## 7. Felhasználók élesben

A demóadat élesben nem töltődik be. Létrehozás (az ideiglenes jelszót egyszer írja ki; belépés után a Beállításokban kell cserélni):

```bash
npm run setup:prod                                   # migráció + pénzügyi kezdőbeállítások
npm run user:create -- --email dani@arctavia.games --name "Dani" --role admin
npm run user:create -- --email mark.ablonczy@arctavia.games --name "Márk"
npm run user:create -- --email <harmadik@arctavia.games> --name "<Név>"
```
