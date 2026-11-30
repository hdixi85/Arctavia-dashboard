# Tárhely-javaslat

## Mire van szüksége az alkalmazásnak

1. **Mindig futó Node.js webszerver** (Next.js) HTTPS-sel – a push értesítés és a telepíthető PWA csak HTTPS-en működik.
2. **Mindig futó háttérfolyamat** (`npm run worker`): percenként emlékeztetők, néhány percenként levélszinkron.
3. **PostgreSQL** mentéssel.
4. **EU-s adatközpont** – a levelek személyes adatot tartalmaznak.
5. Egyszerű kezelés: Git-feltöltésből automatikus telepítés, szerveradminisztráció nélkül.

## Javaslat: Render, Frankfurt régió

| Elem | Render csomag | Havi ár |
|---|---|---|
| Munkaterület | Hobby | $0 |
| Webszolgáltatás (Next.js) | 0.5c-512mb | $7 |
| Háttérfolyamat (worker) | 0.5c-512mb | $7 |
| PostgreSQL | 0.1c-256mb | $6 |
| Adatbázis-tárhely | ~1 GB × $0,30 | ~$0,30 |
| **Összesen** | | **kb. $20 / hó** + forgalom 5 GB fölött ($0,15/GB) |

Az árak a Render árlistájából valók (2026. november 30-án ellenőrizve); változhatnak, élesítés előtt újra megnézzük.
A Hobby csomagban az adatbázis-mentés 3 napra visszamenőleg állítható vissza, a Pro csomagban ($25/hó) 7 napra.

Miért ez:
- webszolgáltatás, háttérfolyamat és Postgres egy helyen, belső hálózaton, Frankfurtban;
- automatikus HTTPS, telepítés a GitHub-repóból;
- nincs szerver, amit nekünk kellene frissíteni, foltozni.

Miért nem más:
- **Vercel ingyenes (Hobby) csomag**: ütemezett feladat legfeljebb naponta egyszer futhat, nincs állandó háttérfolyamat –
  a percenkénti emlékeztetőhöz Pro csomag vagy külső ütemező kellene, Postgres pedig külön szolgáltatásként.
- **Saját virtuális szerver (VPS)**: olcsóbb lehet, de frissítést, mentést és tanúsítványt nekünk kellene kezelni.

## Élesítés lépései (a következő körben, közösen)

1. Render-fiók, a GitHub-repó összekötése.
2. Postgres létrehozása Frankfurtban.
3. Webszolgáltatás: build `npm ci && npm run build`, indítás `npm run db:migrate && npm start`.
4. Háttérfolyamat: indítás `npm run worker`.
5. Titkos beállítások (csak a Render felületén, soha nem a repóban): `DATABASE_URL`, `SESSION_SECRET`, Gmail OAuth-értékek,
   `ANTHROPIC_API_KEY` (3. fázis), `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (`npm run vapid` generálja).
6. A demóadat **nem** kerül az éles adatbázisba (`db:seed` nem fut élesben); a felhasználókat külön hozzuk létre.

Források: [Render árlista](https://render.com/pricing) · [Render régiók (dokumentáció)](https://render.com/docs/llms-full.txt) ·
[Vercel ütemezett feladatok korlátai](https://vercel.com/docs/cron-jobs/usage-and-pricing)
