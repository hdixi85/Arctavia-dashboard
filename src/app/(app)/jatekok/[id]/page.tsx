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
import { GameView } from './GameView';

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
  return (
    <>
      <TopBar title={d.game.name} back="/jatekok" />
      <GameView intel={canSendMail(u) && hasArea(u, 'levelek') ? JSON.parse(JSON.stringify(await intelFor(id))) : null} steps={canSendMail(u) && hasArea(u, 'levelek') ? JSON.parse(JSON.stringify(await deskSteps(id))) : null} admin={u.role === 'admin'} similar={canSendMail(u) ? JSON.parse(JSON.stringify(await similarForGame(id, u.role === 'admin'))) : null} marketing={canSendMail(u) ? JSON.parse(JSON.stringify(await budgetView(id))) : null} release={JSON.parse(JSON.stringify(await releaseView(id, u.role === 'admin')))} posts={JSON.parse(JSON.stringify(await listPosts({ gameId: id, limit: 5 })))} d={JSON.parse(JSON.stringify(d))} qa={isQaManager(u) ? JSON.parse(JSON.stringify(await gameQa(id, d.game.stage))) : null} competitors={JSON.parse(JSON.stringify(await competitorView(id)))} suggest={canEdit(u) ? JSON.parse(JSON.stringify(await suggestView(id))) : null} voice={JSON.parse(JSON.stringify(await voiceView(id)))} sales={u.role === 'admin' ? JSON.parse(JSON.stringify(await monthlyForGame(id))) : null} finance={canSendMail(u) ? JSON.parse(JSON.stringify(await gameFinanceProps(id, /f2p|free.to.play|ingyenes/i.test(d.game.genre) ? 'f2p' : 'premium', u.role === 'admin'))) : null} />
      {isQaManager(u) && <div style={{ marginTop: 12 }}><QaSummaryCard s={JSON.parse(JSON.stringify(await latestQaSummary(id)))} fb={JSON.parse(JSON.stringify(await latestQaFeedback(id)))} canMail={canSendMail(u)} /></div>}
    </>
  );
}
