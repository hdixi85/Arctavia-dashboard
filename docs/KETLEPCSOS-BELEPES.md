# Kétlépcsős belépés (2FA)

A jelszó mellé egy telefonos hitelesítő app **6 jegyű kódja** is kell. Bármelyik szabványos (TOTP) app jó,
pl. Google Authenticator, Microsoft Authenticator vagy 1Password. A kód 30 másodpercenként változik.

## Bekapcsolás (mindenki magának)
1. Beállítások → **🔐 Kétlépcsős belépés** → **Bekapcsolás**.
2. Add hozzá a fiókot az apphoz:
   - telefonon: **Megnyitás a hitelesítő appban** link;
   - számítógépen: olvasd be a QR-kódot a telefon appjával;
   - vagy írd be kézzel a kulcsot.
3. Írd be az appban látható 6 jegyű kódot → **Bekapcsolás megerősítése**.
4. Megjelenik **10 tartalékkód**. Mentsd el (jelszókezelőbe vagy papírra). Csak most látszik, és mindegyik egyszer használható.

Belépéskor: e-mail + jelszó, utána a kód. Ha nincs nálad a telefon, egy tartalékkód is jó.

## Admin
- Beállítások → Felhasználók: mindenkinél látszik, be van-e kapcsolva („🔐 2FA” / „nincs 2FA”).
- **Kétlépcsős belépés kötelező a csapatnak**: csak akkor kapcsolható be, ha az adminnál már be van kapcsolva.
  Aki még nem állította be, belépés után csak a beállító oldalt éri el, amíg be nem állítja.
- **2FA visszaállítása** (pl. elveszett telefon): kikapcsolja az illető kétlépcsős belépését, és minden eszközről kilépteti.
  Utána újra beállíthatja. A saját fiókot így nem lehet, ahhoz egy másik admin kell.

## Ha az egyetlen admin elvesztette a telefonját ÉS a tartalékkódjait
A Render web szolgáltatás **Shell** fülén:
```bash
npm run user:mfa-reset -- --email dani@arctavia.games
```
Ez kikapcsolja a kétlépcsős belépését. Utána jelszóval belép, és újra beállíthatja.

## Biztonság (röviden)
- A kulcs titkosítva van az adatbázisban (a `SESSION_SECRET`-ből képzett kulccsal). A tartalékkódokból csak lenyomat (hash) van tárolva.
- Egy kód csak egyszer fogadható el.
- Belépéskor egy körben legfeljebb 5 hibás kód lehet, utána újra jelszó kell.
  Felhasználónként 15 percen belül legfeljebb 10 hibás kód lehet, utána várni kell.
- A telefon órájának kis eltérését (±30 mp) elfogadja.
- Ha a `SESSION_SECRET` megváltozik, a kulcsok nem olvashatók vissza. Ilyenkor tartalékkóddal lehet belépni,
  vagy egy admin (illetve a fenti parancs) visszaállítja.
- Napló (Beállítások → Napló): bekapcsolás, kikapcsolás, tartalékkód használata, hibás kód, admin-visszaállítás, kötelezővé tétel.
