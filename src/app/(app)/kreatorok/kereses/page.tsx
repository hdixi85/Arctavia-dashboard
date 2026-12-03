import { TopBar } from '@/components/TopBar';
import { creatorTabs } from '@/components/HubTabs';
import { listSearches } from '@/lib/influencers';
import { youtubeKey } from '@/lib/creators/youtube';
import { twitchConfigured } from '@/lib/creators/twitch';
import { aiProvider } from '@/lib/ai';
import { SearchForm } from './SearchForm';

export const dynamic = 'force-dynamic';
/** Influencer-kereső: célhardver + csatornák → a netről gyűjtött, forrással ellenőrzött, rangsorolt lista. Senkit nem keres meg. */
export default async function Page() {
  const items = await listSearches();
  return (
    <>
      <TopBar title="Influencer-kereső" tabs={creatorTabs('kereses')} />
      <SearchForm items={JSON.parse(JSON.stringify(items))} keys={{ ai: aiProvider().name === 'anthropic', youtube: !!youtubeKey(), twitch: twitchConfigured() }} />
    </>
  );
}
