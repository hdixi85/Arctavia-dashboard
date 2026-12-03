import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { creatorDetail } from '@/lib/creators';
import { CreatorView } from './CreatorView';

export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await creatorDetail(id);
  if (!d) notFound();
  return (<><TopBar title={d.creator.name} back="/kreatorok" /><CreatorView d={JSON.parse(JSON.stringify(d))} /></>);
}
