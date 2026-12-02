import { TopBar } from '@/components/TopBar';
import { q } from '@/lib/db';
import { listGames, openMergeSuggestions } from '@/lib/games';
import { GamesBoard } from './GamesBoard';

export const dynamic = 'force-dynamic';

type SP = { p?: string; s?: string; v?: string; demo?: string; o?: string; q?: string; sort?: string };
/** Játékadatbázis: minden játék egy adatlapon – pitch, felderítés, kézi és CSV – szűrhetően, pontszám szerint. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const [games, merges, sources] = await Promise.all([
    listGames({ platform: sp.p, stage: sp.s ?? 'aktiv', verdict: sp.v, demo: sp.demo === '1', origin: sp.o, q: sp.q, sort: sp.sort }),
    openMergeSuggestions(),
    q<{ key: string; label: string; active: boolean; last_run_at: string | null; last_result: string }>(`SELECT key, label, active, last_run_at, last_result FROM scout_sources ORDER BY active DESC, key`),
  ]);
  return (
    <>
      <TopBar title="Játékok" tabs={[{ href: '/jatekok', label: 'Játékok', active: true, testid: 'tab-jatekok' }, { href: '/kreatorok', label: 'Creatorok', active: false, testid: 'tab-kreatorok' }]} />
      <GamesBoard sp={sp} games={JSON.parse(JSON.stringify(games))} merges={merges} sources={JSON.parse(JSON.stringify(sources))} />
    </>
  );
}
