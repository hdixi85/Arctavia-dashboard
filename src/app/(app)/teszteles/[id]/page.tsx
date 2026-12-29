import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { isQaManager } from '@/lib/permissions';
import { canDecide, decisionOf } from '@/lib/qa-decision';
import { assignmentView, DIMENSIONS, listKeys, listTesters } from '@/lib/qa';
import { budapestDay } from '@/lib/time';
import { listFiles } from '@/lib/qa-files';
import { AssignmentDetail } from './AssignmentDetail';
import { TestAgain } from './TestAgain';
import { QaFiles } from './QaFiles';
import { GameIntro } from '../GameIntro';
import { testerGames } from '@/lib/qa-game';
import { QaSummaryCard } from '@/components/QaSummaryCard';
import { latestQaFeedback, latestQaSummary } from '@/lib/qa-feedback';
import { canSendMail, hasArea } from '@/lib/permissions';
import { briefForGame } from '@/lib/thread-status';
import { testerBrief } from '@/lib/tester-brief';
import { BriefMore } from '@/components/StatusLine';
import { keyProposalFor } from '@/lib/qa-key-auto';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const u = await requirePageUser();
  const v = await assignmentView(id, u);
  if (!v) notFound();   // más tesztelő feladata: nem létezőként kezeljük
  const game = (await testerGames([v.gameId])).get(v.gameId);
  const files = (await listFiles(id, u)) ?? [];
  // a tesztek Claude-összefoglalója és a fejlesztői visszajelzés állapota – csak Admin / Csapattag
  const [qs, qf] = isQaManager(u) ? await Promise.all([latestQaSummary(v.gameId), latestQaFeedback(v.gameId)]) : [null, null];
  const freeKeys = isQaManager(u) ? (await listKeys(u, v.gameId)).filter((k) => k.status === 'szabad' && !k.expired) : [];
  const [decision, deciding] = isQaManager(u) ? await Promise.all([decisionOf(id), canDecide(id)]) : [null, false];
  // levélből készült összefoglaló: a teljeset csak Admin / Csapattag kapja; a tesztelő pénzügyi, jogi és üzleti adat nélkül (Dani 2026-12-28)
  const full = await briefForGame(v.gameId);
  const brief = isQaManager(u) && hasArea(u, 'levelek') ? full : null;
  const forTester = testerBrief(full?.written ? full.more ?? full.text : null);
  const kp = isQaManager(u) ? await keyProposalFor(id) : null;
  return (
    <>
      <TopBar title={v.gameName} back="/teszteles" />
      {kp && <div className="card small" style={{ marginBottom: 8 }} data-testid="qa-key-proposal-note">🔑 Ha nem állítod le, a kulcsot magától kiadom a tesztelőnek: {new Date(kp.due_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}. <a href="/teszteles#kulcskiadas">Leállítás / kiadás most</a></div>}
      {game && <GameIntro g={game} />}
      {brief && <div className="card small stack" style={{ gap: 4, marginBottom: 8 }} data-testid="qa-brief"><div><b>Röviden:</b> {brief.text}</div><BriefMore s={brief} /><div className="tiny muted" data-testid="qa-brief-tester">{forTester ? <>A tesztelő ebből csak ennyit lát: „{forTester}”</> : 'A tesztelő ezt nem látja: nincs benne olyan rész, ami pénzügyi vagy üzleti adat nélkül megmutatható.'}</div></div>}
      {!brief && forTester && <div className="card small" style={{ marginBottom: 8 }} data-testid="qa-tester-brief"><b>Röviden:</b> {forTester}</div>}
      <AssignmentDetail v={JSON.parse(JSON.stringify(v))} decision={JSON.parse(JSON.stringify(decision))} canDecide={deciding} dims={DIMENSIONS.map((d) => ({ key: d.key, label: d.label }))} today={budapestDay(new Date())}
        freeKeys={freeKeys.map((k) => ({ id: k.id, label: `${k.hint} · ${k.platform}${k.build ? ` · ${k.build}` : ''}${k.expires_on ? ` · lejár: ${k.expires_on}` : ''}` }))} />
      {isQaManager(u) && !['assigned', 'in_progress'].includes(v.status) && <div style={{ marginTop: 12 }}><TestAgain id={v.id} testers={await listTesters()} testerId={v.testerId} buildUrl={v.buildUrl} today={budapestDay(new Date())} /></div>}
      <div style={{ marginTop: 12 }}>
        <QaFiles assignmentId={v.id} files={JSON.parse(JSON.stringify(files))} canEdit={v.mine && (v.status === 'assigned' || v.status === 'in_progress')} />
      </div>
      {isQaManager(u) && (qs || qf) && <div style={{ marginTop: 12 }}><QaSummaryCard s={JSON.parse(JSON.stringify(qs))} fb={JSON.parse(JSON.stringify(qf))} canMail={canSendMail(u)} /></div>}
    </>
  );
}
