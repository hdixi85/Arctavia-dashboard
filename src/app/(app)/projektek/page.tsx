import Link from 'next/link';
import { FlowNote } from '@/components/FlowNote';
import { TopBar } from '@/components/TopBar';
import { projectTabs, projectSubs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { LinkReviewList } from '@/components/LinkReviewList';
import { BALL_LABEL, PRIORITY_LABEL } from '@/lib/labels';
import { hasArea } from '@/lib/permissions';
import { cardsWithoutMail, listProjects, projectCounts, type ProjectFilter } from '@/lib/projects';
import { budapestDay, fmtDate, fmtShort } from '@/lib/time';
import { NewProjectButton } from './NewProjectButton';
import { TopicSuggestions } from './TopicSuggestions';
import { Icon } from '@/components/Icon';
import { dismissedTopics, topicSuggestions } from '@/lib/topics';
import { gameThreads, mediaForThreads } from '@/lib/thread-media';

export const dynamic = 'force-dynamic';
const CHIPS: [ProjectFilter, string][] = [['aktiv', 'Aktív'], ['nalunk', 'Nálunk a labda'], ['naluk', 'Partnernél'], ['kulso', 'Külső félnél'], ['lejart', 'Lejárt'], ['lezart', 'Lezárt'], ['archivalt', 'Archivált'], ['kuka', 'Kuka']];

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const sp = await searchParams;
  const filter = (CHIPS.map((c) => c[0]) as string[]).includes(sp.f ?? '') ? (sp.f as ProjectFilter) : 'aktiv';
  const [items0, counts, sugg, user] = await Promise.all([listProjects('futo', filter), projectCounts(), topicSuggestions({ withoutGames: true }), requirePageUser()]);
  const mail = hasArea(user, 'levelek');   // az „Új témák” levelekből készül – csak Admin / Csapattag látja (2026-12-28)
  const items = cardsWithoutMail(items0, mail);
  const subs = projectSubs('futo', { futo: counts.futo, asztalon: counts.asztalon });
  // „Javaslat levélből”: levelezés, amelyhez nincs projekt és játék-adatlap sem (pl. partneri ajánlat) – a játék a Játékok fülön van (Dani 2026-12-29)
  let ideas: React.ReactNode = null;
  if (mail && (filter === 'aktiv' || sp.f === 'temak')) {
    const ids = sugg.flatMap((s) => s.thread_ids);
    const [media, games, dismissed] = await Promise.all([mediaForThreads(ids), gameThreads(ids), dismissedTopics()]);
    const list = sugg.map(({ thread_ids, ...s }) => ({ ...s, media: thread_ids.map((id) => media.get(id)).find(Boolean) ?? null, game: thread_ids.some((id) => games.has(id)) }));
    ideas = (list.length > 0 || dismissed.length > 0) && <details className="stack" style={{ marginTop: 18 }} id="javaslat" open={sp.f === 'temak'} data-testid="mail-ideas">
      <summary><b>Javaslat levélből ({list.length})</b> <span className="small muted">– partneri és egyéb ajánlat, amiből projekt lehet</span></summary>
      <div style={{ marginTop: 8 }}><TopicSuggestions items={JSON.parse(JSON.stringify(list))} dismissed={dismissed.map((d) => ({ key: d.key, name: d.name }))} /></div></details>;
  }
  const today = budapestDay(new Date());
  return (
    <>
      <TopBar title="Projektek" tabs={projectTabs(user, 'projektek')} subs={subs}><NewProjectButton kind="futo" /></TopBar>
      <FlowNote at="projektek" />
      <LinkReviewList />
      <nav className="chips" aria-label="Szűrők">
        {CHIPS.map(([k, l]) => <Link key={k} className="chip" href={`/projektek?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{l}{k === 'kuka' && counts.kuka_futo ? ` (${counts.kuka_futo})` : ''}</Link>)}
      </nav>
      {filter === 'kuka' && <div className="alert info small" style={{ marginBottom: 8 }}>A kukába tett projekt bármikor visszaállítható; a levélkapcsolatai megmaradnak.</div>}
      {!items.length && <div className="empty">Nincs ilyen projekt.</div>}
      <ul className="pitchlist" data-testid="project-list">
        {items.map((p) => {
          const late = (p.next_step_due && p.next_step_due < today) || p.overdue_decisions > 0 || p.overdue_todos > 0;
          return (
            <li key={p.id} className="pitch">
              <Link href={`/projektek/${p.id}`} className="topic-link" data-testid="project-card">
                <div className="p-head">
                  <span className="p-title">{p.name}</span>
                  <time className="p-time">{fmtShort(p.activity_at)}</time>
                  <Icon name="next" size={16} stroke={2} className="p-chev" />
                </div>
                <div className="p-by">{p.partner || '—'}{p.phase ? ` · ${p.phase}` : ''}</div>
                {p.next_decision_title && (
                  <p className="p-line"><b>Döntés:</b> {p.next_decision_title} — <span className="muted">dönt: {p.next_decision_decider || 'nincs megadva'}</span>
                    {p.next_decision_due && <> · <span className={p.next_decision_due < today ? 'late' : ''}>{fmtDate(p.next_decision_due)}</span></>}</p>
                )}
                {p.next_step && <p className="p-line"><b>Következő lépés:</b> {p.next_step}{p.next_step_owner ? ` (${p.next_step_owner})` : ''}
                  {p.next_step_due && <> · <span className={p.next_step_due < today ? 'late' : ''}>{fmtDate(p.next_step_due)}</span></>}</p>}
                <div className="p-tags">
                  <span className={`ptag ${p.ball === 'nalunk' ? 'surgos' : p.ball === 'kulso' ? 'warn' : 'info'}`}>{BALL_LABEL[p.ball]}</span>
                  {p.priority === 'surgos' && <span className="ptag bad"><Icon name="flag" size={14} />{PRIORITY_LABEL.surgos}</span>}
                  {p.deal_health === 'romlik' && <span className="ptag warn" data-testid="deal-badge">⚠ Romló deal</span>}
                  {late && <span className="ptag bad">Lejárt tétel</span>}
                </div>
                <div className="p-meta">{p.open_todos} nyitott teendő · {p.thread_count} levélszál · utolsó érdemi mozgás: {fmtShort(p.activity_at)}</div>
              </Link>
            </li>
          );
        })}
      </ul>
      {ideas}
    </>
  );
}
