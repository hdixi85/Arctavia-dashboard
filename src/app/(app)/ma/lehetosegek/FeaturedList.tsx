'use client';
import Link from 'next/link';
import type { FeaturedGame } from '@/lib/featured';
import { scoreBand } from '@/components/FeaturedGames';
import { needsProof, screenName } from '@/lib/ps-subs';
import { LEAD_HINT, LeadSwipe } from '@/components/LeadSwipe';

const PRE: Record<FeaturedGame['prescreen'], { t: string; cls: string }> = {
  atment: { t: 'átment', cls: 'b-ok' }, adat_kell: { t: 'adat kell', cls: 'b-warn' }, nem_ment_at: { t: 'nem ment át', cls: 'b-bad' },
};

export function FeaturedList({ items, canChoose = false }: { items: FeaturedGame[]; canChoose?: boolean }) {
  const ok = items.filter((g) => g.prescreen !== 'nem_ment_at'), failed = items.filter((g) => g.prescreen === 'nem_ment_at');
  const row = (g: FeaturedGame, i: number) => (
    <LeadSwipe key={g.threadId} threadId={g.threadId} name={g.name || 'Névtelen játék'} choice={g.choice} enabled={canChoose}>
    <Link href={g.href} className="card dlink" data-testid="opp-row" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <div style={{ width: 96, height: 54, flex: '0 0 96px', borderRadius: 8, background: g.image ? `#000 url("${g.image.replace(/"/g, '')}") center / cover` : 'var(--line)' }} />
      <div className="stack" style={{ gap: 2, minWidth: 0, flex: 1 }}>
        <b style={{ overflowWrap: 'anywhere' }}>{i + 1}. {g.name || 'Névtelen játék'}</b>
        <span className="tiny"><b data-testid="opp-platform">{g.platform.label}</b> · <b data-testid="opp-score">{scoreBand(g)}/100</b> · <span className={PRE[g.prescreen].cls}>{screenName(g.stage)}: {PRE[g.prescreen].t}</span> · adatbizalom {g.trust}%{g.video ? ' · ▶ videó' : needsProof(g.stage) ? ' · nincs videó és build' : ''}</span>
        {g.pros[0] && <span className="tiny muted clamp3">{g.pros[0]}</span>}
      </div>
    </Link>
    </LeadSwipe>
  );
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="small muted" style={{ margin: 0 }}>Publisher Score szerint (a sáv alsó vége a legrosszabb, a felső a legjobb eset a hiányzó adatokkal). A régebbi levelezések játékai is itt vannak (a Ma oldal kiemelt sávja csak az utóbbi 45 napból választ).</p>
      {canChoose && items.length > 0 && <div className="tiny muted" data-testid="lead-hint">{LEAD_HINT}</div>}
      {!items.length && <div className="card small muted" data-testid="opp-empty">Még nincs pontozott játék.</div>}
      {ok.map(row)}
      {failed.length > 0 && <>
        <div className="sec" data-testid="opp-failed-title">A szűrésen nem ment át ({failed.length})</div>
        {failed.map((g, i) => row(g, ok.length + i))}
      </>}
    </div>
  );
}
