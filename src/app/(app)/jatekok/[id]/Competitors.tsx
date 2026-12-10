'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { CompetitorCard, CompetitorView, StoreSnap } from '@/lib/games/competitors';

/**
 * Versenytársak (leírás 7.1) a játék adatlapján: kézi lista, a saját játék és a versenytársak nyilvános bolti mutatói
 * egymás alatt (mobilon nincs vízszintes görgetés). Steam és Meta külön skála – nem vonjuk össze.
 */
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 });
const n = (x: number | null | undefined) => (x === null || x === undefined ? '–' : nf.format(x));
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : '—');
const sign = (d: number) => (d > 0 ? `+${nf.format(d)}` : nf.format(d));
type Filter = 'mind' | 'steam' | 'meta';

function Delta({ s }: { s: StoreSnap }) {
  if (!s.delta7 && !s.delta30) return <span className="tiny muted">változás: még nincs elég pillanatkép</span>;
  return <span className="tiny muted">{[s.delta7 && `${sign(s.delta7.delta)} (7 nap)`, s.delta30 && `${sign(s.delta30.delta)} (30 nap)`].filter(Boolean).join(' · ')}</span>;
}
function Fresh({ s }: { s: StoreSnap }) {
  return <>{s.day && <span className="tiny muted">{s.day}</span>} {s.stale && <span className="badge b-warn" data-testid="comp-stale">elavult</span>}
    {s.error && <div className="tiny muted">Utolsó frissítés nem sikerült: {s.error}</div>}</>;
}

function Card({ c, f, busy, act, first, last }: { c: CompetitorCard; f: Filter; busy: boolean; act: (b: object, ok: string) => void; first: boolean; last: boolean }) {
  return (
    <div className="card stack" style={{ gap: 4, minWidth: 0, ...(c.own ? { borderColor: 'var(--accent)' } : {}) }} data-testid={c.own ? 'comp-own' : 'comp-card'}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {c.own ? <b>{c.name}</b> : <Link href={`/jatekok/${c.id}`} className="lnk"><b>{c.name}</b></Link>}
        {c.own && <span className="badge b-info">Saját</span>}
      </div>
      {(c.developer || c.price || c.release) && <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{[c.developer, c.price, c.release && `megjelenés: ${c.release}`].filter(Boolean).join(' · ')}</div>}
      {f !== 'meta' && <div className="small" data-testid="comp-steam" style={{ overflowWrap: 'anywhere' }}>
        <b>Steam:</b>{' '}
        {c.steam && c.steam.total !== null
          ? <>{n(c.steam.total)} értékelés · {n(c.steam.positive)} pozitív / {n(c.steam.negative)} negatív{c.steam.pct !== null ? ` · ${n(c.steam.pct)}% pozitív` : ''} <Delta s={c.steam} /> <Fresh s={c.steam} /></>
          : c.steam ? <><span className="muted">nincs adat</span> <Fresh s={c.steam} /></> : <span className="muted">{c.steamUrl ? 'még nincs pillanatkép' : 'nincs Steam-link'}</span>}
        {c.steamUrl && <> · <a className="lnk tiny" href={c.steamUrl} target="_blank" rel="noopener noreferrer">bolt</a></>}
      </div>}
      {f !== 'steam' && <div className="small" data-testid="comp-meta" style={{ overflowWrap: 'anywhere' }}>
        <b>Meta Quest:</b>{' '}
        {c.quest && (c.quest.rating !== null || c.quest.ratingCount !== null)
          ? <>{c.quest.rating !== null ? `${n(c.quest.rating)} ★ (1–5)` : '– ★'} · {n(c.quest.ratingCount)} értékelés <Delta s={c.quest} /> <Fresh s={c.quest} />
            {c.quest.sourceUrl && <> · <a className="lnk tiny" href={c.quest.sourceUrl} target="_blank" rel="noopener noreferrer">vrdb</a></>}</>
          : c.quest ? <><span className="muted">nincs adat</span> <Fresh s={c.quest} /></> : <span className="muted">{c.questUrl ? 'még nincs pillanatkép' : 'nincs Quest-link'}</span>}
        {c.questUrl && <> · <a className="lnk tiny" href={c.questUrl} target="_blank" rel="noopener noreferrer">bolt</a></>}
      </div>}
      {c.note && <div className="tiny muted">Megjegyzés: {c.note}</div>}
      {!c.own && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn ghost small" disabled={busy || first} aria-label={`${c.name} feljebb`} onClick={() => act({ action: 'fel', competitorId: c.id }, 'Sorrend módosítva.')}>↑</button>
        <button className="btn ghost small" disabled={busy || last} aria-label={`${c.name} lejjebb`} onClick={() => act({ action: 'le', competitorId: c.id }, 'Sorrend módosítva.')}>↓</button>
        <button className="btn ghost small" disabled={busy} data-testid="comp-archive" onClick={() => act({ action: 'archival', competitorId: c.id }, `${c.name} archiválva (az adatai megmaradnak).`)}>Archiválás</button>
      </div>}
    </div>
  );
}

function summary(v: CompetitorView): string[] {
  const out: string[] = [];
  const b = v.bench, o = v.own;
  if (!v.active.length) return ['Még nincs versenytárs. Vegyél fel 3–15 hasonló játékot – ne csak sikereset, átlagosat és gyengébbet is.'];
  if (b.steamReviews.n) {
    const own = o.steam?.total ?? null;
    out.push(`Steam: ${own === null ? 'saját értékelésszám nincs' : `nálunk ${n(own)} értékelés${o.steam?.pct !== null && o.steam?.pct !== undefined ? ` (${n(o.steam.pct)}% pozitív)` : ''}`}; a versenytársak mediánja ${n(b.steamReviews.median)} értékelés${b.steamPct.n ? `, ${n(b.steamPct.median)}% pozitív` : ''} (${b.steamReviews.n} játék).`
      + (b.ownSteamPercentile !== null ? ` Értékelésszámban a ${b.ownSteamPercentile}. percentilisen vagyunk.` : ''));
  }
  if (b.questRating.n || b.questCount.n) {
    out.push(`Meta Quest: ${o.quest?.rating !== null && o.quest?.rating !== undefined ? `nálunk ${n(o.quest.rating)} ★, ${n(o.quest.ratingCount)} értékelés` : 'saját Quest-adat nincs'}; a versenytársak mediánja ${n(b.questRating.median)} ★, ${n(b.questCount.median)} értékelés (${Math.max(b.questRating.n, b.questCount.n)} játék).`);
  }
  if (!out.length) out.push('A versenytársakhoz még nincs bolti pillanatkép – nyomd meg az „Adatok frissítése” gombot.');
  return out;
}

export function Competitors({ gameId, v }: { gameId: string; v: CompetitorView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [term, setTerm] = useState('');
  const [cands, setCands] = useState<{ appId: number; name: string; url: string }[] | null>(null);
  const [f, setF] = useState<Filter>('mind');
  const url = `/api/games/${gameId}/competitors`;
  const act = async (b: object, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string; note?: string }>(url, 'POST', b);
    setBusy(false);
    setMsg(r.ok ? [ok, r.data?.note].filter(Boolean).join(' ') : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
    return r.ok;
  };
  const add = async () => {
    const t = term.trim();
    if (!t) return;
    if (/^https?:\/\//i.test(t)) { if (await act({ action: 'felvetel', url: t }, 'Versenytárs felvéve.')) setTerm(''); return; }
    setBusy(true);
    const r = await api<{ candidates?: { appId: number; name: string; url: string }[]; error?: string }>(url, 'POST', { action: 'kereses', term: t });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült a keresés.'); return; }
    setCands(r.data?.candidates ?? []);
    setMsg('');
  };
  const pick = async (b: object) => { if (await act(b, 'Versenytárs felvéve.')) { setCands(null); setTerm(''); } };
  const refresh = async () => {
    setBusy(true); setMsg('Bolti adatok lekérése… (versenytársanként pár másodperc)');
    const r = await api<{ error?: string; refreshed?: number; failed?: number; noStore?: number }>(url, 'POST', { action: 'frissites' });
    setBusy(false);
    setMsg(r.ok ? `Frissítve: ${r.data?.refreshed ?? 0} játék${r.data?.failed ? `, ${r.data.failed} nem sikerült (az előző adat elavultként látszik)` : ''}${r.data?.noStore ? `, ${r.data.noStore} játéknak nincs bolti linkje` : ''}.` : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  const b = v.bench;
  return (
    <>
      <div className="sec" id="versenytarsak">Versenytársak</div>
      <div className="card stack" style={{ gap: 8, minWidth: 0 }} data-testid="competitors">
        <div className="stack" style={{ gap: 4 }} data-testid="comp-summary">
          <b className="small">Hol állunk?</b>
          {summary(v).map((s, i) => <div key={i} className="small">{s}</div>)}
          <div className="tiny muted">A szöveges értékelések elemzése (témák, játékosigények, top 3 javaslat) még nem készül el – ez a következő lépés.</div>
        </div>
        {msg && <div className="tiny" role="status" data-testid="comp-msg">{msg}</div>}
        <div className="row" style={{ gap: 6 }}>
          <input type="text" value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="Cím vagy store-link"
            aria-label="Versenytárs címe vagy store-linkje" data-testid="comp-input" style={{ flex: 1, minWidth: 0 }} />
          <button className="btn small" disabled={busy || !term.trim()} onClick={add} data-testid="comp-add">+ Versenytárs</button>
        </div>
        {cands && <div className="stack" style={{ gap: 4 }} data-testid="comp-candidates">
          <div className="tiny muted">{cands.length ? 'Melyik az? (Steam-találatok – válaszd ki a pontosat)' : 'Nincs Steam-találat.'}</div>
          {cands.map((c) => <div key={c.appId} className="row" style={{ gap: 6 }}>
            <a className="lnk small" href={c.url} target="_blank" rel="noopener noreferrer" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{c.name}</a>
            <button className="btn ghost small" disabled={busy} onClick={() => pick({ action: 'felvetel', url: c.url })} data-testid="comp-candidate">Ez az</button>
          </div>)}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn ghost small" disabled={busy} onClick={() => pick({ action: 'felvetel', name: term.trim() })} data-testid="comp-add-name">Felvétel csak névvel (bolti adat nélkül)</button>
            <button className="btn ghost small" onClick={() => setCands(null)}>Mégse</button>
          </div>
          <div className="tiny muted">Meta Quest-játékot a meta.com-os linkjével vehetsz fel.</div>
        </div>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn ghost small" disabled={busy} onClick={refresh} data-testid="comp-refresh">↻ Adatok frissítése</button>
          <span className="tiny muted">Utolsó sikeres frissítés: {when(v.lastRefresh)} · naponta magától is frissül</span>
        </div>
        <div className="row" style={{ gap: 6 }} role="group" aria-label="Platform">
          {(['mind', 'steam', 'meta'] as Filter[]).map((k) => <button key={k} className={`btn small ${f === k ? '' : 'ghost'}`} aria-pressed={f === k} onClick={() => setF(k)} data-testid={`comp-filter-${k}`}>{k === 'mind' ? 'Mind' : k === 'steam' ? 'Steam' : 'Meta Quest'}</button>)}
        </div>
      </div>

      <Card c={v.own} f={f} busy={busy} act={act} first last />
      {v.active.map((c, i) => <Card key={c.id} c={c} f={f} busy={busy} act={act} first={i === 0} last={i === v.active.length - 1} />)}

      {v.active.length > 0 && <div className="card stack small" style={{ gap: 4 }} data-testid="comp-bench">
        <b>Versenytársak összesítve</b>
        {f !== 'meta' && <div>Steam értékelésszám: medián {n(b.steamReviews.median)}{b.steamReviews.q1 !== null ? `, kvartilisek ${n(b.steamReviews.q1)} – ${n(b.steamReviews.q3)}` : ''} ({b.steamReviews.n} játék) · pozitív %: medián {n(b.steamPct.median)}</div>}
        {f !== 'steam' && <div>Meta Quest: csillag medián {n(b.questRating.median)} ★ · értékelésszám medián {n(b.questCount.median)} ({Math.max(b.questRating.n, b.questCount.n)} játék)</div>}
        <div className="tiny muted">A Steam pozitív % és a Meta csillag külön skála, nem vonjuk össze. Az értékelésszám nem eladás; a pillanatképek különbsége nem feltétlenül az új értékelések száma (törlés, szűrésváltozás). Kvartilis legalább 4, percentilis legalább 5 játéknál. Forrás: Steam nyilvános értékelés-API (összes nyelv és vásárlástípus); Meta: vrdb.app (másodlagos forrás).</div>
      </div>}

      {v.archived.length > 0 && <details className="card small" data-testid="comp-archived"><summary>Archivált versenytársak ({v.archived.length})</summary>
        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
          {v.archived.map((c) => <div key={c.id} className="row" style={{ gap: 6 }}>
            <Link href={`/jatekok/${c.id}`} className="lnk" style={{ flex: 1, minWidth: 0 }}>{c.name}</Link>
            <button className="btn ghost small" disabled={busy} onClick={() => act({ action: 'aktival', competitorId: c.id }, `${c.name} újra aktív.`)} data-testid="comp-reactivate">Újraaktiválás</button>
          </div>)}
        </div>
      </details>}
    </>
  );
}
