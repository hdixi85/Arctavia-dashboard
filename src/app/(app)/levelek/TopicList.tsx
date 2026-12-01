import Link from 'next/link';
import type { TopicRow } from '@/lib/topics';
import { fmtShort } from '@/lib/time';

function Row({ t }: { t: TopicRow }) {
  return (
    <Link href={`/levelek/tema/${encodeURIComponent(t.key)}`} className="lrow" data-testid="topic-row">
      <div className="row" style={{ alignItems: 'baseline', gap: 6, flexWrap: 'nowrap' }}>
        <span className="bold ellipsis" style={{ fontSize: 15 }}>{t.name}</span>
        {t.project_name ? <span className="tiny muted">futó projekt</span> : null}
        <span className="spacer" /><span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtShort(t.last_at)}</span>
      </div>
      <div className="gist"><b>{t.latest_out ? 'Arctavia' : (t.latest_from || '').split(' ')[0]}:</b> {t.latest_text}</div>
      <div className="row tiny" style={{ gap: 12 }}>
        <span className={t.ball === 'nalunk' ? 'ball-n' : 'ball-p'}>{t.ball === 'nalunk' ? 'Válaszolnunk kell' : 'Rájuk várunk'}</span>
        <span className="muted">{(t.people ?? []).slice(0, 3).join(', ')} · {t.thread_count} szál</span>
        {t.followup && <span className="lnk" style={{ textDecoration: 'none', fontSize: 12 }}>utánkövetés kész</span>}
        {!t.project_id && <span className="lnk" style={{ textDecoration: 'none', fontSize: 12 }}>+ projekt</span>}
      </div>
    </Link>
  );
}

/** Folyamatban: témák (játék / projekt) szerint, két csoportban aszerint, kinél a labda. */
export function TopicList({ topics }: { topics: TopicRow[] }) {
  const ours = topics.filter((t) => t.ball === 'nalunk');
  const theirs = topics.filter((t) => t.ball === 'naluk');
  if (!topics.length) return <p className="empty">Nincs folyamatban lévő beszélgetés az elmúlt 30 napból.</p>;
  return (
    <div className="stack">
      {ours.length > 0 && <><div className="sec">Nálunk a labda</div><div className="list">{ours.map((t) => <Row key={t.key} t={t} />)}</div></>}
      {theirs.length > 0 && <><div className="sec">Partnernél a labda</div><div className="list">{theirs.map((t) => <Row key={t.key} t={t} />)}</div></>}
    </div>
  );
}
