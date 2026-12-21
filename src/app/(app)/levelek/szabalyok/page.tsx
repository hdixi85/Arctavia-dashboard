import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { listRules } from '@/lib/coach';
import { openConflicts } from '@/lib/rule-conflicts';
import { RulesView } from './RulesView';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const u = await requirePageUser();
  const [rules, conflicts] = await Promise.all([listRules(u.id), openConflicts()]);
  return (
    <>
      <TopBar title="Válaszszabályok" back="/beallitasok?f=levelezes" />
      <RulesView rules={JSON.parse(JSON.stringify(rules))} conflicts={JSON.parse(JSON.stringify(conflicts))} admin={u.role === 'admin'} userId={u.id} />
    </>
  );
}
