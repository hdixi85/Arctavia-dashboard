# Élesítés lépésről lépésre (Render, Frankfurt)

Idő: kb. 30–45 perc. Költség: kb. $20/hó a Rendernél (webes rész $7, háttérfolyamat $7, adatbázis $6 – árlista: https://render.com/pricing,
2026. november 30-án ellenőrizve) + az Anthropic-felhasználás (Beállítások oldalon mérve).
Titkot (API-kulcs, jelszó, Google-titok) **soha ne küldj csetben vagy e-mailben** – mindig közvetlenül a Render felületére másold.

## 1. Render-fiók és a Blueprint indítása
1. https://render.com → **Get Started** → belépés **GitHubbal**.
2. Amikor a Render GitHub-hozzáférést kér: **Only select repositories** → `hdixi85/Arctavia-dashboard`.
3. Bankkártya megadása (a fizetős csomagokhoz kell).
4. **New → Blueprint** → válaszd a repót → a Render beolvassa a `render.yaml`-t (webes rész, háttérfolyamat, adatbázis – mind Frankfurtban).
5. A Render bekéri a titkos értékeket:
   - `ANTHROPIC_API_KEY`: most hozd létre a kulcsot (https://platform.claude.com/settings/keys → Create key → „Somewhere else” → név: `arctavia-desk`), és **azonnal** ide másold.
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: ha még nincsenek meg, hagyd üresen – a 2. lépés után pótoljuk.
6. **Apply / Deploy**. Az első telepítés pár perc. Ha kész, a webes szolgáltatás oldalán látszik a címe (pl. `https://arctavia-desk.onrender.com`).

## 2. Google-kapcsolat (info@arctavia.games)
A Google Cloud felülete időnként változik – ezt a lépést élőben, képernyőfotók alapján együtt végezzük.
Lényege: egy Google Cloud-projektben bekapcsoljuk a **Gmail API**-t, beállítjuk a jóváhagyó képernyőt **belső (Internal)** használatra
(csak arctavia.games fiókok), és létrehozunk egy **OAuth-klienst (Web application)**, amelynek az átirányítási címe:
`https://<a-te-render-címed>/api/gmail/callback` (az app Beállítások → Gmail-kapcsolat részén pontosan kiírja).
A kapott **Client ID** és **Client secret** a Renderen: arctavia-desk → Environment → `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` → Save.

## 3. Első belépés
1. Nyisd meg a Render-címet a telefonodon. Az app az **első indítás** oldalra visz.
2. A telepítési kód: Render → arctavia-desk → **Environment** → `SETUP_CODE` (szem ikon → másolás).
3. Add meg a neved, e-mail-címed, jelszavad (min. 10 karakter) → kész az admin fiókod. Ez az oldal ezután megszűnik.

## 4. Beállítások az appban
1. **Gmail-kapcsolat → Gmail csatlakoztatása** → belépés az **info@arctavia.games** fiókkal → engedélyezés.
   (Más fiókot az app nem fogad el.) Utána pár percen belül megjelennek a levelek.
2. **Felhasználók → Új felhasználó**: Márk és a harmadik fő. Az ideiglenes jelszót csak egyszer mutatja – add át személyesen vagy telefonon;
   belépés után mindenki a Beállítások → Jelszó részen cserélje le.
3. **Értesítések → Push bekapcsolása** minden telefonon. iPhone-on előbb: Safari → Megosztás → **Főképernyőhöz adás**, onnan megnyitva.
4. Pénzügyi alapértékek: a 2,5 M Ft / 4 fő / 30% már be van állítva; a célfedezetet és a céges minimumdíjat később add meg.

## 5. Ellenőrzés
- Beállítások: „Levelezés: Gmail – Él”, AI: „Anthropic – Él”, nincs piros küldési hiba.
- Első küldés: egy saját címedről küldött tesztlevélre válaszolj az appból; nézd meg, megérkezett-e, és Márk megkapta-e a titkos másolatot.

## 6. Utána
- A GitHub-tokent töröld (GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → `arctavia-desk` → Delete).
- Saját domain (pl. desk.arctavia.games) később: Render → Settings → Custom Domains, + DNS-bejegyzés; ilyenkor a Google-kliensbe az új átirányítási cím is bekerül.
