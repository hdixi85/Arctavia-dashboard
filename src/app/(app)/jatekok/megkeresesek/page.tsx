import { TopBar } from '@/components/TopBar';
import { projectTabs, scoutSubs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { devAutoSettings, devOutreachCounts, listDevOutreach, listUndeliverable } from '@/lib/dev-outreach';
import { dailyLimit, outreachUsage } from '@/lib/outreach';
import { DevOutreachBoard } from './DevOutreachBoard';

export const dynamic = 'force-dynamic';

/**
 * Proaktív fejlesztő-megkeresés (V1.8 6. és 6.1.; Dani 2026-12-20: „Egyelore csak admin”). A Claude által írt első levelek: átírás, „Elküldöm”, „Nem érdekel”;
 * az elküldöttek állapota (válaszolt / visszapattant) és a kézbesíthetetlen címek. 12 órás automatikus küldés: migráció 107 (Dani 2026-12-22: „Igen mehet”).
 */
export default async function Page() {
  const u = await requirePageUser();
  if (u.role !== 'admin') {
    return (<><TopBar title="Kereső" tabs={projectTabs(u, 'kereso')} subs={scoutSubs(u, 'fejlesztok')} /><div className="card small">Fejlesztő-megkeresést egyelőre csak admin kezel.</div></>);
  }
  const [items, bad, counts, used, auto] = await Promise.all([listDevOutreach(), listUndeliverable(), devOutreachCounts(), outreachUsage(), devAutoSettings()]);
  return (
    <>
      <TopBar title="Kereső" tabs={projectTabs(u, 'kereso')} subs={scoutSubs(u, 'fejlesztok', { varo: counts.waiting })} />
      <div className="stack" style={{ gap: 10 }}>
        <DevOutreachBoard items={JSON.parse(JSON.stringify(items))} undeliverable={JSON.parse(JSON.stringify(bad))} waiting={counts.waiting} writing={counts.writing} auto={auto} />
        <div className="card small tiny muted" data-testid="devout-intro">
          <b>Hogyan működik?</b> Ha egy talált játéknál az <b>Érdekel</b>-re nyomsz (vagy jobbra húzod), a Claude megírja az első levelet a fejlesztő nyilvános üzleti címére (a cím forrását az app ellenőrzi).
          Itt átírhatod, és az <b>Elküldöm</b> gombbal küldöd el; {auto.enabled ? <>ha 12 órán belül nem nyúlsz hozzá, magától elküldöm (naponta legfeljebb {auto.dailyMax})</> : 'magától semmi nem megy ki'}. Márk CC-ben kapja. A <b>Nem érdekel</b> leveszi a listáról (nem tiltólista, bármikor visszaállítható a Keresőben).
          Napi keret (creator- és fejlesztő-megkeresés együtt): {used.n} / {dailyLimit()} az utolsó 24 órában. A visszapattant cím a kézbesíthetetlen címek közé kerül – oda több megkeresés nem megy.
        </div>
      </div>
    </>
  );
}
