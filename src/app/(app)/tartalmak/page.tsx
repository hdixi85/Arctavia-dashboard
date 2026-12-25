import { TopBar } from '@/components/TopBar';
import { marketingTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { contentStatus, listPosts, PLATFORMS } from '@/lib/content';
import { canEdit, canSendMail, hasArea, isAdmin } from '@/lib/permissions';
import { socialCounts } from '@/lib/social';
import { ContentBoard } from './ContentBoard';

export const dynamic = 'force-dynamic';

type SP = { game?: string; platform?: string };
/** Leírás 14.1 – kiment tartalmak: link, játék, megjelenés, számok (automatikusan, ahol a platform hivatalos API-ja engedi; különben kézzel). */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requirePageUser();
  const game = sp.game && /^[0-9a-f-]{36}$/i.test(sp.game) ? sp.game : null;
  const platform = sp.platform && (PLATFORMS as readonly string[]).includes(sp.platform) ? sp.platform : null;
  const [posts, status, games] = await Promise.all([
    listPosts({ gameId: game, platform }),
    contentStatus(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND origin <> 'versenytars' ORDER BY name LIMIT 500`),
  ]);
  const sc = canSendMail(u) ? await socialCounts() : null;
  return (
    <>
      <TopBar title="Tartalmak" tabs={marketingTabs('tartalmak', hasArea(u, 'kreatorok'), canSendMail(u))} />
      <ContentBoard posts={JSON.parse(JSON.stringify(posts))} status={JSON.parse(JSON.stringify(status))} games={games} filter={{ game, platform }} edit={canEdit(u)} admin={isAdmin(u)} social={sc ? sc.uj + sc.valaszra_var : null} />
    </>
  );
}
