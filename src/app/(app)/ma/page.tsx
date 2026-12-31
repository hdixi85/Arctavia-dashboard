import { cookies } from 'next/headers';
import { TopBar } from '@/components/TopBar';
import { maTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { overview } from '@/lib/overview';
import { latestBriefing } from '@/lib/briefing';
import { syncStatus } from '@/lib/inbox';
import { OverviewBoard } from './OverviewBoard';
import { flowCounts, taskCounts } from '@/lib/tasks';
import { suggestionCount } from '@/lib/task-suggestions';
import { hasArea } from '@/lib/permissions';
import { testDecisions } from '@/lib/test-decisions';
import { doneTests, waitingItems } from '@/lib/waiting';
import { recentEveningReports } from '@/lib/evening-report';
import { EveningReportCard } from '@/components/EveningReportCard';
import { ownFinance } from '@/lib/own-finance';
import { OwnFinanceCard } from '@/components/OwnFinanceCard';
import { openProposals, PROPOSAL_LABEL } from '@/lib/ps-proposal';
import { openKeyProposals } from '@/lib/qa-key-auto';
import { recentWeeklyReports } from '@/lib/weekly-report';
import { WeeklyReportCard } from '@/components/WeeklyReportCard';
import { marketingTodo } from '@/lib/marketing-plan';
import { socialCounts } from '@/lib/social';
import { voiceEnabled } from '@/lib/voice/agent';
import { issueText, jobHealth } from '@/lib/worker-jobs';

export const dynamic = 'force-dynamic';

/** „Ma”: a nap számai, vezetői összefoglaló, negatív fejlemények és a teendők (legfrissebb levél elöl) – 2–5 perc alatt átnézhető. */
export default async function Page({ searchParams }: { searchParams: Promise<{ esti?: string; heti?: string }> }) {
  const u = await requirePageUser();
  const o = await overview({ admin: u.role === 'admin', user: u });
  const tc = hasArea(u, 'projektek') ? await taskCounts(u.id).catch(() => null) : null;
  const fc = tc && (u.role === 'admin' || u.role === 'csapattag') ? await flowCounts().catch(() => null) : null;
  const sc = tc && (u.role === 'admin' || u.role === 'csapattag') ? await suggestionCount().catch(() => 0) : null;
  // esti jelentés (Dani 2026-12-17): levélcímeket mutat, ezért csak Admin / Csapattag látja
  const staff = u.role === 'admin' || u.role === 'csapattag';
  const evening = staff ? await recentEveningReports(7, u.id).catch(() => []) : [];
  const sp = await searchParams;
  const eveningOpen = sp.esti === '1';
  // Dani 2026-12-30: alapból egyszerre egy teendő; a teljes nézet gombbal (süti), illetve az esti / heti jelentés értesítéséből nyílik
  const single = !eveningOpen && sp.heti !== '1' && (await cookies()).get('ma_nezet')?.value !== 'egyben';
  // heti játékriport (Dani 2026-12-18): Admin / Csapattag; a saját eladás része csak adminnak (másnak le sem kérjük)
  const weekly = staff ? await recentWeeklyReports(u.role === 'admin', 4).catch(() => []) : [];
  // saját eladások (V1.8 15., Dani 2026-12-18): BIZALMAS – csak adminnak kérjük le és rendereljük
  const finance = u.role === 'admin' ? await ownFinance().catch(() => null) : null;
  // Social Inbox (14.3): nyitott kommentek / üzenetek – Admin / Csapattag
  const social = staff ? await socialCounts().catch(() => null) : null;
  const socialOpen = social ? social.uj + social.valaszra_var : 0;
  // heti marketingcsomag (V1.8 12.): jóváhagyásra váró vagy most kiteendő poszt – Admin / Csapattag
  const mk = staff ? await marketingTodo().catch(() => null) : null;
  // hangasszisztens (Dani 2026-12-20): Admin / Csapattag, ha az admin bekapcsolta
  const voice = staff ? await voiceEnabled().catch(() => false) : false;
  // elakadt / ismétlődően hibázó háttérfeladat (4. csomag, Dani 2026-12-20) – Admin / Csapattag (a Beállításokban is ők látják)
  const health = staff ? await jobHealth().catch(() => null) : null;
  // végső kapu – 3. rész (Dani 2026-12-21): nyitott döntési javaslatok (pénzügyi adat → csak admin)
  const proposals = u.role === 'admin' ? await openProposals(10).catch(() => []) : [];
  // tesztkulcs 12 óra után magától (migráció 106) – Admin / Csapattag (a kulcstárat ők kezelik; a kulcsból semmi nem látszik)
  const keyProps = staff ? await openKeyProposals().catch(() => []) : [];
  // ami eddig csak a harangból derült ki: megírt megkeresések, beküldött tesztek, tesztre javasolt játékok (Dani 2026-12-27)
  const [waiting, tests, cards] = await Promise.all([waitingItems(u).catch(() => []), doneTests(u).catch(() => []), testDecisions(u).catch((e) => { console.error(e); return { items: [], total: 0 }; })]);
  // amelyik játékról lent, a kész teszt kártyáján lehet dönteni, az itt nem jelenik meg még egyszer (Dani 2026-12-29)
  const atTest = new Set(cards.items.map((t) => t.threadId)), shown = proposals.filter((p) => !atTest.has(p.thread_id));
  const day = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date());
  return (
    <>
      <TopBar title={`Ma · ${day}`} slim={single} tabs={single ? undefined : maTabs(u, 'teendok')}>
        {voice && <a href="/hang" className="btn ghost small" data-testid="ma-voice" aria-label="Hangasszisztens" title="Hangasszisztens: kérdezz szóban">🎙️</a>}
        {mk && mk.waiting + mk.due > 0 && <a href="/marketing" className="btn ghost small" data-testid="ma-marketing" title="Heti marketingcsomag: jóváhagyásra váró és most kiteendő posztok">📣 {mk.waiting + mk.due}{mk.due ? <span className="b-bad"> ({mk.due} kiteendő)</span> : null}</a>}
        {socialOpen > 0 && <a href="/tartalmak/social" className="btn ghost small" data-testid="ma-social" title="Social: válaszra váró kommentek / üzenetek">💬 {socialOpen}{social?.surgos ? <span className="b-bad"> ({social.surgos} sürgős)</span> : null}</a>}
      </TopBar>
      {health && (health.workerDown || health.issues.length > 0) && <a href="/beallitasok#hatter" className="alert bad" role="alert" data-testid="ma-job-alert" style={{ display: 'block', textDecoration: 'none' }}>
        <b>⚠ Háttérfolyamat-gond</b>
        {health.workerDown && <div>A háttérfeldolgozó több mint 5 perce nem jelentkezett (levélszinkron, emlékeztetők, önálló küldés áll).</div>}
        {health.issues.slice(0, 3).map((i) => <div key={i.name} data-testid="ma-job-issue">{issueText(i)}</div>)}
        {health.issues.length > 3 && <div>+ {health.issues.length - 3} további</div>}
        <div className="tiny">Részletek: Beállítások → Háttérfolyamatok állapota ›</div></a>}
      {!single && shown.length > 0 && <div className="card stack" style={{ gap: 6 }} data-testid="ma-proposals">
        <div className="small"><b>⚖️ Döntési javaslatok ({shown.length})</b> <span className="tiny muted">– a végső kapunál: az app javasol; 24 óra után magától csak „Nem kell” / „További adat” megy, a többit te döntöd el</span></div>
        {shown.map((p) => <a key={p.id} href={`/levelek/${p.thread_id}`} className="dlink row small" style={{ gap: 6, minHeight: 44, borderTop: '1px solid var(--line)' }} data-testid="ma-proposal"><span style={{ minWidth: 0 }}><b>{p.title}</b>: <b>{PROPOSAL_LABEL[p.proposal]}</b>
            {p.due_at ? <span suppressHydrationWarning> – magától: {new Date(p.due_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span> : <span className="muted"> – te döntesz</span>}</span><span className="spacer" /><span aria-hidden>›</span></a>)}
        </div>}
      {!single && keyProps.length > 0 && <a href="/teszteles#kulcskiadas" className="card dlink small" data-testid="ma-key-proposals" style={{ display: 'block' }}>
        <b>🔑 Tesztkulcs magától ({keyProps.length})</b> <span className="tiny muted">– 12 óra után kiadom a tesztelőnek, ha nem állítod le</span>
        <div className="tiny" suppressHydrationWarning>{keyProps.slice(0, 3).map((p) => `${p.game_name} → ${p.tester_name} (${new Date(p.due_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })})`).join(' · ')}{keyProps.length > 3 ? ` · +${keyProps.length - 3}` : ''}</div></a>}
      <OverviewBoard single={single} proposals={shown.map((p) => ({ id: p.id, threadId: p.thread_id, title: p.title, label: PROPOSAL_LABEL[p.proposal], due: p.due_at }))} testCards={JSON.parse(JSON.stringify(cards))} waitingItems={waiting} doneTests={tests} openRest={eveningOpen || sp.heti === '1'} canChoose={u.role === 'admin'} data={JSON.parse(JSON.stringify(o))} tasks={tc && { mine: tc.nekem, overdue: tc.nekem_lejart, suggestions: sc, assign: fc?.kiosztas ?? 0 }} briefing={JSON.parse(JSON.stringify(await latestBriefing()))} syncState={u.role === 'olvaso' ? undefined : await syncStatus()}
        evening={staff ? <><EveningReportCard reports={JSON.parse(JSON.stringify(evening))} open={eveningOpen} /><WeeklyReportCard reports={JSON.parse(JSON.stringify(weekly))} open={sp.heti === '1'} /></> : undefined}
        finance={finance ? <OwnFinanceCard f={JSON.parse(JSON.stringify(finance))} /> : undefined} />
    </>
  );
}
