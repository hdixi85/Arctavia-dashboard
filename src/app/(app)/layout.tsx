import { requirePageUser } from '@/lib/auth';
import { TabBar } from '@/components/TabBar';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requirePageUser();
  return (
    <>
      <main className="shell">{children}</main>
      <TabBar />
    </>
  );
}
