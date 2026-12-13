import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { LinkReviewList } from '@/components/LinkReviewList';
import { BALL_LABEL, PRIORITY_LABEL } from '@/lib/labels';
import { listProjects, projectCounts, type ProjectFilter } from '@/lib/projects';
import { budapestDay, fmtDate, fmtShort } from '@/lib/time';
import { NewProjectButton } from './NewProjectButton';
import { TopicSuggestions } from './TopicSuggestions';
import { topicSuggestions } from '@/lib/topics';

export const dynamic = 'force-dynamic';
const CHIPS: [ProjectFilter, string][] = [['aktiv', 'Aktív'], ['nalunk', 'Nálunk a labda'], ['naluk', 'Partnernél'], ['kulso', 'Külső félnél'], ['lejart', 'Lejárt'], ['lezart', 'Lezárt'], ['archivalt', 'Archivált'], ['kuka', 'Kuka']];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter = (CHIPS.map((c) => c[0]) as string[]).includes(sp.f ?? '') ? (sp.f as ProjectFilter) : 'aktiv';
  const [items, counts, sugg] = await Promise.all([listProjects('futo', filter), projectCounts(), topicSuggestions()]);
  const topicsView = sp.f === 'temak';
  const tabs = [
    { href: '/projektek', label: `Futó · ${counts.futo ?? 0}`, active: !topicsView, testid: 'tab-futo' },
    { href: '/projektek?f=temak', label: `Új témák · ${sugg.length}`, active: topicsView, testid: 'tab-temak' },
  ];
  if (topicsView) return (<><TopBar title="Projektek" tabs={tabs}><NewProjectButton kind="futo" /></TopBar><TopicSuggestions items={JSON.parse(JSON.stringify(sugg))} /></>);
  const today = budapestDay(new Date());
  return (
    <>
      <TopBar title="Projektek" tabs={tabs}><NewProjectButton kind="futo" /></TopBar>
      <LinkReviewList />
      <nav className="chips" aria-label="Szűrők">
        {CHIPS.map(([k, l]) => <Link key={k} className="chip" href={`/projektek?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{l}{k === 'kuka' && counts.kuka_futo ? ` (${counts.kuka_futo})` : ''}</Link>)}
      </nav>
      {filter === 'kuka' && <div className="alert info small" style={{ marginBottom: 8 }}>A kukába tett projekt bármikor visszaállítható; a levélkapcsolatai megmaradnak.</div>}
      <div className="stack">
        {!items.length && <div className="empty">Nincs ilyen projekt.</div>}
        {items.map((p) => {
          const late = (p.next_step_due && p.next_step_due < today) || p.overdue_decisions > 0 || p.overdue_todos > 0;
          return (
            <Link key={p.id} href={`/projektek/${p.id}`} className="card pcard" data-testid="project-card">
              <div className="row"><span className="title">{p.name}</span><span className="spacer" />
                <span className={`ball ${p.ball}`}>{BALL_LABEL[p.ball]}</span>
                {p.priority === 'surgos' && <span className="badge" style={{ color: 'var(--bad)' }}>{PRIORITY_LABEL.surgos}</span>}
                {p.deal_health === 'romlik' && <span className="badge" style={{ color: 'var(--warn, #B7791F)' }} data-testid="deal-badge">⚠ Romló deal</span>}</div>
              <div className="small muted">{p.partner || '—'}{p.phase ? ` · ${p.phase}` : ''}</div>
              {p.next_decision_title && (
                <div className="small"><b>Döntés:</b> {p.next_decision_title} — <span className="muted">dönt: {p.next_decision_decider || 'nincs megadva'}</span>
                  {p.next_decision_due && <> · <span className={p.next_decision_due < today ? 'late' : ''}>{fmtDate(p.next_decision_due)}</span></>}</div>
              )}
              {p.next_step && <div className="small"><b>Következő lépés:</b> {p.next_step}{p.next_step_owner ? ` (${p.next_step_owner})` : ''}
                {p.next_step_due && <> · <span className={p.next_step_due < today ? 'late' : ''}>{fmtDate(p.next_step_due)}</span></>}</div>}
              <div className="tiny muted row">
                {late && <span className="late">Lejárt tétel</span>}
                <span>{p.open_todos} nyitott teendő</span><span>· {p.thread_count} levélszál</span><span>· utolsó érdemi mozgás: {fmtShort(p.activity_at)}</span>
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}
