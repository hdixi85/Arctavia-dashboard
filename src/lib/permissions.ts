/**
 * Szerepek és jogosultságok – tiszta függvények (kliensen és szerveren is használható).
 *  Admin: mindent lát és csinál (beállítások, felhasználók, tesztkulcsok, bizalmas anyagok).
 *  Csapattag: Ma, Levelek, Projektek, Játékok, Creatorok; válaszol, küld, szerkeszt; beállítást és tesztkulcsot nem lát.
 *  Közreműködő: csak Játékok és Creatorok; szerkeszt, piszkozatot ír, e-mailt NEM küld; leveleket nem lát.
 *  Olvasó: csak a neki engedélyezett fülek (Projektek / Játékok / Creatorok); semmit nem módosít, nem küld.
 *  Tesztelő: csak a Tesztelés fül és abban kizárólag a saját feladatai (játékteszt: brief, build, kulcs, űrlap; és a neki osztott sima feladat: cím, határidő, üzenet);
 *    levelet, pénzügyet, tárgyalást, más tesztelő adatait nem látja.
 */
export type Role = 'admin' | 'csapattag' | 'kozremukodo' | 'olvaso' | 'tesztelo';
export type Area = 'ma' | 'levelek' | 'projektek' | 'jatekok' | 'kreatorok' | 'teszteles';
export type Who = { role: Role; tabs?: string[] | null };

export const ROLES: Role[] = ['admin', 'csapattag', 'kozremukodo', 'olvaso', 'tesztelo'];
export const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', csapattag: 'Csapattag', kozremukodo: 'Közreműködő', olvaso: 'Olvasó', tesztelo: 'Tesztelő' };
export const ROLE_DESC: Record<Role, string> = {
  admin: 'mindent lát és csinál, beállítások és felhasználók is',
  csapattag: 'levelek, projektek, játékok, creatorok; válaszol és küld; tesztkulcsot kezel (csak az utolsó 4 karaktert látja); felhasználót és bizalmas eladási adatot nem lát',
  kozremukodo: 'csak Játékok és Creatorok; szerkeszt, piszkozatot ír; e-mailt nem küld, leveleket nem lát',
  olvaso: 'csak a kiválasztott füleket látja; semmit nem módosít',
  tesztelo: 'csak a neki kiosztott játéktesztet (brief, build, kulcs, értékelő űrlap) és feladatot látja; levelet, pénzügyet nem',
};
export const AREA_LABEL: Record<Area, string> = { ma: 'Ma', levelek: 'Levelek', projektek: 'Projektek', jatekok: 'Játékok', kreatorok: 'Creatorok', teszteles: 'Tesztelés' };
export const AREA_HOME: Record<Area, string> = { ma: '/ma', levelek: '/levelek', projektek: '/projektek', jatekok: '/jatekok/szakaszok', kreatorok: '/kreatorok', teszteles: '/teszteles' };
/** Olvasónak választható fülek (levelek nem: a levelezés csak Adminnak és Csapattagnak látszik). */
export const READER_TABS: Area[] = ['projektek', 'jatekok', 'kreatorok'];
const ALL: Area[] = ['ma', 'levelek', 'projektek', 'jatekok', 'kreatorok', 'teszteles'];

export function areasOf(u: Who): Area[] {
  if (u.role === 'admin' || u.role === 'csapattag') return ALL;
  if (u.role === 'kozremukodo') return ['jatekok', 'kreatorok'];
  if (u.role === 'tesztelo') return ['teszteles'];
  return READER_TABS.filter((a) => (u.tabs ?? []).includes(a));
}
export const hasArea = (u: Who, a: Area) => areasOf(u).includes(a);
export const canEdit = (u: Who) => u.role !== 'olvaso';
export const canSendMail = (u: Who) => u.role === 'admin' || u.role === 'csapattag';
export const isAdmin = (u: Who) => u.role === 'admin';
/** QA-feladatot kioszt és értékelést átnéz: Admin és Csapattag (Márk). A kulcstár és a kulcs kiadásának jóváhagyása csak Admin. */
export const isQaManager = (u: Who) => u.role === 'admin' || u.role === 'csapattag';
/** Kezdőoldal: akinek van Ma oldala, annak a Ma – ott vannak a teendői (Dani 2026-12-28); máshol az első engedélyezett fül. */
export function homeOf(u: Who): string {
  const a = areasOf(u)[0];
  return a ? AREA_HOME[a] : '/beallitasok';
}

/** Oldal-útvonal → terület (az Asztalon a projektek adatait mutatja, a Kampányok a Creatorok alatt van). */
export function pageArea(pathname: string): Area | null {
  const seg = pathname.split('/')[1] ?? '';
  const map: Record<string, Area> = { ma: 'ma', csapat: 'ma', levelek: 'levelek', projektek: 'projektek', asztalon: 'projektek', jatekok: 'jatekok', kreatorok: 'kreatorok', kampanyok: 'kreatorok', teszteles: 'teszteles', tartalmak: 'jatekok', marketing: 'levelek', feladatok: 'projektek', hang: 'levelek' };
  return map[seg] ?? null;
}

/** API-útvonal → terület; 'altalanos' = bármely bejelentkezett felhasználó (értesítések, saját jelszó, élő frissítés). */
export function apiArea(pathname: string): Area | 'altalanos' | 'admin' {
  const seg = pathname.replace(/^\/api\//, '').split('/')[0] ?? '';
  const map: Record<string, Area | 'altalanos' | 'admin'> = {
    threads: 'levelek', 'mail-files': 'levelek', drafts: 'levelek', batch: 'levelek', briefing: 'levelek', digest: 'levelek', metrics: 'levelek', 'sender-rules': 'levelek', spam: 'levelek',
    sync: 'levelek', topics: 'levelek', suggestions: 'levelek', optouts: 'levelek', stops: 'levelek', coach: 'levelek', voice: 'levelek', rules: 'levelek', autonomy: 'levelek', gmail: 'admin', import: 'admin', 'own-data': 'admin', settings: 'admin', users: 'admin', demo: 'levelek',
    projects: 'projektek', desk: 'projektek', decisions: 'projektek', todos: 'projektek', tasks: 'projektek', reminders: 'projektek', jobs: 'projektek',
    qa: 'teszteles', games: 'jatekok', 'similar-games': 'jatekok', content: 'jatekok', social: 'jatekok', marketing: 'levelek', media: 'levelek', creators: 'kreatorok', outreach: 'kreatorok', templates: 'kreatorok', influencers: 'kreatorok',
    changes: 'altalanos', notifications: 'altalanos', oauth: 'altalanos', // oauth/authorize: a szerepet az issueCode ellenőrzi (Admin, Csapattag)
    deck: 'levelek',   // húzogatós válogatás (játékok, creatorok): Admin / Csapattag; levélben jött játékról csak admin (lead-choice)
    ux: 'altalanos',   // használat rögzítése: mindenki a saját lépéseit küldi; a listát és a döntést a végpont csak adminnak engedi
    push: 'altalanos', auth: 'altalanos', health: 'altalanos',
    'saved-filters': 'altalanos',   // személyes mentett szűrők; az oldalhoz (Levelek / Játékok) való hozzáférést a lib ellenőrzi
    'dev-outreach': 'jatekok',     // proaktív fejlesztő-megkeresés – egyelőre csak admin (lásd apiDenied)
  };
  return map[seg] ?? 'admin';   // ismeretlen új végpont: alapból csak admin (biztonságos alapértelmezés)
}

/** null = engedélyezett; különben a hibaüzenet. */
export function apiDenied(u: Who, method: string, pathname: string): string | null {
  const area = apiArea(pathname);
  if (area === 'admin') return isAdmin(u) ? null : 'Ehhez admin jogosultság kell.';
  if (area !== 'altalanos' && !hasArea(u, area)) return 'Ehhez a részhez nincs hozzáférésed.';
  if (method !== 'GET' && area !== 'altalanos' && !canEdit(u)) return 'Olvasó szerepkörrel nem módosíthatsz.';
  // e-mail küldés a Creatorok fülről: csak Admin és Csapattag
  if (method !== 'GET' && /^\/api\/outreach\/queue\/?$/.test(pathname) && !canSendMail(u)) return 'E-mailt csak Admin vagy Csapattag küldhet.';
  // fizetős webes keresés (AI-költség) indítása: csak Admin és Csapattag
  if (method === 'POST' && /^\/api\/influencers\/?$/.test(pathname) && !canSendMail(u)) return 'Új keresést csak Admin vagy Csapattag indíthat (AI-költség).';
  // mély felderítés (hivatalos API, a közös YouTube-kvótát használja): csak Admin és Csapattag
  if (method === 'POST' && /^\/api\/influencers\/felderites\/?$/.test(pathname) && !canSendMail(u)) return 'Felderítést csak Admin vagy Csapattag indíthat.';
  if (method === 'POST' && /^\/api\/influencers\/results\/[^/]+\/ok\/?$/.test(pathname) && !canSendMail(u)) return 'Megkeresést csak Admin vagy Csapattag kérhet.';
  // a creatorlista kézi frissítése (a közös YouTube-kvótát használja): csak Admin és Csapattag
  if (method === 'POST' && /^\/api\/creators\/refresh\/?$/.test(pathname) && !canSendMail(u)) return 'A creatorlistát csak Admin vagy Csapattag frissítheti.';
  // „Nem hasonló” (hasonló játékok): Admin és Csapattag
  if (/^\/api\/similar-games\/?$/.test(pathname) && !canSendMail(u)) return 'Ehhez Admin vagy Csapattag jogosultság kell.';
  // marketingbüdzsé (V1.8 10.): csak Admin és Csapattag (olvasni is); keretet és túlkeretet csak admin – ezt a lib ellenőrzi
  if (/^\/api\/games\/[^/]+\/marketing(\/|$)/.test(pathname) && !canSendMail(u)) return 'A marketingbüdzsé csak Adminnak és Csapattagnak érhető el.';
  // fizetett creator-együttműködések (V1.8 11.): költséget mutat → csak Admin és Csapattag (olvasni is)
  if (/^\/api\/creators\/[^/]+\/deals(\/|$)/.test(pathname) && !canSendMail(u)) return 'A fizetett együttműködéseket csak Admin és Csapattag kezeli.';
  // Social Inbox (V1.8 14.3, Dani 2026-12-19): közösségi kommentek / üzenetek – csak Admin és Csapattag (olvasni is); fiókot és AI-engedélyt csak admin (a lib ellenőrzi)
  if (/^\/api\/social(\/|$)/.test(pathname) && !canSendMail(u)) return 'A Social Inboxot csak Admin és Csapattag kezeli.';
  // proaktív fejlesztő-megkeresés (Dani 2026-12-20: „Egyelore csak admin”): indítás, átírás, küldés, „Nem érdekel”, kézbesíthetetlen címek – olvasni sem más
  if ((/^\/api\/dev-outreach(\/|$)/.test(pathname) || /^\/api\/games\/[^/]+\/dev-outreach(\/|$)/.test(pathname)) && !isAdmin(u)) return 'Fejlesztő-megkeresést egyelőre csak admin kezel.';
  // vészleállítás (20.): bekapcsolni Admin vagy Csapattag, feloldani csak admin (ezt a setStop ellenőrzi)
  if (method !== 'GET' && /^\/api\/stops\/?$/.test(pathname) && !canSendMail(u)) return 'Vészleállítást csak Admin vagy Csapattag kapcsolhat.';
  return null;
}
