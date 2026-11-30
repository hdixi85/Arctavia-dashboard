# Fázisterv

| Fázis | Tartalom | Állapot |
|---|---|---|
| 1 | Alap (Next.js, PostgreSQL, PWA, belépés, 3 fül), Levelek teljes jóváhagyási és küldési folyamata, Márk BCC, OK mindegyik, idempotencia, visszaellenőrzés, napló, mérőszámok | **kész** |
| 2 | Futó projektek (fázis, Nálunk/Náluk/Külső félnél, több nyitott döntés, idővonal, kuka), emlékeztetők szerveroldali ütemezéssel + push, Asztalon lista, bevétel-forgatókönyvek, minimum ügynöki díj, fedezet, kockázati jelzés, rangsor | **kész** |
| 3 | Anthropic-adapter (strukturált, validált javaslatok, tartalék), projekt-állapotfrissítési javaslatok, utánkövetés (3 munkanap), napi összefoglaló (munkanap 8:30), Tájékoztató feladói szabályok, éles felhasználók és jelszócsere. Sablonok helyett minden válasz személyre szabott (felhasználói döntés). | **kész** (jóváhagyásra vár) |
| 4 | Játékértékelés (videó/leírás, automatikus buildpróba helyi mintajátékkal, Windows tesztfuttató, döntési kártya), piaci elemzés forrásokkal | |

## AI-költségbecslés (Anthropic API, 2026. novemberi listaárak)

Árak: Claude Sonnet 5.5 – 2 USD / 1M bemeneti token, 10 USD / 1M kimeneti token; Claude Haiku 5.5 – 0,10 / 0,50 USD
(100 ezer token alatti kéréseknél). Forrás: https://platform.claude.com/docs/en/about-claude/pricing

Feltételezések (becslés, nem mért adat): havi ~150–250 feldolgozandó bejövő levél (az info@ postafiók 14 napos forgalma alapján).
A 3. fázis megvalósítása levelenként **egy** Claude Sonnet 5.5 hívást használ (~6 000 be / ~800 ki token ≈ 0,02 USD);
automatikus és „Tájékoztató” levél nem megy AI-hoz; a napi összefoglaló nem használ AI-t.

| Tétel | Havi becslés |
|---|---|
| Levelek besorolása + személyre szabott tervezet (150–250 × ~0,02 USD) | kb. 3–5 USD |
| Utánkövetések (havi 20–40 × ~0,01 USD) | kb. 0,5 USD alatt |
| Játékértékelés + piaci elemzés (4. fázis, havi 10–20 projekt) | kb. 2–5 USD + a webes keresés díja |
| **Összesen** | **kb. 6–11 USD / hó** (Haiku 5.5-tel – `AI_MODEL=claude-haiku-5-5` – ennek töredéke, gyengébb tervezetminőséggel) |

A tényleges költség a levélforgalomtól és a szálak hosszától függ; a Beállítások oldalon a mért havi tokenfelhasználás és a listaár alapján becsült költség látszik.
