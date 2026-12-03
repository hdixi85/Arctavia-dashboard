'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { creatorDetail } from '@/lib/creators';
import { FORMAT_LABEL, PLATFORM_LABEL } from '@/lib/creators/util';

type D = NonNullable<Awaited<ReturnType<typeof creatorDetail>>>;
const n = (x: number | string | null | undefined) => (x === null || x === undefined ? 'nem ismert' : Number(x).toLocaleString('hu-HU'));
const CK: Record<string, string> = { x: 'X (Twitter)', instagram: 'Instagram', discord: 'Discord', tiktok: 'TikTok', egyeb: 'Egyéb' };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('hu-HU') : '—');

export function CreatorView({ d }: { d: D }) {
  const router = useRouter();
  const c = d.creator;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [k, setK] = useState({ kind: 'x', value: '', source: '' });
  const act = async (url: string, b: unknown, ok: string) => { setBusy(true); const r = await api<{ error?: string }>(url, 'POST', b); setBusy(false); setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.'); router.refresh(); };
  return (
    <div className="stack" data-testid="creator">
      {msg && <div className="card small" role="status">{msg}</div>}
      <div className="card stack" style={{ gap: 4 }}>
        <div className="tiny muted">{[c.country, c.languages.join(', '), c.focus.join(', ')].filter(Boolean).join(' · ') || 'Nincs megadott ország / nyelv / téma'}</div>
        <div className="small">Üzleti kontakt: {c.business_email ? <>{c.business_email} <span className="tiny muted">(forrás: <a className="lnk" href={c.email_source ?? '#'} target="_blank" rel="noopener noreferrer">{c.email_source}</a>)</span></> : 'nincs nyilvános – megkereséshez kézi átvétel kell'}</div>
        {c.blocked && <div className="alert bad small">Tiltólistán: {c.blocked_reason || 'nem kereshető meg'}.</div>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn ghost small" disabled={busy} onClick={() => act(`/api/creators/${c.id}/measure`, {}, 'Mérés frissítve.')}>↻ Mérés frissítése</button>
          <button className={`btn small ${c.blocked ? '' : 'ghost'}`} disabled={busy} data-testid="block-toggle"
            onClick={() => { const reason = c.blocked ? '' : (prompt('Miért kerül tiltólistára? (pl. leiratkozott)') ?? ''); if (c.blocked || reason !== null) act(`/api/creators/${c.id}/block`, { blocked: !c.blocked, reason }, c.blocked ? 'Levéve a tiltólistáról.' : 'Tiltólistára téve.'); }}>
            {c.blocked ? 'Levétel a tiltólistáról' : 'Tiltólista / leiratkozott'}</button>
        </div>
      </div>
      <section className="card stack" style={{ gap: 6 }} data-testid="creator-contacts">
        <b className="small">Üzenetküldő kontaktok (X, Instagram, Discord…)</b>
        {d.contacts.length === 0 && <div className="tiny muted">Nincs megadva. Csak nyilvánosan megadott kontaktot vegyél fel, forrással.</div>}
        {d.contacts.map((x) => (
          <div key={x.id} className="row tiny" style={{ gap: 6 }} data-testid="contact-row">
            <span style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{CK[x.kind] ?? x.kind}</b>: {x.url ? <a className="lnk" href={x.url} target="_blank" rel="noopener noreferrer">{x.value}</a> : x.value}{x.source ? <span className="muted"> · forrás: {x.source}</span> : ''}</span>
            <button className="btn ghost small" disabled={busy} onClick={async () => { setBusy(true); await api(`/api/creators/${c.id}/contacts`, 'DELETE', { contactId: x.id }); setBusy(false); router.refresh(); }}>Törlés</button>
          </div>
        ))}
        <form className="row" style={{ gap: 6, flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); setBusy(true);
          const r = await api<{ error?: string }>(`/api/creators/${c.id}/contacts`, 'POST', k); setBusy(false); setMsg(r.ok ? 'Kontakt felvéve.' : r.data?.error ?? 'Nem sikerült.'); if (r.ok) { setK({ ...k, value: '', source: '' }); router.refresh(); } }}>
          <select value={k.kind} onChange={(e) => setK({ ...k, kind: e.target.value })} aria-label="Csatorna" style={{ width: 'auto' }} data-testid="contact-kind">
            {Object.entries(CK).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <input type="text" value={k.value} onChange={(e) => setK({ ...k, value: e.target.value })} placeholder="@felhasználó vagy profil-link" aria-label="Felhasználónév vagy link" required style={{ flex: 1, minWidth: 140 }} data-testid="contact-value" />
          <input type="text" value={k.source} onChange={(e) => setK({ ...k, source: e.target.value })} placeholder="Hol tette közzé? (link)" aria-label="Forrás" style={{ flex: 1, minWidth: 140 }} />
          <button className="btn ghost small" disabled={busy} data-testid="contact-add">Felvétel</button>
        </form>
      </section>
      {d.channels.map((ch) => (
        <section key={ch.id} className="card stack" style={{ gap: 6 }} data-testid="creator-channel">
          <div className="row"><b>{PLATFORM_LABEL[ch.platform]}</b><span className="spacer" /><a className="lnk small" href={ch.url} target="_blank" rel="noopener noreferrer">Csatorna ›</a></div>
          <div className="small">{ch.platform === 'youtube' ? 'Feliratkozók' : 'Követők'}: <b>{n(ch.followers)}</b> <span className="tiny muted">{ch.source === 'youtube_api' ? 'YouTube API' : ch.source} · {day(ch.followers_at)}</span></div>
          {ch.stats.map((s) => (
            <div key={s.format} className="small">{FORMAT_LABEL[s.format] ?? s.format}: átlag <b>{n(s.avg_views)}</b> · medián <b>{n(s.median_views)}</b> · {s.sample_n} videó, {day(s.period_from)} – {day(s.period_to)}
              <div className="tiny muted">Alapmérés: utolsó 90 nap, legfeljebb 20, legalább 7 napos nyilvános videó.{s.flags.insufficient ? ' Kevés minta – óvatosan.' : ''}{s.flags.outliers.length ? ` ${s.flags.outliers.length} kiugró videó (a medián többszöröse).` : ''}{s.flags.tooFresh ? ` ${s.flags.tooFresh} friss videó még nincs benne.` : ''}{s.flags.noViews ? ` ${s.flags.noViews} videónál nincs nyilvános nézettség (nem nulla).` : ''}</div></div>
          ))}
          {ch.videos.length > 0 && <details className="small"><summary className="muted">Videók ({ch.videos.length})</summary>
            {ch.videos.map((v) => <div key={v.url} className="tiny"><a className="lnk" href={v.url} target="_blank" rel="noopener noreferrer">{v.title || v.url}</a> · {FORMAT_LABEL[v.format] ?? v.format} · {day(v.published_at)} · {n(v.views)} nézés</div>)}</details>}
        </section>
      ))}
      <div className="sec">Megkeresések</div>
      <div className="card small">{d.outreach.length === 0 ? <span className="muted">Még nem kerestük meg.</span> : d.outreach.map((o) => <div key={o.id}>{day(o.at)} · {o.status}{o.game_name ? ` · ${o.game_name}` : ''}{o.note ? ` – ${o.note}` : ''}</div>)}</div>
    </div>
  );
}
