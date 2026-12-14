'use client';
import { useState } from 'react';
import { api } from '@/components/api';

type P = { client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; response_type: string; state?: string };
export function ConsentForm({ params }: { params: P }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (allow: boolean) => {
    setBusy(true); setErr('');
    const r = await api<{ redirect?: string; error?: string }>('/api/oauth/authorize', 'POST', { ...params, allow });
    if (r.ok && r.data.redirect) { location.href = r.data.redirect; return; }
    setBusy(false); setErr(r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary" disabled={busy} onClick={() => go(true)} data-testid="oauth-allow">Engedélyezem</button>
      <button className="btn ghost" disabled={busy} onClick={() => go(false)} data-testid="oauth-deny">Elutasítom</button>
    </div>
  );
}
