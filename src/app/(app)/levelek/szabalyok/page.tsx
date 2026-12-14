import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { listRules } from '@/lib/coach';
import { RulesView } from './RulesView';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const u = await requirePageUser();
  const rules = await listRules(u.id);
  return (
    <>
      <TopBar title="Válaszszabályok" back="/levelek" />
      <RulesView rules={JSON.parse(JSON.stringify(rules))} admin={u.role === 'admin'} userId={u.id} />
    </>
  );
}
