import Link from 'next/link';
import type { CreatorMonthlyData, CreatorMonthlyReport } from '@/lib/creator-monthly';

/**
 * 👥 Havi creator-összefoglaló a Creatorok fülön: alapból becsukva; az értesítésből (/kreatorok?havi=1) nyitva jön.
 * Csak a mentett adatot mutatja – semmit nem számol újra.
 */
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 0 });
const monthName = (d: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(new Date(`${d}T12:00:00Z`));
const dayName = (iso: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date(iso));
const ORIGIN: Record<string, string> = { kezi: 'kézzel', csv: 'CSV-ből', youtube: 'YouTube-ról' };
/** a jsonb nem őrzi a kulcsok sorrendjét → darabszám szerint csökkenő, egyezésnél név szerint */
const byCount = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const sentence = (t: string) => t.replace(/\.+$/, '') + '.';
const sign = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${nf.format(Math.abs(n))}`;

function Body({ d }: { d: CreatorMonthlyData }) {
  const f = d.followers, o = d.outreach;
  return <div className="small" style={{ marginTop: 6 }} data-testid="cm-body">
    <div data-testid="cm-list"><b>Lista:</b> {d.list.active} aktív creator ({d.list.blocked} tiltott / leiratkozott). Új a hónapban: {d.list.newTotal}
      {d.list.newTotal ? ` (${byCount(d.list.newByOrigin).map(([k, v]) => `${v} ${ORIGIN[k] ?? k}`).join(', ')})` : ''}{d.list.blockedInMonth ? `; ${d.list.blockedInMonth} tiltás / leiratkozás` : ''}.</div>
    {d.list.newCreators.length > 0 && <div className="tiny" style={{ overflowWrap: 'anywhere' }}>{d.list.newCreators.map((c, i) => <span key={c.id}>{i ? ', ' : ''}<Link className="lnk" href={`/kreatorok/${c.id}`}>{c.name}</Link></span>)}{d.list.newTotal > d.list.newCreators.length ? ` … és még ${d.list.newTotal - d.list.newCreators.length}` : ''}</div>}
    <div data-testid="cm-refresh"><b>Havi frissítés:</b> {sentence(`${d.refresh.measuredInMonth} csatorna mérve a hónapban; ${d.refresh.pending ? `${d.refresh.pending} csatorna még vár (a készítéskor); ` : ''}${d.refresh.lastSuccessAt ? `utolsó teljes frissítés: ${dayName(d.refresh.lastSuccessAt)}` : 'teljes frissítés még nem volt'}`)}</div>
    <div data-testid="cm-discovery"><b>Felkutatás:</b> {d.discovery.searches} keresés, {d.discovery.results} új találat (a korábban már megtaláltak nélkül){d.discovery.results ? ` (${byCount(d.discovery.byChannel).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}.</div>
    <div data-testid="cm-outreach"><b>Megkeresések:</b> {o.requested} kérés a Claude-nak, {o.sent} elküldve, {o.replied} válasz{o.failed ? `, ${o.failed} sikertelen küldés` : ''}.</div>
    <div data-testid="cm-followers" style={{ marginTop: 6 }}><b>Követőszám-változás</b>
      {f.prevMonth === null ? <span className="tiny muted"> – az első havi összefoglaló, nincs mihez mérni.</span>
        : <span className="tiny"> – {f.compared} csatorna összevetve az előző összefoglalóval ({f.prevAt ? dayName(f.prevAt) : ''}), összesen {sign(f.totalDelta)}.</span>}
    </div>
    {f.up.length > 0 && <ul style={{ margin: '2px 0 0', paddingLeft: 18 }} data-testid="cm-up">{f.up.map((c, i) => <li key={i}><Link className="lnk" href={`/kreatorok/${c.creatorId}`}>{c.name}</Link> <span className="tiny">({c.platform}): {nf.format(c.from)} → {nf.format(c.to)} (<b className="b-ok">{sign(c.delta)}</b>)</span></li>)}</ul>}
    {f.down.length > 0 && <ul style={{ margin: '2px 0 0', paddingLeft: 18 }} data-testid="cm-down">{f.down.map((c, i) => <li key={i}><Link className="lnk" href={`/kreatorok/${c.creatorId}`}>{c.name}</Link> <span className="tiny">({c.platform}): {nf.format(c.from)} → {nf.format(c.to)} (<b className="b-bad">{sign(c.delta)}</b>)</span></li>)}</ul>}
    <div className="tiny muted" style={{ marginTop: 4 }}>Minden szám az adatbázisból (nincs becslés). A követőszám a csatorna adatlapján szereplő érték a két összefoglaló készítésekor.</div>
  </div>;
}

export function CreatorMonthlyCard({ reports, open }: { reports: CreatorMonthlyReport[]; open: boolean }) {
  if (!reports.length) return null;
  const [last, ...older] = reports;
  return <details className="card" open={open} data-testid="creator-monthly" style={{ marginBottom: 10 }}>
    <summary><b>👥 Havi creator-összefoglaló – {monthName(last.month)}</b><div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{last.headline}</div></summary>
    <Body d={last.data} />
    {older.length > 0 && <details style={{ marginTop: 8 }} data-testid="cm-older"><summary className="tiny">Korábbi hónapok ({older.length})</summary>
      {older.map((r) => <details key={r.month} style={{ marginTop: 4 }}><summary className="tiny">{monthName(r.month)} – {r.headline}</summary><Body d={r.data} /></details>)}
    </details>}
  </details>;
}
