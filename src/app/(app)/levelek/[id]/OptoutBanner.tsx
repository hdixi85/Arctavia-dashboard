'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

/** Levélnézet: felismert leiratkozási kérés (jóváhagyás / elvetés) vagy már leiratkozott résztvevő jelzése. */
export function OptoutBanner({ suggestion, active }: { suggestion: { id: string; pattern: string; excerpt: string } | null; active: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const decide = async (action: 'approve' | 'reject') => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>('/api/optouts', 'POST', { action, id: suggestion!.id });
    setBusy(false);
    if (r.ok) router.refresh(); else setErr(r.data?.error ?? 'Nem sikerült.');
  };
  if (!suggestion && !active.length) return null;
  return (
    <div className="stack" style={{ gap: 8, marginBottom: 10 }}>
      {suggestion && (
        <div className="alert warn stack" style={{ gap: 6 }} data-testid="optout-suggestion">
          <div><b>Leiratkozási kérés?</b> {suggestion.pattern} ezt írta: <i>„{suggestion.excerpt}”</i></div>
          <div className="tiny">Ha jóváhagyod, nem kap tőlünk megkeresést és utánkövetést; válaszlevelet csak külön megerősítéssel küldhetsz neki. Az app magától nem válaszol rá.</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn small" disabled={busy} onClick={() => decide('approve')} data-testid="optout-approve">Igen, leiratkozott</button>
            <button className="btn small ghost" disabled={busy} onClick={() => decide('reject')} data-testid="optout-reject">Nem az (elvetés)</button>
          </div>
          {err && <div className="alert bad">{err}</div>}
        </div>
      )}
      {active.length > 0 && (
        <div className="alert bad small" data-testid="optout-active">🚫 Leiratkozott: <b>{active.join(', ')}</b> – kérte, hogy ne keressük. Válasz csak külön megerősítéssel küldhető. <a href="/beallitasok/leiratkozas">Lista ›</a></div>
      )}
    </div>
  );
}
