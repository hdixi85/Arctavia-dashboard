import { TopBar } from '@/components/TopBar';
import { projectTabs, gameSubs } from '@/components/HubTabs';
import { ReleaseTracking } from '@/components/ReleaseTracking';
import { requirePageUser } from '@/lib/auth';
import { FEW_N, MEASURE_LABEL, MIN_N } from '@/lib/forecast-error';
import { releaseOverview } from '@/lib/release-tracking';

export const dynamic = 'force-dynamic';

const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 });

/**
 * Megjelenés utáni mérés (V1.8 7. és 15.): a saját és a tárgyalt játékok +7 / +30 / +90 / +365. napja egy helyen.
 * Az eladás, a kívánságlista és az előrejelzés-összesítő BIZALMAS – csak admin.
 */
export default async function Page() {
  const u = await requirePageUser();
  const admin = u.role === 'admin';
  const v = JSON.parse(JSON.stringify(await releaseOverview(admin))) as Awaited<ReturnType<typeof releaseOverview>>;
  return (
    <>
      <TopBar title="Játékok" tabs={projectTabs(u, 'jatekok')} subs={gameSubs('megjelenes')} />
      <div className="stack" style={{ gap: 10 }}>
        <div className="card small tiny muted">
          A saját és a tárgyalt (levelezésben, projektben vagy Publisher Score-ral szereplő) játékok, amelyeknek van bolti linkje és ismert a megjelenési napja.
          A worker a +7 / +30 / +90 / +365. nap körül naponta bolti pillanatképet készít; a régebben megjelent saját Steam-játékoknál az értékelésszámot a Steam
          értékelés-listájából számoljuk vissza. Hiányzó adatot nem pótolunk becsléssel.
          {v.upcoming > 0 && <> Még meg nem jelent figyelt játék: {v.upcoming}.</>}
        </div>
        {admin && v.summary && (
          <div className="card stack small" style={{ gap: 4 }} data-testid="release-summary">
            <b>Előrejelzés vs. tény (bizalmas)</b>
            <div className="tiny muted">A megjelenés előtt készült utolsó Publisher Score előszűrése szerint: a +90. napi Steam-értékelésszám mediánja. Csoportonként legalább 3 játék kell, különben nem írunk számot.</div>
            {v.summary.map((s) => (
              <div key={s.group} data-testid="release-summary-row">{s.group}: {s.median90 !== null ? <b>{nf.format(s.median90)} értékelés</b> : <span className="muted">kevés adat</span>} <span className="tiny muted">({s.n} játék)</span></div>
            ))}
          </div>
        )}
        {admin && v.forecast && (
          <div className="card stack small" style={{ gap: 4, minWidth: 0 }} data-testid="forecast-error">
            <b>🎯 Előrejelzés pontossága (bizalmas)</b>
            <div className="tiny muted">
              A megjelenés előtt készült utolsó Publisher Score becslése a tényhez mérve. A becslés az első évre szól; a +30. és +90. napi várt részt a saját
              Steam-játékaink havi eladási arányából számoljuk{v.forecast.curve ? '' : ' – ilyen görbe még nincs (egyik saját játékunknak sincs meg mind a 12 lezárt hónapja), ezért most csak a +365. nap mérhető'}.
              Sávon belül = a tény a pesszimista–optimista sávba esett. Hiba = a tény eltérése az alap becsléstől (átlag / medián); százalékos hibát nem számolunk, mert 0 ténynél félrevezető.
              {` ${MIN_N} játék alatt nem írunk hibaszámot, ${FEW_N} alatt a szám csak tájékoztató.`} Eladás csak a saját játékainkról van.
            </div>
            {v.forecast.stats.map((s) => (
              <div key={s.measure + s.offset} style={{ overflowWrap: 'anywhere' }} data-testid={`forecast-${s.measure}-${s.offset}`}>
                <b>{MEASURE_LABEL[s.measure]} · +{s.offset}. nap</b>: {s.n === 0 ? <span className="muted">még nincs mérhető játék</span> : s.coveragePct === null
                  ? <><span className="muted">kevés adat</span> <span className="tiny muted">({s.n} játék: {s.inside} sávon belül, {s.under} alatta, {s.over} felette)</span></>
                  : <>sávon belül <b>{nf.format(s.coveragePct)}%</b> · hiba átlag {nf.format(s.mae!)} / medián {nf.format(s.medae!)} <span className="tiny muted">({s.n} játék: {s.inside} sávon belül, {s.under} alatta, {s.over} felette{s.few ? ' – kevés adat, csak tájékoztató' : ''})</span></>}
              </div>
            ))}
          </div>
        )}
        {v.rows.length === 0 && <div className="card small muted" data-testid="release-empty">Még nincs olyan figyelt játék, amely megjelent volna és ismert a megjelenési napja.</div>}
        {v.rows.map((r) => (
          <details key={r.id} className="card" data-testid="release-row">
            <summary style={{ cursor: 'pointer' }}><b>{r.name}</b> <span className="tiny muted">· {r.releaseOn}{r.own ? ' · saját' : ''}</span></summary>
            <ReleaseTracking r={r} admin={admin} title={false} />
          </details>
        ))}
      </div>
    </>
  );
}
