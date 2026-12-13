'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

/**
 * „Lehet, hogy rossz projekt” (ingyenes levelezőcím miatti téves kapcsolás): Marad / Leválasztom. Magától semmi nem változik.
 * Levélnézetben banner, a Projektek oldalon listaelem.
 */
export function LinkReviewActions({ threadId, projectName, domain, subject, compact = false }: { threadId: string; projectName: string; domain: string; subject?: string; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const decide = async (outcome: 'marad' | 'levalaszt') => {
    if (outcome === 'levalaszt' && !confirm(`Leválasztod ezt a levelet a(z) „${projectName}” projektről? A levél és a projekt is megmarad, csak a kapcsolat szűnik meg.`)) return;
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>(`/api/threads/${threadId}/link-review`, 'POST', { outcome });
    setBusy(false);
    if (r.ok) router.refresh(); else setErr(r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className={compact ? 'card small stack' : 'alert warn stack'} style={{ gap: 6, minWidth: 0, marginBottom: compact ? 0 : 10 }} data-testid="link-review" data-thread={threadId}>
      {compact
        ? <div style={{ overflowWrap: 'anywhere' }}><a href={`/levelek/${threadId}`}><b>{subject}</b></a> <span className="muted">→ {projectName}</span></div>
        : <div><b>Lehet, hogy rossz projekt:</b> ez a levél a(z) <b>{projectName}</b> projekthez került.</div>}
      <div className="tiny">Ok: a feladó {domain} címről írt, és ez a projektnél tévesen partner domainként szerepelt. Az ingyenes levelezőcím nem azonosít partnert, ezért töröltük. Döntsd el, hova tartozik.</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn small" disabled={busy} onClick={() => decide('levalaszt')} data-testid="link-review-detach">Leválasztom</button>
        <button className="btn small ghost" disabled={busy} onClick={() => decide('marad')} data-testid="link-review-keep">Jó helyen van, marad</button>
      </div>
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}
