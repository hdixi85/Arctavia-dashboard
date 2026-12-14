import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { overview, refreshSummary } from '@/lib/overview';
import { latestBriefing } from '@/lib/briefing';
import { syncStatus } from '@/lib/inbox';
import { OverviewBoard } from './OverviewBoard';
import { taskCounts } from '@/lib/tasks';
import { suggestionCount } from '@/lib/task-suggestions';
import { hasArea } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

/** „Ma”: a nap számai, vezetői összefoglaló, negatív fejlemények és a teendők (legfrissebb levél elöl) – 2–5 perc alatt átnézhető. */
export default async function Page() {
  const u = await requirePageUser();
  const o = await overview({ admin: u.role === 'admin' });
  if (o.stale) void refreshSummary().catch(() => {});      // a háttérben frissül, az oldal nem vár rá
  const tc = hasArea(u, 'projektek') ? await taskCounts(u.id).catch(() => null) : null;
  const sc = tc && (u.role === 'admin' || u.role === 'csapattag') ? await suggestionCount().catch(() => 0) : 0;
  const day = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date());
  return (
    <>
      <TopBar title={`Ma · ${day}`}>
        {tc && <a href="/feladatok" className="btn ghost small" data-testid="ma-tasks" title="Közös feladatkezelő: Nekem / Csapat / Elakadt">📋 {tc.nekem}{tc.nekem_lejart ? <span className="b-bad"> ({tc.nekem_lejart} lejárt)</span> : null}{sc ? <span data-testid="ma-task-suggestions"> · 💡 {sc} javaslat</span> : null}</a>}
      </TopBar>
      <OverviewBoard data={JSON.parse(JSON.stringify(o))} briefing={JSON.parse(JSON.stringify(await latestBriefing()))} syncState={u.role === 'olvaso' ? undefined : await syncStatus()} />
    </>
  );
}
