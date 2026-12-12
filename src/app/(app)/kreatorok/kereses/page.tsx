import { TopBar } from '@/components/TopBar';
import { creatorTabs } from '@/components/HubTabs';
import { listSearches } from '@/lib/influencers';
import { youtubeKey } from '@/lib/creators/youtube';
import { twitchConfigured } from '@/lib/creators/twitch';
import { aiProvider, externalActive } from '@/lib/ai';
import { SearchForm } from './SearchForm';
import { ImportForm } from './ImportForm';
import Link from 'next/link';
import { currentUser } from '@/lib/auth';
import { canSendMail } from '@/lib/permissions';
import { listDatabase } from '@/lib/influencers/database';
import { activeDiscovery, ytLimits, ytQuota } from '@/lib/influencers/discovery';
import { DiscoveryForm } from './DiscoveryForm';

export const dynamic = 'force-dynamic';
/** Influencer-kereső: célhardver + csatornák → a netről gyűjtött, forrással ellenőrzött, rangsorolt lista. Senkit nem keres meg. */
export default async function Page() {
  const [items, db, user, active, quota] = await Promise.all([listSearches(), listDatabase(), currentUser(), activeDiscovery(), ytQuota()]);
  const total = db.counts.reduce((a, c) => a + c.n, 0);
  return (
    <>
      <TopBar title="Influencer-kereső" tabs={creatorTabs('kereses')} />
      <Link href="/kreatorok/kereses/adatbazis" className="card small dlink" data-testid="inf-db-link"><b>Influencer-adatbázis: {total} profil</b>
        <div className="tiny muted">Minden keresés és betöltés egy listában, piac-címkékkel (VR / PS VR2 / PC), ingyenes frissítéssel, Excel-letöltéssel ›</div></Link>
      {user?.role === 'admin' && <ImportForm />}
      <DiscoveryForm keys={{ youtube: !!youtubeKey(), twitch: twitchConfigured() }} canStart={!!user && canSendMail(user)} active={active} quota={{ ...quota, limits: ytLimits() }} />
      <SearchForm items={JSON.parse(JSON.stringify(items))} keys={{ ai: aiProvider().name === 'anthropic', youtube: !!youtubeKey(), twitch: twitchConfigured() }} canSearch={!!user && canSendMail(user)} external={externalActive()} />
    </>
  );
}
