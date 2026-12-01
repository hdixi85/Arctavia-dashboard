import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { topicDetail } from '@/lib/topics';
import { TopicView } from './TopicView';

export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const key = decodeURIComponent((await params).key);
  if (!/^[pt]:.{1,200}$/.test(key)) notFound();
  const d = await topicDetail(key);
  if (!d) notFound();
  return (
    <>
      <TopBar title={d.name} back="/levelek?f=folyamatban" />
      <TopicView data={JSON.parse(JSON.stringify(d))} />
    </>
  );
}
