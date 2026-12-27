import Link from 'next/link';
import type { GameQa } from '@/lib/qa';

/** 8. QA: emberi játéktesztek összegzése (külön vélemények, medián / átlag, eltérés, kritikus hiba). Csak Admin / Csapattag látja. */
export function QaSummary({ gameId, qa }: { gameId: string; qa: GameQa }) {
  return (
    <>
      <div className="sec">Játékteszt (emberi)</div>
      <div className="card stack small" style={{ gap: 6 }} data-testid="game-qa">
        {qa.warning && <div className="alert warn small" data-testid="game-qa-warning">{qa.warning}</div>}
        {qa.reports.length === 0 ? <div className="muted" data-testid="game-qa-empty">Még nincs beküldött tesztelői értékelés.{qa.open ? ` Folyamatban: ${qa.open} feladat.` : ''}</div> : <>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 20 }} data-testid="game-qa-median">{qa.scoreMedian}<span className="tiny muted">/100</span></b>
            <span className="tiny muted">medián tesztpont, {qa.reports.length} értékelésből{qa.reports.length > 1 ? ` (átlag: ${qa.scoreMean})` : ''}{qa.open ? ` · folyamatban: ${qa.open}` : ''}</span>
            {qa.critical > 0 && <span className="badge b-bad" data-testid="game-qa-critical">Kritikus hiba: {qa.critical}</span>}
          </div>
          {qa.dims.map((d) => (
            <div key={d.key} className="row" style={{ gap: 6 }} data-testid="game-qa-dim">
              <span style={{ flex: 1 }}>{d.label}</span>
              {d.divergent && <span className="badge b-warn" data-testid="game-qa-divergent">eltérő vélemények ({d.min}–{d.max})</span>}
              <b>{d.median}</b>{qa.reports.length > 1 && <span className="tiny muted">átl. {d.mean}</span>}
            </div>
          ))}
          <div className="tiny muted">Pontok dimenziónként: medián (0–10). Eltérés jelzése: ha két tesztelő pontja legalább 4-gyel tér el. A vélemények külön, változatlanul olvashatók:</div>
          {qa.reports.map((r) => (
            <Link key={r.id} href={`/teszteles/${r.assignment_id}`} className="row dlink" style={{ gap: 6 }} data-testid="game-qa-report">
              <span style={{ flex: 1 }}>{r.tester_name} · {r.device} · {r.playtime_min} perc · build {r.build}</span>
              {r.critical && <span className="badge b-bad">kritikus</span>}
              {r.status === 'retest_required' && <span className="badge b-warn">újrateszt</span>}
              <b style={{ marginLeft: 8 }}>{r.score}/100</b><span aria-hidden>›</span>
            </Link>
          ))}
        </>}
        <Link className="btn small" href={`/teszteles?game=${gameId}`} data-testid="game-qa-assign">Tesztfeladat kiosztása</Link>
      </div>
    </>
  );
}
