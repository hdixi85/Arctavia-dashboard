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
npm test               # 16 szerveroldali teszt (küldés, BCC, idempotencia, köteg, időtúllépés) – TEST_DATABASE_URL kell
npm run e2e            # 34 ellenőrzés keskeny mobilkijelzőn (iPhone 13), futó szerver ellen; playwright kell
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

## Felépítés

```
db/migrations/        verziózott SQL-migrációk (npm run db:migrate)
scripts/              migrate, seed (demóadat), reset, worker, e2e, make-icons
src/lib/mail/         cserélhető leveladapter: demo-provider, gmail-provider (+ Outlook helye)
src/lib/ai/           AI-adapter: demo-ai (szabályalapú); Anthropic a 3. fázisban
src/lib/inbox.ts      szinkron, háttérfeldolgozás, lekérdezések, szálműveletek
src/lib/send.ts       előnézet, jóváhagyás, küldés, köteg, visszaellenőrzés, mérőszámok
src/app/              Next.js oldalak és API-útvonalak (minden API szerveroldali jogosultság-ellenőrzéssel)
docs/                 éles beállítás, adatkezelés, fázisterv
```

Éles beállítás: [docs/ELES-BEALLITAS.md](docs/ELES-BEALLITAS.md) · Fázisok és költségbecslés: [docs/FAZISOK.md](docs/FAZISOK.md)
