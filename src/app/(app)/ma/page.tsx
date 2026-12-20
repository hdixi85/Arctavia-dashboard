import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { overview } from '@/lib/overview';
import { latestBriefing } from '@/lib/briefing';
import { syncStatus } from '@/lib/inbox';
import { OverviewBoard } from './OverviewBoard';
import { taskCounts } from '@/lib/tasks';
import { suggestionCount } from '@/lib/task-suggestions';
import { hasArea } from '@/lib/permissions';
import { recentEveningReports } from '@/lib/evening-report';
import { EveningReportCard } from '@/components/EveningReportCard';
import { ownFinance } from '@/lib/own-finance';
import { OwnFinanceCard } from '@/components/OwnFinanceCard';
import { recentWeeklyReports } from '@/lib/weekly-report';
import { WeeklyReportCard } from '@/components/WeeklyReportCard';
import { socialCounts } from '@/lib/social';
import { voiceEnabled } from '@/lib/voice/agent';

export const dynamic = 'force-dynamic';

/** „Ma”: a nap számai, vezetői összefoglaló, negatív fejlemények és a teendők (legfrissebb levél elöl) – 2–5 perc alatt átnézhető. */
export default async function Page({ searchParams }: { searchParams: Promise<{ esti?: string; heti?: string }> }) {
  const u = await requirePageUser();
  const o = await overview({ admin: u.role === 'admin' });
  const tc = hasArea(u, 'projektek') ? await taskCounts(u.id).catch(() => null) : null;
  const sc = tc && (u.role === 'admin' || u.role === 'csapattag') ? await suggestionCount().catch(() => 0) : 0;
  // esti jelentés (Dani 2026-12-17): levélcímeket mutat, ezért csak Admin / Csapattag látja
  const staff = u.role === 'admin' || u.role === 'csapattag';
  const evening = staff ? await recentEveningReports(7).catch(() => []) : [];
  const sp = await searchParams;
  const eveningOpen = sp.esti === '1';
  // heti játékriport (Dani 2026-12-18): Admin / Csapattag; a saját eladás része csak adminnak (másnak le sem kérjük)
  const weekly = staff ? await recentWeeklyReports(u.role === 'admin', 4).catch(() => []) : [];
  // saját eladások (V1.8 15., Dani 2026-12-18): BIZALMAS – csak adminnak kérjük le és rendereljük
  const finance = u.role === 'admin' ? await ownFinance().catch(() => null) : null;
  // Social Inbox (14.3): nyitott kommentek / üzenetek – Admin / Csapattag
  const social = staff ? await socialCounts().catch(() => null) : null;
  const socialOpen = social ? social.uj + social.valaszra_var : 0;
  // hangasszisztens (Dani 2026-12-20): Admin / Csapattag, ha az admin bekapcsolta
  const voice = staff ? await voiceEnabled().catch(() => false) : false;
  const day = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date());
  return (
    <>
      <TopBar title={`Ma · ${day}`}>
        {voice && <a href="/hang" className="btn ghost small" data-testid="ma-voice" aria-label="Hangasszisztens" title="Hangasszisztens: kérdezz szóban">🎙️</a>}
        {tc && <a href="/feladatok" className="btn ghost small" data-testid="ma-tasks" title="Közös feladatkezelő: Nekem / Csapat / Elakadt">📋 {tc.nekem}{tc.nekem_lejart ? <span className="b-bad"> ({tc.nekem_lejart} lejárt)</span> : null}{sc ? <span data-testid="ma-task-suggestions"> · 💡 {sc} javaslat</span> : null}</a>}
        {socialOpen > 0 && <a href="/tartalmak/social" className="btn ghost small" data-testid="ma-social" title="Social Inbox: válaszra váró kommentek / üzenetek">💬 {socialOpen}{social?.surgos ? <span className="b-bad"> ({social.surgos} sürgős)</span> : null}</a>}
      </TopBar>
      <OverviewBoard data={JSON.parse(JSON.stringify(o))} briefing={JSON.parse(JSON.stringify(await latestBriefing()))} syncState={u.role === 'olvaso' ? undefined : await syncStatus()}
        evening={staff ? <><EveningReportCard reports={JSON.parse(JSON.stringify(evening))} open={eveningOpen} /><WeeklyReportCard reports={JSON.parse(JSON.stringify(weekly))} open={sp.heti === '1'} /></> : undefined}
        finance={finance ? <OwnFinanceCard f={JSON.parse(JSON.stringify(finance))} /> : undefined} />
    </>
  );
}
