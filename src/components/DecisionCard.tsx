'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SendSheet } from './SendSheet';
import type { DecisionInfo } from '@/lib/decisions';

/** „Miért te?” + „Javaslatom” – a döntési kártya két sora (Dani 2026-12-17). */
export function DecisionLines({ d }: { d: DecisionInfo }) {
  return (
    <div className="stack" style={{ gap: 2 }} data-testid="decision-lines">
      <div className="small" data-testid="decision-why"><b>Miért te?</b> {d.why}</div>
      <div className="small" data-testid="decision-proposal"><b>Javaslatom:</b>{' '}
        {d.proposal ? (d.proposal.label === 'Javaslatom' ? <>{d.proposal.why}</> : <><b>{d.proposal.label}</b>{d.proposal.why ? ` – ${d.proposal.why}` : ''}</>) : <span className="muted">a Claude a következő futáskor írja meg</span>}
      </div>
    </div>
  );
}

/** Elküldöm (megerősítő ablak a teljes szöveggel; a kockázatosnál a levél megnyitását kéri) / Átírom (a levél oldala). */
export function DecisionButtons({ d, threadId, onSend }: { d: DecisionInfo; threadId: string; onSend?: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <div className="row" style={{ gap: 6 }}>
      <button className="tbtn" onClick={(e) => { e.preventDefault(); if (onSend) onSend(); else setOpen(true); }} data-testid="decision-send">Elküldöm</button>
      <Link className="tbtn sub" href={`/levelek/${threadId}`} data-testid="decision-edit">Átírom</Link>
      {open && <SendSheet draftId={d.draftId} mode="lista" onClose={() => setOpen(false)} onDone={() => { setOpen(false); router.refresh(); }} />}
    </div>
  );
}

/** A csempe mögötti lista sora, ha a levelezés nálad van: Ki és miről · Miért te? · Javaslatom · Elküldöm / Átírom. */
export function DecisionCard({ d, title, sub, at, unread, href }: { d: DecisionInfo; title: string; sub: string; at: string | null; unread: boolean; href: string }) {
  return (
    <article className="card small stack" style={{ gap: 6 }} data-testid="kpi-row" data-decision="1">
      <Link href={href} className="dlink stack" style={{ gap: 2 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          {unread && <span className="odot" style={{ background: 'var(--fg)' }} aria-label="olvasatlan" title="olvasatlan" />}
          <b className="ellipsis" style={{ flex: 1 }}>{title}</b>
          {at && <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{at}</span>}
        </div>
        {sub && <div className="tiny muted ellipsis">{sub}</div>}
      </Link>
      <DecisionLines d={d} />
      <DecisionButtons d={d} threadId={d.threadId} />
    </article>
  );
}
