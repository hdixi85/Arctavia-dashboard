import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { KPI_INFO, KPI_KINDS, type KpiKind } from '@/lib/kpi-info';
import { kpiList } from '@/lib/overview';
import { fmtShort } from '@/lib/time';

export const dynamic = 'force-dynamic';

/** A „Ma” egy csempéje mögötti lista – ugyanaz a lekérdezés, mint a csempe száma. */
export default async function Page({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!KPI_KINDS.includes(kind as KpiKind)) notFound();
  const info = KPI_INFO[kind as KpiKind];
  const rows = await kpiList(kind as KpiKind);
  return (
    <>
      <TopBar title={info.title} back="/ma" />
      <div className="stack" data-testid="kpi-list" data-kind={kind}>
        <div className="card small"><b data-testid="kpi-list-count">{rows.length}</b> db · <span className="muted">{info.explain}</span></div>
        {rows.length === 0 && <p className="empty">Most nincs ilyen.</p>}
        {rows.map((r) => (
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
