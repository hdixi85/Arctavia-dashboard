import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { MarketingVideos } from '@/components/MarketingVideos';
import { MarketingAssets, MarketingCalendar, MarketingPackages, MarketingProfile } from '@/components/MarketingPlan';
import { requireArea } from '@/lib/auth';
import { badId } from '@/lib/http';
import { budgetView } from '@/lib/marketing-budget';
import { canApprove, gameMarketing } from '@/lib/marketing-plan';
import { gameVideos } from '@/lib/marketing-video';
import { r2Ready } from '@/lib/r2';
import { gamePublications } from '@/lib/video-results';
import { ytView } from '@/lib/youtube-account';
import { isAdmin } from '@/lib/permissions';
import { assignees } from '@/lib/tasks';

export const dynamic = 'force-dynamic';

const VIEWS = { csomag: 'Heti csomag', videok: 'Videók', naptar: 'Naptár', anyagok: 'Anyagok', profil: 'Profil' } as const;
type View = keyof typeof VIEWS;
/** Egy játék marketingje: heti csomag (jóváhagyás, kitétel), videók (ötlet, pontozás, tanulás), naptár, anyagok (jogok), profil. Admin és Csapattag. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ n?: string }> }) {
  const u = await requireArea('levelek');
  const { id } = await params;
  if (badId(id)) notFound();
  const m = await gameMarketing(id);
  if (!m) notFound();
  const n = (await searchParams).n;
  const view: View = n && n in VIEWS ? (n as View) : m.profile.status === 'uj' ? 'profil' : 'csomag';
  const data = JSON.parse(JSON.stringify(m)) as typeof m;
  const approver = canApprove(u, m.profile.owner_id);
  const [people, budget] = view === 'profil' ? await Promise.all([assignees(), budgetView(id)]) : [[], null];
  const videos = view === 'videok' ? JSON.parse(JSON.stringify(await gameVideos(id))) as Awaited<ReturnType<typeof gameVideos>> : null;
  const [pubs, yt] = view === 'videok' ? await Promise.all([gamePublications(id, isAdmin(u)), ytView()]) : [[], null];
  return (
    <>
      <TopBar title={m.profile.game_name} back="/marketing" />
      <div className="stack" data-testid="mk-detail">
        <div className="chiprow row" style={{ gap: 6 }}>
          {(Object.keys(VIEWS) as View[]).map((v) => <Link key={v} href={`/marketing/${id}?n=${v}`} className={`chip2${v === view ? ' on' : ''}`} data-testid={`mk-view-${v}`}>{VIEWS[v]}</Link>)}
        </div>
        {view === 'csomag' && <MarketingPackages m={data} approver={approver} />}
        {videos && <MarketingVideos gameId={id} d={videos} channels={data.profile.channels} assets={data.assets.filter((a) => a.kind === 'video').map((a) => ({ id: a.id, title: a.title, url: a.url }))} admin={isAdmin(u)} approver={approver}
          pubs={JSON.parse(JSON.stringify(pubs)) as typeof pubs} youtube={yt && !yt.broken ? yt.title : null} store={r2Ready()} mode={data.profile.video_mode} hour={data.profile.video_hour} />}
        {view === 'naptar' && <MarketingCalendar gameId={id} events={data.events} approver={approver} />}
        {view === 'anyagok' && <MarketingAssets gameId={id} assets={data.assets} />}
        {view === 'profil' && <MarketingProfile key={`${data.profile.ai_pending}`} m={data} admin={isAdmin(u)} approver={approver} people={people.map((p) => ({ id: p.id, name: p.name }))}
          budget={budget ? { month: budget.month, budgetHuf: budget.budgetHuf, usedHuf: budget.used } : null} />}
      </div>
    </>
  );
}
