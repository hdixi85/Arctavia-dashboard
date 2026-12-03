import { requirePageUser } from '@/lib/auth';
import { TabBar } from '@/components/TabBar';
import { LiveRefresh } from '@/components/LiveRefresh';
import { NavTracker } from '@/components/BackButton';
import { counts } from '@/lib/inbox';
import { q1 } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requirePageUser();
  // jelvények az alsó menüsoron: olvasatlan levelek, lejárt projekttételek
  const [c, late] = await Promise.all([counts().catch(() => ({} as Record<string, number>)),
    q1<{ n: number }>(`SELECT (SELECT count(*) FROM project_decisions d JOIN projects p ON p.id = d.project_id WHERE d.status = 'nyitott' AND p.deleted_at IS NULL AND p.status = 'aktiv' AND d.due < (now() AT TIME ZONE 'Europe/Budapest')::date)::int AS n`).catch(() => null)]);
  return (
    <>
      <main className="shell">{children}</main>
      <LiveRefresh />
      <NavTracker />
      <TabBar badges={{ '/levelek': c.uj ?? 0, '/projektek': late?.n ?? 0 }} />
    </>
  );
}
