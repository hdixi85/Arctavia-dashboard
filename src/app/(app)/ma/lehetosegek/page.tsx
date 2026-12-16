import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { featuredGames } from '@/lib/featured';
import { FeaturedList } from './FeaturedList';

export const dynamic = 'force-dynamic';

/** Minden pontozott játék (az utóbbi 45 napban mozgott levelezésekből), Publisher Score szerint; az előszűrésen elbukottak a lista végén, jelölve. */
export default async function Page() {
  await requirePageUser();
  const items = await featuredGames();
  return (
    <>
      <TopBar title="Lehetőségek" back="/ma" />
      <FeaturedList items={JSON.parse(JSON.stringify(items))} />
    </>
  );
}
