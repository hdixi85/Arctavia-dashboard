/**
 * A „Ma” csempéinek neve és magyarázata – kliensből is használható (nincs szerveroldali import).
 * A csempe száma és a mögötte lévő lista ugyanabból a lekérdezésből jön (src/lib/overview.ts → KPI_SQL).
 */
/**
 * Dani 2026-12-22 („ne legyen átfedés, azaz a 9-be ne legyen semmi a 8-ból és fordítva”): a felső sor három teendő-csempéje kizárja egymást –
 * egy levelezés pontosan egyben van: dontes (rád vár) → claude (a Claude intézi) → projekt (hír, nincs vele teendő).
 * Dani 2026-12-23: a Ma felső sorában a claude / projekt helyén a javaslatok és a saját feladatok csempéje van (OverviewBoard); a projekt-hír lejjebb került,
 * a „Claude intézi” a levéllista szakaszcíméről nyílik. A három lista továbbra is kizárja egymást.
 * A második sor (NEWS_KINDS + utolsó 7 nap) tájékoztató szám, nem teendő. A `valaszra` (dontes + claude levelei) nem csempe, de a listája és a száma él
 * (régi linkek, Claude-csatlakozó, vezetői összefoglaló).
 */
export type KpiKind = 'dontes' | 'claude' | 'projekt' | 'jatek' | 'lehetoseg' | 'negativ' | 'valaszra';
export const TODO_KINDS: KpiKind[] = ['dontes', 'claude', 'projekt'];
export const NEWS_KINDS: KpiKind[] = ['jatek', 'lehetoseg', 'negativ'];
export const KPI_KINDS: KpiKind[] = [...TODO_KINDS, ...NEWS_KINDS];
const ALL_KPI: KpiKind[] = [...KPI_KINDS, 'valaszra'];

export const KPI_INFO: Record<KpiKind, { label: string; period?: string; title: string; explain: string }> = {
  valaszra: { label: 'válaszra vár', title: 'Válaszra vár',
    explain: 'Minden levelezés, amelyre az app szerint válasz kell (az olvasott is): a „Rád vár” és „A Claude intézi” levelei együtt. Nincs benne a hírlevél / tájékoztató, a „Nem kell válasz”, a „Később” és amit „Törlés innen”-nel kivettél.' },
  dontes: { label: 'rád vár', title: 'Rád vár',
    explain: 'Csak az, amiben neked kell döntened: a levelezések, amelyek kész válasza nem megy ki magától (nem rutin levél, pénzügy, jogi rész, futó tárgyalás, kézzel átírt…), és a nyitott projekt-döntések, amelyekben nálunk kell dönteni. Levelenként látod, miért te, és mit javasol a Claude.' },
  claude: { label: 'a Claude intézi', title: 'A Claude intézi',
    explain: 'Válaszra váró levelezés, amellyel most nincs teendőd: a Claude még írja a választ, vagy a kész válasz hamarosan magától kimegy. Ha kiderül, hogy mégis döntened kell, átkerül a „Rád vár” listára – a kettőben soha nincs ugyanaz a levél.' },
  jatek: { label: 'új játék-megkeresés', period: '24 óra', title: 'Új megkeresések',
    explain: 'Az utolsó 24 órában először beérkezett levelezés, amely játék-megkeresésnek (pitch) látszik.' },
  projekt: { label: 'projekt-hír', period: '24 óra', title: 'Projekt-hírek',
    explain: 'Projekthez kötött levelezés, amelybe az utolsó 24 órában új levél jött a partnertől, és nincs vele teendő. Ha válaszolni vagy dönteni kell rá, akkor nem itt, hanem a „Rád vár” vagy „A Claude intézi” listán van.' },
  lehetoseg: { label: 'kiemelt lehetőség', title: 'Kiemelt lehetőségek',
    explain: 'Válaszra váró játékbeküldés, amelynek van Publisher Score-ja, és az első szűrésen nem bukott el. Nem 24 órás szám. A Ma oldal játékkártyái ennél többet mutatnak: ott az elmúlt 45 nap már megválaszolt játékai is szerepelnek.' },
  negativ: { label: 'negatív fejlemény', title: 'Negatív fejlemények',
    explain: 'Aktív projekt, ahol a levelekben romló feltételt találtunk (pl. alacsonyabb díj, kizárólagosság), és az utolsó 24 óra lezárásai / visszalépései.' },
};

/**
 * Második csemposor a Ma oldalon (Dani 2026-12-18: „hány új nekünk potenciálisan alkalmas játékot talált, creatort talált és hány média tartalom
 * ment ki a mi játékainknak”; időszak: „Utolsó 7 nap”). A szám = a mögötte lévő lista sorainak száma (src/lib/week-tiles.ts).
 */
export type WeekKind = 'ujjatek' | 'ujcreator' | 'tartalom';
export const WEEK_KINDS: WeekKind[] = ['ujjatek', 'ujcreator', 'tartalom'];
export const WEEK_INFO: Record<WeekKind, { label: string; period: string; title: string; explain: string }> = {
  ujjatek: { label: 'új talált játék', period: '7 nap', title: 'Új talált játékok (7 nap)',
    explain: 'Talált VR-játék (bolti felderítés vagy projektkereső), amely az utolsó 7 napban ment át az első szűrésen (ugyanaz, mint a levélben kapott játékoknál), levelezés még nincs vele, és nem jelölted „Nem érdekel”-nek. A többi a Projektkeresőben „Még elemzés alatt” látszik. A kézzel felvett és a CSV-ből betöltött játék nincs benne.' },
  ujcreator: { label: 'új talált creator', period: '7 nap', title: 'Új talált creatorok (7 nap)',
    explain: 'Az utolsó 7 nap creator-kereséseiben (a Claude keresése vagy a mély felderítés) először megtalált creatorok – csatornánként egyszer. A korábban már megtalált, a CSV-ből betöltött és a próbaadat nincs benne. A csempe csak számol: megkeresést nem küld, és nem jelzi, kit kerestünk már meg.' },
  tartalom: { label: 'kiment tartalom', period: '7 nap', title: 'Kiment tartalmak (7 nap)',
    explain: 'A posztnaplóban (Tartalmak) szereplő saját poszt / videó, amelynek megjelenési ideje az utolsó 7 napba esik. Ami nincs felvéve a posztnaplóba, vagy nincs megjelenési ideje, az nem számít bele.' },
};
export type ListKind = KpiKind | WeekKind;
export const LIST_INFO: Record<ListKind, { label: string; period?: string; title: string; explain: string }> = { ...KPI_INFO, ...WEEK_INFO };
export const isListKind = (k: string): k is ListKind => (ALL_KPI as string[]).includes(k) || (WEEK_KINDS as string[]).includes(k);

/** Az „OK mindegyik” és a Teendők magyarázata (a magyarázó mezőben). */
export const OK_ALL_EXPLAIN = 'Minden válaszra váró levelezés (az olvasott is) kész, kockázat nélküli választerve – egy gombbal jóváhagyhatod (egyszerre legfeljebb 50). A kockázatos, a kézi és a leiratkozott címzettnek szóló tervezet nincs benne; ami kimarad, a gomb alatt látszik, okkal.';
/** „Minden OK” alatt: miért marad ki egy válaszra váró levelezés. */
export const NOT_READY_LABEL: Record<'nincs_valasz' | 'kockazat' | 'kezi' | 'leiratkozott' | 'nem_kell' | 'spam_gyanu' | 'dontes' | 'atiras', string> = {
  nincs_valasz: 'még nincs kész válasz (a Claude a következő futáskor írja meg)',
  kockazat: 'kockázatos jelölés – egyenként nézd meg',
  kezi: 'kézi tervezet – egyenként küldd',
  leiratkozott: 'leiratkozott címzett – csak egyenként, megerősítéssel',
  dontes: 'a döntésed mást mond, mint a kész levél',
  atiras: 'átírást kértél, a Claude még dolgozik rajta',
  nem_kell: '„Nem igényel választ” javaslat',
  spam_gyanu: 'spam-gyanús (Levelek → Spam-ellenőrzés)',
};
export const ITEMS_EXPLAIN = 'Felül a „Rád vár” levelei, alatta amit a Claude intéz – mindkettőben a legfrissebb elöl, az olvasott is.';

/**
 * Negatív fejlemény 1–3 szóban. Ha a chat (Claude) már ellenőrizte és címkét adott, az; különben a levélből idézett mondatból
 * (ugyanazok a kulcsszavak, amelyek alapján a jelzés készült), végül általános „romló feltétel”.
 */
export function negativeLabel(n: { label?: string | null; issue: string; quote?: string | null }): string {
  if (n.label?.trim()) return n.label.trim();
  const issue = n.issue ?? '';
  if (/^AI-követés: (Elvetett|Lezárt)/.test(issue)) return /partner visszalépett/.test(issue) ? 'visszalépett' : /nem folytatjuk/.test(issue) ? 'mi elutasítottuk' : 'lezárva';
  const q = `${n.quote ?? ''} ${issue}`;
  if (/exclusiv/i.test(q)) return 'kizárólagosság';
  if (/unpaid/i.test(q)) return 'díjazás nélkül';
  if (/budget (was )?cut/i.test(q)) return 'keretcsökkentés';
  if (/(lower|reduce)[^.!?]{0,15}\bshare\b/i.test(q)) return 'kisebb részesedés';
  if (/(lower|reduce)[^.!?]{0,15}\b(fee|rate)\b/i.test(q)) return 'alacsonyabb díj';
  if (/can only (offer|pay)/i.test(q)) return 'kevesebbet ajánl';
  return 'romló feltétel';
}
