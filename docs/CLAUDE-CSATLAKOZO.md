# Claude-csatlakozó (hangasszisztens „B”) – beállítás

Dani döntése (2026-12-14): a hangasszisztens első változata a **Claude-app** (telefon, gép), amely saját csatlakozóként
olvassa az Arctavia Desk adatait – szövegben és hangmódban is. Külön AI-díj nincs (a meglévő Claude-előfizetés).
Az „A” változat (az appba épített asszisztens, API-díjjal) később készül; hogy melyik legyen bekapcsolva, Dani dönt.

## Mit tud (1. fázis – csak olvasás)
| Eszköz | Mire jó (példa kérdés) |
|---|---|
| `mai_attekintes` | „Mi van ma?” – a Ma oldal számai + a 5 legfontosabb levél |
| `dontesre_varo_levelek` | „Mire kell válaszolnom?” – téma, partner, játék, összefoglaló, javasolt teendő, van-e választerv |
| `levelezes` | „Mit írt a … stúdió?” – az utolsó 6 levél + a választerv szövege |
| `levelek_keresese` | „Keresd meg a … levelezést” – tárgy, partner, játék szerint |
| `jatek` | „Mit tudunk a … játékról?” – szakasz, következő lépés, linkek, adatok forrással |
| `feladatok` | „Mik a feladataim?” – nekem / csapat / elakadt |
| `valaszszabalyok` | „Milyen szabályok szerint válaszolunk?” |

**Nem tud:** levelet küldeni, tervezetet jóváhagyni, bármit módosítani vagy törölni. Ilyenkor azt mondja, hogy az appban kell.
A játékkulcsok kitakarva; a belső (bizalmas) játékadat csak adminnak; saját eladási adatot nem ér el.
Minden hívás naplózva (Beállítások → napló: `mcp_tool`).

## Biztonság
- **Alapból KI.** Bekapcsolni csak admin tudja: Beállítások → Claude-csatlakozó. Kikapcsolva minden hozzáférés azonnal megszűnik.
- Belépés OAuth-tal: a Claude átirányít az Arctavia Desk belépő oldalára, ott a **saját fiókoddal (és a kétlépcsős kóddal)** lépsz be,
  majd egy oldalon jóváhagyod. Jelszó vagy kulcs nem kerül a Claude-hoz, csak egy 1 órás hozzáférési kulcs (30 napig frissíthető).
- Csak Admin és Csapattag kapcsolhatja össze (a leveleket csak ők látják). Szerepváltozásnál / inaktiválásnál a hozzáférés megszűnik.
- Csak a Claude visszahívási címe (claude.ai / claude.com) fogadható el; PKCE kötelező; a kód egyszer használható; a kulcsoknak csak a hash-e tárolódik.
- Visszavonás: Beállítások → Claude-csatlakozó → Hozzáférések → Visszavonás.

## Beállítás (Dani, kb. 5 perc – csak élesítés után)
1. Arctavia Desk → **Beállítások → Claude-csatlakozó** → pipáld be: „Claude-csatlakozó bekapcsolva”. Másold ki az alatta lévő címet
   (`https://arctavia-desk.onrender.com/api/mcp`).
2. claude.ai (gépen, böngészőben) → **Beállítások → Csatlakozók (Connectors) → Egyéni csatlakozó hozzáadása (Add custom connector)**.
   Név: `Arctavia Desk`, URL: a kimásolt cím. A haladó beállításokat (Client ID / Secret) **hagyd üresen**.
   (Csapat- vagy vállalati Claude-előfizetésnél ezt előbb a tulajdonosnak kell engedélyeznie.)
3. **Csatlakozás (Connect)** → megnyílik az Arctavia Desk belépő oldala → belépés → **Engedélyezem**.
4. Próba: új beszélgetés, a csatlakozó legyen bekapcsolva (a „+” / eszközök menüben) → „Mi van ma az Arctaviában?”.
5. Telefonon: Claude-app → hangmód → ugyanez a kérdés. (A csatlakozó a fiókhoz tartozik, a telefonon is megjelenik.)

Ha a hangmód nem használja a csatlakozót, szövegben akkor is működik – ezt jelezd, és megnézzük (a Claude hangmódjának
egyéni csatlakozó-támogatását nem tudtuk előre ellenőrizni).

## Műszaki
- Végpont: `POST /api/mcp` (MCP Streamable HTTP, JSON-válasz, munkamenet nélkül; protokoll 2025-03-26 / 2025-06-18 / 2025-11-25).
- Leírók: `/.well-known/oauth-protected-resource` (és `/api/mcp` utótaggal), `/.well-known/oauth-authorization-server`.
- OAuth: `/api/oauth/register` (DCR), `/oauth/authorize` (jóváhagyó oldal), `/api/oauth/token`.
- Kód: `src/lib/mcp/{oauth,tools,server,origin}.ts`, migráció `049_mcp_connector.sql`, teszt `tests/mcp.test.ts`.
- Nyilvános cím: `PUBLIC_BASE_URL`, `APP_URL` vagy a Render által beállított `RENDER_EXTERNAL_URL`, különben a kérés fejlécei.
