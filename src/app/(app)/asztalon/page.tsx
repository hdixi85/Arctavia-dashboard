import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { projectTabs, projectSubs } from '@/components/HubTabs';
import { FlowNote } from '@/components/FlowNote';
import { LinkReviewList } from '@/components/LinkReviewList';
import { requirePageUser } from '@/lib/auth';
import { deskNext, deskTidyView } from '@/lib/desk-tidy';
import { canSendMail, hasArea, isAdmin } from '@/lib/permissions';
import { cardsWithoutMail, deskList, projectCounts, withoutFinance, type ProjectFilter } from '@/lib/projects';
import { NewProjectButton } from '../projektek/NewProjectButton';
import { DeskBoard } from './DeskBoard';
import { DeskTidy } from './DeskTidy';

export const dynamic = 'force-dynamic';
const CHIPS: [ProjectFilter, string][] = [['aktiv', 'Aktív'], ['lezart', 'Lezárt / elvetett'], ['archivalt', 'Archivált'], ['kuka', 'Kuka']];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter = (CHIPS.map((c) => c[0]) as string[]).includes(sp.f ?? '') ? (sp.f as ProjectFilter) : 'aktiv';
  const [items, counts, user, tidy] = await Promise.all([deskList(filter), projectCounts(), requirePageUser(), deskTidyView()]);
  const next = filter === 'aktiv' && canSendMail(user) ? await deskNext(items.map((x) => x.id)) : {};
  return (
    <>
      <TopBar title="Projektek" tabs={projectTabs(user, 'projektek')} subs={projectSubs('asztalon', { futo: counts.futo, asztalon: counts.asztalon})}><NewProjectButton kind="asztalon" /></TopBar>
      <FlowNote at="asztalon" />
      {isAdmin(user) && <DeskTidy v={JSON.parse(JSON.stringify(tidy))} />}
      <LinkReviewList />
      <nav className="chips" aria-label="Szűrők">
        {CHIPS.map(([k, l]) => <Link key={k} className="chip" href={`/asztalon?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{l}{k === 'kuka' && counts.kuka_asztalon ? ` (${counts.kuka_asztalon})` : ''}</Link>)}
      </nav>
      <DeskBoard items={JSON.parse(JSON.stringify(canSendMail(user) ? items : cardsWithoutMail(items, hasArea(user, 'levelek')).map(withoutFinance)))} canReorder={filter === 'aktiv'} next={next} />
    </>
  );
}
