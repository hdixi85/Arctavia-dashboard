import { TopBar } from '@/components/TopBar';
import { counts, listCards, type CardFilter } from '@/lib/inbox';
import { dueToday, openSuggestions } from '@/lib/projects';
import { sendConfigProblems } from '@/lib/send';
import { activeTopics } from '@/lib/topics';
import { MailBoard } from './MailBoard';
import { SpamList } from './SpamList';
import { openSpamCandidates } from '@/lib/spam';
import { TopicList } from './TopicList';
import { aiPendingNote } from '@/lib/ai-pending';
import { requirePageUser } from '@/lib/auth';
import { pendingCompanyProposals, recentCommands } from '@/lib/coach';
import { CommandBar } from '@/components/CommandBar';

export const dynamic = 'force-dynamic';
// fő fülek: uj | folyamatban | lezart; további szűrők (a régi linkek is működnek): dontes, osszes, kesobbre, tajekoztato
const VIEWS = ['uj', 'folyamatban', 'lezart', 'dontes', 'osszes', 'kesobbre', 'tajekoztato', 'spam', 'torolt'] as const;
type V = (typeof VIEWS)[number];

export const PAGE = 40;
export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string; n?: string }> }) {
  const sp = await searchParams;
  const u = await requirePageUser();
  const view: V = (VIEWS as readonly string[]).includes(sp.f ?? '') ? (sp.f as V) : 'uj';
  const [c, problems, due, sugg, topics, spam, pendingNote] = await Promise.all([counts(), sendConfigProblems(), dueToday(), openSuggestions(), activeTopics(), openSpamCandidates(), aiPendingNote()]);
  // lapozás: egyszerre 40 kártya (+1, hogy tudjuk, van-e még) – mobilon ez a legnagyobb tétel a betöltésnél
  const n = Math.min(Math.max(Number(sp.n) || PAGE, PAGE), 400);
  const rows = view === 'folyamatban' || view === 'spam' ? [] : await listCards(view as CardFilter, n + 1);
  const cards = rows.slice(0, n);
  const showBar = view === 'uj' || view === 'dontes';
  const [recent, pendingRules] = showBar ? await Promise.all([recentCommands(u.id, 5), u.role === 'admin' ? pendingCompanyProposals() : Promise.resolve(0)]) : [[], 0];
  const tab = (f: string, label: string, active: boolean) => ({ href: `/levelek?f=${f}`, label, active, testid: `tab-${f}` });
  return (
    <>
      <TopBar title="Levelek" tabs={[
        tab('uj', `Új · ${c.uj ?? 0}`, view === 'uj' || view === 'dontes'),
        tab('folyamatban', `Folyamatban · ${topics.length}`, view === 'folyamatban'),
        tab('lezart', 'Lezárt', ['lezart', 'tajekoztato', 'kesobbre', 'osszes', 'spam', 'torolt'].includes(view)),
      ]} />
      {showBar && <CommandBar recent={JSON.parse(JSON.stringify(recent))} pendingRules={pendingRules} visibleIds={cards.filter((x) => x.state === 'valaszra_var' && x.category === 'normal').map((x) => x.id)} />}
      {view === 'folyamatban'
        ? <TopicList topics={JSON.parse(JSON.stringify(topics))} />
        : view === 'spam' ? <SpamList items={JSON.parse(JSON.stringify(spam))} />
        : <MailBoard filter={view} spamCount={spam.length} cards={JSON.parse(JSON.stringify(cards))} counts={c} configProblems={problems} due={JSON.parse(JSON.stringify(due))}
            suggestions={sugg.map((x) => ({ id: x.id, project_id: x.project_id, project_name: x.project_name }))}
            more={rows.length > n ? `/levelek?f=${view}&n=${n + PAGE}` : null} pendingNote={pendingNote} />}
    </>
  );
}
