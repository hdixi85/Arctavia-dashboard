import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { featuredGames } from '@/lib/featured';
import { FeaturedList } from './FeaturedList';

export const dynamic = 'force-dynamic';

/** Minden pontozott játék (a régebbiek is), Publisher Score szerint; az előszűrésen elbukottak a lista végén, jelölve. */
export default async function Page() {
  const user = await requirePageUser();
  const items = await featuredGames({ all: true });
  return (
    <>
      <TopBar title="Lehetőségek" back="/ma" />
      <FeaturedList items={JSON.parse(JSON.stringify(items))} canChoose={user.role === 'admin'} />
    </>
  );
}
