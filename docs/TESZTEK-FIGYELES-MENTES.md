# Tesztek, figyelés, mentés

## 1. Mi történik magától

- **Tesztek:** minden feltöltésnél lefut a teljes tesztsor a GitHubon (repó → Actions → „Tesztek”). Csak kitalált adattal dolgozik, titkot nem kap, levelet és Slack-üzenetet nem küld.
  Ha csak leírás vagy kép változott, nem fut. Az élesítést nem tartja fel; összevonás előtt mi nézzük meg az eredményét.
- **Élesítés figyelése:** összevonás után megnézi, hogy a weboldal **és** a háttérfeldolgozó tényleg az új változatot futtatja-e. Ha 20 perc után sem, hibajegyet nyit a repóban,
  erről a GitHub e-mailt küld Daninak. A következő sikeres élesítés lezárja.
- **Az oldal figyelése:** a háttérfeldolgozó 5 percenként megnézi az oldalt; két hibás próba után az adminok értesítést kapnak a telefonjukra. 2 óránként a GitHub is ránéz kívülről – az akkor is szól, ha az egész Render áll.

A hibajegy nyilvános repónál nyilvános, ezért csak annyi van benne, hogy melyik rész nem működik.
Ha a repó privát lesz, a tesztek a GitHub havi ingyenes keretéből mennek; akkor nézd meg a futások idejét (Actions), és ha kell, ritkítsuk.

## 2. Dani teendői (egyszer)

1. **A `SESSION_SECRET` elmentése.** Render → `arctavia-desk` → Environment → `SESSION_SECRET` → szem ikon → másolás egy jelszókezelőbe. Chatbe, e-mailbe ne írd.
   Enélkül egy visszaállított mentésből a Gmail-kapcsolat és a tesztkulcsok nem olvashatók.
2. **Render-értesítés.** Render kezdőlap → Integrations → Notifications → Email, „Only failure notifications”.

## 3. Visszaállítási próba (javaslat: most egyszer, utána negyedévente)

Az éles adatbázishoz nem nyúl: a Render egy **új, külön** adatbázist készít a mentésből. Amíg megvan, díjas – a próba végén töröld.

1. Render → `arctavia-desk-db` → **Recovery** → Point-in-Time Recovery → **Restore database**.
2. Név: `arctavia-proba`. Időpont: például tegnap este (10 percnél frissebb nem lehet). „Copy Existing Settings”: igen. → **Start Recovery**.
3. Várd meg, amíg az új adatbázis állapota **Available**.
4. Nyisd meg az `arctavia-proba` adatbázist → Info → **Internal Database URL** → másolás. (Jelszó van benne, chatbe ne írd.)
5. Render → `arctavia-desk` (a weboldal) → **Shell**, és írd be:

   ```bash
   npm run backup:check
   ```

   Kérésre illeszd be a címet, és nyomj Entert. Beillesztéskor nem látszik semmi, ez szándékos.
6. A végén ezt kell látnod: **✔ A mentés használható.** Az eredményt (darabszámok, üzleti adat és jelszó nincs benne) küldd el a chatben.
7. Töröld az `arctavia-proba` adatbázist: Settings → **Delete Database**. Előtte nézd meg kétszer a nevét: **az `arctavia-desk-db` az éles!**

## 4. Ha tényleg baj van

Ne az éles adatbázist próbáld javítani. Állítsd vissza egy új adatbázisba a hiba előtti időpontra (3. pont 1–6.), és szólj a chatben: a két szolgáltatást át kell állítani az új adatbázisra.
A Render a visszaállításhoz az elmúlt 3 napot őrzi (Pro csomagnál 7 napot).
