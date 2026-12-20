import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { LinkReviewList } from '@/components/LinkReviewList';
import { hubTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { canSendMail, hasArea } from '@/lib/permissions';
import { deskList, projectCounts, withoutFinance, type ProjectFilter } from '@/lib/projects';
import { NewProjectButton } from '../projektek/NewProjectButton';
import { DeskBoard } from './DeskBoard';

export const dynamic = 'force-dynamic';
const CHIPS: [ProjectFilter, string][] = [['aktiv', 'Aktív'], ['lezart', 'Lezárt / elvetett'], ['archivalt', 'Archivált'], ['kuka', 'Kuka']];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter = (CHIPS.map((c) => c[0]) as string[]).includes(sp.f ?? '') ? (sp.f as ProjectFilter) : 'aktiv';
  const [items, counts, user] = await Promise.all([deskList(filter), projectCounts(), requirePageUser()]);
  return (
    <>
      <TopBar title="Asztalon" tabs={hubTabs('asztalon', true, hasArea(user, 'teszteles'))}><NewProjectButton kind="asztalon" /></TopBar>
      <LinkReviewList />
      <nav className="chips" aria-label="Szűrők">
        {CHIPS.map(([k, l]) => <Link key={k} className="chip" href={`/asztalon?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{l}{k === 'kuka' && counts.kuka_asztalon ? ` (${counts.kuka_asztalon})` : ''}</Link>)}
      </nav>
      <DeskBoard items={JSON.parse(JSON.stringify(canSendMail(user) ? items : items.map(withoutFinance)))} canReorder={filter === 'aktiv'} />
    </>
  );
}
