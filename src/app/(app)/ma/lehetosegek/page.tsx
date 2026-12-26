import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { featuredGames } from '@/lib/featured';
import { FeaturedDeck } from '@/components/FeaturedGames';
import { FeaturedList } from './FeaturedList';

export const dynamic = 'force-dynamic';

/** Minden pontozott játék (a régebbiek is), Publisher Score szerint; az előszűrésen elbukottak a lista végén, jelölve. */
export default async function Page({ searchParams }: { searchParams: Promise<{ j?: string }> }) {
  const user = await requirePageUser();
  const items = await featuredGames({ all: true });
  // Dani 2026-12-26: a Ma sávjából megnyitott játék – itt lehet húzással dönteni; a még el nem döntött játékok között lapozható
  const { j } = await searchParams;
  const deck = user.role === 'admin' && j ? items.filter((g) => g.threadId === j || (g.prescreen !== 'nem_ment_at' && !g.choice)) : [];
  if (deck.some((g) => g.threadId === j)) return (<><TopBar title="Lehetőségek" back="/ma" /><FeaturedDeck items={JSON.parse(JSON.stringify(deck))} start={j!} /></>);
  return (
    <>
      <TopBar title="Lehetőségek" back="/ma" />
      <FeaturedList items={JSON.parse(JSON.stringify(items))} canChoose={user.role === 'admin'} />
    </>
  );
}
