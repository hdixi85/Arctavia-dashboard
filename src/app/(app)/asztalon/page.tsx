import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { hubTabs } from '@/components/HubTabs';
import { deskList, projectCounts, type ProjectFilter } from '@/lib/projects';
import { NewProjectButton } from '../projektek/NewProjectButton';
import { DeskBoard } from './DeskBoard';

export const dynamic = 'force-dynamic';
const CHIPS: [ProjectFilter, string][] = [['aktiv', 'Aktív'], ['lezart', 'Lezárt / elvetett'], ['archivalt', 'Archivált'], ['kuka', 'Kuka']];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter = (CHIPS.map((c) => c[0]) as string[]).includes(sp.f ?? '') ? (sp.f as ProjectFilter) : 'aktiv';
  const [items, counts] = await Promise.all([deskList(filter), projectCounts()]);
  return (
    <>
      <TopBar title="Asztalon" tabs={hubTabs('asztalon')}><NewProjectButton kind="asztalon" /></TopBar>
      <nav className="chips" aria-label="Szűrők">
        {CHIPS.map(([k, l]) => <Link key={k} className="chip" href={`/asztalon?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{l}{k === 'kuka' && counts.kuka_asztalon ? ` (${counts.kuka_asztalon})` : ''}</Link>)}
      </nav>
      <DeskBoard items={JSON.parse(JSON.stringify(items))} canReorder={filter === 'aktiv'} />
    </>
  );
}
