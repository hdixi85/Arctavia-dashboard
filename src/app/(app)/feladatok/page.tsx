import { TopBar } from '@/components/TopBar';
import { maTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { canEdit, hasArea } from '@/lib/permissions';
import { flowCounts, FLOWS, listFlow, maskMailTask, taskPeople, type TaskFlow } from '@/lib/tasks';
import { q } from '@/lib/db';
import { taskGames } from '@/lib/task-test';
import { TasksBoard } from './TasksBoard';
import { SuggestionsPanel } from './SuggestionsPanel';
import { listSuggestions } from '@/lib/task-suggestions';

export const dynamic = 'force-dynamic';

const TAB: Record<TaskFlow, string> = { kiosztas: 'Kiosztásra vár', divizio: 'Divízióknál', ember: 'Emberre vár', var: 'Várakozik', kesz: 'Kész' };
/** A régi nézetek linkjei (értesítés, könyvjelző) az új nézetekre visznek. */
const OLD: Record<string, TaskFlow> = { nekem: 'ember', elakadt: 'ember', csapat: 'kiosztas' };

/** Feladatok (16.1 + Dani 2026-12-22): kiosztásra vár → divízióknál → kész, vagy elakadva emberre vár. */
export default async function Page({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  const user = await requirePageUser();
  const n = (await searchParams).n ?? '';
  const mayAssign = user.role === 'admin' || user.role === 'csapattag';
  const view: TaskFlow = (FLOWS as readonly string[]).includes(n) ? (n as TaskFlow) : OLD[n] ?? (mayAssign ? 'kiosztas' : 'ember');
  const [items, counts, people, projects] = await Promise.all([listFlow(view, user.id), flowCounts(), taskPeople(),
    q<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE deleted_at IS NULL AND status = 'aktiv' ORDER BY name`)]);
  const mail = hasArea(user, 'levelek');
  // videó, összefoglaló és a teszt állása a játékos feladatokhoz – levélből készült, ezért csak levél-joggal
  const games = mail ? Object.fromEntries(await taskGames(items)) : {};
  const suggestions = mayAssign && view === 'kiosztas' ? await listSuggestions() : [];
  const tabs = FLOWS.map((f) => ({ href: `/feladatok?n=${f}`, label: `${TAB[f]} · ${counts[f]}`, active: view === f, testid: `tab-${f}` }));
  return (
    <>
      <TopBar title="Feladatok" tabs={maTabs(user, 'feladatok')} subs={tabs} />
      <TasksBoard key={view} view={view} games={JSON.parse(JSON.stringify(games))} items={JSON.parse(JSON.stringify(items.map((t) => maskMailTask(t, mail))))} people={people} projects={projects}
        me={user.id} canEdit={canEdit(user)} mayAssign={mayAssign} />
      {suggestions.length > 0 && <SuggestionsPanel items={JSON.parse(JSON.stringify(suggestions))} people={people} />}
    </>
  );
}
