import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { hubTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { hasArea, isAdmin, isQaManager } from '@/lib/permissions';
import { listKeys, listTesters, myAssignments, qaInbox, QA_STATUS } from '@/lib/qa';
import { fmtDate } from '@/lib/time';
import { autoAssignEnabled, DEVICES, openSuggestions, testerCandidates } from '@/lib/qa-auto';
import { QaBoard } from './QaBoard';
import { ThreadVideo } from '@/components/ThreadVideo';
import { testerGames } from '@/lib/qa-game';
import { MyAvailability, QaKeyImport, QaKeyRelease, QaSuggestions, QaTesters } from './QaAuto';
import { autoKeyHolds, autoKeySettings, openKeyProposals } from '@/lib/qa-key-auto';
import { keyImportSettings } from '@/lib/qa-key-import';
import { getSlackSettings } from '@/lib/slack/settings';

export const dynamic = 'force-dynamic';

type SP = { game?: string; retest?: string; tester?: string };
/** 8. QA & Playtesting: Admin/Csapattag – QA-beérkező, kiosztás, kulcstár (csak Admin); Tesztelő – a saját feladatai. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requirePageUser();
  if (!isQaManager(u)) {
    const [mine, prof] = await Promise.all([myAssignments(u), q<{ available: boolean }>(`SELECT available FROM qa_tester_profiles WHERE user_id = $1`, [u.id])]);
    const info = await testerGames([...new Set(mine.map((a) => a.game_id))]);
    return (
      <>
        <TopBar title="Tesztelés" />
        <div className="stack" data-testid="qa-mine">
          <div className="tiny muted">Itt látod a neked kiosztott játékteszteket. Nyisd meg a feladatot: ott a leírás, a build, a kulcs (ha már kiadták) és az értékelő űrlap.</div>
          <MyAvailability userId={u.id} available={prof[0]?.available ?? true} hasProfile={!!prof[0]} />
          {mine.length === 0 && <div className="card small muted" data-testid="qa-mine-empty">Most nincs kiosztott tesztfeladatod.</div>}
          {mine.map((a) => (
            <div key={a.id} className="card small stack" style={{ gap: 6 }}>
            {!!(info.get(a.game_id)?.videos.length || info.get(a.game_id)?.image) && <ThreadVideo m={info.get(a.game_id)!} />}
            <Link href={`/teszteles/${a.id}`} className="dlink stack" style={{ gap: 4 }} data-testid="qa-mine-item">
              <div className="row" style={{ gap: 6 }}><b style={{ flex: 1 }}>{a.game_name}</b><span className={`badge ${a.overdue ? 'b-bad' : 'b-info'}`}>{a.overdue ? 'Lejárt' : QA_STATUS[a.status]}</span></div>
              <div className="tiny muted">Határidő: {fmtDate(a.due_on)}{a.platform ? ` · ${a.platform}` : ''}{a.build ? ` · build: ${a.build}` : ''}{a.key_ready ? ' · kulcs elérhető' : ''}</div>
            </Link>
            </div>
          ))}
        </div>
      </>
    );
  }
  const gameId = sp.game && /^[0-9a-f-]{36}$/i.test(sp.game) ? sp.game : null;
  const [inbox, testers, games, keys, suggestions, profiles, autoOn, keyProposals, keyHolds, autoKey, slack, keyImport] = await Promise.all([
    qaInbox(u), listTesters(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL ORDER BY lower(name) LIMIT 1000`),
    isQaManager(u) ? listKeys(u) : Promise.resolve([]),
    openSuggestions(u), testerCandidates(), autoAssignEnabled(), openKeyProposals(), autoKeyHolds(), autoKeySettings(), getSlackSettings(), keyImportSettings(),
  ]);
  const slackNote = !slack.channelId ? 'nincs beállítva csatorna (Beállítások → Slack) – a tesztelő csak az appban kap értesítést.'
    : slack.paused ? 'STOP – most semmi nem megy ki a csatornába.'
    : !slack.live ? 'próbaüzem – a csatornába még nem megy ki semmi (Beállítások → Slack → „Éles”).'
    : 'éles – kiosztáskor (kulcsnál a kiadáskor) a főüzenet a beállított csatornába megy, és a tesztelőt @-tal megjelölöm.';
  return (
    <>
      <TopBar title="Tesztelés" tabs={hubTabs('teszteles', hasArea(u, 'projektek'), true)} />
      <div className="stack">
      <QaSuggestions items={JSON.parse(JSON.stringify(suggestions))} testers={testers} />
      <QaBoard inbox={JSON.parse(JSON.stringify(inbox))} testers={testers} games={games} keys={JSON.parse(JSON.stringify(keys))} admin={isAdmin(u)}
        preset={{ gameId, retestOf: sp.retest && /^[0-9a-f-]{36}$/i.test(sp.retest) ? sp.retest : null, testerId: sp.tester && /^[0-9a-f-]{36}$/i.test(sp.tester) ? sp.tester : null }} />
      <QaKeyImport admin={isAdmin(u)} enabled={keyImport.enabled} />
      <QaKeyRelease proposals={JSON.parse(JSON.stringify(keyProposals))} holds={keyHolds} admin={isAdmin(u)} enabled={autoKey.enabled} dailyMax={autoKey.dailyMax} />
      <QaTesters testers={profiles} devices={DEVICES.map(([k, l]) => [k, l] as [string, string])} admin={isAdmin(u)} autoOn={autoOn} slackNote={slackNote} slackUsed={!!slack.channelId} />
      </div>
    </>
  );
}
