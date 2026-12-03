import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { searchDetail } from '@/lib/influencers';
import { ResultsView } from './ResultsView';

export const dynamic = 'force-dynamic';
/** Egy influencer-keresés rangsorolt találatai csatornánként; futás közben frissül. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ch?: string; sort?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await searchDetail(id, { channel: sp.ch, sort: sp.sort });
  if (!d) notFound();
  return (<><TopBar title="Influencerek" back="/kreatorok/kereses" /><ResultsView d={JSON.parse(JSON.stringify(d))} sp={sp} /></>);
}
