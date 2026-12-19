'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

type Opt = { id: string; name: string };
/** Creator kézi összevonása (V1.8 11.). Ez a creator marad; a kiválasztott beleolvad. Nem vonható vissza. */
export function MergeCreator({ id, name, candidates, duplicates, canMerge }: { id: string; name: string; candidates: Opt[]; duplicates: (Opt & { reason: 'nev' | 'email' })[]; canMerge: boolean }) {
  const router = useRouter();
  const [other, setOther] = useState(duplicates[0]?.id ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const otherName = candidates.find((c) => c.id === other)?.name ?? '';
  const go = async () => {
    if (!other || !confirm(`„${otherName}” beleolvad ebbe: „${name}”. A csatornák, kontaktok és megkeresések ide kerülnek, „${otherName}” eltűnik a listából. Ez nem vonható vissza. Mehet?`)) return;
    setBusy(true);
    const r = await api<{ error?: string; moved?: Record<string, number>; blocked?: boolean }>(`/api/creators/${id}/merge`, 'POST', { otherId: other, reason });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setMsg(`Összevonva. Átkerült: ${r.data.moved?.creator_channels ?? 0} csatorna, ${r.data.moved?.creator_contacts ?? 0} kontakt.${r.data.blocked ? ' A creator tiltólistán van.' : ''}`);
    setOther(''); setReason('');
    router.refresh();
  };
  return (
    <section className="card stack" style={{ gap: 6 }} data-testid="creator-merge">
      {duplicates.length > 0 && <div className="alert small" data-testid="creator-dups">Lehetséges duplikátum: {duplicates.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<a className="lnk" href={`/kreatorok/${x.id}`}>{x.name}</a> ({x.reason === 'nev' ? 'azonos név' : 'azonos e-mail'})</span>)}</div>}
      <details open={duplicates.length > 0}>
        <summary className="small">Összevonás másik creatorral</summary>
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <div className="tiny muted">Ha ugyanaz a személy két külön creatorként szerepel (pl. külön YouTube- és TikTok-csatornával), itt egyesítheted. Ez a creator marad, a kiválasztott beleolvad. Ha bármelyik tiltólistán van, az egyesített is ott marad.</div>
          {!canMerge ? <div className="tiny muted">Összevonni csak Admin vagy Csapattag tud.</div> : <>
            <select value={other} onChange={(e) => setOther(e.target.value)} aria-label="Melyik creator olvadjon bele?" data-testid="merge-other">
              <option value="">– válassz creatort –</option>
              {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Miért ugyanaz? (pl. a YouTube-leírásban linkeli a TikTokját)" aria-label="Indok" data-testid="merge-reason" />
            <button className="btn small" disabled={busy || !other || reason.trim().length < 3} onClick={go} data-testid="merge-go">Összevonás</button>
          </>}
          {msg && <div className="small" role="status">{msg}</div>}
        </div>
      </details>
    </section>
  );
}
