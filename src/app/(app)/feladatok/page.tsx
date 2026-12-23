import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { canEdit, hasArea } from '@/lib/permissions';
import { assignees, listTasks, maskMailTask, recentlyClosed, taskCounts, VIEWS, type TaskView } from '@/lib/tasks';
import { q } from '@/lib/db';
import { TasksBoard } from './TasksBoard';
import { SuggestionsPanel } from './SuggestionsPanel';
import { listSuggestions } from '@/lib/task-suggestions';

export const dynamic = 'force-dynamic';

/** 16.1 Közös feladatkezelő: Nekem / Csapat / Elakadt. */
export default async function Page({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const view: TaskView = (VIEWS as readonly string[]).includes(sp.n ?? '') ? (sp.n as TaskView) : 'nekem';
  const [items, counts, people, closed, projects] = await Promise.all([listTasks(view, user.id), taskCounts(user.id), assignees(), recentlyClosed(),
    q<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE deleted_at IS NULL AND status = 'aktiv' ORDER BY name`)]);
  const mayDecide = user.role === 'admin' || user.role === 'csapattag';
  const mail = hasArea(user, 'levelek');
  const suggestions = mayDecide ? await listSuggestions() : [];
  const tabs = [
    { href: '/feladatok?n=nekem', label: `Nekem · ${counts.nekem}`, active: view === 'nekem', testid: 'tab-nekem' },
    { href: '/feladatok?n=csapat', label: `Csapat · ${counts.csapat}`, active: view === 'csapat', testid: 'tab-csapat' },
    { href: '/feladatok?n=elakadt', label: `Elakadt · ${counts.elakadt}`, active: view === 'elakadt', testid: 'tab-elakadt' },
  ];
  return (
    <>
      <TopBar title="Feladatok" back="/ma" tabs={tabs} />
      {/* a Ma oldal két csempéje ide ugrik: #javaslatok, #feladatok */}
      <div id="javaslatok" className="jumpto">{suggestions.length > 0 && <SuggestionsPanel items={JSON.parse(JSON.stringify(suggestions))} people={people} />}</div>
      <div id="feladatok" className="jumpto"><TasksBoard view={view} items={JSON.parse(JSON.stringify(items.map((t) => maskMailTask(t, mail))))} closed={JSON.parse(JSON.stringify(closed.map((t) => maskMailTask(t, mail))))} people={people} projects={projects}
        me={user.id} canEdit={canEdit(user)} /></div>
    </>
  );
}
