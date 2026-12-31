import Link from 'next/link';
import { creatorDeckCount } from '@/lib/creator-deck';
import { TopBar } from '@/components/TopBar';
import { mktTabs, creatorSubs } from '@/components/HubTabs';
import { creatorRefreshState, listCreators } from '@/lib/creators';
import { youtubeKey } from '@/lib/creators/youtube';
import { parseCreatorFilter, type CreatorSP } from '@/lib/creators/filter';
import { q } from '@/lib/db';
import { listTemplates } from '@/lib/outreach';
import { requireArea } from '@/lib/auth';
import { canSendMail } from '@/lib/permissions';
import { CreatorsBoard } from './CreatorsBoard';
import { recentCreatorMonthly } from '@/lib/creator-monthly';
import { CreatorMonthlyCard } from '@/components/CreatorMonthlyCard';

export const dynamic = 'force-dynamic';

/** Creator Network: keresés, mérés formátumonként, kampány-fit és nyers rendezés. */
export default async function Page({ searchParams }: { searchParams: Promise<CreatorSP & { havi?: string }> }) {
  const u = await requireArea('kreatorok');
  const sp = await searchParams;
  const [r, games, templates, refresh, monthly, picks] = await Promise.all([
    listCreators(parseCreatorFilter(sp)),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND stage <> 'felderitve' ORDER BY updated_at DESC LIMIT 100`),
    listTemplates(),
    creatorRefreshState(),
    recentCreatorMonthly(3).catch(() => []),
    canSendMail(u) ? creatorDeckCount().catch(() => 0) : 0,
  ]);
  return (
    <>
      <TopBar title="Creatorok" tabs={mktTabs(u, 'creatorok')} subs={creatorSubs('lista')} />
      {picks > 0 && <Link className="btn primary" href="/kreatorok/valogatas" data-testid="creators-deck">Válogatás húzással: {picks} talált creator</Link>}
      <CreatorMonthlyCard reports={JSON.parse(JSON.stringify(monthly))} open={sp.havi === '1'} />
      <CreatorsBoard canRefresh={canSendMail(u)} sp={sp} data={JSON.parse(JSON.stringify(r))} games={games} youtube={!!youtubeKey()} templates={templates.map((t) => ({ id: t.id, name: t.name }))}
        refresh={{ lastSuccessAt: refresh.lastSuccessAt, pending: refresh.pending, requested: !!refresh.requestedAt }} />
    </>
  );
}
