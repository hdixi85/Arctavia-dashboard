'use client';
import Link from 'next/link';
import type { DecisionInfo } from '@/lib/decisions';
import type { ThreadMedia } from '@/lib/thread-media';
import { NoVideo, ThreadVideo } from './ThreadVideo';
import { StatusLine } from './StatusLine';
import type { ThreadStatus } from '@/lib/thread-status';
import { TOPIC_LABEL } from '@/lib/waiting-topics';

/**
 * „Miért te?” + „AI javaslat” – a kártya két sora (Dani 2026-12-17; 2026-12-20: minden levélkártya ugyanígy néz ki, az AI javaslat röviden azt is mondja,
 * mit válaszolna). Magától kimenő levélnél a „Miért te?” helyén „Miért látod?” (nem döntés).
 */
export function DecisionLines({ owner, d, summary, auto }: { owner?: string; d?: Pick<DecisionInfo, 'why' | 'proposal'> | null; summary?: string | null; auto?: { why: string } | null }) {
  const p = d?.proposal ?? null;
  const label = p && p.label !== 'Javaslatom' ? p.label : '';
  const text = (summary ?? '').trim() || p?.why || '';
  return (
    <div className="stack" style={{ gap: 2 }} data-testid="decision-lines">
      <div className="small" data-testid="decision-why">{d ? <><b>{owner ? 'Miért kell döntés?' : 'Miért te?'}</b> {d.why}</> : <><b>Miért látod?</b> {auto?.why ?? 'Válaszra vár.'}</>}</div>
      <div className="small" data-testid="decision-proposal"><b>AI javaslat:</b>{' '}
        {label || text ? <>{label && <b>{label}</b>}{label && text ? ' – ' : ''}{text}</> : <span className="muted">a Claude a következő futáskor írja meg</span>}
      </div>
    </div>
  );
}

/**
 * A csempe mögötti lista sora, ha a levelezés nálad van: Ki és miről · Miért te? · AI javaslat · megnyitás.
 * Küldés / lezárás itt nincs (Dani 2026-12-22: „két-három helyen ne lehessen ugyanazt csinálni”) – az a Ma oldalon és a levél oldalán van.
 */
export function DecisionCard({ owner, d, title, sub, at, unread, href, media, noVideo, status }: { /** csak a „Másnál vár” listában */ owner?: string; d: DecisionInfo; title: string; sub: string; at: string | null; unread: boolean; href: string; media?: ThreadMedia | null; noVideo?: boolean; status?: ThreadStatus }) {
  return (
    <article className="card small stack" style={{ gap: 6 }} data-testid="kpi-row" data-decision="1">
      <Link href={href} className="dlink stack" style={{ gap: 2 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          {unread && <span className="odot" style={{ background: 'var(--fg)' }} aria-label="olvasatlan" title="olvasatlan" />}
          <b className="ellipsis" style={{ flex: 1 }}>{title}</b>
          {at && <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{at}</span>}
        </div>
        {sub && <div className="tiny muted ellipsis">{sub}</div>}
        {owner && <div className="tiny"><span className="badge b-info" data-testid="row-owner">Nála vár: {owner}</span> <span className="muted">{TOPIC_LABEL[d.topic]}</span></div>}
      </Link>
      {media ? <ThreadVideo m={media} href={href} label={title} /> : noVideo && <NoVideo />}
      {status && <StatusLine s={status} />}
      <DecisionLines d={d} owner={owner} />
      <div className="row"><Link className="tbtn sub" href={href} data-testid="decision-open">Levél és válasz</Link></div>
    </article>
  );
}
