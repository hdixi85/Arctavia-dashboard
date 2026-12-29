import { redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { fmtDate } from '@/lib/time';
import { uxPage } from '@/lib/ux';
import { KEEP_DAYS } from '@/lib/ux-analysis';
import { FindingCard, UxToggle } from './UxPanel';

export const dynamic = 'force-dynamic';

/** Használhatóság (Dani 2026-12-29): hol akadunk el az appban, a Claude javaslata, és a döntés. Csak admin. */
export default async function Page() {
  const u = await requirePageUser();
  if (u.role !== 'admin') redirect('/beallitasok');
  const d = JSON.parse(JSON.stringify(await uxPage())) as Awaited<ReturnType<typeof uxPage>>;
  const [last, ...older] = d.weeks;
  return (
    <>
      <TopBar title="Használhatóság" back="/beallitasok" />
      <div className="stack">
        <div className="card stack" style={{ gap: 8 }}>
          <UxToggle on={d.enabled} />
          <details className="small"><summary>Mit jegyez fel, és mit soha?</summary>
            <ul style={{ margin: '6px 0 0 18px' }}>
              <li>Feljegyzi: melyik oldalon melyik gombot nyomták meg, milyen sorrendben, mikor, milyen szereppel (pl. tesztelő), és mi lett belőle.</li>
              <li>Soha: beírt szöveg, levél, kulcs, keresőszó, név, játék vagy partner neve.</li>
              <li>Csak a saját adatbázisunkba kerül, és {KEEP_DAYS} nap után törlődik.</li>
            </ul></details>
          {d.since && <div className="tiny muted" data-testid="ux-count">{d.events} feljegyzett lépés {fmtDate(d.since)} óta.</div>}
        </div>

        <h2 className="section-title">{last ? `A legrosszabb elakadások, ${fmtDate(last.week)} hete` : 'Heti lista'}</h2>
        {last ? last.items.map((f) => <FindingCard key={f.id} f={f} />)
          : <div className="card small muted" data-testid="ux-empty">Még nincs heti lista. Hétfő reggel készül az előző hétről, ha volt elakadás. A Claude utána ír hozzá javaslatot.</div>}

        <h2 className="section-title">Ez a hét eddig</h2>
        {d.current.length ? d.current.map((f, i) => <FindingCard key={i} f={f} live />) : <div className="card small muted" data-testid="ux-current-empty">Ezen a héten még nem látszik elakadás.</div>}

        <h2 className="section-title">Célba értünk?</h2>
        <div className="card small" data-testid="ux-goals">
          {d.goals.length ? <><div className="tiny muted" style={{ marginBottom: 6 }}>Az előző hét és ez a hét együtt.</div>
            {d.goals.map((g) => <div key={g.goal} className="row" style={{ gap: 8, padding: '6px 0', flexWrap: 'wrap', borderTop: '1px solid var(--line)' }} data-testid="ux-goal">
              <b style={{ flex: '1 1 150px' }}>{g.label}</b>
              <span>{g.started} próbából {g.done} sikerült{g.dropped ? `, ${g.dropped} esetben meggondolták` : ''}{g.steps ? ` · általában ${g.steps} koppintás` : ''}</span></div>)}</>
            : <span className="muted">Még nincs elég feljegyzett lépés.</span>}
        </div>

        {older.length > 0 && <details className="card small" data-testid="ux-older"><summary>Korábbi hetek</summary>
          <div className="stack" style={{ marginTop: 8 }}>{older.map((w) => <div key={w.week} className="stack"><b>{fmtDate(w.week)} hete</b>{w.items.map((f) => <FindingCard key={f.id} f={f} />)}</div>)}</div></details>}
      </div>
    </>
  );
}
