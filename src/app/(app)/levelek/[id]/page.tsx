import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { getThread } from '@/lib/inbox';
import { getSendConfig } from '@/lib/settings';
import { ThreadView } from './ThreadView';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const u = await requirePageUser();
  const t = await getThread(id, { admin: u.role === 'admin' });
  if (!t) notFound();
  const cfg = await getSendConfig();
  return (
    <>
      <TopBar title="Levél" back="/levelek" />
      <ThreadView key={`${t.card.draft_id ?? 'x'}-${t.card.draft_version ?? 0}-${t.card.state}`} data={JSON.parse(JSON.stringify(t))} ourAddress={cfg.fromAddress} demo={(process.env.MAIL_PROVIDER ?? 'demo') === 'demo'} />
    </>
  );
}
