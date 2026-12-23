import { q } from './db';
import type { Division } from './division-util';
import type { Role } from './permissions';
import { FLOW } from './tasks';

/**
 * Csapat (Dani 2026-12-23): ki van benne, milyen szereppel, és kinek mi a feladata – emberek és divíziók.
 * Csak megmutat: feladatot kiosztani a Feladatok oldalon, játéktesztet a Tesztelés oldalon lehet (egy dolgot egy helyen).
 */
export type Work = { id: string; title: string; note: string };
export type TeamMember = { id: string; name: string; email: string; role: Role; tabs: string[]; active: boolean; mfa: boolean; tasks: Work[]; tests: Work[]; missing: string[] };
export type TeamDivision = { division: Division; tasks: Work[] };

const OPEN_TASKS = `FROM todos t LEFT JOIN projects p ON p.id = t.project_id WHERE t.deleted_at IS NULL AND (p.id IS NULL OR p.deleted_at IS NULL)`;

export async function teamView(): Promise<{ members: TeamMember[]; divisions: TeamDivision[] }> {
  const [users, tasks, tests, divs] = await Promise.all([
    q<Omit<TeamMember, 'tasks' | 'tests' | 'missing'> & { slack: boolean; profile: boolean }>(`SELECT u.id, u.name, u.email, u.role, u.tabs, u.active, u.mfa_enabled_at IS NOT NULL AS mfa,
        u.slack_user_id IS NOT NULL AS slack, EXISTS (SELECT 1 FROM qa_tester_profiles x WHERE x.user_id = u.id) AS profile
      FROM users u ORDER BY u.active DESC, u.role = 'admin' DESC, u.name`),
    q<{ id: string; owner_id: string; title: string; stuck: boolean; late: boolean }>(`SELECT t.id, t.owner_id, t.title, t.status = 'blokkolt' AS stuck, coalesce(t.due_at < now(), false) AS late
      ${OPEN_TASKS} AND ${FLOW} = 'ember' AND t.owner_id IS NOT NULL ORDER BY (t.priority = 'magas') DESC, t.due_at NULLS LAST, t.created_at`),
    q<{ id: string; tester_id: string; title: string; started: boolean }>(`SELECT a.id, a.tester_id, g.name AS title, a.status = 'in_progress' AS started
      FROM qa_assignments a JOIN games g ON g.id = a.game_id WHERE a.status IN ('assigned', 'in_progress') ORDER BY a.created_at`),
    q<{ id: string; division: Division; title: string }>(`SELECT t.id, t.division, t.title ${OPEN_TASKS} AND ${FLOW} = 'divizio' ORDER BY t.assigned_at`),
  ]);
  return {
    members: users.map(({ slack, profile, ...u }) => ({ ...u,
      tasks: tasks.filter((t) => t.owner_id === u.id).map((t) => ({ id: t.id, title: t.title, note: t.stuck ? 'elakadt' : t.late ? 'lejárt' : '' })),
      tests: tests.filter((t) => t.tester_id === u.id).map((t) => ({ id: t.id, title: t.title, note: t.started ? 'folyamatban' : 'még nem kezdte el' })),
      // csak a Tesztelőnél: e nélkül nem kaphat kulcsot és Slack-üzenetet
      missing: u.active && u.role === 'tesztelo' ? [...(slack ? [] : ['Slack-azonosító']), ...(profile ? [] : ['tesztelőprofil'])] : [] })),
    divisions: (['levelezes', 'projektek', 'marketing'] as const).map((d) => ({ division: d, tasks: divs.filter((x) => x.division === d).map((x) => ({ id: x.id, title: x.title, note: '' })) })),
  };
}
