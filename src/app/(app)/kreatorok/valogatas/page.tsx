import { DeckPage } from '@/components/DeckPage';
import { requireArea } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ lista?: string }> }) {
  const u = await requireArea('kreatorok');
  return <DeckPage what="creatorok" dropped={(await searchParams).lista === 'eldobott'} u={u} />;
}
