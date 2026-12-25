import { TopBar } from '@/components/TopBar';
import { mktTabs, creatorSubs } from '@/components/HubTabs';
import { listTemplates } from '@/lib/outreach';
import { TemplatesBoard } from './TemplatesBoard';

export const dynamic = 'force-dynamic';
/** Levélíró: saját sablonok mezőkkel ({nev}, {peldavideo}, {jatek}…), amelyeket a rendszer creatoronként kitölt. */
export default async function Page() {
  const items = await listTemplates();
  return (<><TopBar title="Creatorok" tabs={mktTabs('creatorok')} subs={creatorSubs('sablonok')} /><TemplatesBoard items={JSON.parse(JSON.stringify(items))} /></>);
}
