import { redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { addMonths, listReports } from '@/lib/monthly-report';
import { budapestDay } from '@/lib/time';
import { MonthlyReports } from './MonthlyReports';

export const dynamic = 'force-dynamic';

/** Havi elemzés (leírás 15. + 14.) – BIZALMAS, csak admin. */
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const u = await requirePageUser();
  if (u.role !== 'admin') redirect('/beallitasok');
  const { id } = await searchParams;
  const reports = await listReports(24);
  const today = budapestDay(new Date());
  return (
    <>
      <TopBar title="Havi elemzés" back="/beallitasok/sajat-adatok" />
      <MonthlyReports reports={JSON.parse(JSON.stringify(reports))} selected={id ?? null} defaultMonth={addMonths(today, -1).slice(0, 7)} maxMonth={today.slice(0, 7)} />
    </>
  );
}
