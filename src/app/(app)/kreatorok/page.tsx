import { TopBar } from '@/components/TopBar';
import { creatorTabs } from '@/components/HubTabs';
import { creatorRefreshState, listCreators } from '@/lib/creators';
import { youtubeKey } from '@/lib/creators/youtube';
import { parseCreatorFilter, type CreatorSP } from '@/lib/creators/filter';
import { q } from '@/lib/db';
import { listTemplates } from '@/lib/outreach';
import { CreatorsBoard } from './CreatorsBoard';

export const dynamic = 'force-dynamic';

/** Creator Network: keresés, mérés formátumonként, kampány-fit és nyers rendezés. */
export default async function Page({ searchParams }: { searchParams: Promise<CreatorSP> }) {
  const sp = await searchParams;
  const [r, games, templates, refresh] = await Promise.all([
    listCreators(parseCreatorFilter(sp)),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND stage <> 'felderitve' ORDER BY updated_at DESC LIMIT 100`),
    listTemplates(),
    creatorRefreshState(),
  ]);
  return (
    <>
      <TopBar title="Creatorok" tabs={creatorTabs('kreatorok')} />
      <CreatorsBoard sp={sp} data={JSON.parse(JSON.stringify(r))} games={games} youtube={!!youtubeKey()} templates={templates.map((t) => ({ id: t.id, name: t.name }))}
        refresh={{ lastSuccessAt: refresh.lastSuccessAt, pending: refresh.pending, requested: !!refresh.requestedAt }} />
    </>
  );
}
