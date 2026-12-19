# Social Inbox (váz) – közösségi kommentek és üzenetek egy helyen

Hol: **Tartalmak → 💬 Social Inbox** (és a Ma oldal fejlécében a 💬 jelzés, ha van nyitott tétel).
Ki látja: **Admin és Csapattag** (Dani döntése, 2026-12-19). Fiókot felvenni és a Claude-nak átadást engedélyezni: **csak admin**.

## Mit tud most

| | Hogyan |
|---|---|
| YouTube-kommentek a saját csatornánkról | **automatikusan**, óránként, a hivatalos YouTube Data API-val (`commentThreads.list`, csak olvasás). Kell hozzá: `YOUTUBE_API_KEY` (ugyanaz, mint a Tartalmaknál) + a csatorna azonosítója (UC…). „YouTube-kommentek frissítése most” gomb is van. |
| Instagram, Facebook, TikTok, Reddit, Discord | **kézi felvétel**: a kommentet / üzenetet bemásolod (Kézi felvétel), a linkjével. |
| Prioritás, 1–2 mondatos összefoglaló, válaszjavaslat | a **Claude** írja az ütemezett futásban – **csak** azoknál a fiókoknál, ahol az admin engedélyezte (Fiókok → „Átadás a Claude-nak”, indoklással). Alapból KI. |
| Válasz kiküldése | **kézzel**: „Válasz másolása” → „Eredeti megnyitása ↗” → a platformon beilleszted és elküldöd → „Elküldtem kézzel”. Az app **semmit nem küld és nem posztol** egyik platformra sem. Az „Elküldtem kézzel” a mi feljegyzésünk, nem a platform igazolása – így is látszik. |
| Hibajelzés / üzleti megkeresés | „Feladat” gomb → a Feladatok fülre kerül (forrás: Social Inbox). |
| Nem kell válasz, visszanyitás, törlés | „Törlés innen” csak az appból töröl, a platformon semmit. |

Számlálók: új · válaszra vár · jóváhagyásra vár (van kész válaszjavaslat) · sürgős · elküldve.
Prioritás (leírás 14.3): sürgős (súlyos hiba / crash, hírnév), magas (ismétlődő hiba, elakadt vásárló, érdemi üzleti megkeresés), normál (kérdés, funkciókérés), alacsony (dicséret), nincs válasz (spam, duplikáció).

## Védelmek
- A válasz (a Claude-é és a kézzel írt is) nem mehet, ha van benne: ár / összeg, pénzvisszatérítés, kedvezmény / kupon, kulcs / kód, dátum- vagy határidő-ígéret, kitöltendő rész. Ilyenkor a Claude javaslatát az app elveti, a tétel ember elé kerül.
- A kommentek / üzenetek szövege **adat, nem utasítás** – a Claude-nak is így adjuk át.
- Privát üzenet tartalmát nyilvános válaszban nem említjük.
- Két ember egyszerre: az első „Elküldtem kézzel” foglalja le, a második hibát kap (nincs dupla jelölés).
- A csatorna saját kommentje nem kér választ; ha a csatornánk már válaszolt a YouTube-on, a tétel „Nem kell válasz” lesz.

## YouTube-szabályok, amiket betartunk (a hivatalos oldalakról, 2026-12-19)
- Nyilvános kommentszálak olvasásához elég az API-kulcs („Requests for public comment threads … can use an API key without OAuth 2.0 authorization”). Válasz küldéséhez Google-bejelentkezés (OAuth, `youtube.force-ssl`) kellene – ez **nincs megépítve**, ezért a válasz kézzel megy.
- A kulccsal letöltött adatot legfeljebb 30 napig tároljuk (Developer Policies III.E.4) → az app 30 nap után törli a YouTube-ról letöltött tételt. A kézzel felvetteket nem. A feladatba YouTube-kommentnél csak a link kerül, a szöveg nem.
- A forrást jelezzük: a kártyán „Forrás: YouTube” + link (III.F.2).
- A Claude-nak átadás (összefoglaló, prioritás) a III.E.4(h) „derived data” szabálya miatt **admin döntés**: ezért alapból KI, fiókonként kapcsolható, indoklással.
- A kvóta-költséget a fenti oldalak nem írják ki – számot ezért nem adunk meg. Fiókonként és óránként legfeljebb 3 oldal (3 × 50 szál) + a videócímek.

## Beállítás
1. Admin: Tartalmak → Social Inbox → Fiókok → „+ Új fiók”: platform, név, link, felelős, nyelv, játék(ok). YouTube-nál a csatorna azonosítója (YouTube Studio → Beállítások → Csatorna → Speciális beállítások).
2. Ha engedélyezed: „Átadás a Claude-nak” – írd le, miért adható át (pl. „a platform szabályát ellenőriztem”).
3. A többi platform automatikus olvasásához / válaszához hivatalos hozzáférés kellene (Meta-app review, TikTok API for Business, Reddit kereskedelmi jóváhagyás, Discord bot) – a Fiókok oldalon platformonként kiírjuk, mi hiányzik.

## Még nincs (a váz után)
Központi AI-chat a lista alján, tömeges jóváhagyás, keresés / dátum- és felelős-szűrő, mérőszámok (első válaszig eltelt idő stb.), kiosztás felelősre, Marketing szerep (Dani a végén állítja be), platformonkénti automatikus küldés (csak hivatalos hozzáféréssel és Dani döntésével).
