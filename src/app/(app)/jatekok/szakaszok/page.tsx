import Link from 'next/link';
import { projectTabs } from '@/components/HubTabs';
import { GameWhenLine } from '@/components/PublisherInfo';
import { gameInfo } from '@/lib/publisher-info';
import { TopBar } from '@/components/TopBar';
import { requireArea } from '@/lib/auth';
import { devOutreachCounts } from '@/lib/dev-outreach';
import { pathCounts, pathList, stagesFor } from '@/lib/game-path';
import { PATH_LABEL, WHO_LABEL, type PathStage } from '@/lib/game-path-shared';
import { canSendMail, hasArea, isAdmin, isQaManager, type Who } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

const ABOUT: Record<PathStage, string> = {
  uj: 'Döntsd el, érdekel-e. Ha igen, a játék magától az Érdekel közé kerül.', erdekel: 'Ami érdekel minket. Itt megy a levelezés, amíg nem jön kipróbálható build.',
  teszt: 'Van mit kipróbálni: kiosztjuk, és várjuk a tesztelő véleményét.', dontes: 'Kész a teszt. Mondd meg, továbbvisszük-e.', projekt: 'Amire igent mondtál: előkészítés az Asztalon, vagy már futó projekt.',
};
const EMPTY: Record<PathStage, string> = { uj: 'Most nincs új játék, amiről dönteni kell.', erdekel: 'Most nincs ilyen játék.', teszt: 'Most nincs teszten játék.', dontes: 'Most egy játék sem vár döntésre.', projekt: 'Most nincs projekt.' };
/** A részletes listák, ahol szűrni, húzni, kezelni lehet – innen nyílnak, nem külön fülek. */
const tools = (s: PathStage, u: Who, waiting: number): [string, string][] => ([
  ...(s === 'uj' ? [['/jatekok?nezet=bejovo', 'Minket kerestek – részletes lista'], ['/jatekok?nezet=uj', 'Mi kerestük – részletes lista, szűrők'], isAdmin(u) && ['/jatekok/megkeresesek', `Fejlesztő-megkeresések${waiting ? ` (${waiting} rád vár)` : ''}`]] : []),
  ...(s === 'erdekel' ? [['/jatekok', 'Kártyák videóval, szűrők'], canSendMail(u) ? ['/jatekok/valogatas?lista=eldobott', 'Eldobott játékok'] : ['/jatekok?s=elutasitott', 'Elutasított játékok'], ['/jatekok/megjelenes', 'Megjelenés után'], canSendMail(u) && ['/jatekok/figyelo', 'Játékfigyelő']] : []),
  ...(s === 'teszt' || s === 'dontes' ? [['/teszteles', 'Tesztek, tesztelők és kulcsok']] : []),
  ...(s === 'projekt' && hasArea(u, 'projektek') ? [['/asztalon', 'Asztalon'], ['/projektek', 'Futó projektek']] : []),
].filter(Boolean) as [string, string][]);

/** Játékok: egy lista, öt szakasszal (Dani 2026-12-30) – a Kereső, a Játékok, a Tesztelés és a Projektek közös belépője. */
export default async function Page({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const u = await requireArea('jatekok');
  const stages = stagesFor(u), asked = (await searchParams).s as PathStage;
  const counts = await pathCounts(u);
  const stage = stages.includes(asked) ? asked : 'uj';
  const [items, waiting] = await Promise.all([pathList(stage, u), stage === 'uj' && isAdmin(u) ? devOutreachCounts().then((c) => c.waiting).catch(() => 0) : 0]);
  const info = await gameInfo(items.map((g) => g.id), { full: hasArea(u, 'levelek') });
  return (
    <>
      <TopBar slim title="Játékok" tabs={projectTabs(u, stage, counts)} />
      <div className="stack" data-testid="path" data-stage={stage}>
        <p className="small muted" style={{ margin: '10px 0 0' }} data-testid="path-about">{ABOUT[stage]}</p>
        {stage === 'uj' && canSendMail(u) && counts.uj > 0 && <Link className="btn primary" href="/jatekok/valogatas" data-testid="path-deck">Válogatás húzással</Link>}
        <form action="/jatekok" className="row" role="search" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <input type="hidden" name="s" value="minden" />
          <input type="text" name="q" placeholder="Játék keresése név szerint" aria-label="Játék keresése név szerint" style={{ flex: 1, minWidth: 0 }} data-testid="path-search" /><button className="btn">Keresés</button></form>
        {items.length === 0 ? <p className="empty" data-testid="path-empty">{EMPTY[stage]}</p> : (
          <div className="pathlist">
            {items.map((g) => (
              <Link key={g.id} href={`/jatekok/${g.id}`} data-testid="path-game" data-who={g.step.who}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {g.image ? <img src={g.image} alt="" loading="lazy" /> : <span className="noimg" aria-hidden>🎮</span>}
                <span className="pathtext"><b>{g.name}</b><small>{g.step.text}</small>{info.has(g.id) && <GameWhenLine i={info.get(g.id)!} />}</span>
                {g.step.who === 'te' && stage !== 'uj' ? <span className="badge b-warn">{WHO_LABEL.te}</span> : g.score !== null ? <span className="tiny muted" title="Publisher Score" data-testid="path-score">{g.score} pont</span> : null}
                <span aria-hidden>›</span>
              </Link>
            ))}
          </div>
        )}
        {counts[stage] > items.length && <div className="tiny muted" data-testid="path-more">Az első {items.length} látszik a {counts[stage]} közül. A többi a részletes listában.</div>}
        <div className="pathtools" data-testid="path-tools">{tools(stage, u, waiting).filter(([h]) => h !== '/teszteles' || isQaManager(u)).map(([h, l]) => <Link key={h} href={h}>{l}<span aria-hidden>›</span></Link>)}</div>
        <div className="tiny muted">Egy játék mindig csak egy szakaszban van: {stages.map((s) => PATH_LABEL[s]).join(' → ')}.</div>
      </div>
    </>
  );
}
