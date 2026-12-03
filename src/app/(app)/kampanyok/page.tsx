import { TopBar } from '@/components/TopBar';
import { creatorTabs } from '@/components/HubTabs';
import { q } from '@/lib/db';
import { listCampaigns } from '@/lib/marketing';
import { CampaignsBoard } from './CampaignsBoard';

export const dynamic = 'force-dynamic';
/** Kampányok (brief, pilot, csatornatartalom). Semmi nem megy ki automatikusan. */
export default async function Page() {
  const [campaigns, games] = await Promise.all([listCampaigns(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`)]);
  return (<><TopBar title="Kampányok" tabs={creatorTabs('kampanyok')} /><CampaignsBoard campaigns={JSON.parse(JSON.stringify(campaigns))} games={games} /></>);
}
