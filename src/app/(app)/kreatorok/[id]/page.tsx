import { notFound, redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { currentUser } from '@/lib/auth';
import { creatorDetail } from '@/lib/creators';
import { dealsForCreator } from '@/lib/creators/deals';
import { mergeCandidates, mergedTarget, possibleDuplicates } from '@/lib/creators/merge';
import { q } from '@/lib/db';
import { CreatorView } from './CreatorView';
import { CreatorDeals } from './CreatorDeals';
import { MergeCreator } from './MergeCreator';

export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await creatorDetail(id);
  if (!d) {
    const to = await mergedTarget(id);   // összevont creator régi linkje → a megtartott adatlapja
    if (to) redirect(`/kreatorok/${to}`);
    notFound();
  }
  const [u, dups, cands] = await Promise.all([currentUser(), possibleDuplicates(id), mergeCandidates(id)]);
  const canMerge = u?.role === 'admin' || u?.role === 'csapattag';
  // fizetett együttműködések: költséget mutat → csak Admin és Csapattag
  const [deals, games] = canMerge && u ? await Promise.all([dealsForCreator(id, u),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND stage <> 'felderitve' ORDER BY updated_at DESC LIMIT 100`)]) : [[], []];
  return (<><TopBar title={d.creator.name} back="/kreatorok" /><CreatorView d={JSON.parse(JSON.stringify(d))} />
    {canMerge && <div style={{ marginTop: 12 }}><CreatorDeals creatorId={id} deals={JSON.parse(JSON.stringify(deals))} games={games} isAdmin={u?.role === 'admin'} /></div>}
    <div style={{ marginTop: 12 }}><MergeCreator id={id} name={d.creator.name} candidates={canMerge ? cands : []} duplicates={dups} canMerge={canMerge} /></div></>);
}
