import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { campaignDetail } from '@/lib/marketing';
import { CampaignView } from './CampaignView';

export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await campaignDetail(id);
  if (!d) notFound();
  return (<><TopBar title="Kampány" back="/kampanyok" /><CampaignView d={JSON.parse(JSON.stringify(d))} /></>);
}
