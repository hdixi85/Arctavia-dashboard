import { notFound, redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { gameDetail } from '@/lib/games';
import { gameFinanceProps } from '@/lib/games/finance';
import { GameView } from './GameView';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await gameDetail(id);
  if (!d) notFound();
  if (d.game.merged_into) redirect(`/jatekok/${d.game.merged_into}`);
  return (
    <>
      <TopBar title={d.game.name} back="/jatekok" />
      <GameView d={JSON.parse(JSON.stringify(d))} finance={JSON.parse(JSON.stringify(await gameFinanceProps(id, /f2p|free.to.play|ingyenes/i.test(d.game.genre) ? 'f2p' : 'premium')))} />
    </>
  );
}
