import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { autoAnswered, autonomyStatus, autoWaiting, CAT_HELP, CAT_HELP_UI, degradingCategories, openQuestions, shadowCounts, shadowToRate, todayNumbers } from '@/lib/autonomy';
import { autoShare, humanReasons } from '@/lib/auto-share';
import { q } from '@/lib/db';
import { humanDecisions } from '@/lib/decisions';
import { AutonomyView } from './AutonomyView';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const u = await requirePageUser();
  const [status, questions, toRate, answered, counts, degrading, today, calibOpen, waiting, human, share, said] = await Promise.all([
    autonomyStatus(), openQuestions(), shadowToRate(), autoAnswered(7), shadowCounts(), degradingCategories(), todayNumbers(),
    q<{ category: string }>(`SELECT DISTINCT category FROM calibration_requests WHERE status = 'var'`), autoWaiting(), humanDecisions(), autoShare(), humanReasons(),
  ]);
  const data = { ...status, questions, toRate, answered, counts, degrading, today: { ...today, waiting: human.size }, help: { ...CAT_HELP, ...CAT_HELP_UI }, calibOpen: calibOpen.map((x) => x.category), waiting, share, said };
  return (
    <>
      <TopBar title="Önálló válaszolás" back="/beallitasok?f=levelezes" />
      <AutonomyView data={JSON.parse(JSON.stringify(data))} admin={u.role === 'admin'} />
    </>
  );
}
