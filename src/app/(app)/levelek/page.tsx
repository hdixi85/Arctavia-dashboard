import { TopBar } from '@/components/TopBar';
import { counts, listCards } from '@/lib/inbox';
import { sendConfigProblems } from '@/lib/send';
import { MailBoard } from './MailBoard';

export const dynamic = 'force-dynamic';
const FILTERS = ['dontes', 'osszes', 'kesobbre', 'tajekoztato', 'lezart'] as const;
type F = (typeof FILTERS)[number];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter: F = (FILTERS as readonly string[]).includes(sp.f ?? '') ? (sp.f as F) : 'dontes';
  const [cards, c, problems] = await Promise.all([listCards(filter), counts(), sendConfigProblems()]);
  return (
    <>
      <TopBar title="Levelek" />
      <MailBoard filter={filter} cards={JSON.parse(JSON.stringify(cards))} counts={c} configProblems={problems} />
    </>
  );
}
