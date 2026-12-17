/**
 * A „Ma” csempéinek neve és magyarázata – kliensből is használható (nincs szerveroldali import).
 * A csempe száma és a mögötte lévő lista ugyanabból a lekérdezésből jön (src/lib/overview.ts → KPI_SQL).
 */
export type KpiKind = 'valaszra' | 'jatek' | 'projekt' | 'lehetoseg' | 'negativ' | 'dontes';
export const KPI_KINDS: KpiKind[] = ['valaszra', 'jatek', 'projekt', 'lehetoseg', 'negativ', 'dontes'];

export const KPI_INFO: Record<KpiKind, { label: string; period?: string; title: string; explain: string }> = {
  valaszra: { label: 'válaszra vár', title: 'Válaszra vár',
    explain: 'Minden levelezés, amelyre az app szerint válasz kell (az olvasott is) – ugyanaz, mint a Teendők. Nincs benne a hírlevél / tájékoztató, a „Nem kell válasz”, a „Később” és amit „Törlés innen”-nel kivettél. Nem 24 órás szám.' },
  jatek: { label: 'új játék-megkeresés', period: '24 óra', title: 'Új megkeresések',
    explain: 'Az utolsó 24 órában először beérkezett levelezés, amely játék-megkeresésnek (pitch) látszik.' },
  projekt: { label: 'projekt-fejlemény', period: '24 óra', title: 'Projekt-fejlemények',
    explain: 'Projekthez kötött levelezés, amelybe az utolsó 24 órában új levél jött a partnertől.' },
  lehetoseg: { label: 'kiemelt lehetőség', title: 'Kiemelt lehetőségek',
    explain: 'Válaszra váró játékbeküldés, amelynek van Publisher Score-ja, és az előszűrésen nem bukott el (ugyanaz az alap, mint a Kiemelt lehetőségek sávé). Nem 24 órás szám.' },
  negativ: { label: 'negatív fejlemény', title: 'Negatív fejlemények',
    explain: 'Aktív projekt, ahol a levelekben romló feltételt találtunk (pl. alacsonyabb díj, kizárólagosság), és az utolsó 24 óra lezárásai / visszalépései.' },
  dontes: { label: 'döntésre vár', title: 'Döntésre vár',
    explain: 'Minden levelezés, amelynek kész választerve NEM megy ki magától (nem rutin levél, pénzügy, jogi rész, futó tárgyalás, kézzel átírt…), és a nyitott projekt-döntések. Levelenként: miért neked kell döntened, és mit javasol a Claude – onnan el is küldheted. Ami csak a várakozási idő miatt áll, vagy amire a Claude még ír választ, nincs benne. Nem 24 órás szám.' },
};

/** Az „OK mindegyik” és a Teendők magyarázata (a magyarázó mezőben). */
export const OK_ALL_EXPLAIN = 'Minden válaszra váró levelezés (az olvasott is) kész, kockázat nélküli választerve – egy gombbal jóváhagyhatod (egyszerre legfeljebb 50). A kockázatos, a kézi és a leiratkozott címzettnek szóló tervezet nincs benne; ami kimarad, a gomb alatt látszik, okkal.';
/** „Minden OK” alatt: miért marad ki egy válaszra váró levelezés. */
export const NOT_READY_LABEL: Record<'nincs_valasz' | 'kockazat' | 'kezi' | 'leiratkozott' | 'nem_kell' | 'spam_gyanu', string> = {
  nincs_valasz: 'még nincs kész válasz (a Claude a következő futáskor írja meg)',
  kockazat: 'kockázatos jelölés – egyenként nézd meg',
  kezi: 'kézi tervezet – egyenként küldd',
  leiratkozott: 'leiratkozott címzett – csak egyenként, megerősítéssel',
  nem_kell: '„Nem igényel választ” javaslat',
  spam_gyanu: 'spam-gyanús (Levelek → Spam-ellenőrzés)',
};
export const ITEMS_EXPLAIN = 'Minden válaszra váró levelezés (az olvasott is), a legfrissebb elöl.';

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
