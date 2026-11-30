# Fázisterv

| Fázis | Tartalom | Állapot |
|---|---|---|
| 1 | Alap (Next.js, PostgreSQL, PWA, belépés, 3 fül), Levelek teljes jóváhagyási és küldési folyamata, Márk BCC, OK mindegyik, idempotencia, visszaellenőrzés, napló, mérőszámok | **kész** |
| 2 | Futó projektek (fázis, Nálunk/Náluk/Külső félnél, több nyitott döntés, idővonal, kuka), emlékeztetők szerveroldali ütemezéssel + push, Asztalon lista, bevétel-forgatókönyvek, minimum ügynöki díj, fedezet, kockázati jelzés, rangsor | **kész** (jóváhagyásra vár) |
| 3 | Anthropic-adapter (strukturált, validált javaslatok), projekt-állapotfrissítési javaslatok, sablonok, utánkövetés (Náluk + dátum), napi összefoglaló, Tájékoztató szűrő finomítás | |
| 4 | Játékértékelés (videó/leírás, automatikus buildpróba helyi mintajátékkal, Windows tesztfuttató, döntési kártya), piaci elemzés forrásokkal | |

## AI-költségbecslés (Anthropic API, 2026. novemberi listaárak)

Árak: Claude Sonnet 5.5 – 2 USD / 1M bemeneti token, 10 USD / 1M kimeneti token; Claude Haiku 5.5 – 0,10 / 0,50 USD
(100 ezer token alatti kéréseknél). Forrás: https://platform.claude.com/docs/en/about-claude/pricing

Feltételezések (becslés, nem mért adat): havi ~150–250 feldolgozandó bejövő levél (az info@ postafiók 14 napos forgalma alapján),
levelenként egy Haiku-besorolás (~4 000 be / 300 ki token) és egy Sonnet-tervezet (~8 000 be / 800 ki token).

| Tétel | Havi becslés |
|---|---|
| Levelek besorolása + tervezetek | kb. 4–7 USD |
| Átírások, utánkövetések, összefoglalók | kb. 2–4 USD |
| Játékértékelés + piaci elemzés (4. fázis, havi 10–20 projekt) | kb. 2–5 USD + a webes keresés díja |
| **Összesen** | **kb. 10–20 USD / hó** |

A tényleges költség a levélforgalomtól és a szálak hosszától függ; a Beállítások oldalra a 3. fázisban mért havi tokenfelhasználás kerül.
