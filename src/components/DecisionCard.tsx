'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SendSheet } from './SendSheet';
import type { DecisionInfo } from '@/lib/decisions';
import type { ThreadMedia } from '@/lib/thread-media';
import { api } from './api';
import { NoVideo, ThreadVideo } from './ThreadVideo';
import { StatusLine } from './StatusLine';
import type { ThreadStatus } from '@/lib/thread-status';

/**
 * „Miért te?” + „AI javaslat” – a kártya két sora (Dani 2026-12-17; 2026-12-20: minden levélkártya ugyanígy néz ki, az AI javaslat röviden azt is mondja,
 * mit válaszolna). Magától kimenő levélnél a „Miért te?” helyén „Miért látod?” (nem döntés).
 */
export function DecisionLines({ d, summary, auto }: { d?: Pick<DecisionInfo, 'why' | 'proposal'> | null; summary?: string | null; auto?: { why: string } | null }) {
  const p = d?.proposal ?? null;
  const label = p && p.label !== 'Javaslatom' ? p.label : '';
  const text = (summary ?? '').trim() || p?.why || '';
  return (
    <div className="stack" style={{ gap: 2 }} data-testid="decision-lines">
      <div className="small" data-testid="decision-why">{d ? <><b>Miért te?</b> {d.why}</> : <><b>Miért látod?</b> {auto?.why ?? 'Válaszra vár.'}</>}</div>
      <div className="small" data-testid="decision-proposal"><b>AI javaslat:</b>{' '}
        {label || text ? <>{label && <b>{label}</b>}{label && text ? ' – ' : ''}{text}</> : <span className="muted">a Claude a következő futáskor írja meg</span>}
      </div>
    </div>
  );
}

/** Elküldöm (megerősítő ablak a teljes szöveggel; a kockázatosnál a levél megnyitását kéri) / Átírom (a levél oldala). */
export function DecisionButtons({ d, threadId, onSend }: { d: DecisionInfo; threadId: string; onSend?: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const noReply = async () => {
    if (!confirm('Lezárod válasz nélkül? Eltűnik a listából (a Gmailben semmi nem törlődik).')) return;
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/threads/${threadId}/action`, 'POST', { type: 'nem_igenyel' });
    setBusy(false);
    if (!r.ok) alert(r.data?.error ?? 'Nem sikerült.'); else router.refresh();
  };
  return (
    <div className="row" style={{ gap: 6 }}>
      <button className="tbtn" onClick={(e) => { e.preventDefault(); if (onSend) onSend(); else setOpen(true); }} data-testid="decision-send">Elküldöm</button>
      <Link className="tbtn sub" href={`/levelek/${threadId}`} data-testid="decision-edit">Átírom</Link>
      <button className="tbtn sub" disabled={busy} onClick={(e) => { e.preventDefault(); void noReply(); }} data-testid="decision-noreply">Nincs válasz</button>
      {open && <SendSheet draftId={d.draftId} mode="lista" onClose={() => setOpen(false)} onDone={() => { setOpen(false); router.refresh(); }} />}
    </div>
  );
}

/** A csempe mögötti lista sora, ha a levelezés nálad van: Ki és miről · Miért te? · Javaslatom · Elküldöm / Átírom. */
export function DecisionCard({ d, title, sub, at, unread, href, media, noVideo, status }: { d: DecisionInfo; title: string; sub: string; at: string | null; unread: boolean; href: string; media?: ThreadMedia | null; noVideo?: boolean; status?: ThreadStatus }) {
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
      {media ? <ThreadVideo m={media} /> : noVideo && <NoVideo />}
      {status && <StatusLine s={status} />}
      <DecisionLines d={d} />
      <DecisionButtons d={d} threadId={d.threadId} />
    </article>
  );
}
