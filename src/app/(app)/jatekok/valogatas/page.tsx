import { DeckPage } from '@/components/DeckPage';
import { requireArea } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ lista?: string }> }) {
  const u = await requireArea('jatekok');
  return <DeckPage what="jatekok" dropped={(await searchParams).lista === 'eldobott'} u={u} />;
}
