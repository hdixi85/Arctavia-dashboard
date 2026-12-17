import { TopBar } from '@/components/TopBar';
import { hubTabs } from '@/components/HubTabs';
import { currentUser } from '@/lib/auth';
import { q, q1 } from '@/lib/db';
import { hasArea } from '@/lib/permissions';
import { listGames, openMergeSuggestions, SCOUT_NEW_SQL } from '@/lib/games';
import { GamesBoard } from './GamesBoard';
import { gameCards } from '@/lib/game-cards';

export const dynamic = 'force-dynamic';

type SP = { p?: string; s?: string; v?: string; demo?: string; o?: string; q?: string; sort?: string; nezet?: string };
/** Játékadatbázis: minden játék egy adatlapon – pitch, felderítés, kézi és CSV – szűrhetően, pontszám szerint. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  // „Új vizsgált játékok” (Dani 2026-12-17): levelezés nélküli, felderített VR-játékok, amelyekről még nem döntöttünk – külön nézet
  const scoutView = sp.nezet === 'uj';
  const [games, merges, sources, user, scoutN] = await Promise.all([
    scoutView ? listGames({ scout: true, stage: '', q: sp.q, sort: sp.sort, limit: 60 })
      : listGames({ platform: sp.p, stage: sp.s ?? 'aktiv', demo: sp.demo === '1', origin: sp.o, q: sp.q, sort: sp.sort }),
    openMergeSuggestions(),
    q<{ key: string; label: string; active: boolean; last_run_at: string | null; last_result: string }>(`SELECT key, label, active, last_run_at, last_result FROM scout_sources ORDER BY active DESC, key`),
    currentUser(),
    q1<{ n: number }>(`SELECT count(*)::int AS n FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${SCOUT_NEW_SQL}`),
  ]);
  const cards = await gameCards(games, !!user && hasArea(user, 'levelek'));   // levelet csak Admin / Csapattag lát
  return (
    <>
      <TopBar title="Játékok" tabs={hubTabs('jatekok', !!user && hasArea(user, 'projektek'), !!user && hasArea(user, 'teszteles'))} />
      <GamesBoard sp={sp} scoutView={scoutView} scoutCount={scoutN?.n ?? 0} canDecide={!!user && (user.role === 'admin' || user.role === 'csapattag')} games={JSON.parse(JSON.stringify(games))} cards={JSON.parse(JSON.stringify(cards))} merges={merges} sources={JSON.parse(JSON.stringify(sources))} />
    </>
  );
}
