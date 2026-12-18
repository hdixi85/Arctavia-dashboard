import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { isListKind, KPI_KINDS, type KpiKind, LIST_INFO, WEEK_KINDS, type WeekKind } from '@/lib/kpi-info';
import { kpiList } from '@/lib/overview';
import { weekList } from '@/lib/week-tiles';
import { fmtShort } from '@/lib/time';
import { DecisionCard } from '@/components/DecisionCard';

export const dynamic = 'force-dynamic';

/** A „Ma” egy csempéje mögötti lista – ugyanaz a lekérdezés, mint a csempe száma. */
export default async function Page({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isListKind(kind)) notFound();
  const info = LIST_INFO[kind];
  // az első sor a levelezésből, a második (utolsó 7 nap) a felderítésből / creator-keresésből / posztnaplóból
  const rows = (WEEK_KINDS as string[]).includes(kind) ? await weekList(kind as WeekKind) : KPI_KINDS.includes(kind as KpiKind) ? await kpiList(kind as KpiKind) : [];
  return (
    <>
      <TopBar title={info.title} back="/ma" />
      <div className="stack" data-testid="kpi-list" data-kind={kind}>
        <div className="card small"><b data-testid="kpi-list-count">{rows.length}</b> db · <span className="muted">{info.explain}</span></div>
        {rows.length === 0 && <p className="empty">Most nincs ilyen.</p>}
        {rows.map((r) => r.decision ? (
          <DecisionCard key={`${r.type}-${r.id}`} d={r.decision} title={r.title} sub={r.sub} at={r.at ? fmtShort(r.at) : null} unread={r.unread} href={r.href} />
        ) : (
          <Link key={`${r.type}-${r.id}`} href={r.href} className={`card small dlink${kind === 'negativ' ? ' neg' : ''}`} data-testid="kpi-row">
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              {r.unread && <span className="odot" style={{ background: "var(--fg)" }} aria-label="olvasatlan" title="olvasatlan" />}
              <b className="ellipsis" style={{ flex: 1 }}>{r.title}</b>
              {r.at && <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtShort(r.at)}</span>}
            </div>
            {r.sub && <div className="tiny muted">{r.type === 'dontes' ? `Döntés: ${r.sub}` : r.sub}</div>}
          </Link>
        ))}
      </div>
    </>
  );
}
