import { notFound, redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { gameDetail, gameWithoutMail } from '@/lib/games';
import { canEdit, hasArea, isQaManager } from '@/lib/permissions';
import { gameQa } from '@/lib/qa';
import { QaSummaryCard } from '@/components/QaSummaryCard';
import { latestQaFeedback, latestQaSummary } from '@/lib/qa-feedback';
import { gameFinanceProps } from '@/lib/games/finance';
import { competitorView } from '@/lib/games/competitors';
import { suggestView } from '@/lib/games/competitor-suggest';
import { voiceView } from '@/lib/games/review-analysis';
import { monthlyForGame } from '@/lib/own-data';
import { listPosts } from '@/lib/content';
import { releaseView } from '@/lib/release-tracking';
import { budgetView } from '@/lib/marketing-budget';
import { canSendMail } from '@/lib/permissions';
import { similarForGame } from '@/lib/similar-games';
import { deskSteps } from '@/lib/desk-steps';
import { intelFor } from '@/lib/game-intel';
import { GamePath } from '@/components/GamePath';
import { stageHref } from '@/lib/game-path-shared';
import { pathOf, stagesFor } from '@/lib/game-path';
import { testerGames } from '@/lib/qa-game';
import { testDecisions } from '@/lib/test-decisions';
import { TestDecisions } from '../../ma/TestDecisions';
import { GameView } from './GameView';
import { GameWhen, PublisherFold } from '@/components/PublisherInfo';
import { gameInfo } from '@/lib/publisher-info';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await gameDetail(id);
  if (!d) notFound();
  if (d.game.merged_into) redirect(`/jatekok/${d.game.merged_into}`);
  // levél- / projekt-jog nélkül a kapcsolódó levelek és projektek nem látszanak (a linkjeik sem)
  const u = await requirePageUser();
  if (!hasArea(u, 'levelek')) Object.assign(d, gameWithoutMail(d));   // „Leveleket csak Admin és Csapattag lát” (2026-12-17)
  if (!hasArea(u, 'projektek')) d.projects = [];
  const staff = isQaManager(u), at = await pathOf(id, u), media = hasArea(u, 'levelek') ? (await testerGames([id])).get(id) ?? null : undefined;
  const tests = staff ? (await testDecisions(u, 1, id)).items : [];
  const info = (await gameInfo([id], { full: hasArea(u, 'levelek') })).get(id);
  const top = <>{info && <GameWhen i={info} />}<GamePath item={at === 'elutasitott' ? null : at} rejected={at === 'elutasitott'} stages={stagesFor(u)} media={media && JSON.parse(JSON.stringify(media))} admin={u.role === 'admin'} staff={staff}>
    {tests.length > 0 ? <TestDecisions items={JSON.parse(JSON.stringify(tests))} total={1} admin={u.role === 'admin'} /> : undefined}</GamePath></>;
  return (
    <>
      <TopBar title={d.game.name} back={at && at !== 'elutasitott' ? stageHref(at.stage) : '/jatekok'} />
      <GameView top={top} publisher={info && <PublisherFold p={info.publisher} />} qaExtra={isQaManager(u) ? <QaSummaryCard s={JSON.parse(JSON.stringify(await latestQaSummary(id)))} fb={JSON.parse(JSON.stringify(await latestQaFeedback(id)))} canMail={canSendMail(u)} /> : null} intel={canSendMail(u) && hasArea(u, 'levelek') ? JSON.parse(JSON.stringify(await intelFor(id))) : null} steps={canSendMail(u) && hasArea(u, 'levelek') ? JSON.parse(JSON.stringify(await deskSteps(id))) : null} admin={u.role === 'admin'} similar={canSendMail(u) ? JSON.parse(JSON.stringify(await similarForGame(id, u.role === 'admin'))) : null} marketing={canSendMail(u) ? JSON.parse(JSON.stringify(await budgetView(id))) : null} release={JSON.parse(JSON.stringify(await releaseView(id, u.role === 'admin')))} posts={JSON.parse(JSON.stringify(await listPosts({ gameId: id, limit: 5 })))} d={JSON.parse(JSON.stringify(d))} qa={isQaManager(u) ? JSON.parse(JSON.stringify(await gameQa(id, d.game.stage))) : null} competitors={JSON.parse(JSON.stringify(await competitorView(id)))} suggest={canEdit(u) ? JSON.parse(JSON.stringify(await suggestView(id))) : null} voice={JSON.parse(JSON.stringify(await voiceView(id)))} sales={u.role === 'admin' ? JSON.parse(JSON.stringify(await monthlyForGame(id))) : null} finance={canSendMail(u) ? JSON.parse(JSON.stringify(await gameFinanceProps(id, /f2p|free.to.play|ingyenes/i.test(d.game.genre) ? 'f2p' : 'premium', u.role === 'admin'))) : null} />
    </>
  );
}
