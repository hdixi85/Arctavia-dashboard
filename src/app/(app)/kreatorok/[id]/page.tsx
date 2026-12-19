import { notFound, redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { currentUser } from '@/lib/auth';
import { creatorDetail } from '@/lib/creators';
import { mergeCandidates, mergedTarget, possibleDuplicates } from '@/lib/creators/merge';
import { CreatorView } from './CreatorView';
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
  return (<><TopBar title={d.creator.name} back="/kreatorok" /><CreatorView d={JSON.parse(JSON.stringify(d))} />
    <div style={{ marginTop: 12 }}><MergeCreator id={id} name={d.creator.name} candidates={canMerge ? cands : []} duplicates={dups} canMerge={canMerge} /></div></>);
}
