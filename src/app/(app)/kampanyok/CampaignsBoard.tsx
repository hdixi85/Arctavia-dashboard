'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

const BRAND: Record<string, string> = { arctavia: 'Arctavia', xreal: 'XREAL Games' };

export function CampaignsBoard({ campaigns, games }: { campaigns: { id: string; name: string; status: string; brand: string; game_name: string; contents: number; approved: number }[]; games: { id: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [f, setF] = useState({ gameId: games[0]?.id ?? '', brand: 'arctavia', usp: '', audience: '', cta: '', deadline: '', embargo: '', approver: '', kpi: '' });
  return (
    <div className="stack" data-testid="campaigns">
      {msg && <div className="card small" role="status">{msg}</div>}
      <div className="tiny muted">A creator-megkeresések a <Link className="lnk" href="/kreatorok/megkeresesek">Megkeresések</Link> fülön vannak.</div>
      <div className="sec">Kampányok</div>
      {campaigns.map((c) => <Link key={c.id} href={`/kampanyok/${c.id}`} className="card small dlink" data-testid="campaign-card"><b>{c.name}</b><div className="tiny muted">{c.status} · {BRAND[c.brand]} · tartalom: {c.contents} csatorna, ebből {c.approved} jóváhagyva</div></Link>)}
      <form className="card stack" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); setBusy(true); const { gameId, brand, ...brief } = f;
        const r = await api<{ id?: string; error?: string }>('/api/campaigns', 'POST', { gameId, brand, brief }); setBusy(false);
        if (r.ok && r.data.id) router.push(`/kampanyok/${r.data.id}`); else setMsg(r.data?.error ?? 'Nem sikerült.'); }}>
        <b className="small">Új kampány (kéthetes pilot)</b>
        <div className="grid2">
          <select value={f.gameId} onChange={(e) => setF({ ...f, gameId: e.target.value })} aria-label="Játék" data-testid="camp-game">{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <select value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} aria-label="Márka"><option value="arctavia">Arctavia</option><option value="xreal">XREAL Games</option></select>
        </div>
        <input type="text" value={f.usp} onChange={(e) => setF({ ...f, usp: e.target.value })} placeholder="USP – miben más ez a játék?" aria-label="USP" data-testid="camp-usp" />
        <input type="text" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} placeholder="Célközönség" aria-label="Célközönség" />
        <div className="grid2">
          <input type="text" value={f.cta} onChange={(e) => setF({ ...f, cta: e.target.value })} placeholder="CTA (pl. Wishlist now)" aria-label="CTA" data-testid="camp-cta" />
          <input type="text" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} placeholder="Határidő" aria-label="Határidő" />
          <input type="text" value={f.embargo} onChange={(e) => setF({ ...f, embargo: e.target.value })} placeholder="Embargo" aria-label="Embargo" />
          <input type="text" value={f.approver} onChange={(e) => setF({ ...f, approver: e.target.value })} placeholder="Jóváhagyó" aria-label="Jóváhagyó" />
        </div>
        <input type="text" value={f.kpi} onChange={(e) => setF({ ...f, kpi: e.target.value })} placeholder="KPI (pl. wishlist-növekedés, creator-válaszok)" aria-label="KPI" />
        <button className="btn" disabled={busy || !f.gameId} data-testid="camp-create">Kampány létrehozása</button>
        <div className="tiny muted">A kampány indítása nem külső közzététel: minden tartalom tervezet, amíg jóvá nem hagyod és egy támogatott, összekötött fiókból ki nem megy (2. kör).</div>
      </form>
    </div>
  );
}
