import { redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { importStats } from '@/lib/history-import';
import { ImportBoard } from './ImportBoard';

export const dynamic = 'force-dynamic';

/** Levelezési előzmény importja – adatminőségi áttekintés (csak admin). */
export default async function Page() {
  const u = await requirePageUser();
  if (u.role !== 'admin') redirect('/beallitasok');
  const s = await importStats();
  return (
    <>
      <TopBar title="Előzmény-import" back="/beallitasok" />
      <ImportBoard s={JSON.parse(JSON.stringify(s))} />
    </>
  );
}
