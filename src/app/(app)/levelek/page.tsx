import { TopBar } from '@/components/TopBar';
import { counts, listCards, type CardFilter } from '@/lib/inbox';
import { dueToday, openSuggestions } from '@/lib/projects';
import { sendConfigProblems } from '@/lib/send';
import { activeTopics } from '@/lib/topics';
import { MailBoard } from './MailBoard';
import { SpamList } from './SpamList';
import { openSpamCandidates } from '@/lib/spam';
import { TopicList } from './TopicList';

export const dynamic = 'force-dynamic';
// fő fülek: uj | folyamatban | lezart; további szűrők (a régi linkek is működnek): dontes, osszes, kesobbre, tajekoztato
const VIEWS = ['uj', 'folyamatban', 'lezart', 'dontes', 'osszes', 'kesobbre', 'tajekoztato', 'spam', 'torolt'] as const;
type V = (typeof VIEWS)[number];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const view: V = (VIEWS as readonly string[]).includes(sp.f ?? '') ? (sp.f as V) : 'uj';
  const [c, problems, due, sugg, topics, spam] = await Promise.all([counts(), sendConfigProblems(), dueToday(), openSuggestions(), activeTopics(), openSpamCandidates()]);
  const cards = view === 'folyamatban' || view === 'spam' ? [] : await listCards(view as CardFilter);
  const tab = (f: string, label: string, active: boolean) => ({ href: `/levelek?f=${f}`, label, active, testid: `tab-${f}` });
  return (
    <>
      <TopBar title="Levelek" tabs={[
        tab('uj', `Új · ${c.uj ?? 0}`, view === 'uj' || view === 'dontes'),
        tab('folyamatban', `Folyamatban · ${topics.length}`, view === 'folyamatban'),
        tab('lezart', 'Lezárt', ['lezart', 'tajekoztato', 'kesobbre', 'osszes', 'spam', 'torolt'].includes(view)),
      ]} />
      {view === 'folyamatban'
        ? <TopicList topics={JSON.parse(JSON.stringify(topics))} />
        : view === 'spam' ? <SpamList items={JSON.parse(JSON.stringify(spam))} />
        : <MailBoard filter={view} spamCount={spam.length} cards={JSON.parse(JSON.stringify(cards))} counts={c} configProblems={problems} due={JSON.parse(JSON.stringify(due))}
            suggestions={sugg.map((x) => ({ id: x.id, project_id: x.project_id, project_name: x.project_name }))} />}
    </>
  );
}
