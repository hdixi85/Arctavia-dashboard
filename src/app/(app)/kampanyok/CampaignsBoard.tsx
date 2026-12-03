'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { OutreachDraft } from '@/lib/marketing';

const GOAL: Record<string, string> = { bemutatkozas: 'Bemutatkozás', tesztkulcs: 'Tesztkulcs', preview: 'Preview', launch: 'Launch coverage', fizetett: 'Fizetett együttműködés' };
const STATUS: Record<string, string> = { piszkozat: 'Piszkozat', jovahagyva: 'Jóváhagyva', kezi_atvetel: 'Kézi átvétel (nincs nyilvános üzleti cím)', kuldes_alatt: 'Küldés alatt', elkuldve: 'Elküldve', sikertelen: 'Sikertelen', ellenorizendo: 'Ellenőrizendő' };
const BRAND: Record<string, string> = { arctavia: 'Arctavia', xreal: 'XREAL Games' };

function OutreachCard({ d, games }: { d: OutreachDraft; games: { id: string; name: string }[] }) {
  const router = useRouter();
  const [subject, setSubject] = useState(d.subject);
  const [body, setBody] = useState(d.body);
  const [keyNote, setKeyNote] = useState(d.key_note);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const dirty = subject !== d.subject || body !== d.body || keyNote !== d.key_note;
  const call = async (url: string, method: 'POST' | 'PUT', b: unknown, ok: string) => { setBusy(true); const r = await api<{ error?: string }>(url, method, b); setBusy(false); setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.'); router.refresh(); };
  return (
    <article className="card stack" style={{ gap: 6 }} data-testid="outreach-card">
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b style={{ flex: 1 }}>{d.creator_name}</b><span className={`badge ${d.status === 'jovahagyva' ? 'b-ok' : d.status === 'kezi_atvetel' ? 'b-warn' : 'b-info'}`} data-testid="outreach-status">{STATUS[d.status] ?? d.status}</span><span className="tiny muted">v{d.version}</span></div>
      <div className="tiny muted">Cél: {GOAL[d.goal]} · Márka: {BRAND[d.brand]}{d.recent_outreach > 1 ? ` · ⚠ az elmúlt 30 napban ${d.recent_outreach} megkeresés` : ''}</div>
      <dl className="kv small" data-testid="outreach-preview">
        <dt>Feladó</dt><dd>info@arctavia.games ({BRAND[d.brand]})</dd>
        <dt>Címzett</dt><dd>{d.to_email ?? 'nincs nyilvános üzleti cím → kézi átvétel'}</dd>
        <dt>Játék</dt><dd><select value={d.game_id} aria-label="Játék" disabled={busy} onChange={(e) => call(`/api/outreach/${d.id}`, 'PUT', { expectedVersion: d.version, gameId: e.target.value }, 'A piszkozat frissült az új játékkal (új verzió).')} data-testid="outreach-game">
          {!games.some((g) => g.id === d.game_id) && <option value={d.game_id}>{d.game_name}</option>}{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></dd>
        <dt>Hivatkozott videó</dt><dd>{d.example_url ? <a className="lnk" href={d.example_url} target="_blank" rel="noopener noreferrer">{d.example_title || 'videó'}</a> : 'nincs mért videó – a levél nem hivatkozik videóra'}</dd>
        {d.embargo_at && <><dt>Embargo</dt><dd>{new Date(d.embargo_at).toLocaleString('hu-HU')}</dd></>}
      </dl>
      <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Tárgy" data-testid="outreach-subject" />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} aria-label="Levél szövege" data-testid="outreach-body" />
      <input type="text" value={keyNote} onChange={(e) => setKeyNote(e.target.value)} placeholder="Tesztkulcs / melléklet megjegyzés (a kulcsot az admin adja ki külön)" aria-label="Kulcs megjegyzés" />
      {msg && <div className="tiny" role="status">{msg}</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {dirty && <button className="btn" disabled={busy} onClick={() => call(`/api/outreach/${d.id}`, 'PUT', { expectedVersion: d.version, subject, body, keyNote }, 'Mentve új verzióként – a jóváhagyás elvész.')} data-testid="outreach-save">Mentés</button>}
        {!dirty && d.status === 'piszkozat' && <button className="btn" disabled={busy} onClick={() => confirm(`Jóváhagyod ezt a verziót (v${d.version})? Kiküldés a 2. körben, külön megerősítéssel.`) && call(`/api/outreach/${d.id}/approve`, 'POST', { version: d.version }, 'Jóváhagyva.')} data-testid="outreach-approve">Jóváhagyás (v{d.version})</button>}
        <button className="btn ghost small" disabled={busy} onClick={() => navigator.clipboard?.writeText(`${subject}\n\n${body}`)}>Másolás (kézi küldéshez)</button>
        <button className="btn ghost small" disabled={busy} onClick={() => confirm('Elveted ezt a piszkozatot?') && call(`/api/outreach/${d.id}/discard`, 'POST', {}, 'Elvetve.')}>Elvetés</button>
      </div>
      <div className="tiny muted">A kiküldés még nincs bekapcsolva (2. kör): a jóváhagyott verzió megy majd ki, a céges feladóról, külön megerősítéssel. Módosítás után új jóváhagyás kell.</div>
    </article>
  );
}

export function CampaignsBoard({ outreach, campaigns, games }: { outreach: OutreachDraft[]; campaigns: { id: string; name: string; status: string; brand: string; game_name: string; contents: number; approved: number }[]; games: { id: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [f, setF] = useState({ gameId: games[0]?.id ?? '', brand: 'arctavia', usp: '', audience: '', cta: '', deadline: '', embargo: '', approver: '', kpi: '' });
  return (
    <div className="stack" data-testid="campaigns">
      {msg && <div className="card small" role="status">{msg}</div>}
      <div className="sec">Creator-megkeresések ({outreach.length})</div>
      {outreach.length === 0 && <p className="empty">Még nincs megkeresés. A Creatorok listában jelöld ki, kiket keresnél meg.</p>}
      {outreach.map((d) => <OutreachCard key={`${d.id}-${d.version}`} d={d} games={games} />)}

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
