import { TopBar } from '@/components/TopBar';
import { ReleaseTracking } from '@/components/ReleaseTracking';
import { requirePageUser } from '@/lib/auth';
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
      <TopBar title="Megjelenés után" back="/jatekok" />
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
