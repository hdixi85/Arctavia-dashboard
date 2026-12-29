import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { projectTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { hasArea, isAdmin, isQaManager } from '@/lib/permissions';
import { pickGames } from '@/lib/qa-pick';
import { listKeys, listTesters, myAssignments, qaInbox, QA_STATUS } from '@/lib/qa';
import { fmtDate } from '@/lib/time';
import { autoAssignEnabled, DEVICES, openSuggestions, testerCandidates } from '@/lib/qa-auto';
import { QaBoard, QaResults } from './QaBoard';
import { QaNew } from './QaNew';
import { ThreadVideo } from '@/components/ThreadVideo';
import { madeForText } from '@/lib/made-for';
import { testerGames } from '@/lib/qa-game';
import { filterOn, parseQaFilter, qaMatch, taskTags } from '@/lib/qa-filter';
import { gameTags, NO_TAGS } from '@/lib/qa-filter-data';
import { QaFilterBar } from './QaFilterBar';
import { TesterTasks } from './TesterTasks';
import { testerTasks } from '@/lib/tester-tasks';
import { MyAvailability, QaKeyImport, QaKeyRelease, QaSuggestions, QaTesters } from './QaAuto';
import { autoKeyHolds, autoKeySettings, openKeyProposals } from '@/lib/qa-key-auto';
import { keyImportSettings } from '@/lib/qa-key-import';
import { getSlackSettings } from '@/lib/slack/settings';

export const dynamic = 'force-dynamic';

/** A tesztelő feladatai állapot szerint (a tesztelő kérése, 2026-12-27: az állapot a feladat előtt legyen). */
const MINE: [string, string[]][] = [['Új feladatok', ['assigned']], ['Folyamatban', ['in_progress']], ['Beküldve – átnézésre vár', ['submitted']], ['Lezárva', ['reviewed', 'retest_required']]];

type SP = { game?: string; retest?: string; tester?: string; plat?: string; ps?: string; tp?: string; lejart?: string };
/** 8. QA & Playtesting: Admin/Csapattag – QA-beérkező, kiosztás, kulcstár (csak Admin); Tesztelő – a saját feladatai. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requirePageUser();
  if (!isQaManager(u)) {
    const [mine, own, prof] = await Promise.all([myAssignments(u), testerTasks(u.id), q<{ available: boolean }>(`SELECT available FROM qa_tester_profiles WHERE user_id = $1`, [u.id])]);
    const info = await testerGames([...new Set(mine.map((a) => a.game_id))]);
    return (
      <>
        <TopBar title="Tesztelés" />
        <div className="stack" data-testid="qa-mine">
          <div className="tiny muted">Itt látod a neked kiosztott játékteszteket. Nyisd meg a feladatot: ott a leírás, a build, a kulcs (ha már kiadták) és az értékelő űrlap.</div>
          <MyAvailability userId={u.id} available={prof[0]?.available ?? true} hasProfile={!!prof[0]} />
          <TesterTasks items={JSON.parse(JSON.stringify(own))} />
          {mine.length === 0 && <div className="card small muted" data-testid="qa-mine-empty">Most nincs kiosztott tesztfeladatod.</div>}
          {MINE.map(([title, sts]) => { const items = mine.filter((a) => sts.includes(a.status)); return items.length > 0 && <div key={title} className="stack" style={{ gap: 6 }} data-testid="qa-mine-group">
          <div className="section-title">{title} ({items.length})</div>
          {items.map((a) => (
            <div key={a.id} className="card small stack" style={{ gap: 6 }}>
            {!!(info.get(a.game_id)?.videos.length || info.get(a.game_id)?.image) && <ThreadVideo m={info.get(a.game_id)!} />}
            <Link href={`/teszteles/${a.id}`} className="dlink stack" style={{ gap: 4 }} data-testid="qa-mine-item">
              <div className="stack" style={{ gap: 4, justifyItems: 'start' }}><span className={`badge ${a.overdue ? 'b-bad' : a.status === 'submitted' || a.status === 'reviewed' ? 'b-ok' : 'b-info'}`} data-testid="qa-mine-status">{a.overdue ? 'Lejárt' : QA_STATUS[a.status]}</span><b style={{ overflowWrap: 'anywhere' }}>{a.game_name}</b></div>
              <div className="small" data-testid="qa-mine-made-for"><b>Erre készült:</b> {madeForText(info.get(a.game_id)?.madeFor)}</div>
              <div className="tiny muted">Határidő: {fmtDate(a.due_on)}{a.platform ? ` · ezen teszteld: ${a.platform}` : ''}{a.build ? ` · build: ${a.build}` : ''}{a.key_ready ? ' · kulcs elérhető' : ''}</div>
            </Link>
            </div>
          ))}
          </div>; })}
        </div>
      </>
    );
  }
  const gameId = sp.game && /^[0-9a-f-]{36}$/i.test(sp.game) ? sp.game : null;
  const [inbox, testers, games, keys, suggestions, profiles, autoOn, keyProposals, keyHolds, autoKey, slack, keyImport] = await Promise.all([
    qaInbox(u), listTesters(),
    pickGames(),
    isQaManager(u) ? listKeys(u) : Promise.resolve([]),
    openSuggestions(u), testerCandidates(), autoAssignEnabled(), openKeyProposals(), autoKeyHolds(), autoKeySettings(), getSlackSettings(), keyImportSettings(),
  ]);
  const f = parseQaFilter(sp);
  const [tags, media] = await Promise.all([gameTags([...new Set([...inbox, ...suggestions].map((x) => x.game_id))]), testerGames([...new Set(suggestions.map((s) => s.game_id))])]);
  const allTasks = inbox.map((a) => ({ ...a, tags: taskTags(a.platform, tags.get(a.game_id) ?? NO_TAGS) }));
  const allSugg = suggestions.map((s, i) => ({ ...s, no: i + 1, tags: tags.get(s.game_id) ?? NO_TAGS, media: media.get(s.game_id) ?? null }));
  const late = sp.lejart === '1';   // a Ma oldal „lejárt határidejű teszt” sora: a szám = ez a lista
  const tasks = allTasks.filter((a) => (late ? a.overdue : qaMatch(f, a.tags, a.score))), sugg = late ? [] : allSugg.filter((s) => qaMatch(f, s.tags, null));
  const slackNote = !slack.channelId ? 'nincs beállítva csatorna (Beállítások → Slack) – a tesztelő csak az appban kap értesítést.'
    : slack.paused ? 'STOP – most semmi nem megy ki a csatornába.'
    : !slack.live ? 'próbaüzem – a csatornába még nem megy ki semmi (Beállítások → Slack → „Éles”).'
    : 'éles – kiosztáskor (kulcsnál a kiadáskor) a főüzenet a beállított csatornába megy, és a tesztelőt @-tal megjelölöm.';
  return (
    <>
      <TopBar title="Tesztelés" tabs={projectTabs(u, 'teszteles')} />
      <div className="stack">
      {late && <div className="card small stack" style={{ gap: 6 }} data-testid="qa-late"><div><b>Lejárt határidejű tesztek ({tasks.length})</b> – nyisd meg, és adj új határidőt, vagy vond vissza, és oszd ki másnak.</div><Link className="btn small" href="/teszteles">Összes teszt ›</Link></div>}
      {!late && (allTasks.length + allSugg.length > 1 || filterOn(f)) && <QaFilterBar f={f} shown={tasks.length + sugg.length} total={allTasks.length + allSugg.length} />}
      <QaResults items={JSON.parse(JSON.stringify(tasks.filter((a) => a.status === 'submitted')))} />
      <QaNew key={`${gameId}:${sp.retest ?? ''}`} testers={testers} games={games}
        preset={{ gameId, retestOf: sp.retest && /^[0-9a-f-]{36}$/i.test(sp.retest) ? sp.retest : null, testerId: sp.tester && /^[0-9a-f-]{36}$/i.test(sp.tester) ? sp.tester : null }} />
      <QaSuggestions items={JSON.parse(JSON.stringify(sugg))} total={allSugg.length} testers={testers} autoOn={autoOn} />
      <QaBoard inbox={JSON.parse(JSON.stringify(tasks))} empty={inbox.length === 0} games={games} keys={JSON.parse(JSON.stringify(keys))} presetGame={gameId} />
      <QaKeyImport admin={isAdmin(u)} enabled={keyImport.enabled} />
      <QaKeyRelease proposals={JSON.parse(JSON.stringify(keyProposals))} holds={keyHolds} admin={isAdmin(u)} enabled={autoKey.enabled} dailyMax={autoKey.dailyMax} />
      <QaTesters testers={profiles} devices={DEVICES.map(([k, l]) => [k, l] as [string, string])} admin={isAdmin(u)} autoOn={autoOn} slackNote={slackNote} slackUsed={!!slack.channelId} />
      </div>
    </>
  );
}
