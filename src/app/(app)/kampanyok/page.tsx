import { TopBar } from '@/components/TopBar';
import { hubTabs } from '@/components/HubTabs';
import { q } from '@/lib/db';
import { listCampaigns, listOutreach } from '@/lib/marketing';
import { CampaignsBoard } from './CampaignsBoard';

export const dynamic = 'force-dynamic';
/** Kampányok: creator-megkeresések (piszkozat → jóváhagyás) és kampányok (brief, pilot, csatornatartalom). Semmi nem megy ki automatikusan. */
export default async function Page() {
  const [outreach, campaigns, games] = await Promise.all([listOutreach(), listCampaigns(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`)]);
  return (<><TopBar title="Kampányok" tabs={hubTabs('kampanyok')} /><CampaignsBoard outreach={JSON.parse(JSON.stringify(outreach))} campaigns={JSON.parse(JSON.stringify(campaigns))} games={games} /></>);
}
