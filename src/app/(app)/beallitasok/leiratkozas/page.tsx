import { redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { listOptouts } from '@/lib/optout';
import { hasArea } from '@/lib/permissions';
import { OptoutAdmin } from './OptoutAdmin';

export const dynamic = 'force-dynamic';

/** Leiratkozott címek – Admin és Csapattag (akik leveleket látnak és küldenek). */
export default async function Page() {
  const u = await requirePageUser();
  if (!hasArea(u, 'levelek')) redirect('/beallitasok');
  const items = await listOptouts();
  return (
    <>
      <TopBar title="Leiratkozott címek" back="/beallitasok" />
      <OptoutAdmin items={JSON.parse(JSON.stringify(items))} />
    </>
  );
}
