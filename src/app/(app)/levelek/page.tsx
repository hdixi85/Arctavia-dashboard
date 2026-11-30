import { TopBar } from '@/components/TopBar';
import { counts, listCards } from '@/lib/inbox';
import { sendConfigProblems } from '@/lib/send';
import { dueToday, openSuggestions } from '@/lib/projects';
import { MailBoard } from './MailBoard';

export const dynamic = 'force-dynamic';
const FILTERS = ['dontes', 'osszes', 'kesobbre', 'tajekoztato', 'lezart'] as const;
type F = (typeof FILTERS)[number];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter: F = (FILTERS as readonly string[]).includes(sp.f ?? '') ? (sp.f as F) : 'dontes';
  const [cards, c, problems, due, sugg] = await Promise.all([listCards(filter), counts(), sendConfigProblems(), dueToday(), openSuggestions()]);
  return (
    <>
      <TopBar title="Levelek" />
      <MailBoard filter={filter} cards={JSON.parse(JSON.stringify(cards))} counts={c} configProblems={problems} due={JSON.parse(JSON.stringify(due))} suggestions={sugg.map((x) => ({ id: x.id, project_id: x.project_id, project_name: x.project_name }))} />
    </>
  );
}
