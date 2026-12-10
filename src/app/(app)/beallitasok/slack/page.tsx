import { redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { slackAdminView } from '@/lib/slack/admin';
import { SlackAdmin } from './SlackAdmin';

export const dynamic = 'force-dynamic';

/** Integrációk > Slack (QA-csatorna) – csak Admin. Titkot nem mutat, csak azt, hogy be van-e állítva. */
export default async function Page() {
  const u = await requirePageUser();
  if (u.role !== 'admin') redirect('/beallitasok');
  const v = await slackAdminView();
  return (
    <>
      <TopBar title="Slack" back="/beallitasok" />
      <SlackAdmin v={JSON.parse(JSON.stringify(v))} />
    </>
  );
}
