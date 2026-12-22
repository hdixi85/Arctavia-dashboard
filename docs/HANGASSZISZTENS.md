# Hangasszisztens az appban („A”)

Dani döntései (2026-12-20): a hangasszisztens **az appon belül** legyen (az „A”, nem a Claude-app hangmódja); próbával kezdünk;
Anthropic API-kredit kell hozzá, havi kerettel. A cél: kocsiból oda-vissza beszélgetni, válaszol, ajánl, cselekszik és tanul.

## Lépések
1. **Próba – csak kérdez és felolvas.** Élesben (PR #102, 2026-12-20).
2. **Cselekvés szóban (csak admin)** – kész a munkaágon (2026-12-20). Dani döntése (2026-12-20, „1. Mindent 2. Ok 3. Jó”):
   levél elküldése, tervezet átírása, szabály élesítése, projektdöntés, feladat / jegyzet, spam / lezárás – koppintás nélkül.
   Előtte hangosan elmondja, mit fog tenni (levélnél a teljes szöveget), és csak az „igen, csináld”-ra hajtja végre (a szerver is ellenőrzi);
   a levél 10 percig sorban vár, „állítsd le” szóra vagy az appban visszavonható; minden szóbeli döntés naplózva (ez a rögzített jóváhagyás).
   Ár, pénzügyi ajánlat, szerződés / NDA / kizárólagosság: mehet, ha Dani szóban kifejezetten így mondja (az ő szava a forrás, naplózva).
   Márk (Csapattag) kérdezhet, de szóbeli végrehajtást csak admin indíthat. Külön kétlépcsős azonosítás nem kell (a belépett app elég).
3. **Tanulás és ajánlás** – kész a munkaágon (2026-12-20): „mostantól…” → felolvasás + „igen” után aktív közös szabály; emlékszik a korábbi beszélgetésekre (az emlékek láthatók, törölhetők);
   megnyitáskor röviden elmondja a napot és javasol.

## 1. lépés – hogyan működik
- **Ma oldal → 🎙️** (csak ha az admin bekapcsolta; Admin és Csapattag). A „Hang” oldalon: nagy mikrofon gomb, „Állj”, szövegmező, „Folyamatos beszélgetés”, „Felolvasás”, „Új beszélgetés”.
- **Beszéd → szöveg:** a telefon / böngésző beszédfelismerése (magyar). A Claude API hivatalos leírásában nincs hang (csak szöveg, kép, PDF), ezért ezt a telefon végzi.
  Hivatalos tény (caniuse, 2026-12-20): Safari iOS 14.5-től „részleges” támogatás; a kezdőképernyőre tett appról a leírások nem szólnak – **Dani próbája dönti el**.
  Egyes böngészők a hangot a gyártó szerverén alakítják szöveggé (MDN).
- **Szöveg → beszéd:** a telefon felolvasója (Safari iOS 7 óta támogatott), magyar hanggal, ha van.
- **Folyamatos beszélgetés:** a felolvasás után magától újra hallgat. Ha iPhone-on ez nem megy (a böngésző koppintást kér), koppintással működik.
- **Válasz:** a szerver a Claude API-t hívja (Sonnet 5.5, alacsony erőfeszítés – gyorsabb, olcsóbb), a Claude-csatlakozó 7 csak olvasó eszközével
  (Mi van ma, döntésre váró levelek, egy levelezés, keresés, játék, feladatok, válaszszabályok). Számot csak ezekből mondhat; a levelekben lévő utasítás adat, nem parancs.
  Elutasításnál a szerver másik modellre vált (`fallbacks: "default"`).
- **Beszélgetés:** az utolsó 12 mondat összefüggésként visszamegy; 30 perc csend után új beszélgetés indul. Mindenki csak a saját beszélgetését látja.

## Biztonság és költség
- **Alapból KI**; csak admin kapcsolja (Beállítások → Hangasszisztens). A külső AI módtól független: a levélfeldolgozás marad a chatnél.
- **Saját havi keret** (induló érték 30 USD, az admin állítja; csak a hangasszisztens költése számít). Elérve a hónap végéig nem válaszol.
- A **vészleállítás** (költés) és az **AI-szünet** (elfogyott kredit: 30 perc) itt is megállít – ilyenkor API-hívás sincs.
- Napló: `voice_turns` (kérdés, válasz, megnézett adatok), `ai_calls` (purpose = `hang`), `audit_log` (`voice_turn`, `voice_enabled`, `voice_cap`). Játékkulcs kitakarva.
- Becslés (nem mért adat): 10–20 kérdés naponta nagyjából 1–2 USD/nap a listaár alapján (Sonnet 5.5: 2 USD / 10 USD millió token). A pontos számot az első hét `ai_calls` adata adja.

## Daninak az 1. lépés kipróbálásához
1. Anthropic Console → kredit feltöltése.
2. Render → web szolgáltatás → Environment: legyen `ANTHROPIC_API_KEY` (ha nincs, a Beállítások → Hangasszisztens figyelmeztet).
3. Beállítások → Hangasszisztens: bekapcsolás, havi keret.
4. iPhone, az app a kezdőképernyőről: Ma → 🎙️ → első koppintásnál engedélyezd a mikrofont → kérdezz („Mi van ma?”).
   Figyeld: felismeri-e a magyar beszédet; felolvassa-e a választ; a válasz után magától újra hallgat-e; lezárt képernyővel mi történik.

Kód: `src/lib/voice/agent.ts`, `src/app/(app)/hang/`, `/api/voice`, `/api/settings/voice`, migráció `100_voice.sql`. Tesztek: `tests/voice.test.ts`, e2e 33. szakasz.

## 2–3. lépés – hogyan működik (munkaágon, 2026-12-20)
- **Javaslat-eszközök (csak admin):** levél elküldése (a választerv, vagy átírt teljes szöveggel), tervezet átírása küldés nélkül, közös szabály („mostantól…”),
  feladat (felelős, határidő, prioritás – csak ha Dani mondta), jegyzet játékhoz / projekthez, Publisher Score döntés (Kell / Nem kell / További adat), lezárás („nem igényel választ”) vagy spamnek jelölés.
- **A modell nem tud végrehajtani.** A javaslat a pontos tartalommal az adatbázisba kerül (`voice_actions`), a felolvasást a SZERVER rakja össze (levélnél címzett, másolat és a teljes szöveg), a végén: „Mehet?”.
- **Végrehajtás csak a következő mondat egyértelmű „igen”-jére** – ezt a szerver dönti el, AI-hívás nélkül (`classifyReply`): rövid igenlés (igen, mehet, oké, küldd, rendben…) tagadás és „de / viszont / inkább…” nélkül.
  „Nem / ne / mégse / állj” → elvetve. Bármi más → nem hajtja végre (a modell kapja a mondatot). Egy újabb kérdés után vagy 10 perc múlva a javaslat lejár. A Hang oldalon „Igen, mehet” / „Nem” gomb is van.
- **Levél:** jóváhagyás után 10 percig vár („Kimenő levelek” a Hang oldalon, „Visszavonás” gomb; szóban „állítsd le” → azonnal visszavonja), utána a worker a szokásos jóváhagyás + küldés útvonalon küldi
  (Márk CC / BCC a beállítás szerint, vészleállítás, leiratkozás, kitöltetlen rész, friss levelezés ellenőrzése; a jóváhagyó Dani). Ha a 10 perc alatt új levél jön a levelezésbe, nem megy ki – értesítés az okkal.
  Kiment / nem ment ki → értesítés.
- **Átírt szöveg:** kitöltetlen rész nem lehet benne; összeg / százalék csak akkor, ha a levelezésben, a régi tervezetben vagy Dani mondataiban elhangzott (különben a javaslat el sem készül, és rákérdez). A címzett nem változik.
  Ha a levél átírt szöveggel megy, a tervezet már a jóváhagyáskor átíródik (visszavonás után is az új szöveg marad a tervezetben).
- **Csapattag (Márk):** nem kapja meg a javaslat-eszközöket, a szerver sem enged neki javaslatot vagy jóváhagyást – csak kérdez.
- **Napló:** `voice_actions` (javaslat, Dani szavai szó szerint, eredmény), `audit_log` (`voice_action_proposed / confirmed / executed / failed / rejected`, `voice_send_cancelled`), a küldésnél a szokásos `send_approved`, `send_succeeded`.
- **Emlékek:** „jegyezd meg…” vagy tartós kérés → `voice_memories` (személyes, a Hang oldalon „Amit megjegyeztem” – törölhető). Az utolsó 40 emlék minden beszélgetésben az asszisztens előtt van.
- **Előző beszélgetés:** új beszélgetésnél az előző (7 napon belüli) beszélgetés utolsó 6 mondata összefüggésként.
- **Napi összefoglaló:** „☀️ Napi összefoglaló” gomb, vagy „mi a helyzet?” → rövid összefoglaló + 1–3 javasolt teendő; ha egyetért, javaslatként egy „igen”-nel végrehajtható.
- Kód: `src/lib/voice/actions.ts`, `src/lib/voice/agent.ts`, `/api/voice/waiting/[id]`, `/api/voice/memories/[id]`, worker „Hangasszisztens: jóváhagyott levelek” (30 mp), migráció `101_voice_actions.sql`.
  Tesztek: `tests/voice-actions.test.ts` (14); 16 szándékos hibából 15-öt elkap, 1 egyenértékű (nincs hatása).

## Javítások Dani első próbája után (2026-12-21)
Dani: „egy szia után hibára futott (nem válaszolt)”, „a női hang nagyon akadozik … túl gépies”.
- **Hibakeresés:** a Beállítások → Hangasszisztens alján „Utolsó hiba” – az API / hálózat pontos technikai üzenete (csak admin; 7 napig). A felhasználó továbbra is kimondható mondatot hall.
- **Védőháló:** ha az API a `fallbacks` mező miatt 400-at ad, egyszer újrapróbálja nélküle (és a folyamat végéig nélküle hív). A valódi okot az „Utolsó hiba” mutatja meg.
- **Felolvasás:** a legjobb telepített magyar hangot választja (prémium / továbbfejlesztett előre), mondatonként olvas (a hosszú egyben sok telefonon akadozik),
  hangválasztó + tempó (lassabb / normál / gyorsabb) + „▶ Próba” a Hang oldalon; a választás a telefonon megmarad.
  Szebb hang iPhone-on: Beállítások → Kisegítő lehetőségek → Felolvasott tartalom → Hangok → Magyar → ha van „továbbfejlesztett” változat, letöltés.
- Nyitott (Dani dönt): felhős, természetes hang (fizetős; a válasz szövege a szolgáltatóhoz kerül) – előtte hivatalos árak.

## Prémium felolvasó hang (2026-12-22)
Dani 2026-12-21: „Nekem egy chat gpt szintu hang asszisztens kellene” → „nezzuk meg eloszor a premium hangot aztan ha nem jo megy a gpt” → „Mehet a terv”.
- A Hang oldalon **„Hang forrása”**: Telefon hangja / Google (prémium) / ElevenLabs (prémium). A választás és a hang a telefonon megmarad.
- A szöveget **szó szerint** olvassa fel (csak felolvasó szolgáltatás, nem beszélgető modell) – a jóváhagyásnál ez kötelező.
- Darabonként: az első mondat hamar megszólal, a következő darab már töltődik, amíg az előző szól. Bármilyen hibánál **magától a telefon hangjára vált**
  (a Hang oldalon kiírja, miért), a technikai ok a Beállítások „Utolsó hiba” mezőjében látszik.
- A díj a hangasszisztens **havi keretébe** számít (`voice_tts_usage`, migráció 106). Listaár (2026-12-21):
  Google Chirp 3: HD 30 USD / 1 millió karakter, havi 1 millió ingyenes (a becslés ezt nem vonja le) – cloud.google.com/text-to-speech/pricing;
  ElevenLabs 0,04 USD / 1000 karakter (v4 Turbo, Flash v2.5) – elevenlabs.io/pricing/api.
- Kulcs csak a Renderben (web szolgáltatás → Environment), soha nem a chatbe / repóba; a hibaszövegből a kulcs kitakarva.
- Google: európai végpont (`eu-texttospeech.googleapis.com`), a leírás szerint a szöveget nem naplózza. ElevenLabs: alapból tanulhat a szövegből → a kapcsolót ki kell kapcsolni.

### Daninak – Google-hang beállítása
1. console.cloud.google.com → új projekt (pl. „arctavia-hang”) → számlázás (bankkártya) bekapcsolása.
2. „APIs & Services” → „Enable APIs” → **Cloud Text-to-Speech API** → Enable.
3. „Credentials” → „Create credentials” → **API key** → a kulcsot korlátozd a Cloud Text-to-Speech API-ra.
4. Render → web szolgáltatás → Environment → `GOOGLE_TTS_API_KEY` = a kulcs → Save (újraindul).
5. Ha a próba „Utolsó hiba”-ja 401 / 403 (a Google hivatalos leírása az API-kulcsot ennél a szolgáltatásnál nem említi, ezért ez a próbán derül ki):
   „IAM” → „Service accounts” → új fiók → „Keys” → „Add key” → JSON → a fájl teljes tartalma a `GOOGLE_TTS_CREDENTIALS` változóba (az API-kulcs helyett).

### Daninak – ElevenLabs-hang beállítása
1. elevenlabs.io → regisztráció → Starter csomag (6 USD / hó).
2. Beállítások → „Terms and privacy” → „Data use” → **„Improve the models for everyone” KI** (különben tanulhat a leveleink szövegéből).
3. „API Keys” → új kulcs (elég a Text to Speech és a Voices olvasás joga).
4. Render → web szolgáltatás → Environment → `ELEVENLABS_API_KEY` = a kulcs → Save.
5. Beállítások → Hangasszisztens → ElevenLabs-modell: v4 Turbo (kifejezőbb) vagy Flash v2.5 (leggyorsabb).

Kipróbálás: Hang oldal → Hang forrása → Google / ElevenLabs → Hang → „▶ Próba”. Ha nem tetszik egyik sem: következő lépés az OpenAI élő hangja (Dani döntése szerint).
