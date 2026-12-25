import { TopBar } from '@/components/TopBar';
import { listCampaigns } from '@/lib/marketing';
import { CampaignsBoard } from './CampaignsBoard';

export const dynamic = 'force-dynamic';
/** Régi kampányok archívuma (csak olvasható); a Heti marketingcsomag oldaláról érhető el. */
export default async function Page() {
  return (<><TopBar title="Régi kampányok" back="/marketing" /><CampaignsBoard campaigns={JSON.parse(JSON.stringify(await listCampaigns()))} /></>);
}
