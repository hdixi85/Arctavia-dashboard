import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { devOutreachCounts, listDevOutreach, listUndeliverable } from '@/lib/dev-outreach';
import { dailyLimit, outreachUsage } from '@/lib/outreach';
import { DevOutreachBoard } from './DevOutreachBoard';

export const dynamic = 'force-dynamic';

/**
 * Proaktív fejlesztő-megkeresés (V1.8 6. és 6.1.; Dani 2026-12-20: „Egyelore csak admin”). A Claude által írt első levelek: átírás, „Elküldöm”, „Nem érdekel”;
 * az elküldöttek állapota (válaszolt / visszapattant) és a kézbesíthetetlen címek. Az AI soha nem küld magától.
 */
export default async function Page() {
  const u = await requirePageUser();
  if (u.role !== 'admin') {
    return (<><TopBar title="Fejlesztő-megkeresések" back="/jatekok" /><div className="card small">Fejlesztő-megkeresést egyelőre csak admin kezel.</div></>);
  }
  const [items, bad, counts, used] = await Promise.all([listDevOutreach(), listUndeliverable(), devOutreachCounts(), outreachUsage()]);
  return (
    <>
      <TopBar title="Fejlesztő-megkeresések" back="/jatekok" />
      <div className="stack" style={{ gap: 10 }}>
        <div className="card small tiny muted" data-testid="devout-intro">
          A Projektkeresőben „Érdekel”-nek jelölt játéknál a „✉ Megkeresés” gombbal kéred, és a Claude megírja az első levelet a fejlesztő nyilvános üzleti címére (a cím forrását az app ellenőrzi).
          Itt átírhatod, és az <b>Elküldöm</b> gombbal küldöd el – magától semmi nem megy ki. Márk CC-ben kapja. A <b>Nem érdekel</b> leveszi a listáról (nem tiltólista, bármikor visszaállítható a Projektkeresőben).
          Napi keret (creator- és fejlesztő-megkeresés együtt): {used.n} / {dailyLimit()} az utolsó 24 órában. A visszapattant cím a kézbesíthetetlen címek közé kerül – oda több megkeresés nem megy.
        </div>
        <DevOutreachBoard items={JSON.parse(JSON.stringify(items))} undeliverable={JSON.parse(JSON.stringify(bad))} waiting={counts.waiting} writing={counts.writing} />
      </div>
    </>
  );
}
