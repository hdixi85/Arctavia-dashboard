'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { ReportRow } from '@/lib/monthly-report';
import { PLATFORM_LABEL } from '@/lib/content/shared';

const nf = new Intl.NumberFormat('hu-HU');
const n = (x: number | null | undefined) => (x === null || x === undefined ? '—' : nf.format(x));
const usd = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x < 0 ? '−' : ''}$${new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(x))}`);
const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf.format(Math.abs(x))}%`);
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : '—');
const STATUS: Record<string, string> = { chatre_var: 'A chat írja', kesz: 'Kész', elvetve: 'Elvetve' };

function Report({ r }: { r: ReportRow }) {
  const f = r.facts;
  const res = r.result;
  const nameOf = (a: string) => f.apps.find((x) => x.appid === a)?.name ?? `App ${a}`;
  return (
    <div className="stack" data-testid="monthly-report">
      <div className="card small stack" style={{ gap: 4 }}>
        <div className="row" style={{ gap: 6 }}>
          <b>{f.month}</b>
          <span className={`badge ${r.kind === 'demo' ? 'b-warn' : 'b-ok'}`} data-testid="monthly-kind">{r.kind === 'demo' ? 'PRÓBA (demo)' : 'Havi elemzés'}</span>
          <span className="badge b-muted" data-testid="monthly-status">{STATUS[r.status] ?? r.status}</span>
        </div>
        <div className="tiny muted">
          {f.monthComplete ? 'A hónap lezárult.' : 'A hónap még nem zárult le – részleges adat.'} Eladási adat: {f.coverage.salesDaysLoaded}/{f.daysInMonth} nap · kívánságlista: {f.coverage.wishlistDaysLoaded}/{f.daysInMonth} nap · követett tartalom: {f.content.postsTracked}
        </div>
        {r.kind === 'demo' && <div className="tiny b-warn">Próba: a hivatalos havi elemzés minden hónap 2-án (ha hétvége, az utána következő hétfőn) reggel készül az előző hónapról, és értesítést kapsz róla.</div>}
        {r.status === 'chatre_var' && <div className="tiny" data-testid="monthly-waiting">A számok kész; a szöveges elemzést a chat (Claude) írja meg a következő feldolgozáskor (hétköznap reggel), vagy ha szólsz neki. Az app ellenőrzi, hogy minden szám a lenti tényekből jön.</div>}
        {r.last_error && <div className="tiny b-bad">Legutóbbi elutasított szöveg: {r.last_error}</div>}
      </div>

      {res && <div className="card stack" style={{ gap: 6 }} data-testid="monthly-text">
        <b>Összefoglaló</b>
        <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{res.summary}</div>
        {res.perApp.map((p) => <div key={p.appid} className="small" style={{ overflowWrap: 'anywhere' }}><b>{nameOf(p.appid)}:</b> {p.text}</div>)}
        {res.content.length > 0 && <><b className="small">Kiment tartalmak</b><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{res.content.map((t, i) => <li key={i}>{t}</li>)}</ul></>}
        {res.risks.length > 0 && <><b className="small">Kockázatok</b><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{res.risks.map((t, i) => <li key={i}>{t}</li>)}</ul></>}
        {res.nextSteps.length > 0 && <><b className="small">Javasolt következő lépések (ember dönt)</b><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{res.nextSteps.map((t, i) => <li key={i}>{t}</li>)}</ul></>}
        <div className="tiny muted">Az együttmozgás nem bizonyítja, hogy a tartalom okozta a változást.</div>
      </div>}

      <b className="small">Tények (ezekből dolgozik a chat)</b>
      {f.apps.length === 0 && <div className="card small muted" data-testid="monthly-noapps">Erre a hónapra nincs betöltött Steam eladási vagy kívánságlista-adat.</div>}
      {f.apps.map((a) => (
        <div key={a.appid} className="card small stack" style={{ gap: 3 }} data-testid="monthly-app">
          <b style={{ overflowWrap: 'anywhere' }}>{a.name ?? `App ${a.appid}`} <span className="tiny muted">({a.appid})</span></b>
          <div>Nettó: <b>{usd(a.sales?.netUsd)}</b> ({pct(a.change.netUsdPct)} az előző hónaphoz, {pct(a.change.netUsdVsLastYearPct)} tavaly ugyanehhez)</div>
          <div>Eladott: {n(a.sales?.units)} db · visszaküldve: {n(a.sales?.returned === null || a.sales?.returned === undefined ? null : Math.abs(a.sales.returned))} · visszatérítési arány: {a.refundRatePct === null ? '—' : `${nf.format(a.refundRatePct)}%`}</div>
          {a.topCountries.length > 0 && <div className="tiny" style={{ overflowWrap: 'anywhere' }}>Top országok: {a.topCountries.map((c) => `${c.country} ${nf.format(c.sharePct)}%`).join(' · ')}</div>}
          <div className="tiny">Kívánságlista: {a.wishlist ? `+${n(a.wishlist.adds)} új · −${n(a.wishlist.deletes)} törölt · ${n(a.wishlist.purchases)} megvásárolta (${a.wishlist.days} nap)` : '—'}{a.wishlistAddsChangePct !== null ? ` · új: ${pct(a.wishlistAddsChangePct)} az előző hónaphoz` : ''}</div>
        </div>
      ))}
      <div className="card small stack" style={{ gap: 3 }} data-testid="monthly-content">
        <b>Kiment tartalmak a hónapban: {f.content.publishedInMonth.length}</b>
        {(f.content.byPlatform ?? []).length > 0 && <div style={{ overflowX: 'auto' }}><table className="tiny" data-testid="monthly-platforms" style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr><th style={{ textAlign: 'left' }}>Platform</th><th>Új poszt</th><th>Új posztok nézése a hónap végén</th><th>Régebbiek havi nézésnövekedése</th></tr></thead>
          <tbody>{(f.content.byPlatform ?? []).map((b) => (
            <tr key={b.platform}><td>{PLATFORM_LABEL[b.platform as keyof typeof PLATFORM_LABEL] ?? b.platform}</td><td style={{ textAlign: 'center' }}>{b.publishedInMonth}</td>
              <td style={{ textAlign: 'center' }}>{n(b.newPostsViewsAtMonthEnd)}{b.publishedInMonth > b.newPostsWithViews ? ` (${b.newPostsWithViews}/${b.publishedInMonth} mérve)` : ''}</td>
              <td style={{ textAlign: 'center' }}>{b.olderPostsViewsGained === null ? '—' : `+${n(b.olderPostsViewsGained)} (${b.olderPostsWithGain} poszt)`}</td></tr>
          ))}</tbody></table>
          <div className="tiny muted">Csak a mért posztok számítanak; a platformok „nézése” nem azonos fogalom (X: megjelenítés), ezért nincs összesen.</div></div>}
        {f.content.publishedInMonth.map((p, i) => (
          <div key={i} className="tiny" style={{ overflowWrap: 'anywhere' }}>
            {p.publishedAt} · {p.platform} · {p.title ?? p.url}{p.game ? ` (${p.game})` : ''} – nézés a hónap végén: {n(p.monthEnd?.views)}
            {p.wishlistAround ? ` · új kívánságlista/nap: előtte ${nf.format(p.wishlistAround.wishlistAddsPerDayBefore7)}, utána ${nf.format(p.wishlistAround.wishlistAddsPerDayAfter3)}` : ''}
          </div>
        ))}
        {f.content.olderTopByViewsGained.length > 0 && <div className="tiny muted">Régebbi tartalmak, amelyek a hónapban a legtöbb nézést hozták: {f.content.olderTopByViewsGained.map((p) => `${p.title ?? p.url} (+${n(p.viewsGainedInMonth)})`).join(' · ')}</div>}
      </div>
      <div className="tiny muted">Számolva: {when(f.generatedAt)}. {f.notes.join(' ')}</div>
    </div>
  );
}

export function MonthlyReports({ reports, selected, defaultMonth, maxMonth }: { reports: ReportRow[]; selected: string | null; defaultMonth: string; maxMonth: string }) {
  const router = useRouter();
  const [month, setMonth] = useState(defaultMonth);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cur = reports.find((r) => r.id === selected) ?? reports[0] ?? null;
  const post = async (b: object, ok: string) => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string; id?: string; created?: boolean }>('/api/own-data/monthly', 'POST', b);
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.data?.error ?? 'Nem sikerült.' }); return; }
    setMsg({ ok: true, text: r.data.created === false ? 'Erre a hónapra már vár egy próba – a számait frissítettem.' : ok });
    router.push(r.data.id ? `/beallitasok/sajat-adatok/havi-elemzes?id=${r.data.id}` : '/beallitasok/sajat-adatok/havi-elemzes');
    router.refresh();
  };
  return (
    <div className="stack" data-testid="monthly">
      <div className="tiny muted">BIZALMAS – csak admin látja. Az app kiszámolja a hónap tényeit (Steam-eladás, kívánságlista, kiment tartalmak), a szöveget a chat (Claude) írja meg, és az app ellenőrzi, hogy minden szám a tényekből jön. Havi elemzés: minden hónap 2-án (ha hétvége, az utána következő hétfőn) reggel az előző hónapról, értesítéssel.</div>
      {msg && <div className={`card small ${msg.ok ? '' : 'b-bad'}`} role="status" data-testid="monthly-msg">{msg.text}</div>}
      <div className="card row" style={{ gap: 6 }}>
        <label className="small">Hónap <input type="month" value={month} max={maxMonth} onChange={(e) => setMonth(e.target.value)} data-testid="monthly-month" /></label>
        <button className="btn" disabled={busy || !/^\d{4}-\d{2}$/.test(month)} onClick={() => post({ action: 'proba', month }, 'Próba-elemzés kérve. A számok kész; a szöveget a chat írja meg.')} data-testid="monthly-request">Próba-elemzés</button>
      </div>
      {reports.length > 0 && <div className="row" style={{ gap: 6 }}>
        <select value={cur?.id ?? ''} onChange={(e) => router.push(`/beallitasok/sajat-adatok/havi-elemzes?id=${e.target.value}`)} aria-label="Elemzés" style={{ maxWidth: '100%' }} data-testid="monthly-pick">
          {reports.map((r) => <option key={r.id} value={r.id}>{r.month} – {r.kind === 'demo' ? 'próba' : 'havi'} – {STATUS[r.status] ?? r.status}</option>)}
        </select>
        {cur?.status === 'chatre_var' && <button className="btn" disabled={busy} onClick={() => { if (confirm('Elveted ezt a váró elemzést?')) post({ action: 'elvetes', id: cur.id }, 'Elvetve.'); }} data-testid="monthly-discard">Elvetés</button>}
      </div>}
      {cur ? <Report r={cur} /> : <div className="card small muted" data-testid="monthly-empty">Még nincs elemzés. Kérj egy próbát a fenti gombbal.</div>}
    </div>
  );
}
