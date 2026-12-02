# Arctavia Desk

Belső, mobilra tervezett PWA az Arctavia Interactive számára: fontos levelek gyors megválaszolása
jóváhagyással, futó projektek követése, új lehetőségek rangsorolása.

**Állapot: 1. fázis (alap + Levelek) kész.** A Futó projektek és az Asztalon fül a 2. fázisban,
a háttérben futó AI-folyamatok a 3. fázisban, a játékértékelés és a piaci elemzés a 4. fázisban készül.

## Gyors indítás (helyi demó)

Követelmény: Node.js 20+ és PostgreSQL 16 (vagy Docker).

```bash
npm install
cp .env.example .env            # állíts be SESSION_SECRET-et (pl. openssl rand -hex 32)
docker compose up -d            # helyi PostgreSQL (ha nincs saját)
npm run db:reset                # migráció + demóadat (mesterséges cégek, .example címek)
npm run build && npm start      # http://localhost:3000
npm run worker                  # (külön terminálban) háttérszinkron, 5 percenként
```

Belépés a demóban: `dani@arctavia.games` / `arctavia-demo` (admin) vagy `mark.ablonczy@arctavia.games` / `arctavia-demo`.
A jelszó a `DEMO_PASSWORD` változóval módosítható a `db:reset` előtt.

Telefonról a helyi hálózaton: `http://<gép-IP>:3000` – ehhez HTTPS hiányában állítsd be az `INSECURE_COOKIES=1` változót
(csak demóhoz!). Telepítés a kezdőképernyőre: Safari → Megosztás → „Főképernyőhöz adás”; Chrome → „Alkalmazás telepítése”.

## Ellenőrzések

```bash
npm run typecheck      # TypeScript
npm test               # 55 teszt (+ élesítés: első admin, felhasználók, titkosítás, Gmail-csatlakoztatás): küldés/BCC/idempotencia (16), pénzügy és rangsor (14), projektek/emlékeztetők/kuka (8), AI/utánkövetés/összefoglaló (10)
npm run e2e            # 157 ellenőrzés keskeny mobilkijelzőn (iPhone 13), futó szerver ellen; playwright kell
npm run followups      # utánkövetés-tervezetek egyszeri készítése (a worker magától is futtatja)
npm run reminders      # esedékes emlékeztetők egyszeri kiküldése (a worker ezt percenként magától futtatja)
npm run vapid          # push-kulcspár generálása (a kimenet a szerver titkai közé kerül, nem a repóba)
```

## Mit tud az 1. fázis

- **Levelek fül (induló nézet)**: Döntésre vár blokk (megválaszolandó levelek, lejárt teendők, ellenőrizendő küldések),
  szűrők (Döntésre vár, Összes, Későbbre, Tájékoztató, Lezárt), kártya: feladó, tárgy, prioritás szöveggel, 1–2 mondatos válaszjavaslat.
- **Teljes levél**: eredeti szöveg, szál-előzmények, címzettek, Reply-To, mellékletlista, szerkeszthető válasz (verziózva), válasz mindenkinek.
- **OK és küldés**: előnézet a tényleges címzettekkel és Márk BCC-jével; a jóváhagyás a tervezet verziójához,
  a címzettekhez és a szál utolsó leveléhez kötött; dupla koppintás és párhuzamos jóváhagyás ellen védett.
- **OK mindegyik**: kijelölés darabszámmal, címzettekkel, teljes szövegekkel; bármelyik kivehető; ismeretlen címzett,
  frissült szál, jogi/pénzügyi/szerződéses/vállalási téma, kézi tervezet → kimarad, csak egyedi nézetből hagyható jóvá.
  Levélszintű eredmény: Elküldve / Sikertelen / Ellenőrzés alatt.
- **Bizonytalan küldés** (időtúllépés): „Ellenőrzés alatt” → visszaellenőrzés az elküldött levelek között → újrapróbálás csak akkor.
- **Blokkolt küldés**: hiányzó vagy érvénytelen BCC, érvénytelen feladó, vagy ha a fiók nem küldhet a feladói címről.
- **Későbbre**, **Nem igényel választ**, **Tájékoztató**, **visszasorolás**, **prioritás kézi felülbírálata**, **kapcsolás projekthez**
  (biztos egyezés automatikusan, bizonytalan egyezés egykoppintásos javaslat).
- **Egy szál = egy aktuális tervezet**; új bejövő levélnél a régi érvénytelen lesz és új készül.
- **Kitöltendő [rész]** a tervezetben: a küldés tiltott, amíg ki nem töltöd (az AI nem talál ki árat, határidőt, vállalást).
- **Mérőszámok** (Beállítások): idő a jóváhagyási sorban, kézi szerkesztés nélkül jóváhagyott arány, elakadt ügyek.
- **Tevékenységnapló**: ki mit hagyott jóvá, mikor, mi lett az eredmény.

## Mit tud a 2. fázis

- **Futó projektek**: kártyán partner, fázis, **kinél van a labda** (Nálunk / Partnernél / Külső félnél), a következő döntés
  döntéshozóval és határidővel, következő lépés felelőssel, lejárt tételek pirosan, utolsó érdemi mozgás.
  Szűrők: Aktív, Nálunk a labda, Partnernél, Külső félnél, Lejárt, Lezárt, Archivált, Kuka.
- **Projekt részletei**: több nyitott döntés (ki dönt, belső felelős, határidő, eredmény), teendők pipálással,
  emlékeztetők (egyszeri / naponta / munkanaponta / hetente / havonta, +1 nap halasztás, törlés), jegyzetek, idővonal,
  kapcsolt levelek. Lezárás, archiválás, újranyitás; **kuka visszaállítással** (a levélkapcsolatok megmaradnak).
- **Új projekt levélből**: a levél nézetből egy koppintással futó projekt vagy Asztalon-lehetőség lesz, a szál hozzákapcsolva.
- **Emlékeztetők szerveroldalon**: a worker percenként futtatja (`FOR UPDATE SKIP LOCKED`, nem lő kétszer), budapesti idő
  szerint, téli/nyári időszámítás-váltáskor is pontosan. Értesítés a 🔔 alatt; web push, ha be van kapcsolva (VAPID kulcs kell).
- **Asztalon**: rangsor pontszámmal (0–100), döntési javaslattal (Tárgyaljuk / Kérjünk adatot / Csak feltételekkel / Tegyük félre),
  fő okkal, várható Arctavia-bevétellel, minimum díjjal, fő kockázattal; 30 napnál régebbi elemzés dátummal „elavult” jelzést kap.
  Kézi sorrend ↑/↓ (a látott sorrendből indul). Jóváhagyással futó projektté alakítható, az elemzés megmarad.
- **Pénzügyi elemzés** (determinisztikus, AI nem számol pénzt): pesszimista / alap / optimista forgatókönyv,
  prémium (példány × átlagár) vagy F2P (MAU × fizetői arány × havi költés × 12), ÁFA, platformdíj, visszatérítés, egyéb levonás,
  „fix + %” vagy „garantált minimum beszámítással” díjstruktúra, deviza árfolyammal és dátummal.
  **Minimum ügynöki díj = (órák × óraköltség + külső költség + tartalék) / (1 − célfedezet)**; céges minimum felülírhatja.
  Kockázati jelzés okokkal és továbblépési feltételekkel; hiányzó adatnál „Adat hiányzik”, nem kitalált szám.
  Minden mentés új verzió; párhuzamos mentésnél ütközésjelzés.
- **Beállítások**: csapatköltség → óraköltség levezetése (most: 2 500 000 Ft / (4 fő × 168 óra) = 3 720 Ft/óra),
  alap platformdíj 30%, célfedezet és céges minimum (még nincs megadva), rangsorsúlyok csúszkával, push be/ki eszközönként.

## Mit tud a 3. fázis

- **Élő AI (Anthropic Claude)**: `AI_PROVIDER=anthropic` + `ANTHROPIC_API_KEY`. Strukturált, sémával ellenőrzött válasz; a levelek
  szövege megbízhatatlan adatként, címkék közé zárva megy át; a benne lévő utasításokat a modell nem követi, a címzetteket a rendszer adja.
  Kitalált összeg/százalék automatikusan kitöltendő jelölésre cserélődik (a küldés addig tilos). Hiba vagy érvénytelen válasz esetén
  a szabályalapú tartalék dolgozik, és a levélnézet jelzi. Hívásnapló, havi token- és költségbecslés a Beállításokban.
- **Projektfrissítési javaslat**: kapcsolt projekt új leveléből javaslat (labda, következő lépés, határidő, döntéshozó) régi → új
  értékkel; „Elfogadom” / „Elvetem”; elfogadásig nem változik semmi, egy javaslat csak egyszer fogadható el.
- **Utánkövetés**: ha a mi levelünk az utolsó, és 3 munkanapja nincs válasz, utánkövető **tervezet** készül (Utánkövetés jelöléssel
  a Döntésre vár között); soha nem megy ki magától, egymás után legfeljebb kettő, új bejövő levél nullázza.
- **Napi összefoglaló** munkanapokon 8:30-kor (🔔 + push): várakozó és sürgős levelek, utánkövetések, esedékes és lejárt döntések, teendők.
- **Tájékoztató feladói szabályok**: a levélnézetből egy koppintással („ettől a feladótól / domaintől”), a Beállításokban listázható és törölhető;
  az ilyen levelek nem mennek AI-hoz.
- **Éles felhasználók**: `npm run user:create`, jelszócsere a Beállításokban; `npm run setup:prod` demóadat nélkül.

## Felépítés

```
db/migrations/        verziózott SQL-migrációk (npm run db:migrate)
scripts/              migrate, seed (demóadat), reset, worker, e2e; design/arctavia-ikon.py: app-ikonok a logóból
src/lib/mail/         cserélhető leveladapter: demo-provider, gmail-provider (+ Outlook helye)
src/lib/ai/           AI: anthropic.ts (Claude, strukturált kimenet), demo-ai.ts (tartalék), guard.ts (kitalált számok ellen)
src/lib/inbox.ts      szinkron, háttérfeldolgozás, lekérdezések, szálműveletek
src/lib/send.ts       előnézet, jóváhagyás, küldés, köteg, visszaellenőrzés, mérőszámok
src/lib/projects.ts   projektek, döntések, teendők, idővonal, kuka, Asztalon-lista
src/lib/finance.ts    bevétel-, díj-, fedezet- és kockázatszámítás, rangsor (tiszta függvények)
src/lib/followup.ts   utánkövetés; summary.ts: napi összefoglaló
src/lib/reminders.ts  emlékeztetők, értesítések; tz.ts: budapesti ismétlődés; push.ts: web push
src/app/              Next.js oldalak és API-útvonalak (minden API szerveroldali jogosultság-ellenőrzéssel)
docs/                 éles beállítás, adatkezelés, fázisterv
```

**Élesítés lépésről lépésre: [docs/ELESITES.md](docs/ELESITES.md)** · Éles beállítás részletei: [docs/ELES-BEALLITAS.md](docs/ELES-BEALLITAS.md) · Tárhely: [docs/HOSZTING.md](docs/HOSZTING.md) · Fázisok és költségbecslés: [docs/FAZISOK.md](docs/FAZISOK.md)
