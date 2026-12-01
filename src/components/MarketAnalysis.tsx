'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from './api';
import { fmtDateTime } from '@/lib/time';
import type { AnalysisRow, Measurement } from '@/lib/market';
import { reviewStrength } from '@/lib/review-strength';

const n = (x: number) => x.toLocaleString('hu-HU');
const NA = <span className="muted">Adat hiányzik</span>;
const reviewsOf = (m: Measurement | undefined) => (m?.steam?.reviews?.total ?? 0) + (m?.quest?.ratingCount ?? 0);
const SCOPE: Record<string, string> = { vr: 'VR játékok', nem_vr: 'nem VR-es játékok', vegyes: 'VR és nem VR-es játékok', ismeretlen: 'a leírás alapján' };

function Refs({ ids, byId }: { ids: string[]; byId: Map<string, { n: number; url: string; title: string }> }) {
  const xs = ids.map((i) => byId.get(i)).filter(Boolean) as { n: number; url: string; title: string }[];
  if (!xs.length) return null;
  return <span className="tiny"> {xs.map((s) => <a key={s.n} className="lnk" href={s.url} target="_blank" rel="noreferrer noopener" title={s.title}>[{s.n}]</a>).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ' ', x] : [x]), [])}</span>;
}

function Numbers({ m }: { m: Measurement | undefined }) {
  if (!m) return null;
  const s = m.steam, c = m.charts, qd = m.quest;
  return (
    <dl className="kv small" style={{ marginTop: 6 }}>
      <dt>Steam</dt>
      <dd>{s ? <>
        <a className="lnk" href={s.url} target="_blank" rel="noreferrer noopener">{s.name}</a>
        {' · '}{s.price ?? 'ár: adat hiányzik'}{' · '}{s.comingSoon ? 'még nem jelent meg' : s.releaseDate ? `megjelent: ${s.releaseDate}` : 'megjelenés: adat hiányzik'}
        {s.vr ? ' · VR' : ''}
        <br />{s.reviews && s.reviews.total > 0 ? <>{s.reviews.pct}% pozitív ({n(s.reviews.total)} értékelés{s.reviews.desc ? `, „${s.reviews.desc}”` : ''}) <span className={reviewStrength(s.reviews.total).level <= 1 ? 'late' : 'muted'}>– {reviewStrength(s.reviews.total).label}</span></> : s.reviews ? 'még nincs értékelés' : NA}
        <div className="tiny muted">{s.reviews?.scope ?? ''} · lekérve: {fmtDateTime(s.fetchedAt)}</div>
      </> : <>{NA}{m.steamNote ? <span className="tiny muted"> – {m.steamNote}</span> : ''}</>}</dd>
      {s && <>
        <dt>Játékosok</dt>
        <dd>{c ? <>
          utolsó 30 nap: átlag {c.last30?.avg != null ? n(c.last30.avg) : '–'}, csúcs {c.last30?.peak != null ? n(c.last30.peak) : '–'}
          {c.allTimePeak ? <> · legnagyobb havi csúcs: {n(c.allTimePeak.players)} ({c.allTimePeak.month})</> : ''}
          <div className="tiny muted">Csak a Steamen egyszerre játszók (<a className="lnk" href={c.url} target="_blank" rel="noreferrer noopener">SteamCharts</a>) · lekérve: {fmtDateTime(c.fetchedAt)}</div>
        </> : NA}</dd>
      </>}
      {(qd || m.questNote) && <>
        <dt>Quest</dt>
        <dd>{qd ? <>
          <a className="lnk" href={qd.metaUrl} target="_blank" rel="noreferrer noopener">Meta Quest oldal</a>
          {' · '}{qd.rating != null ? `${qd.rating.toLocaleString('hu-HU')} ★` : 'csillag: –'}{qd.ratingCount != null ? ` (${n(qd.ratingCount)} értékelés – ${reviewStrength(qd.ratingCount).label})` : ''}
          {qd.releaseDate ? ` · megjelent: ${qd.releaseDate}` : ''}
          <div className="tiny muted">Forrás: <a className="lnk" href={qd.vrdbUrl} target="_blank" rel="noreferrer noopener">vrdb.app</a> (másodlagos, közepes megbízhatóság) · lekérve: {fmtDateTime(qd.fetchedAt)}</div>
        </> : <>{NA}{m.questNote ? <span className="tiny muted"> – {m.questNote}</span> : ''}</>}</dd>
      </>}
    </dl>
  );
}

export function MarketAnalysis({ projectId, analyses, readOnly }: { projectId: string; analyses: AnalysisRow[]; readOnly?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = analyses.filter((a) => a.status === 'kesz');
  const [ver, setVer] = useState<number | null>(done[0]?.version ?? null);
  const active = analyses.find((a) => a.status === 'varakozik' || a.status === 'fut');
  const lastFail = analyses[0]?.status === 'hiba' ? analyses[0] : null;
  const a = done.find((x) => x.version === ver) ?? done[0];

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 15_000);
    return () => clearInterval(t);
  }, [active, router]);

  const start = async () => {
    if (!confirm('Elindítod a piacelemzést? Webes kereséssel 5–10 hasonló játékot keres, a számokat közvetlenül a Steamről, SteamChartsról és a vrdb.app-ról kéri le.\n\nBecsült költség: kb. 0,2–0,7 USD (becslés – a valós költséget a végén kiírom). 1–3 percig tart, értesítést kapsz, ha kész.')) return;
    setBusy(true); setErr(null);
    const r = await api<{ error?: string }>(`/api/projects/${projectId}/market`, 'POST', {});
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült elindítani.'); return; }
    router.refresh();
  };

  const byId = new Map((a?.sources ?? []).map((s, i) => [s.id, { n: i + 1, url: s.url, title: s.title }]));
  const meas = new Map((a?.measurements ?? []).map((m) => [m.title, m]));

  return (
    <section id="piacelemzes" className="stack" data-testid="market">
      <h2 className="section-title">Piacelemzés</h2>
      {err && <div className="alert bad" role="alert">{err}</div>}
      {active ? (
        <div className="card small" data-testid="market-running">
          <b>{active.status === 'fut' ? 'Az elemzés fut…' : 'Az elemzés sorban áll…'}</b> ({active.version}. verzió, indítva: {fmtDateTime(active.requested_at)}{active.requested_by_name ? `, ${active.requested_by_name}` : ''})
          <div className="tiny muted">Általában 1–3 perc. Az oldal magától frissül, és értesítést is kapsz.</div>
        </div>
      ) : !readOnly && (
        <div className="row">
          <button className="tbtn" disabled={busy} onClick={start} data-testid="market-start">{done.length ? 'Új elemzés (frissítés)' : 'Piacelemzés indítása'}</button>
          {done.length > 1 && (
            <select aria-label="Verzió" value={a?.version} onChange={(e) => setVer(Number(e.target.value))}>
              {done.map((x) => <option key={x.version} value={x.version}>{x.version}. verzió – {fmtDateTime(x.finished_at)}</option>)}
            </select>
          )}
        </div>
      )}
      {lastFail && !active && <div className="alert warn small" data-testid="market-error">Az utolsó elemzés ({lastFail.version}. verzió) nem sikerült: {lastFail.error}</div>}
      {!a && !active && !lastFail && <div className="small muted">Még nem készült piacelemzés. Csak gombnyomásra fut.</div>}

      {a && a.result && (
        <div className="stack" data-testid="market-result">
          <div className="tiny muted">
            {a.version}. verzió · {fmtDateTime(a.finished_at)}{a.requested_by_name ? ` · indította: ${a.requested_by_name}` : ''} · hasonló játékok köre: {SCOPE[a.scope] ?? a.scope}
            {a.cost?.usd ? ` · költség ≈ $${a.cost.usd.toFixed(2)} (${a.cost.searches ?? 0} keresés)` : ''}
          </div>
          <div className="card small"><div className="bold">Összefoglaló</div><p style={{ margin: '4px 0 0' }}>{a.result.summary}</p></div>

          <div className="bold">Hasonló játékok ({a.result.comparables.length})</div>
          {a.result.comparables.length === 0 && <div className="small muted">Nincs forrással alátámasztott hasonló játék.</div>}
          <div className="tiny muted">Sorrend: értékelésszám szerint (több értékelés = megbízhatóbb adat).</div>
          {[...a.result.comparables].sort((x, y) => reviewsOf(meas.get(y.title)) - reviewsOf(meas.get(x.title))).map((c, i) => (
            <div key={i} className="card small" data-testid="market-comp">
              <div className="bold">{c.title}<Refs ids={c.sourceIds} byId={byId} /></div>
              <div className="tiny muted">{c.platforms.join(', ')}</div>
              <div>{c.whySimilar}</div>
              <Numbers m={meas.get(c.title)} />
            </div>
          ))}

          {([['Trendek', a.result.trends], ['Kockázatok', a.result.risks], ['Pozicionálási lehetőségek', a.result.positioning]] as const).map(([t, xs]) => (
            <div key={t} className="card small">
              <div className="bold">{t}</div>
              {xs.length ? <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{xs.map((x, i) => <li key={i}>{x.text}<Refs ids={x.sourceIds} byId={byId} /></li>)}</ul> : <div className="muted">Adat hiányzik</div>}
            </div>
          ))}

          <div className="card small">
            <div className="bold">Amit nem tudunk megmérni</div>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li>Valós eladási és bevételi számokat sem a Steam, sem a Meta nem közöl – becslést nem számolunk.</li>
              <li>Questen nincs nyilvános játékosszám; a SteamCharts csak a Steamen játszókat mutatja.</li>
              <li>A Quest-csillag és a Steam-százalék más skála, nem összevethető.</li>
              {a.result.missing.map((x, i) => <li key={i}>{x}</li>)}
              {a.result.filtered ? <li>{a.result.filtered} állítást kihagytam, mert nem volt mögötte forrás.</li> : null}
            </ul>
          </div>

          {a.sources.length > 0 && (
            <details className="card small"><summary>Források ({a.sources.length})</summary>
              <ol style={{ margin: '6px 0 0', paddingLeft: 22 }}>
                {a.sources.map((s) => <li key={s.id}><a className="lnk" href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a></li>)}
              </ol>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
