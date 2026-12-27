import Link from 'next/link';
import type { TopicRow } from '@/lib/topics';
import { fmtShort } from '@/lib/time';
import { Icon } from '@/components/Icon';

/** Egy téma (játék / projekt) a levéllista stílusában: nagy név, résztvevők, utolsó levél, labda-jelzés. */
function Row({ t }: { t: TopicRow }) {
  return (
    <li className="pitch">
      <Link href={`/levelek/tema/${encodeURIComponent(t.key)}`} className="topic-link" data-testid="topic-row">
        <div className="p-head">
          <span className="p-title">{t.name}</span>
          <time className="p-time">{fmtShort(t.last_at)}</time>
          <Icon name="next" size={16} stroke={2} className="p-chev" />
        </div>
        <div className="p-by">{[...(t.people ?? []).slice(0, 3), `${t.thread_count} levelezés`].join(' · ')}</div>
        <p className="p-sum"><b>{t.latest_out ? 'Arctavia' : (t.latest_from || '').split(' ')[0]}:</b> {t.latest_text}</p>
        <div className="p-tags">
          <span className={`ptag ${t.ball === 'nalunk' ? 'surgos' : 'info'}`}>{t.ball === 'nalunk' ? 'Válaszolnunk kell' : 'Rájuk várunk'}</span>
          {t.project_name ? <span className="ptag">futó projekt</span> : null}
          {t.followup && <span className="ptag info">utánkövetés kész</span>}
          {!t.project_id && <span className="ptag">+ projekt</span>}
        </div>
      </Link>
    </li>
  );
}

/** Folyamatban: témák (játék / projekt) szerint, két csoportban aszerint, kinél a labda. */
export function TopicList({ topics }: { topics: TopicRow[] }) {
  const ours = topics.filter((t) => t.ball === 'nalunk');
  const theirs = topics.filter((t) => t.ball === 'naluk');
  if (!topics.length) return <p className="empty">Nincs folyamatban lévő beszélgetés az elmúlt 30 napból.</p>;
  return (
    <div className="stack">
      {ours.length > 0 && <><div className="sec">Nálunk a labda</div><ul className="pitchlist">{ours.map((t) => <Row key={t.key} t={t} />)}</ul></>}
      {theirs.length > 0 && <><div className="sec">Partnernél a labda</div><ul className="pitchlist">{theirs.map((t) => <Row key={t.key} t={t} />)}</ul></>}
    </div>
  );
}
