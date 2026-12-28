import { redirect } from 'next/navigation';
import { GameWatch } from '@/components/GameWatch';
import { gameSubs, projectTabs } from '@/components/HubTabs';
import { TopBar } from '@/components/TopBar';
import { requireArea } from '@/lib/auth';
import { watchView } from '@/lib/game-watch';
import { canSendMail } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

/** Játékfigyelő (Dani 2026-12-28, 8. tétel): a saját játékainkról szóló nyilvános vélemények egy helyen. Csak Admin és Csapattag. */
export default async function Page() {
  const u = await requireArea('jatekok');
  if (!canSendMail(u)) redirect('/jatekok');
  const v = JSON.parse(JSON.stringify(await watchView(u))) as Awaited<ReturnType<typeof watchView>>;
  return (
    <>
      <TopBar title="Játékok" tabs={projectTabs(u, 'jatekok')} subs={gameSubs(u, 'figyelo')} />
      <GameWatch v={v} />
    </>
  );
}
