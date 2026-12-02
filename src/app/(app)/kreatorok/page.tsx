import { TopBar } from '@/components/TopBar';
import { listCreators } from '@/lib/creators';
import { youtubeKey } from '@/lib/creators/youtube';
import type { Profile } from '@/lib/creators/util';
import { q } from '@/lib/db';
import { CreatorsBoard } from './CreatorsBoard';

export const dynamic = 'force-dynamic';
type SP = { q?: string; pl?: string; c?: string; l?: string; prof?: string; g?: string; sort?: string; blk?: string };

/** Creator Network: keresés, mérés formátumonként, kampány-fit és nyers rendezés. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const prof = (['vr', 'pc', 'mobil', 'egyeb'] as const).includes(sp.prof as Profile) ? (sp.prof as Profile) : undefined;
  const [r, games] = await Promise.all([
    listCreators({ q: sp.q, platform: sp.pl, country: sp.c, language: sp.l, profile: prof, gameId: sp.g && /^[0-9a-f-]{36}$/i.test(sp.g) ? sp.g : undefined, sort: sp.sort, showBlocked: sp.blk === '1' }),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND stage <> 'felderitve' ORDER BY updated_at DESC LIMIT 100`),
  ]);
  return (
    <>
      <TopBar title="Creatorok" tabs={[{ href: '/jatekok', label: 'Játékok', active: false, testid: 'tab-jatekok' }, { href: '/kreatorok', label: 'Creatorok', active: true, testid: 'tab-kreatorok' }]} />
      <CreatorsBoard sp={sp} data={JSON.parse(JSON.stringify(r))} games={games} youtube={!!youtubeKey()} />
    </>
  );
}
